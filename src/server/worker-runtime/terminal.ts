import { Engine } from '../rust-engine.js';
import type { WorkerAsk, WorkerInfo, WorkerStatus } from '../../shared/protocol.js';
import type { TerminalSnapshot } from '../../shared/terminal-snapshot.js';
import { readDroidQueue } from '../../shared/droid-queue.js';
import type { WorkerRuntimeSnapshot } from '../worker-status.js';
import { SCROLLBACK, type Adopted, type Pty } from '../ptys.js';
import { type ScrollbackStore, terminalTail } from '../history.js';
import { ServerTerminal, setTerminalResponder } from '../screen.js';
import { snapshotScreen, type ScreenFrame } from '../screen-frame.js';
import { readScreenMenu } from '../../shared/asks.js';
import { midTurn, screenRows, type Worker } from './state.js';

import { emptyComposer, MEMORY_REMINDER, watchReplies, type MemoryChecks } from './memory.js';
import { readDroidScreen } from '../droid-screen.js';
import { readSideChat } from '../../shared/thread-live.js';
import type { WorkerEvents } from './contracts.js';
import { offlineBanner, BOOT_BLOCKED, BOOT_BLOCKED_MS } from './clock-and-banners.js';
const KEYFRAME_MS = 8000;
type TerminalDependencies = {
  readonly memoryChecks: () => MemoryChecks | undefined;
  readonly steer: (id: string, text: string) => string | undefined;
  readonly closing: () => boolean;
  readonly command: (info: WorkerInfo) => string;
  readonly emitUpdate: (w: Worker) => void;
  readonly events: WorkerEvents;
  readonly persist: (onShutdown?: boolean) => void;
  readonly resume: (id: string, prompt?: string | undefined, images?: readonly string[] | undefined) => string | undefined;
  readonly scrollback: ScrollbackStore;
  readonly setStatus: (w: Worker, status: WorkerStatus) => void;

  readonly syncBranch: (w: Worker) => Promise<void>;

  readonly workers: Map<string, Worker>;
};
export function createTerminal(ctx: TerminalDependencies) {
  const engine = new Engine('terminal');
  function subscribe(w: Worker, client: string, watch: boolean, stream: boolean) {
    const { shared, open, ack } = engine.call<{ shared: boolean; open: boolean; ack: boolean }>(stream ? 'live.attach' : 'live.open', { id: w.info.id, client, watch, status: w.info.status });
    if ((open && !w.info.open) || (ack && !w.info.acked)) {
      w.info.open = open;
      if (ack) w.info.acked = true;
      ctx.emitUpdate(w);
    }
    return shared;
  }
  function open(id: string, client: string, watch = true): boolean {
    const w = ctx.workers.get(id);
    if (!w) return false;
    subscribe(w, client, watch, false);
    return true;
  }
  function attach(id: string, client: string, watch = true): TerminalSnapshot | undefined {
    const w = ctx.workers.get(id);
    if (!w) return undefined;
    const shared = subscribe(w, client, watch, true);
    return w.snapshot ? { ...w.snapshot(), shared } : { format: 'text', data: offlineBanner(w.info), cols: w.info.cols, rows: w.info.rows, shared };
  }
  function detach(id: string | undefined, client: string) {
    const changes = engine.call<{ id: string; open: boolean }[]>('live.detach', { id, client });
    for (const change of changes) {
      const w = ctx.workers.get(change.id);
      if (w && w.info.open !== change.open) {
        w.info.open = change.open;
        ctx.emitUpdate(w);
      }
    }
  }
  function detachAll(client: string) {
    detach(undefined, client);
  }
  function remove(id: string) {
    engine.call('live.remove', { id });
  }
  function resize(id: string, cols: number, rows: number) {
    const w = ctx.workers.get(id);
    if (!w?.term) return;
    const cur = w.requestedSize ?? w.info;
    const size = engine.call<{ cols: number; rows: number } | null>('live.resize', { cols, rows, current: { cols: cur.cols, rows: cur.rows }, attached: !!w.pty, preparing: !!w.sshPreparing || !!w.provisioning });
    if (!size) return;
    ({ cols, rows } = size);
    if (!w.pty) {
      commitSize(w, w.term, cols, rows);
      return;
    }
    w.requestedSize = { cols, rows };
    try {
      w.pty.resize(cols, rows);
      if (!w.pty.onResize) void ((w.requestedSize = undefined), commitSize(w, w.term, cols, rows));
    } catch {
      // pty may have exited between checks
    }
  }
  function commitSize(w: Worker, term: ServerTerminal, cols: number, rows: number) {
    const { info } = w;
    void ((info.cols = cols), (info.rows = rows), term.resize(cols, rows), (w.screenDirty = true), (w.lastLines = []));
    const subs = subscriberIds(info.id);
    if (subs.length) ctx.events.resize?.(info.id, cols, rows, subs);
    ctx.emitUpdate(w);
  }
  function adopt(w: Worker, adopted: Adopted, saved: NonNullable<Worker['saved']>) {
    const { info } = w;
    void ((w.interrupted = false), (w.launchPrompt = saved.launchPrompt), (w.outbox = saved.outbox ?? []), (info.cols = adopted.cols), (info.rows = adopted.rows));
    const term = newTerm(w);
    void (term.restore(adopted.snapshot), setTitle(w, adopted.title));
    if (info.status === 'offline') {
      void ((info.status = saved.status), (info.acked = saved.acked), (info.waitingSince = saved.waitingSince));
      if (saved.status === 'needs_input' && saved.ask) info.ask = saved.ask;
      if (saved.limitPause) {
        info.limitPause = saved.limitPause;
        if (saved.limitPauseHitAt !== undefined) w.limitPauseHitAt = saved.limitPauseHitAt;
        if (saved.limitPauseRestoreEffort !== undefined) w.limitPauseRestoreEffort = saved.limitPauseRestoreEffort;
      }
    }
    void (follow(w, adopted.pty, term), ctx.emitUpdate(w));
  }
  function newTerm(w: Worker): ServerTerminal {
    const term = new ServerTerminal({
      cols: w.info.cols,
      rows: w.info.rows,
      scrollback: SCROLLBACK,
      onTitleChange: (title) => setTitle(w, title),
      onWriteParsed: () => void (w.termSeq++, (w.screenDirty = true)),
      onResize: () => void w.termSeq++,
    });
    return w.term?.dispose(), (w.term = term), (w.snapshot = () => term.checkpoint()), w.termSeq++, (w.screenParse = undefined), (w.lastLines = []), (w.screenDirty = true), (w.needsKeyframe = false), (w.requestedSize = undefined), term;
  }
  function setTitle(w: Worker, title: string) {
    const clean = title.replace(/^[^\p{L}\p{N}]+/u, '').trim();
    if (clean && clean !== w.info.title && !/^droid$/i.test(clean)) void ((w.info.title = clean), ctx.emitUpdate(w));
  }
  function follow(w: Worker, proc: Pty, term: ServerTerminal) {
    const { info } = w;
    w.pty = proc;
    const current = () => !ctx.closing() && w.pty === proc && w.term === term && ctx.workers.get(info.id) === w;
    const checks = ctx.memoryChecks();
    let steeredAt: number | undefined;
    const epoch = () => w.inputEpoch ?? 0;
    const steer = () => {
      const rows = screenRows(term);
      if (
        !engine.call<boolean>('live.steer', {
          rewind: !!w.rewind,
          boot: !!w.bootBlocked,
          inFlight: !!w.inFlight.size,
          queued: !!w.queued,
          asking: !!w.asking,
          status: info.status,
          steeredAt,
          epoch: epoch(),
          empty: emptyComposer(rows),
          side: !!readSideChat(rows),
          screen: readDroidScreen(rows),
          queue: readDroidQueue(rows),
        })
      )
        return;
      // A reminder can elicit another blocked reply even while a tool is running.
      if (!ctx.steer(info.id, MEMORY_REMINDER)) steeredAt = epoch();
    };
    const replies = info.kind === 'agent' && !info.ssh && checks ? watchReplies(term, checks, current, () => info.status !== 'starting' && !w.settingUp, steer, epoch) : undefined;
    if (!proc.id)
      setTerminalResponder(term, (reply) => {
        if (w.pty === proc) proc.write(reply);
      });
    proc.onResize?.((cols, rows) => {
      if (w.pty !== proc || w.term !== term) return;
      if (w.requestedSize && w.requestedSize.cols === cols && w.requestedSize.rows === rows) w.requestedSize = undefined;
      commitSize(w, term, cols, rows);
      replies?.resize();
    });
    proc.onData((data) => {
      void (term.write(data), (w.outputAt = Date.now()), (w.screenDirty = true), (w.unsaved = true));
      replies?.write(data);
      const targets = subscriberIds(info.id);
      if (targets.length) ctx.events.data(info.id, data, targets);
    });
    proc.onExit(({ exitCode, error, lost }) => {
      replies?.dispose();
      if (w.pty !== proc || ctx.workers.get(info.id) !== w) return;
      w.pty = undefined;
      const exit = engine.call<{ action: 'failed' } | { action: 'resume'; interrupt: boolean } | { action: 'exit'; message: string }>('live.exit', {
        error,
        lost,
        closing: ctx.closing(),
        midTurn: midTurn(w),
        name: info.name,
        kind: info.kind,
        session: !!info.sessionId,
        code: exitCode,
      });
      if (exit.action === 'failed') return startFailed(w, error!);
      if (exit.action === 'resume') {
        if (exit.interrupt) w.interrupted = true;
        ctx.resume(info.id);
        return;
      }
      info.exitCode = exitCode;
      info.status = 'exited';
      const msg = exit.message;
      term.write(msg);
      const targets = subscriberIds(info.id);
      if (targets.length) ctx.events.data(info.id, msg, targets);
      void ((w.screenDirty = true), (w.unsaved = true), ctx.emitUpdate(w), ctx.persist(), void ctx.syncBranch(w));
    });
    const check = () => {
      if (info.status !== 'starting' || w.pty !== proc) return;
      const boot = engine.call<{ wait?: number; blocked?: boolean }>('live.boot', { setup: !!w.settingUp, doneAt: w.setupDoneAt, limit: BOOT_BLOCKED_MS, now: Date.now(), kind: info.kind });
      if (boot.wait) return void setTimeout(check, boot.wait).unref();
      if (boot.blocked) void ((w.bootBlocked = true), (info.activity = BOOT_BLOCKED), ctx.setStatus(w, 'needs_input'), bootAsk(w));
      else ctx.setStatus(w, 'idle');
    };
    setTimeout(check, BOOT_BLOCKED_MS).unref();
  }
  function bootAsk(w: Worker) {
    if (!w.bootBlocked || w.info.status !== 'needs_input') return;
    const next = engine.call<{ ask: WorkerAsk | null; activity: string } | null>('live.bootAsk', { menu: screenMenu(w.info.id), previous: w.info.ask, blocked: BOOT_BLOCKED });
    if (!next) return;
    if (next.ask) w.info.ask = next.ask;
    else delete w.info.ask;
    w.info.activity = next.activity;
    ctx.emitUpdate(w);
  }
  function startFailed(w: Worker, message: string) {
    const what = ctx.command(w.info);
    const msg = `\r\n\x1b[31mFailed to start ${what}: ${message}\x1b[0m\r\n`;
    void ((w.info.status = 'exited'), (w.info.exitCode = -1), w.term?.write(msg));
    const targets = subscriberIds(w.info.id);
    if (targets.length) ctx.events.data(w.info.id, msg, targets);
    void ((w.screenDirty = true), (w.unsaved = true), ctx.events.toast(`Could not start ${what}: ${message}`, 'error'), ctx.emitUpdate(w));
  }
  function subscriberIds(id: string): string[] {
    return engine.call('live.subscribers', { id });
  }
  function runtime(id: string): WorkerRuntimeSnapshot | undefined {
    const w = ctx.workers.get(id);
    if (!w) return undefined;
    const rows = w.term ? screenRows(w.term) : undefined;
    const droidQueue = rows ? readDroidQueue(rows) : undefined;
    const queuedMessages = droidQueue?.length ? droidQueue.map((item) => `${item.text}${item.cut ? '…' : ''}${item.more > 0 ? ` (+${item.more} line${item.more === 1 ? '' : 's'})` : ''}`) : undefined;
    return {
      ...(w.todoSteps?.length ? { todoSteps: w.todoSteps.map((s) => ({ ...s })) } : {}),
      ...(w.currentTool ? { currentTool: { ...w.currentTool } } : {}),
      ...(w.completedTool ? { lastTool: { ...w.completedTool } } : {}),
      ...(w.hookAt > 0 ? { lastHookAt: w.hookAt } : {}),
      ...(w.outputAt > 0 ? { lastOutputAt: w.outputAt } : {}),
      ...(queuedMessages ? { queuedMessages } : {}),
      ...(w.outbox.length > 0 ? { queuedNotices: w.outbox.length } : {}),
      ...(rows ? { screenRows: rows.slice(-20) } : {}),
    };
  }
  function screenLines(id: string): string[] | undefined {
    const term = ctx.workers.get(id)?.term;
    const frame = term && snapshotScreen(term, []);
    return frame ? Array.from({ length: frame.rows }, (_, row) => (frame.lines[row] ?? []).map((r) => r[0]).join('')) : undefined;
  }
  function screenMenu(id: string) {
    const term = ctx.workers.get(id)?.term;
    const frame = term && snapshotScreen(term, []);
    return frame ? readScreenMenu(Array.from({ length: frame.rows }, (_, row) => frame.lines[row] ?? [])) : undefined;
  }
  function fullScreen(id: string): ScreenFrame | undefined {
    const term = ctx.workers.get(id)?.term;
    return (term && snapshotScreen(term, [])) || undefined;
  }
  function fullScreens() {
    const out: { workerId: string; frame: ScreenFrame }[] = [];
    for (const w of ctx.workers.values()) {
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
      if (w.needsKeyframe && now - w.keyframeAt > KEYFRAME_MS) void ((w.keyframeAt = now), (w.needsKeyframe = false), (w.lastLines = []), (w.screenDirty = true));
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
    void ((w.unsaved = false), ctx.scrollback.save(w.info.id, terminalTail(w.term, SCROLLBACK)));
  }
  return { remove, subscriberIds, open, attach, detach, detachAll, resize, adopt, newTerm, follow, startFailed, runtime, screenLines, screenMenu, fullScreen, fullScreens, flushScreens, saveScrollback };
}
