import { ORCHESTRATOR_ID } from '../../../shared/mission-control';
import type { ServerMsg, WorkerInfo } from '../../../shared/protocol';
import type { Net } from '../../net';
import { threadSnapshotError, threadStarting } from '../../thread-startup';
import { liveFrom, type LiveView } from '../thread-live-view';
import { refreshMessageTimes } from '../thread-message-actions';
import type { ComposerController } from './composer';
import type { OverlaysController } from './overlays';
import type { TranscriptController } from './transcript';
import { RECONCILE_INTERVAL_MS, STARTUP_RETRY_MS, type PendingRead, type ThreadContext } from './types';
export type SyncDeps = {
  net: Net;
  ctx: ThreadContext;
  rootElement: () => HTMLElement;
  floorDirs: Map<string, string>;
  transcript: () => TranscriptController;
  composer: () => ComposerController;
  overlays: () => OverlaysController;
  setReceived: (next: boolean) => void;
  setPending: (next: PendingRead | undefined) => void;
  setLiveView: (next: LiveView | undefined) => void;
  updateControls: () => void;
};
export type SyncController = {
  read: (before?: number, minIntervalMs?: number) => void;
  receive: (msg: ServerMsg) => void;
  syncWatch: () => void;
  syncAttach: () => void;
  syncTimer: () => void;
  onVisibility: () => void;
  onSessionChanged: (prev: WorkerInfo, next: WorkerInfo) => void;
  onDisconnected: () => void;
  onBackToLatest: () => void;
  hasPushed: () => boolean;
};
/** The office offers a message again until it hears that a draft holds it, which a lost connection can delay. */
const returned = new Set<string>();
export function createThreadSync(deps: SyncDeps): SyncController {
  const { net, ctx, floorDirs } = deps;
  let watchedWorkerId = '';
  let attachedWorkerId = '';
  let hasPushed = false;
  let startupReadUntil = threadStarting(ctx.worker()) ? Infinity : 0;
  let lastReadAt = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let lastTimeRefreshAt = 0;
  const read = (before?: number, minIntervalMs = 1000, skipHave = false) => {
    const worker = ctx.worker();
    if (!ctx.active() || !ctx.connected() || ctx.disposed() || document.hidden || ctx.pending()) return;
    if (threadStarting(worker) && !worker.sessionId) return;
    if (!worker.sessionId && ctx.opts.intro?.()) return;
    if (before === undefined && ctx.history.historical) return;
    if (before === undefined && minIntervalMs > 0 && Date.now() - lastReadAt < minIntervalMs) return;
    const request = `thread-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const have = !skipHave && before === undefined && !ctx.history.historical && ctx.history.sessionId === worker.sessionId ? ctx.history.rev : undefined;
    if (net.send({ t: 'thread.read', workerId: worker.id, request, ...(before !== undefined ? { before } : {}), ...(have ? { have } : {}) })) {
      lastReadAt = Date.now();
      if (startupReadUntil === Infinity) startupReadUntil = lastReadAt + 8000;
      deps.setPending({ request, before, at: lastReadAt });
    }
    deps.updateControls();
  };
  const syncWatch = () => {
    if (!ctx.connected()) {
      void ((watchedWorkerId = ''), (hasPushed = false));
      return;
    }
    const worker = ctx.worker();
    const wantWatch = ctx.active() && !ctx.disposed() && !document.hidden && (Boolean(worker.sessionId) || !ctx.opts.intro?.());
    if (!wantWatch) {
      if (watchedWorkerId) void (net.send({ t: 'thread.watch', workerId: watchedWorkerId, on: false }), (watchedWorkerId = ''));
      return;
    }
    if (watchedWorkerId && watchedWorkerId !== worker.id) void (net.send({ t: 'thread.watch', workerId: watchedWorkerId, on: false }), (watchedWorkerId = ''));
    const have = !ctx.history.historical && ctx.history.sessionId === worker.sessionId ? ctx.history.rev : undefined;
    if (watchedWorkerId !== worker.id && net.send({ t: 'thread.watch', workerId: worker.id, on: true, ...(have ? { have } : {}) })) watchedWorkerId = worker.id;
  };
  const syncAttach = () => {
    const next = ctx.active() && !ctx.disposed() && !document.hidden ? ctx.worker().id : '';
    if (next === attachedWorkerId) return;
    if (attachedWorkerId) net.workerView(attachedWorkerId, ctx, null);
    if (next) net.workerView(next, ctx, false);
    attachedWorkerId = next;
  };
  const receive = (msg: ServerMsg) => {
    if (ctx.disposed()) return;
    if (msg.t === 'welcome' || msg.t === 'floors') {
      floorDirs.clear();
      for (const f of msg.floors) floorDirs.set(f.id, f.dir);
    }
    const worker = ctx.worker();
    const transcript = deps.transcript();
    const composer = deps.composer();
    const overlays = deps.overlays();
    const nextLive = 'child' in msg && msg.child ? undefined : liveFrom(msg, worker.id, worker.sessionId, ctx.liveView());
    if (nextLive) {
      void (deps.setLiveView(nextLive), ctx.liveTools.clear());
      for (const tool of nextLive.tools) if (tool.id) ctx.liveTools.set(tool.id, tool);
    }
    if (nextLive) void (transcript.paintLive(), composer.paintSettings(), overlays.paintSide());
    if (msg.t === 'thread.live') return;
    if (msg.t === 'worker.returned') {
      if (msg.workerId !== worker.id || !ctx.active() || ctx.readOnly) return;
      composer.afterSend(() => {
        if (ctx.disposed() || !ctx.active() || !ctx.connected() || watchedWorkerId !== worker.id) return;
        for (const id of composer.giveBack(msg.messages.filter((message) => !returned.has(message.id)))) returned.add(id);
        const ids = msg.messages.flatMap(({ id }) => (returned.has(id) ? [id] : []));
        if (ids.length) net.send({ t: 'worker.returned.taken', workerId: worker.id, ids });
      });
      return;
    }
    if (msg.t === 'worker.rewound' && msg.workerId === worker.id) {
      if (msg.ok) {
        void (ctx.history.clear(worker.sessionId), deps.setReceived(false), deps.setLiveView(undefined), ctx.liveTools.clear(), transcript.resetSession());
        if (msg.text) composer.setDraft(msg.text);
        if (msg.note) ctx.setTold(msg.note);
        read(undefined, 0);
      } else void (ctx.setTold(msg.error ?? 'Failed to rewind conversation'), deps.updateControls());
      return;
    }
    if ((msg.t === 'thread.snapshot' || msg.t === 'thread.delta') && msg.child) return;
    if (msg.t === 'floor.enter' || msg.t === 'welcome') {
      if (msg.t === 'welcome' || watchedWorkerId !== ORCHESTRATOR_ID) void ((watchedWorkerId = ''), (hasPushed = false));
      void (syncAttach(), syncWatch());
      return;
    }
    if ((msg.t !== 'thread.snapshot' && msg.t !== 'thread.delta') || !ctx.active() || msg.workerId !== worker.id) return;
    const pending = ctx.pending();
    const isPush = msg.push === true && msg.before === undefined && !ctx.history.historical;
    const isReply = Boolean(pending && msg.request === pending.request);
    if (!isPush && !isReply) return;
    const msgError = msg.t === 'thread.snapshot' ? msg.error : (msg.error ?? undefined);
    if (!msgError && worker.sessionId && msg.sessionId !== worker.sessionId) {
      if (isReply) void (deps.setPending(undefined), deps.updateControls());
      return;
    }
    const older = Boolean(isReply && pending?.before !== undefined);
    if (isReply || (isPush && pending && pending.before === undefined)) deps.setPending(undefined);
    if (isPush) void ((hasPushed = true), (lastReadAt = Date.now()));
    ctx.setError(threadSnapshotError(worker, msgError, !ctx.received() && Date.now() < startupReadUntil));
    if (!msgError) {
      if (msg.t === 'thread.snapshot' && msg.unchanged) {
        if (!ctx.history.apply(msg)) {
          read(undefined, 0, true);
          return;
        }
        void (deps.setReceived(true), transcript.paintEntries(), deps.updateControls());
        return;
      }
      if (msg.t === 'thread.snapshot') ctx.history.apply(msg);
      else if (!ctx.history.applyDelta(msg).ok) {
        read(undefined, 0, true);
        return;
      }
      if (ctx.history.unsupported) ctx.setError(`This office sent a Thread this page can’t read. Reload the page${ctx.orFallback}.`);
      void (ctx.opts.onEntries?.(), deps.setReceived(true), transcript.paintEntries(older));
    }
    deps.updateControls();
  };
  const syncTimer = () => {
    const want = ctx.active() && !ctx.disposed() && !document.hidden;
    if (want && !timer)
      timer = setInterval(() => {
        if (!ctx.active() || !ctx.connected() || document.hidden) return;
        const now = Date.now();
        void (deps.composer().paintQueue(), deps.transcript().paintLive());
        if (now - lastTimeRefreshAt >= 15_000) void ((lastTimeRefreshAt = now), refreshMessageTimes(deps.rootElement()));
        const pending = ctx.pending();
        if (pending && now - pending.at > (ctx.cloud ? 20_000 : 8000)) {
          deps.setPending(undefined);
          ctx.setError(
            ctx.cloud
              ? 'The office did not return this conversation. Retry, or open it in Factory.'
              : ctx.opts.noTerminal
                ? 'The office did not return this conversation. Retry.'
                : 'The office did not return this conversation. Retry, or use Raw TTY on an older office.',
          );
          deps.updateControls();
        }
        if (!ctx.error()) read(undefined, ctx.received() ? RECONCILE_INTERVAL_MS : STARTUP_RETRY_MS);
      }, 1000);
    else if (!want && timer) void (clearInterval(timer), (timer = undefined));
  };
  const onVisibility = () => {
    void (syncTimer(), syncAttach(), syncWatch());
    if (!document.hidden && ctx.active()) void (deps.transcript().returned(), (lastTimeRefreshAt = Date.now()), refreshMessageTimes(deps.rootElement()), read(undefined, 0));
  };
  return {
    read,
    receive,
    syncWatch,
    syncAttach,
    syncTimer,
    onVisibility,
    onSessionChanged: (prev, next) => {
      if (prev.id === next.id && prev.createdAt !== next.createdAt) {
        if (attachedWorkerId) net.workerView(attachedWorkerId, ctx, null);
        void ((attachedWorkerId = ''), (watchedWorkerId = ''));
      }
      void ((startupReadUntil = threadStarting(prev) || threadStarting(next) ? Infinity : 0), ctx.history.clear(next.sessionId), deps.setReceived(false), (hasPushed = false), deps.setPending(undefined), (lastReadAt = 0));
      void (ctx.setError(''), deps.setLiveView(undefined), ctx.liveTools.clear());
    },
    onDisconnected: () => void ((watchedWorkerId = ''), (hasPushed = false), deps.setPending(undefined), deps.setLiveView(undefined), ctx.liveTools.clear(), ctx.setError('')),
    onBackToLatest: () => void (ctx.history.clear(ctx.worker().sessionId), (lastReadAt = 0), read(undefined, 0)),
    hasPushed: () => hasPushed,
  };
}
