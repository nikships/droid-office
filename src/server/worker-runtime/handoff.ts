import type { LocalDaemon } from '../local-daemon.js';
import { PtySpawnAmbiguousError } from '../ptys.js';
import { PTY_EXIT_UNCONFIRMED_ERROR, type Worker } from './state.js';

const INTERRUPT_WAIT_MS = 4_000;
const PTY_EXIT_WAIT_MS = 2_500;
const PTY_KILL_WAIT_MS = 1_500;
const POLL_MS = 50;

export type HandoffResult = { ok: true } | { ok: false; error: string; code?: string };

export interface HandoffDependencies {
  readonly localDaemon: () => LocalDaemon | undefined;
  readonly emitUpdate: (w: Worker) => void;
  readonly emitThreadLive: (workerId: string) => void;
  readonly persist: () => void;
  readonly attachDaemonSession: (w: Worker, sessionId: string) => Promise<void>;
  readonly spawnPtyResume: (w: Worker, sessionId: string, extraEnv?: Record<string, string>) => Promise<void> | void;
  readonly saveScrollback: (w: Worker) => void;
  readonly isAlive?: (w: Worker) => boolean;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function teardownSpawnedPty(w: Worker): void {
  const spawned = w.pty;
  if (spawned) {
    w.pty = undefined;
    try {
      spawned.kill();
    } catch {
      // already exited
    }
  }
  w.term?.dispose();
  w.term = undefined;
  w.snapshot = undefined;
}

export function createHandoffController(ctx: HandoffDependencies) {
  const sleep = ctx.sleep ?? defaultSleep;
  const now = ctx.now ?? Date.now;

  async function waitUntil(pred: () => boolean, timeoutMs: number): Promise<boolean> {
    const deadline = now() + timeoutMs;
    while (now() < deadline) {
      if (pred()) return true;
      await sleep(POLL_MS);
    }
    return pred();
  }

  async function handOff(w: Worker, to: 'pty' | 'daemon', opts?: { interrupt?: boolean }): Promise<HandoffResult> {
    const { info } = w;
    if (info.kind !== 'agent' || info.cloud || info.ssh || info.remote) {
      return { ok: false, error: `${info.name} is not a local Droid worker and cannot switch runtimes.` };
    }
    if (w.handoffLock || info.runtime === 'handing_off_to_pty' || info.runtime === 'handing_off_to_daemon') {
      return { ok: false, error: `${info.name} is already switching runtimes.`, code: 'busy' };
    }
    if (w.sessionOpActive || w.sessionOpTail) {
      return { ok: false, error: `${info.name} is rewinding or switching conversations. Try again in a moment.`, code: 'busy' };
    }
    if (w.ptyExitUnconfirmed) {
      return { ok: false, error: PTY_EXIT_UNCONFIRMED_ERROR, code: 'pty_exit_unconfirmed' };
    }
    if (!info.sessionId) {
      return { ok: false, error: `${info.name} has no Droid session yet. Wait for it to finish starting.` };
    }
    const sessionId = info.sessionId;

    if (to === 'pty') {
      if (info.runtime === 'pty' && w.pty) return { ok: true };
      return handOffToPty(w, sessionId, opts?.interrupt === true);
    }
    if (info.runtime === 'daemon' && w.daemonSession) return { ok: true };
    return handOffToDaemon(w, sessionId, opts?.interrupt === true);
  }

  async function handOffToPty(w: Worker, sessionId: string, interrupt: boolean): Promise<HandoffResult> {
    const { info } = w;
    const session = w.daemonSession;
    const isBusy = Boolean(session?.isBusy() || session?.hasPendingPrompt() || info.status === 'working' || info.status === 'needs_input');
    if (isBusy && !interrupt) {
      return {
        ok: false,
        error: `${info.name} is mid-turn. Wait for it to finish or confirm interrupting before opening Raw Terminal.`,
        code: 'busy',
      };
    }

    const prevRuntime = info.runtime ?? 'daemon';
    const startGen = w.lifecycleGen ?? 0;
    const isCancelled = () => (w.lifecycleGen ?? 0) !== startGen || (ctx.isAlive ? !ctx.isAlive(w) : false);
    const cancelledResult = (): HandoffResult => ({ ok: false, code: 'cancelled', error: `${info.name} was stopped while switching runtimes.` });

    w.handoffLock = true;
    info.runtime = 'handing_off_to_pty';
    ctx.emitUpdate(w);
    ctx.emitThreadLive(info.id);

    let daemonClosed = false;
    const extraEnv = ctx.localDaemon()?.handoffEnv();
    try {
      if (isBusy && session) {
        try {
          await session.interrupt();
        } catch {
          // continue wait/close even if interrupt raced with turn end
        }
        if (isCancelled()) return cancelledResult();
        await waitUntil(() => isCancelled() || (!session.isBusy() && !session.hasPendingPrompt()), INTERRUPT_WAIT_MS);
        if (isCancelled()) return cancelledResult();
      }
      if (session) {
        await session.close({ preserveEmptyDraft: true, strict: true });
        daemonClosed = true;
        if (w.daemonSession === session) w.daemonSession = undefined;
        if (isCancelled()) return cancelledResult();
      }
      w.setupRunner?.cancel();
      info.runtime = 'pty';
      await ctx.spawnPtyResume(w, sessionId, extraEnv);
      if (isCancelled()) {
        teardownSpawnedPty(w);
        return cancelledResult();
      }
      w.handoffLock = false;
      ctx.emitUpdate(w);
      ctx.emitThreadLive(info.id);
      ctx.persist();
      return { ok: true };
    } catch (err) {
      if (isCancelled()) return cancelledResult();
      const message = err instanceof Error ? err.message : String(err);
      const ambiguousUnconfirmed = err instanceof PtySpawnAmbiguousError && !err.ptyConfirmedExited;
      if (ambiguousUnconfirmed) w.ptyExitUnconfirmed = true;
      // Roll back onto daemon only if the previous daemon session closed AND no unconfirmed PTY may be running.
      if (daemonClosed && !ambiguousUnconfirmed && !w.ptyExitUnconfirmed) {
        try {
          await ctx.attachDaemonSession(w, sessionId);
          if (isCancelled()) {
            const ds = w.daemonSession;
            if (ds) {
              w.daemonSession = undefined;
              void ds.close({ preserveEmptyDraft: true }).catch(() => {});
            }
            return cancelledResult();
          }
          info.runtime = prevRuntime === 'pty' ? 'daemon' : prevRuntime;
        } catch {
          if (isCancelled()) return cancelledResult();
          info.runtime = prevRuntime;
        }
      } else if (ambiguousUnconfirmed || w.ptyExitUnconfirmed) {
        // Keep runtime off daemon so we never create dual ownership alongside an unconfirmed PTY.
        info.runtime = 'pty';
      } else {
        info.runtime = prevRuntime;
      }
      w.handoffLock = false;
      ctx.emitUpdate(w);
      ctx.emitThreadLive(info.id);
      ctx.persist();
      return { ok: false, error: `Could not open Raw Terminal for ${info.name}: ${message}` };
    } finally {
      if ((w.lifecycleGen ?? 0) === startGen) w.handoffLock = false;
    }
  }

  async function handOffToDaemon(w: Worker, sessionId: string, interrupt: boolean): Promise<HandoffResult> {
    const { info } = w;
    const daemon = ctx.localDaemon();
    if (!daemon) {
      return { ok: false, error: 'Local daemon is unavailable on this office.' };
    }

    const isBusy = info.status === 'working' || info.status === 'needs_input';
    if (isBusy && !interrupt) {
      return {
        ok: false,
        error: `${info.name} is mid-turn in its terminal. Wait for it to finish or confirm interrupting before returning to Thread Mode.`,
        code: 'busy',
      };
    }

    const prevRuntime = info.runtime ?? 'pty';
    const startGen = w.lifecycleGen ?? 0;
    const isCancelled = () => (w.lifecycleGen ?? 0) !== startGen || (ctx.isAlive ? !ctx.isAlive(w) : false);
    const cancelledResult = (): HandoffResult => ({ ok: false, code: 'cancelled', error: `${info.name} was stopped while switching runtimes.` });

    w.handoffLock = true;
    info.runtime = 'handing_off_to_daemon';
    ctx.emitUpdate(w);
    ctx.emitThreadLive(info.id);

    let ptyStopped = !w.pty;
    try {
      if (isBusy && w.pty) {
        w.pty.write('\x1b');
        w.cancelAt = now();
        await waitUntil(() => isCancelled() || (info.status !== 'working' && info.status !== 'needs_input'), Math.min(INTERRUPT_WAIT_MS, 2_000));
        if (isCancelled()) return cancelledResult();
      }

      const proc = w.pty;
      if (proc) {
        if (w.unsaved) ctx.saveScrollback(w);
        // Ask the interactive Droid TUI to exit cleanly so it flushes the session file.
        let exited = false;
        let hostLost = false;
        const exitPromise = new Promise<void>((resolve) => {
          proc.onExit((e) => {
            if (e.lost) {
              hostLost = true;
              resolve();
              return;
            }
            exited = true;
            resolve();
          });
        });
        try {
          proc.write('\x15/exit\r');
        } catch {
          // ignore write error on closing PTY
        }
        await Promise.race([exitPromise, sleep(PTY_EXIT_WAIT_MS)]);
        if (isCancelled()) return cancelledResult();
        if (!exited && !hostLost) {
          try {
            proc.kill();
          } catch {
            // already exited
          }
          await Promise.race([exitPromise, sleep(PTY_KILL_WAIT_MS)]);
          if (isCancelled()) return cancelledResult();
        }
        if (hostLost) {
          w.ptyExitUnconfirmed = true;
          throw new Error('Raw Terminal host disconnected; process exit could not be confirmed');
        }
        if (!exited) {
          throw new Error('Raw Terminal process did not exit in time');
        }
        w.ptyExitUnconfirmed = false;
        if (w.pty === proc) w.pty = undefined;
        ptyStopped = true;
      }
      if (w.ptyExitUnconfirmed) {
        throw new Error(PTY_EXIT_UNCONFIRMED_ERROR);
      }
      for (const entry of w.inFlight) clearTimeout(entry.timer);
      w.inFlight.clear();
      clearTimeout(w.outboxTimer);
      w.outboxTimer = undefined;

      await ctx.attachDaemonSession(w, sessionId);
      if (isCancelled()) {
        const ds = w.daemonSession;
        if (ds) {
          w.daemonSession = undefined;
          void ds.close({ preserveEmptyDraft: true }).catch(() => {});
        }
        return cancelledResult();
      }
      w.term?.dispose();
      w.term = undefined;
      w.snapshot = undefined;
      info.runtime = 'daemon';
      w.handoffLock = false;
      ctx.emitUpdate(w);
      ctx.emitThreadLive(info.id);
      ctx.persist();
      return { ok: true };
    } catch (err) {
      if (isCancelled()) return cancelledResult();
      const message = err instanceof Error ? err.message : String(err);
      // Roll back onto PTY resume only if the original PTY actually exited; never spawn a second PTY beside a live or unconfirmed one.
      if (ptyStopped && !w.pty && !w.ptyExitUnconfirmed) {
        try {
          info.runtime = prevRuntime === 'daemon' ? 'pty' : prevRuntime;
          await ctx.spawnPtyResume(w, sessionId, daemon.handoffEnv());
          if (isCancelled()) {
            teardownSpawnedPty(w);
            return cancelledResult();
          }
        } catch {
          if (isCancelled()) return cancelledResult();
          info.runtime = prevRuntime;
        }
      } else {
        info.runtime = prevRuntime;
      }
      w.handoffLock = false;
      ctx.emitUpdate(w);
      ctx.emitThreadLive(info.id);
      ctx.persist();
      return { ok: false, error: `Could not return ${info.name} to Thread Mode: ${message}` };
    } finally {
      if ((w.lifecycleGen ?? 0) === startGen) w.handoffLock = false;
    }
  }

  return { handOff };
}
