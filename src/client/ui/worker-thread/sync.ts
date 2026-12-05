import { ORCHESTRATOR_ID } from '../../../shared/mission-control';
import type { ServerMsg, WorkerInfo } from '../../../shared/protocol';
import type { Net } from '../../net';
import { threadSnapshotError, threadStarting } from '../../thread-startup';
import { liveFrom, type LiveView } from '../thread-live-view';
import { refreshMessageTimes } from '../thread-message-actions';
import { refreshLiveOutput } from '../thread-tool-activity';
import type { ComposerController } from './composer';
import type { OverlaysController } from './overlays';
import type { TeamRollupController } from './team-rollup';
import type { TranscriptController } from './transcript';
import { RECONCILE_INTERVAL_MS, STARTUP_RETRY_MS, type PendingRead, type ThreadContext } from './types';

export interface SyncDeps {
  net: Net;
  ctx: ThreadContext;
  rootElement: () => HTMLElement;
  floorDirs: Map<string, string>;
  transcript: () => TranscriptController;
  composer: () => ComposerController;
  overlays: () => OverlaysController;
  teamRollup: () => TeamRollupController;
  setReceived: (next: boolean) => void;
  setPending: (next: PendingRead | undefined) => void;
  setLiveView: (next: LiveView | undefined) => void;
  paintProgress: () => void;
  updateControls: () => void;
}

export interface SyncController {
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
}

/** Handles thread.read, thread.watch, worker.attach, server message routing, and periodic reconciliation. */
export function createThreadSync(deps: SyncDeps): SyncController {
  const { net, ctx, floorDirs } = deps;
  let watchedWorkerId = '';
  let attachedWorkerId = '';
  let hasPushed = false;
  let sawLatest = false;
  // Start the grace clock on the first read, not during potentially long worktree setup.
  let startupReadUntil = threadStarting(ctx.worker()) ? Infinity : 0;
  let lastReadAt = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let lastTimeRefreshAt = 0;

  const read = (before?: number, minIntervalMs = 1000) => {
    const worker = ctx.worker();
    if (!ctx.active() || !ctx.connected() || ctx.disposed() || document.hidden || ctx.pending()) return;
    if (threadStarting(worker) && !worker.sessionId) return;
    if (!worker.sessionId && ctx.opts.intro?.()) return;
    if (before === undefined && ctx.history.historical) return;
    if (before === undefined && minIntervalMs > 0 && Date.now() - lastReadAt < minIntervalMs) return;
    const request = `thread-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    if (net.send({ t: 'thread.read', workerId: worker.id, request, ...(before !== undefined ? { before } : {}) })) {
      lastReadAt = Date.now();
      if (startupReadUntil === Infinity) startupReadUntil = lastReadAt + 8000;
      deps.setPending({ request, before, at: lastReadAt });
    }
    deps.updateControls();
  };

  const syncWatch = () => {
    if (!ctx.connected()) {
      watchedWorkerId = '';
      hasPushed = false;
      sawLatest = false;
      return;
    }
    const worker = ctx.worker();
    const wantWatch = ctx.active() && !ctx.disposed() && !document.hidden && (Boolean(worker.sessionId) || !ctx.opts.intro?.());
    if (!wantWatch) {
      sawLatest = false;
      if (watchedWorkerId) {
        net.send({ t: 'thread.watch', workerId: watchedWorkerId, on: false });
        watchedWorkerId = '';
      }
      return;
    }
    if (watchedWorkerId && watchedWorkerId !== worker.id) {
      net.send({ t: 'thread.watch', workerId: watchedWorkerId, on: false });
      watchedWorkerId = '';
    }
    if (watchedWorkerId !== worker.id && net.send({ t: 'thread.watch', workerId: worker.id, on: true })) {
      watchedWorkerId = worker.id;
    }
  };

  const syncAttach = () => {
    if (!ctx.connected() && !net.up) {
      attachedWorkerId = '';
      return;
    }
    const worker = ctx.worker();
    const wantAttach = ctx.active() && !ctx.disposed() && !document.hidden;
    if (!wantAttach) {
      if (attachedWorkerId) {
        net.send({ t: 'worker.detach', workerId: attachedWorkerId });
        attachedWorkerId = '';
      }
      return;
    }
    if (attachedWorkerId && attachedWorkerId !== worker.id) {
      net.send({ t: 'worker.detach', workerId: attachedWorkerId });
      attachedWorkerId = '';
    }
    if (attachedWorkerId !== worker.id && net.send({ t: 'worker.attach', workerId: worker.id, stream: false })) {
      attachedWorkerId = worker.id;
    }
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
    const teamRollup = deps.teamRollup();

    const nextLive = liveFrom(msg, worker.id, worker.sessionId, ctx.liveView());
    if (nextLive) {
      const stick = transcript.isSticking();
      deps.setLiveView(nextLive);
      ctx.liveTools.clear();
      for (const tool of nextLive.tools) if (tool.id) ctx.liveTools.set(tool.id, tool);
      refreshLiveOutput(deps.rootElement(), (id) => ctx.liveTools.get(id));
      transcript.paintLive();
      composer.paintSettings();
      overlays.paintSide();
      deps.paintProgress();
      if (stick) transcript.followSmooth();
      return;
    }
    if (msg.t === 'worker.rewound' && msg.workerId === worker.id) {
      if (msg.ok) {
        ctx.history.clear(worker.sessionId);
        transcript.clearRendered();
        deps.setReceived(false);
        deps.setLiveView(undefined);
        ctx.liveTools.clear();
        if (msg.text) composer.setDraft(msg.text);
        if (msg.note) ctx.setTold(msg.note);
        read(undefined, 0);
      } else {
        ctx.setTold(msg.error ?? 'Failed to rewind conversation');
        deps.updateControls();
      }
      return;
    }
    if (msg.t === 'thread.snapshot' && msg.child) return;
    if (msg.t === 'floor.enter' || msg.t === 'welcome') {
      if (msg.t === 'welcome' || watchedWorkerId !== ORCHESTRATOR_ID) {
        watchedWorkerId = '';
        hasPushed = false;
      }
      if (msg.t === 'welcome' || attachedWorkerId !== ORCHESTRATOR_ID) attachedWorkerId = '';
      teamRollup.clear();
      syncAttach();
      syncWatch();
      teamRollup.paint();
      return;
    }
    if (msg.t === 'thread.snapshot' && msg.workerId !== worker.id) {
      teamRollup.sync();
      if (teamRollup.receive(msg, Date.now())) teamRollup.paint();
      return;
    }
    if (msg.t !== 'thread.snapshot' || !ctx.active() || msg.workerId !== worker.id) return;
    const pending = ctx.pending();
    const isPush = msg.push === true && msg.before === undefined && !ctx.history.historical;
    const isReply = Boolean(pending && msg.request === pending.request);
    if (!isPush && !isReply) return;

    if (!msg.error && worker.sessionId && msg.sessionId !== worker.sessionId) {
      if (isReply) {
        deps.setPending(undefined);
        deps.updateControls();
      }
      return;
    }

    const older = Boolean(isReply && pending?.before !== undefined);
    if (isReply || (isPush && pending && pending.before === undefined)) {
      deps.setPending(undefined);
    }
    if (isPush) {
      hasPushed = true;
      lastReadAt = Date.now();
    }

    ctx.setError(threadSnapshotError(worker, msg.error, !ctx.received() && Date.now() < startupReadUntil));
    if (!msg.error) {
      // An overlap with the last visible page distinguishes a new reply from a load, rewind or gap.
      const tail = sawLatest && !older && ctx.history.sessionId === msg.sessionId ? ctx.history.entries.at(-1) : undefined;
      const revealAfter = tail && msg.entries.some((e) => e.seq === tail.seq && e.id === tail.id) ? tail.seq : Infinity;
      ctx.history.apply(msg);
      if (!older) sawLatest = !document.hidden;
      if (ctx.history.unsupported) ctx.setError(`This office sent a Thread this page can’t read. Reload the page${ctx.orFallback}.`);
      ctx.opts.onEntries?.();
      deps.setReceived(true);
      transcript.paintEntries(older, revealAfter);
    }
    deps.updateControls();
  };

  const syncTimer = () => {
    const want = ctx.active() && !ctx.disposed() && !document.hidden;
    if (want && !timer) {
      timer = setInterval(() => {
        if (!ctx.active() || !ctx.connected() || document.hidden) return;
        const now = Date.now();
        deps.teamRollup().read();
        deps.composer().paintQueue();
        deps.transcript().paintLive();
        if (now - lastTimeRefreshAt >= 15_000) {
          lastTimeRefreshAt = now;
          refreshMessageTimes(deps.rootElement());
        }
        // A cloud worker's conversation is a read of its Factory session, which can take a while.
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
    } else if (!want && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };

  const onVisibility = () => {
    syncTimer();
    syncAttach();
    syncWatch();
    deps.paintProgress();
    deps.teamRollup().read();
    if (!document.hidden && ctx.active()) {
      lastTimeRefreshAt = Date.now();
      refreshMessageTimes(deps.rootElement());
      read(undefined, 0);
    }
  };

  return {
    read,
    receive,
    syncWatch,
    syncAttach,
    syncTimer,
    onVisibility,
    onSessionChanged: (prev, next) => {
      startupReadUntil = threadStarting(prev) || threadStarting(next) ? Infinity : 0;
      ctx.history.clear(next.sessionId);
      deps.setReceived(false);
      hasPushed = false;
      deps.setPending(undefined);
      lastReadAt = 0;
      ctx.setError('');
      deps.setLiveView(undefined);
      ctx.liveTools.clear();
    },
    onDisconnected: () => {
      watchedWorkerId = '';
      attachedWorkerId = '';
      hasPushed = false;
      deps.setPending(undefined);
      ctx.setError('');
    },
    onBackToLatest: () => {
      ctx.history.clear(ctx.worker().sessionId);
      lastReadAt = 0;
      read(undefined, 0);
    },
    hasPushed: () => hasPushed,
  };
}
