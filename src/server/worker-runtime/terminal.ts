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
    const state = engine.call<{ worker: Partial<Worker>; info: Partial<WorkerInfo> }>('live.runtime.adopt', { status: info.status, saved });
    Object.assign(w, { launchPrompt: undefined }, state.worker);
    info.cols = adopted.cols;
    info.rows = adopted.rows;
    const term = newTerm(w);
    term.restore(adopted.snapshot);
    setTitle(w, adopted.title);
    if (info.status === 'offline') info.waitingSince = undefined;
    Object.assign(info, state.info);
    void (follow(w, adopted.pty, term), ctx.emitUpdate(w));
  }
  function newTerm(w: Worker): ServerTerminal {
    engine.call('live.runtime.reset', { id: w.info.id });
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
    const clean = engine.call<string | null>('live.runtime.title', { title, current: w.info.title });
    if (clean) void ((w.info.title = clean), ctx.emitUpdate(w));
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
      if (w.pty !== proc || w.term !== term || ctx.workers.get(info.id) !== w) return;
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
    const { message: msg, toast } = engine.call<{ message: string; toast: string }>('live.runtime.failed', { command: ctx.command(w.info), error: message });
    void ((w.info.status = 'exited'), (w.info.exitCode = -1), w.term?.write(msg));
    const targets = subscriberIds(w.info.id);
    if (targets.length) ctx.events.data(w.info.id, msg, targets);
    void ((w.screenDirty = true), (w.unsaved = true), ctx.events.toast(toast, 'error'), ctx.emitUpdate(w));
  }
  function subscriberIds(id: string): string[] {
    return engine.call('live.subscribers', { id });
  }
  function runtime(id: string): WorkerRuntimeSnapshot | undefined {
    const w = ctx.workers.get(id);
    if (!w) return undefined;
    const rows = w.term ? screenRows(w.term) : undefined;
    const droidQueue = rows ? readDroidQueue(rows) : undefined;
    return engine.call<WorkerRuntimeSnapshot>('live.runtime.snapshot', {
      todoSteps: w.todoSteps,
      currentTool: w.currentTool,
      lastTool: w.completedTool,
      lastHookAt: w.hookAt,
      lastOutputAt: w.outputAt,
      queue: droidQueue,
      queuedNotices: w.outbox.length,
      screenRows: rows?.slice(-20),
    });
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
    const workers = [...ctx.workers.values()].flatMap((w) => (w.term ? [{ id: w.info.id, dirty: w.screenDirty }] : []));
    if (!workers.length) return;
    const due = engine.call<{ id: string; full: boolean }[]>('live.runtime.flush', { now, workers });
    for (const { id, full } of due) {
      const w = ctx.workers.get(id);
      if (!w?.term) continue;
      if (full) w.lastLines = [];
      w.screenDirty = false;
      const frame = snapshotScreen(w.term, w.lastLines);
      if (frame) {
        const lost = ctx.events.screen(id, frame) === true;
        if (frame.full || lost) engine.call('live.runtime.frame', { id, now, full: frame.full, lost });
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
