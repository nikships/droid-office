import { isDeepStrictEqual } from 'node:util';
import type { TerminalHit, WorkerAsk, WorkerInfo, WorkerStatus } from '../../shared/protocol.js';
import type { TerminalSnapshot } from '../../shared/terminal-snapshot.js';
import { readDroidQueue } from '../../shared/droid-queue.js';
import type { WorkerRuntimeSnapshot } from '../worker-status.js';
import { SCROLLBACK, type Adopted, type Pty } from '../ptys.js';
import { type ScrollbackStore, searchTerminal, terminalTail } from '../history.js';
import { ServerTerminal, setTerminalResponder } from '../screen.js';
import { snapshotScreen, type ScreenFrame } from '../screen-frame.js';
import { readScreenMenu } from '../../shared/asks.js';
import { midTurn, screenRows, type Worker } from './state.js';
import { truncate } from './activity.js';

import type { WorkerEvents } from './contracts.js';
import { offlineBanner, clamp, BOOT_BLOCKED, BOOT_BLOCKED_MS } from './clock-and-banners.js';

const KEYFRAME_MS = 8000;

interface TerminalDependencies {
  readonly closing: () => boolean;
  readonly command: (info: WorkerInfo) => string;
  readonly emitUpdate: (w: Worker) => void;
  readonly events: WorkerEvents;
  readonly persist: (onShutdown?: boolean) => void;
  readonly resume: (id: string, prompt?: string | undefined, images?: readonly string[] | undefined) => string | undefined;
  readonly scrollback: ScrollbackStore;
  readonly setStatus: (w: Worker, status: WorkerStatus) => void;
  readonly subscribers: Map<string, Set<string>>;
  readonly syncBranch: (w: Worker) => Promise<void>;
  readonly viewers: Map<string, Set<string>>;
  readonly workers: Map<string, Worker>;
}

export function createTerminal(ctx: TerminalDependencies) {
  /**
   * Marks one connection as viewing a worker without streaming its raw terminal (Thread view). Without
   * `watch` (a share link's guest) it is not the owner looking: the worker is neither open nor seen.
   */
  function open(id: string, clientId: string, watch = true): boolean {
    const w = ctx.workers.get(id);
    if (!w) return false;
    unsubscribeStream(id, clientId);
    if (!watch) return true;
    addViewer(id, clientId);
    acknowledgeOpen(w);
    return true;
  }

  /**
   * Subscribes one connection to a worker's terminal; opening it acknowledges its wait for attention.
   * Without `watch` (a share link's guest) it only streams: the worker is neither open nor seen.
   */
  function attach(id: string, clientId: string, watch = true): TerminalSnapshot | undefined {
    const w = ctx.workers.get(id);
    if (!w) return undefined;
    let subs = ctx.subscribers.get(id);
    if (!subs) {
      subs = new Set();
      ctx.subscribers.set(id, subs);
    }
    const shared = [...subs].some((cid) => cid !== clientId);
    subs.add(clientId);
    if (watch) {
      addViewer(id, clientId);
      acknowledgeOpen(w);
    }
    if (w.snapshot) return { ...w.snapshot(), shared };
    return { format: 'text', data: offlineBanner(w.info), cols: w.info.cols, rows: w.info.rows, shared };
  }

  function addViewer(id: string, clientId: string) {
    let seen = ctx.viewers.get(id);
    if (!seen) {
      seen = new Set();
      ctx.viewers.set(id, seen);
    }
    seen.add(clientId);
  }

  function acknowledgeOpen(w: Worker) {
    let changed = syncOpen(w);
    if (!w.info.acked && w.info.status !== 'needs_input') {
      w.info.acked = true;
      changed = true;
    }
    if (changed) ctx.emitUpdate(w);
  }

  /** Lines of every worker's terminal holding `needle` (a searchKey), newest first, at most `perWorker` each. */
  function search(needle: string, perWorker: number): { hits: TerminalHit[]; more: boolean } {
    const hits: TerminalHit[] = [];
    let more = false;
    for (const w of ctx.workers.values()) {
      if (!w.term) continue;
      const found = searchTerminal(w.term, needle, perWorker);
      more ||= found.more;
      for (const hit of found.hits) hits.push({ workerId: w.info.id, ...hit });
    }
    return { hits, more };
  }

  /** Unsubscribes one connection from a worker's terminal. */
  function detach(id: string, clientId: string) {
    const w = ctx.workers.get(id);
    if (!w) return;
    if (unsubscribe(id, clientId) && syncOpen(w)) ctx.emitUpdate(w);
  }

  /** Unsubscribes one connection from every terminal; other connections keep streaming. */
  function detachAll(clientId: string) {
    for (const w of ctx.workers.values()) {
      if (unsubscribe(w.info.id, clientId) && syncOpen(w)) ctx.emitUpdate(w);
    }
  }

  /** Removes one connection's subscription; empty entries go, so removed workers leave nothing behind. */
  function unsubscribeStream(id: string, clientId: string): boolean {
    const subs = ctx.subscribers.get(id);
    if (!subs?.delete(clientId)) return false;
    if (!subs.size) ctx.subscribers.delete(id);
    return true;
  }

  function unsubscribe(id: string, clientId: string): boolean {
    const hadStream = unsubscribeStream(id, clientId);
    const seen = ctx.viewers.get(id);
    const hadViewer = !!seen?.delete(clientId);
    if (seen && !seen.size) ctx.viewers.delete(id);
    return hadStream || hadViewer;
  }

  function resize(id: string, cols: number, rows: number) {
    const w = ctx.workers.get(id);
    if (!w?.term || (!w.pty && !w.sshPreparing && !w.provisioning)) return;
    cols = clamp(Math.floor(cols), 20, 400);
    rows = clamp(Math.floor(rows), 5, 200);
    const cur = w.requestedSize ?? w.info;
    if (cols === cur.cols && rows === cur.rows) return;
    if (!w.pty) {
      // SSH staging has an attachable screen but no process yet. Fit that screen now
      // so OpenSSH requests the same grid when it allocates the remote PTY.
      commitSize(w, w.term, cols, rows);
      return;
    }
    w.requestedSize = { cols, rows };
    try {
      w.pty.resize(cols, rows);
      // Hosted PTYs emit an ordered `resized` event in the same stream so earlier output
      // parsed by the host at the old grid lands here before the mirror and WorkerInfo resize.
      if (!w.pty.onResize) {
        w.requestedSize = undefined;
        commitSize(w, w.term, cols, rows);
      }
    } catch {
      // pty may have exited between checks
    }
  }

  function commitSize(w: Worker, term: ServerTerminal, cols: number, rows: number) {
    const { info } = w;
    info.cols = cols;
    info.rows = rows;
    term.resize(cols, rows);
    w.screenDirty = true;
    w.lastLines = [];
    const subs = ctx.subscribers.get(info.id);
    if (subs?.size) ctx.events.resize?.(info.id, cols, rows, [...subs]);
    ctx.emitUpdate(w);
  }

  /** Takes back a terminal the host kept running while the office was down. */
  function adopt(w: Worker, adopted: Adopted, saved: NonNullable<Worker['saved']>) {
    const { info } = w;
    // It kept working through the restart: nothing to carry on.
    w.interrupted = false;
    w.ptyExitUnconfirmed = false;
    // Its droid hadn't taken its first message yet: SessionStart (or the screen fallback) still types it in.
    w.launchPrompt = saved.launchPrompt;
    w.outbox = saved.outbox ?? [];
    info.cols = adopted.cols;
    info.rows = adopted.rows;
    const term = newTerm(w);
    // Restore the exact Ghostty checkpoint plus scanner continuation and Kitty sidecar synchronously.
    term.restore(adopted.snapshot);
    setTitle(w, adopted.title);
    // A hook that came in since the office started already says how it's doing.
    if (info.status === 'offline') {
      info.status = saved.status;
      info.acked = saved.acked;
      info.waitingSince = saved.waitingSince;
      if (saved.status === 'needs_input' && saved.ask) info.ask = saved.ask;
    }
    follow(w, adopted.pty, term);
    ctx.emitUpdate(w);
  }

  /** A fresh screen for a worker's terminal, and the title off it. */
  function newTerm(w: Worker): ServerTerminal {
    const term = new ServerTerminal({
      cols: w.info.cols,
      rows: w.info.rows,
      scrollback: SCROLLBACK,
      onTitleChange: (title) => setTitle(w, title),
      onWriteParsed: () => {
        w.termSeq++;
        w.screenDirty = true;
      },
      onResize: () => {
        w.termSeq++;
      },
    });
    w.term?.dispose();
    w.term = term;
    w.snapshot = () => term.checkpoint();
    w.termSeq++;
    w.screenParse = undefined;
    w.lastLines = [];
    w.screenDirty = true;
    w.needsKeyframe = false;
    w.requestedSize = undefined;
    return term;
  }

  function setTitle(w: Worker, title: string) {
    const clean = title.replace(/^[^\p{L}\p{N}]+/u, '').trim();
    if (clean && clean !== w.info.title && !/^droid$/i.test(clean)) {
      w.info.title = clean;
      ctx.emitUpdate(w);
    }
  }

  /** Shows a worker's terminal output as it comes, and deals with the process ending. */
  function follow(w: Worker, proc: Pty, term: ServerTerminal) {
    const { info } = w;
    w.pty = proc;
    if (!proc.id) {
      setTerminalResponder(term, (reply) => {
        if (w.pty === proc) proc.write(reply);
      });
    }
    proc.onResize?.((cols, rows) => {
      if (w.pty !== proc || w.term !== term) return;
      if (w.requestedSize && w.requestedSize.cols === cols && w.requestedSize.rows === rows) w.requestedSize = undefined;
      commitSize(w, term, cols, rows);
    });
    proc.onData((data) => {
      term.write(data);
      w.outputAt = Date.now();
      w.screenDirty = true;
      w.unsaved = true;
      const targets = subscriberIds(info.id);
      if (targets.length) ctx.events.data(info.id, data, targets);
    });
    proc.onExit(({ exitCode, error, lost }) => {
      if (w.pty !== proc || ctx.workers.get(info.id) !== w) return;
      w.pty = undefined;
      if (lost) {
        // Host socket closed: the detached host may still be running this PTY until exit/adoption is confirmed.
        w.ptyExitUnconfirmed = true;
      } else {
        w.ptyExitUnconfirmed = false;
      }
      if (w.handoffLock) return;
      if (error) {
        startFailed(w, error);
        return;
      }
      // The terminal host socket dropped: keep the ownership fence up until exit or adoption is confirmed.
      if (lost && !ctx.closing()) {
        if (midTurn(w)) w.interrupted = true;
        info.status = 'exited';
        info.activity = 'Terminal host disconnected; waiting for confirmed exit';
        ctx.emitUpdate(w);
        ctx.persist();
        return;
      }
      info.exitCode = exitCode;
      info.status = 'exited';
      const hint = info.kind === 'shell' ? ' — press R to restart' : info.sessionId ? ' — press R to resume' : '';
      const msg = `\r\n\x1b[2m[${info.name} exited with code ${exitCode}${hint}]\x1b[0m\r\n`;
      term.write(msg);
      const targets = subscriberIds(info.id);
      if (targets.length) ctx.events.data(info.id, msg, targets);
      w.screenDirty = true;
      w.unsaved = true;
      ctx.emitUpdate(w);
      ctx.persist();
      void ctx.syncBranch(w);
    });
    // SessionStart fires as soon as Droid can take input. Still silent after a while means it is
    // blocked on a human: login, first-run onboarding, hook setup. Flag it so it jumps. A worktree
    // still being set up isn't Droid yet: the wait starts once that's done.
    const check = () => {
      if (info.status !== 'starting' || w.pty !== proc) return;
      const left = w.settingUp ? BOOT_BLOCKED_MS : (w.setupDoneAt ?? 0) + BOOT_BLOCKED_MS - Date.now();
      if (left > 0) return void setTimeout(check, Math.min(left, 3000)).unref();
      if (info.kind === 'agent') {
        w.bootBlocked = true;
        info.activity = BOOT_BLOCKED;
        ctx.setStatus(w, 'needs_input');
        bootAsk(w);
      } else ctx.setStatus(w, 'idle');
    };
    setTimeout(check, BOOT_BLOCKED_MS).unref();
  }

  /**
   * Droid stopped to ask something before its session started (Trust this folder?, for a folder it hasn't
   * seen): the menu on its screen becomes the worker's question, so it can be answered without its terminal.
   */
  function bootAsk(w: Worker) {
    if (!w.bootBlocked || w.info.status !== 'needs_input') return;
    const menu = screenMenu(w.info.id);
    const question = menu?.question?.trim();
    const ask: WorkerAsk | undefined =
      menu?.choices.length && !menu.multiSelect ? { kind: 'question', questions: [{ question: question || 'Droid asks before it starts', options: menu.choices.map((c) => c.label), multiSelect: false }] } : undefined;
    if (isDeepStrictEqual(ask, w.info.ask)) return;
    if (ask) {
      w.info.ask = ask;
      w.info.activity = question ? `Droid asks: ${truncate(question, 60)}` : 'Droid asks something before it starts';
    } else {
      delete w.info.ask;
      w.info.activity = BOOT_BLOCKED;
    }
    ctx.emitUpdate(w);
  }

  function startFailed(w: Worker, message: string) {
    const what = ctx.command(w.info);
    const msg = `\r\n\x1b[31mFailed to start ${what}: ${message}\x1b[0m\r\n`;
    w.info.status = 'exited';
    w.info.exitCode = -1;
    w.term?.write(msg);
    const targets = subscriberIds(w.info.id);
    if (targets.length) ctx.events.data(w.info.id, msg, targets);
    w.screenDirty = true;
    w.unsaved = true;
    ctx.events.toast(`Could not start ${what}: ${message}`, 'error');
    ctx.emitUpdate(w);
  }

  /** The connections subscribed to a worker's terminal, oldest first. */
  function subscriberIds(id: string): string[] {
    return [...(ctx.subscribers.get(id) ?? [])];
  }

  /** Syncs the public open flag with the open viewers; says whether it changed. */
  function syncOpen(w: Worker): boolean {
    const open = (ctx.viewers.get(w.info.id)?.size ?? 0) > 0;
    if (w.info.open === open) return false;
    w.info.open = open;
    return true;
  }

  /** Structured runtime telemetry for MCP worker inspection without modifying terminal state. */
  function runtime(id: string): WorkerRuntimeSnapshot | undefined {
    const w = ctx.workers.get(id);
    if (!w) return undefined;
    const rows = w.term ? screenRows(w.term) : undefined;
    const daemonQueue = w.daemonSession?.queueSnapshot();
    const droidQueue = rows ? readDroidQueue(rows) : undefined;
    const queuedMessages = daemonQueue
      ? [...daemonQueue.steering, ...daemonQueue.queued].map((item) => item.text)
      : droidQueue?.length
        ? droidQueue.map((item) => `${item.text}${item.cut ? '…' : ''}${item.more > 0 ? ` (+${item.more} line${item.more === 1 ? '' : 's'})` : ''}`)
        : undefined;
    return {
      ...(w.todoSteps?.length ? { todoSteps: w.todoSteps.map((s) => ({ ...s })) } : {}),
      ...(w.currentTool ? { currentTool: { ...w.currentTool } } : {}),
      ...(w.completedTool ? { lastTool: { ...w.completedTool } } : {}),
      ...(w.hookAt > 0 ? { lastHookAt: w.hookAt } : {}),
      ...(w.outputAt > 0 ? { lastOutputAt: w.outputAt } : {}),
      ...(queuedMessages?.length ? { queuedMessages } : {}),
      ...(w.outbox.length > 0 ? { queuedNotices: w.outbox.length } : {}),
      ...(rows ? { screenRows: rows.slice(-20) } : {}),
    };
  }

  /** One worker's current visible rows, for revalidating a question without serializing all PTYs. */
  function screenLines(id: string): string[] | undefined {
    const term = ctx.workers.get(id)?.term;
    const frame = term && snapshotScreen(term, []);
    return frame ? Array.from({ length: frame.rows }, (_, row) => (frame.lines[row] ?? []).map((r) => r[0]).join('')) : undefined;
  }

  /** Answering needs Droid's bold keyboard focus, not just which checkboxes are checked. */
  function screenMenu(id: string) {
    const term = ctx.workers.get(id)?.term;
    const frame = term && snapshotScreen(term, []);
    return frame ? readScreenMenu(Array.from({ length: frame.rows }, (_, row) => frame.lines[row] ?? [])) : undefined;
  }

  /** Full screen for one running worker, e.g. when a cross-floor worker needs input. */
  function fullScreen(id: string): ScreenFrame | undefined {
    const w = ctx.workers.get(id);
    if (!w) return undefined;
    if (w.daemonSession) return w.daemonSession.latestScreen();
    return (w.term && snapshotScreen(w.term, [])) || undefined;
  }

  /** Full screens for every running worker — sent to people as they walk in. */
  function fullScreens() {
    const out: { workerId: string; frame: ScreenFrame }[] = [];
    for (const w of ctx.workers.values()) {
      if (w.daemonSession) {
        const frame = w.daemonSession.latestScreen();
        if (frame) out.push({ workerId: w.info.id, frame });
        continue;
      }
      if (!w.term) continue;
      const frame = snapshotScreen(w.term, []);
      if (frame) out.push({ workerId: w.info.id, frame });
    }
    return out;
  }

  function flushScreens() {
    const now = Date.now();
    for (const w of ctx.workers.values()) {
      if (!w.term) continue;
      // Diffs can be dropped for slow clients, so resend the whole screen after a drop settles.
      if (w.needsKeyframe && now - w.keyframeAt > KEYFRAME_MS) {
        w.keyframeAt = now;
        w.needsKeyframe = false;
        w.lastLines = [];
        w.screenDirty = true;
      }
      if (!w.screenDirty) continue;
      w.screenDirty = false;
      const frame = snapshotScreen(w.term, w.lastLines);
      if (frame) {
        if (frame.full) w.keyframeAt = now;
        if (ctx.events.screen(w.info.id, frame) === true) w.needsKeyframe = true;
      }
      if (w.bootBlocked) bootAsk(w);
    }
  }

  function saveScrollback(w: Worker) {
    if (!w.term) return;
    w.unsaved = false;
    ctx.scrollback.save(w.info.id, terminalTail(w.term, SCROLLBACK));
  }

  return { open, attach, search, detach, detachAll, resize, adopt, newTerm, follow, startFailed, runtime, screenLines, screenMenu, fullScreen, fullScreens, flushScreens, saveScrollback };
}
