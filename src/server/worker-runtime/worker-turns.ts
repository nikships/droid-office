import type { WorkerInfo, WorkerStatus } from '../../shared/protocol.js';
import { countCtrlEnterInputs, isCancelInput, isClearQueueInput } from '../../shared/kitty.js';
import { fallbackTask } from '../tasks.js';
import { policy as turns } from './policy.js';
import type { DroidSessionReader } from '../droid-session.js';
import { SCREEN_SETTLE_MS, readDroidScreen, screenStatus, type DroidScreen } from '../droid-screen.js';
import { readLiveScreen } from '../../shared/thread-live.js';
import { screenRows, type Worker } from './state.js';
import type { WorkerDelivery } from './delivery.js';
import { type WorkerHooks, STOP_GRACE_MS } from './hooks.js';
import { setupFailedNote } from './process.js';
import { truncate } from './activity.js';
import type { WorkerEvents } from './contracts.js';
import { CARRY_ON_PROMPT } from './contracts.js';
import { LAUNCH_PROMPT_FALLBACK_MS } from './clock-and-banners.js';
type Transition = {
  acked: boolean;
  rested: boolean;
  waitingSince?: number;
  leftNeedsInputAt?: number;
  clearTool: boolean;
  clearAsk: boolean;
  clearQueue: boolean;
  clearTodos: boolean;
};
const SETUP_OUTPUT_MAX = 3000;
type WorkerTurnsDependencies = {
  readonly cwd: (info: WorkerInfo) => string;
  readonly delivery: WorkerDelivery;
  readonly droidSessions: DroidSessionReader;
  readonly emitUpdate: (w: Worker) => void;
  readonly events: WorkerEvents;
  readonly hooks: WorkerHooks;
  readonly onManualInput?: (info: WorkerInfo) => void;
  readonly onObserve?: () => void;
  readonly persist: (onShutdown?: boolean) => void;
  readonly syncBranch: (w: Worker) => Promise<void>;
  readonly workers: Map<string, Worker>;
};
export function createWorkerTurns(ctx: WorkerTurnsDependencies) {
  function write(id: string, data: string) {
    const w = ctx.workers.get(id);
    if (!w?.pty) return false;
    if (!/^(?:\x1b\[[IO])+$/.test(data)) w.inputEpoch = (w.inputEpoch ?? 0) + 1;
    w.pty.write(data);
    if (w.info.kind === 'agent' && w.info.status === 'working') w.queued += countCtrlEnterInputs(data);
    if (isClearQueueInput(data)) void ((w.queued = 0), (w.sentQueue = []));
    if (isCancelInput(data)) w.cancelAt = Date.now();
    if (data !== '\x1b') ctx.onManualInput?.(w.info);
    const now = Date.now();
    const { typed, ack } = turns.call<{ typed: boolean; ack: boolean }>('input', { status: w.info.status, acked: w.info.acked, lastInputAt: w.info.lastInputAt, now });
    if (typed) w.info.lastInputAt = now;
    if (ack) w.info.acked = true;
    if (typed || ack) ctx.emitUpdate(w);
    return true;
  }
  function setupHook(w: Worker, report: Record<string, unknown>): boolean {
    const { info } = w;
    if (!w.settingUp) return false;
    if (report.phase === 'start') {
      const commands = Array.isArray(report.commands) ? report.commands.filter((c): c is string => typeof c === 'string') : [];
      if (commands.length && info.kind === 'agent' && info.status === 'starting') info.activity = truncate(`Setting up its worktree: ${commands.join(' · ')}`, 80);
    } else if (report.phase === 'done') {
      void ((w.settingUp = false), (w.setupDoneAt = Date.now()));
      if (info.activity?.startsWith('Setting up its worktree')) info.activity = undefined;
      const failed = (Array.isArray(report.failed) ? report.failed : []).filter((f): f is { command: string; code: number; label?: string; output?: string } => !!f && typeof f.command === 'string');
      if (failed.length) {
        const what = failed.map((f) => `${f.label ? `${f.label}: ` : ''}\`${f.command}\` (exit ${f.code})`).join(', ');
        const output = failed
          .map((f) => (typeof f.output === 'string' ? f.output.slice(-SETUP_OUTPUT_MAX) : ''))
          .filter(Boolean)
          .join('\n\n');
        if (w.launchPrompt) void ((w.launchPrompt.text = `${setupFailedNote(what, output)}\n\n${w.launchPrompt.text}`), ctx.persist());
        ctx.events.toast(`🌿 ${info.name}'s worktree setup failed: ${what}.${w.launchPrompt ? ` ${info.name}'s first message says so, with the error.` : ''}`, 'warn', info.id);
      }
    } else return false;
    return ctx.emitUpdate(w), true;
  }
  function droidScreen(w: Worker): DroidScreen | undefined {
    const term = w.term;
    if (!term) return undefined;
    if (w.screenParse && w.screenParse.term === term && w.screenParse.seq === w.termSeq) return w.screenParse.state;
    const state = readDroidScreen(screenRows(term));
    return (w.screenParse = { term, seq: w.termSeq, state }), state;
  }
  function reconcile(now = Date.now()) {
    for (const w of ctx.workers.values()) {
      const { info } = w;
      // An idle screen cannot confirm that Droid opened the selected conversation.
      if (w.launchPrompt && !w.settingUp && !w.hiredSession && w.pty && w.term && now - w.launchPrompt.at >= LAUNCH_PROMPT_FALLBACK_MS && droidScreen(w) === 'idle') ctx.delivery.sendLaunchPrompt(w);
      if (info.kind !== 'agent' || !w.pty || !w.term || w.bootBlocked || !info.sessionId || info.status === 'starting') {
        w.screenSeen = undefined;
        continue;
      }
      if (w.stopAt !== undefined && now - w.stopAt >= STOP_GRACE_MS) ctx.hooks.settleStop(w, w.stopAt, now);
      const rows = screenRows(w.term);
      const shownModel = readLiveScreen(rows).model;
      if (shownModel !== w.screenModel) {
        w.screenModel = shownModel;
        refreshDroidModel(w);
      }
      const state = droidScreen(w);
      if (state === 'busy' && w.backgroundAt !== undefined) void (ctx.hooks.endBackground(w, 'screen'), (w.stopAt = undefined));
      if (!state) {
        w.screenSeen = undefined;
        continue;
      }
      if (w.screenSeen?.state !== state) w.screenSeen = { state, since: now };
      if (now - w.screenSeen.since < SCREEN_SETTLE_MS || now - w.hookAt < SCREEN_SETTLE_MS) continue;
      const next = screenStatus(info.status, state, now - w.outputAt >= SCREEN_SETTLE_MS);
      if (!next || (next === 'done' && ctx.hooks.awaitingBackground(w, now))) continue;
      console.log(`  🖥️  ${info.name}'s screen corrected its status from ${info.status} to ${next}: no hook said so`);
      if (next === 'needs_input') info.activity = 'Waiting for input';
      setStatus(w, next);
    }
    ctx.onObserve?.();
  }
  function refreshDroidModel(w: Worker) {
    const { sessionId } = w.info;
    if (w.info.kind !== 'agent' || w.info.ssh || !sessionId) return;
    void ctx.droidSessions.read(sessionId, ctx.cwd(w.info), w.transcript).then((seen) => {
      if (!seen || ctx.workers.get(w.info.id) !== w || w.info.sessionId !== sessionId) return;
      if (seen.model === w.info.activeModel && seen.effort === w.info.activeEffort) return;
      void ((w.info.activeModel = seen.model), (w.info.activeEffort = seen.effort), ctx.emitUpdate(w));
    });
  }
  function notePrompt(w: Worker, prompt: string) {
    if (w.info.kind !== 'agent' || w.info.task || prompt === CARRY_ON_PROMPT || !prompt.trim() || prompt.trim().startsWith('/') || prompt.trim().toLowerCase() === 'continue') return;
    w.info.task = fallbackTask(prompt);
  }
  function setStatus(w: Worker, status: WorkerStatus) {
    const effect = turns.call<Transition | null>('transition', { status: w.info.status, next: status, todos: w.info.todos, open: w.info.open, now: Date.now() });
    if (!effect) return;
    w.info.status = status;
    w.info.acked = effect.acked;
    if (effect.waitingSince !== undefined) w.info.waitingSince = effect.waitingSince;
    if (effect.leftNeedsInputAt !== undefined) w.leftNeedsInputAt = effect.leftNeedsInputAt;
    if (effect.clearTool) void ((w.stopAt = undefined), (w.backgroundAt = undefined), (w.currentTool = undefined));
    if (effect.clearAsk) void ((w.asking = undefined), delete w.info.ask);
    if (effect.clearQueue) void ((w.info.action = undefined), w.activeTool.clear(), (w.queued = 0), (w.sentQueue = []));
    if (effect.clearTodos) void (delete w.info.todos, delete w.todoSteps);
    ctx.emitUpdate(w);
    if (w.pty?.id) ctx.persist();
    if (effect.rested) {
      void ctx.syncBranch(w);
      if (w.outbox.length) ctx.delivery.flushOutbox(w);
    }
  }
  return { write, setupHook, reconcile, refreshDroidModel, notePrompt, setStatus };
}
