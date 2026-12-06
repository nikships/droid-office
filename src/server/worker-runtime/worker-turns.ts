import type { WorkerInfo, WorkerStatus } from '../../shared/protocol.js';
import { countCtrlEnterInputs, isCancelInput, isClearQueueInput } from '../../shared/kitty.js';
import { fallbackTask } from '../tasks.js';
import { todosFinished } from '../../shared/todos.js';
import type { DroidSessionReader } from '../droid-session.js';
import { SCREEN_SETTLE_MS, readDroidScreen, screenStatus, type DroidScreen } from '../droid-screen.js';
import { screenRows, type Worker } from './state.js';
import type { WorkerDelivery } from './delivery.js';
import { type WorkerHooks, STOP_GRACE_MS } from './hooks.js';
import { setupFailedNote } from './process.js';
import { truncate } from './activity.js';

import type { WorkerEvents } from './contracts.js';
import { CARRY_ON_PROMPT } from './contracts.js';
import { LAUNCH_PROMPT_FALLBACK_MS } from './clock-and-banners.js';

const TYPED_REFRESH_MS = 15_000;

const SETUP_OUTPUT_MAX = 3000;

interface WorkerTurnsDependencies {
  readonly cwd: (info: WorkerInfo) => string;
  readonly delivery: WorkerDelivery;
  readonly droidSessions: DroidSessionReader;
  readonly emitUpdate: (w: Worker) => void;
  readonly events: WorkerEvents;
  readonly hooks: WorkerHooks;
  readonly persist: (onShutdown?: boolean) => void;
  readonly syncBranch: (w: Worker) => Promise<void>;
  readonly workers: Map<string, Worker>;
}

export function createWorkerTurns(ctx: WorkerTurnsDependencies) {
  /** Keystrokes from an attached browser. */
  function write(id: string, data: string) {
    const w = ctx.workers.get(id);
    if (!w) return false;
    if (w.daemonSession) {
      if (isCancelInput(data)) {
        w.cancelAt = Date.now();
        void w.daemonSession.interrupt();
        return true;
      }
      return false;
    }
    if (!w.pty) return false;
    w.pty.write(data);
    if (w.info.kind === 'agent' && w.info.status === 'working') w.queued += countCtrlEnterInputs(data);
    if (isClearQueueInput(data)) {
      w.queued = 0;
      w.sentQueue = [];
    }
    if (isCancelInput(data)) w.cancelAt = Date.now();
    let changed = typed(w);
    if (w.info.status === 'needs_input' && w.info.acked === false) {
      w.info.acked = true;
      changed = true;
    }
    if (changed) ctx.emitUpdate(w);
    return true;
  }

  /**
   * Remembers that the terminal took input. Says whether that's news: input after a pause (not
   * every keystroke, or a typist would flood every connection with updates).
   */
  function typed(w: Worker): boolean {
    const now = Date.now();
    const last = w.info.lastInputAt;
    if (last !== undefined && now - last < TYPED_REFRESH_MS) return false;
    w.info.lastInputAt = now;
    return true;
  }

  /** The setup script in a new worktree's terminal (see worktree-setup.ts) started, or finished. */
  function setupHook(w: Worker, report: Record<string, unknown>): boolean {
    const { info } = w;
    if (!w.settingUp) return false;
    if (report.phase === 'start') {
      const commands = Array.isArray(report.commands) ? report.commands.filter((c): c is string => typeof c === 'string') : [];
      if (commands.length && info.kind === 'agent' && info.status === 'starting') info.activity = truncate(`Setting up its worktree: ${commands.join(' · ')}`, 80);
    } else if (report.phase === 'done') {
      w.settingUp = false;
      w.setupDoneAt = Date.now();
      if (info.activity?.startsWith('Setting up its worktree')) info.activity = undefined;
      const failed = (Array.isArray(report.failed) ? report.failed : []).filter((f): f is { command: string; code: number; label?: string; output?: string } => !!f && typeof f.command === 'string');
      if (failed.length) {
        const what = failed.map((f) => `${f.label ? `${f.label}: ` : ''}\`${f.command}\` (exit ${f.code})`).join(', ');
        const output = failed
          .map((f) => (typeof f.output === 'string' ? f.output.slice(-SETUP_OUTPUT_MAX) : ''))
          .filter(Boolean)
          .join('\n\n');
        // The agent can't see what ran before it, and Droid clears the terminal when it starts: it's told with its first message.
        if (w.launchPrompt) {
          w.launchPrompt.text = `${setupFailedNote(what, output)}\n\n${w.launchPrompt.text}`;
          ctx.persist();
        }
        ctx.events.toast(`🌿 ${info.name}'s worktree setup failed: ${what}.${w.launchPrompt ? ` ${info.name}'s first message says so, with the error.` : ''}`, 'warn', info.id);
      }
    } else return false;
    ctx.emitUpdate(w);
    return true;
  }

  /**
   * Heals what the hooks missed, as a slow safety net: once the screen has said one thing for
   * SCREEN_SETTLE_MS with no hook in that time, status follows it (see droid-screen.ts). Hooks that
   * fired while the office was down are replayed from the spool, so this should rarely act; each
   * time it does, it says so in the log. Runs every second; `now` is for tests.
   */
  function droidScreen(w: Worker): DroidScreen | undefined {
    const term = w.term;
    if (!term) return undefined;
    if (w.screenParse && w.screenParse.term === term && w.screenParse.seq === w.termSeq) return w.screenParse.state;
    const state = readDroidScreen(screenRows(term));
    w.screenParse = { term, seq: w.termSeq, state };
    return state;
  }

  function reconcile(now = Date.now()) {
    for (const w of ctx.workers.values()) {
      const { info } = w;
      // No SessionStart came for it (the hook can't reach the office), but droid's input box is up.
      if (w.launchPrompt && w.pty && w.term && now - w.launchPrompt.at >= LAUNCH_PROMPT_FALLBACK_MS && droidScreen(w) === 'idle') ctx.delivery.sendLaunchPrompt(w);
      if (info.kind !== 'agent' || !w.pty || !w.term || w.bootBlocked || !info.sessionId || info.status === 'starting') {
        w.screenSeen = undefined;
        continue;
      }
      // A Stop whose grace timer hasn't fired yet (a test's clock, a busy event loop).
      if (w.stopAt !== undefined && now - w.stopAt >= STOP_GRACE_MS) ctx.hooks.settleStop(w, w.stopAt, now);
      const state = droidScreen(w);
      if (!state) {
        w.screenSeen = undefined;
        continue;
      }
      if (w.screenSeen?.state !== state) w.screenSeen = { state, since: now };
      if (now - w.screenSeen.since < SCREEN_SETTLE_MS || now - w.hookAt < SCREEN_SETTLE_MS) continue;
      const next = screenStatus(info.status, state, now - w.outputAt >= SCREEN_SETTLE_MS);
      if (!next) continue;
      console.log(`  🖥️  ${info.name}'s screen corrected its status from ${info.status} to ${next}: no hook said so`);
      if (next === 'needs_input') info.activity = 'Waiting for input';
      setStatus(w, next);
    }
  }

  /** Looks up the model and effort droid says the worker's session runs, which no hook reports. */
  function refreshDroidModel(w: Worker) {
    const { sessionId } = w.info;
    if (w.info.kind !== 'agent' || w.info.ssh || !sessionId) return;
    void ctx.droidSessions.read(sessionId, ctx.cwd(w.info), w.transcript).then((seen) => {
      if (!seen || ctx.workers.get(w.info.id) !== w || w.info.sessionId !== sessionId) return;
      if (seen.model === w.info.activeModel && seen.effort === w.info.activeEffort) return;
      w.info.activeModel = seen.model;
      w.info.activeEffort = seen.effort;
      ctx.emitUpdate(w);
    });
  }

  /** A local preview needs no inference or API key and never replaces an assigned/generated label. */
  function notePrompt(w: Worker, prompt: string) {
    if (w.info.kind !== 'agent' || w.info.task || prompt === CARRY_ON_PROMPT || !prompt.trim() || prompt.trim().startsWith('/')) return;
    w.info.task = fallbackTask(prompt);
  }

  function setStatus(w: Worker, status: WorkerStatus) {
    if (w.info.status === status) return;
    if (w.info.status === 'needs_input') w.leftNeedsInputAt = Date.now();
    w.info.status = status;
    if (status !== 'working') {
      w.stopAt = undefined;
      w.currentTool = undefined;
    }
    if (status !== 'needs_input') {
      w.asking = undefined;
      delete w.info.ask;
    }
    // Done, idle or asleep: it's not acting anything out any more.
    if (status !== 'working' && status !== 'needs_input') {
      w.info.action = undefined;
      w.activeTool.clear();
      w.queued = 0;
      w.sentQueue = [];
    }
    // A finished list stays up for the turn that finished it, not after.
    if ((status === 'done' || status === 'idle') && w.info.todos && todosFinished(w.info.todos)) {
      delete w.info.todos;
      delete w.todoSteps;
    }
    // Nobody is looking at the terminal right now -> raise the flag (the worker jumps).
    if (status === 'done' || status === 'needs_input') {
      w.info.acked = status === 'done' && w.info.open;
      w.info.waitingSince = Date.now();
    } else w.info.acked = true;
    ctx.emitUpdate(w);
    // What a restarted office picks the worker back up as, should its terminal outlive this one.
    if (w.pty?.id) ctx.persist();
    // At rest: it may have made a branch of its own this turn, and opened its PR from there.
    if (status === 'done' || status === 'idle') {
      void ctx.syncBranch(w);
      if (w.outbox.length) ctx.delivery.flushOutbox(w);
    }
  }

  return { write, setupHook, reconcile, refreshDroidModel, notePrompt, setStatus };
}
