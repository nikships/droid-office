import { ORCHESTRATOR_ID } from '../../shared/mission-control';
import type { WorkerInfo } from '../../shared/protocol';
import { isBusy } from '../../shared/status';
import type { Net } from '../net';
import { store } from '../state';
import { activeTeammates } from '../team-thread';
import { guestTokenOn } from '../token';
import { CARD_WAIT_MS, QuestionWait } from '../question-wait';
import { ThreadHistory } from '../thread-history';
import { TurnRunning } from '../turn-running';
import { h } from './dom';
import { openFilePreviewModal } from './file-preview';
import { isShown } from './retained';
import type { LiveTool, LiveView } from './thread-live-view';
import type { WorkspacePathRef } from './thread-markdown';
import { onThreadViewPrefs, sharedThreadView, THREAD_VIEW_DEFAULTS, threadViewPrefs, threadViewRowKey, threadViewVars, type ThreadViewPrefs } from './thread-view-prefs';
import { mountThreadComposer } from './worker-thread/composer';
import { mountThreadOverlays } from './worker-thread/overlays';
import { createThreadSync } from './worker-thread/sync';
import { mountTodoBar } from './worker-thread/todo-bar';
import { mountTranscript } from './worker-thread/transcript';
import { RECONCILE_INTERVAL_MS, type PendingRead, type ThreadContext, type ThreadOptions, type WorkerThread } from './worker-thread/types';
export type { ThreadOptions, WorkerThread };
export function mountWorkerThread(net: Net, opts: ThreadOptions): WorkerThread {
  let worker = opts.worker;
  const cloud = !!worker.cloud;
  const readOnly = !!opts.readOnly;
  const sharedLevel = () => (opts.sharedView ? sharedThreadView.get().level : undefined);
  const viewPrefs = (): ThreadViewPrefs => {
    const level = sharedLevel();
    return !level ? threadViewPrefs() : { ...THREAD_VIEW_DEFAULTS, work: level === 'Detailed' ? 'steps' : 'fold' };
  };
  const viewRowKey = () => sharedLevel() ?? threadViewRowKey(viewPrefs());
  const fallback = cloud ? 'open it in Factory' : opts.noTerminal ? '' : 'open Raw TTY';
  const orFallback = fallback ? `, or ${fallback}` : '';
  let connected = false;
  let active = false;
  let disposed = false;
  let received = false;
  let liveView: LiveView | undefined;
  const liveTools = new Map<string, LiveTool>();
  const floorDirs = new Map<string, string>();
  let error = '';
  let told = '';
  let pending: PendingRead | undefined;
  const history = new ThreadHistory();
  const turn = new TurnRunning(isBusy(worker.status));
  const question = new QuestionWait();
  let cardTimer: ReturnType<typeof setTimeout> | undefined;
  const resolveFloorDir = (): string | undefined => (!opts.floor ? undefined : (floorDirs.get(opts.floor) ?? store.floors.find((f) => f.id === opts.floor)?.dir));
  // A cloud worker's reply shows its pictures and videos, but the office can't open its other files.
  const canShowMedia = (author: WorkerInfo): boolean => !readOnly && (Boolean(author.cloud) || Boolean(opts.floor) || author.id === ORCHESTRATOR_ID);
  const canOpenFiles = (author: WorkerInfo): boolean => canShowMedia(author) && !author.cloud;
  const onOpenPathFor = (author: WorkerInfo): ((ref: WorkspacePathRef) => void) | undefined =>
    canOpenFiles(author) ? (ref) => void openFilePreviewModal({ floor: opts.floor ?? '', workerId: author.id, workerName: author.name, ...ref }) : undefined;
  const ctx: ThreadContext = {
    opts,
    cloud,
    readOnly,
    orFallback,
    history,
    liveTools,
    activeTeam: [],
    worker: () => worker,
    running: () => turn.running,
    expectTurn: () => turn.expect(Date.now()),
    answering: () => question.step(worker.status === 'needs_input', isShown(opts.question), Date.now()),
    connected: () => connected,
    active: () => active,
    disposed: () => disposed,
    received: () => received,
    error: () => error,
    setError: (next) => void (error = next),
    told: () => told,
    setTold: (next) => void (told = next),
    pending: () => pending,
    liveView: () => liveView,
    sharedLevel,
    viewPrefs,
    viewRowKey,
    resolveFloorDir,
    canShowMedia,
    canOpenFiles,
    onOpenPathFor,
    introNow: () => (history.entries.length ? undefined : opts.intro?.()),
  };
  let element: HTMLElement;
  const todoBar = mountTodoBar({ worker: () => worker, entries: () => history.entries, starting: () => !!liveView?.prompt });
  const sync = createThreadSync({
    net,
    ctx,
    rootElement: () => element,
    floorDirs,
    transcript: () => transcript,
    composer: () => composer,
    overlays: () => overlays,
    setReceived: (next) => void (received = next),
    setPending: (next) => void (pending = next),
    setLiveView: (next) => void (liveView = next),
    updateControls: () => updateControls(),
  });
  const overlays = mountThreadOverlays({ ctx, onRetry: () => sync.read(undefined, 0), updateControls: () => updateControls() });
  const transcript = mountTranscript({
    ctx,
    rootElement: () => element,
    read: sync.read,
    rewindConversation: (entryId) => overlays.rewindConversation(entryId),
    onAfterEntries: () => todoBar.paint(),
    onTurn: (signs) => {
      const was = turn.running;
      if (signs.coming) todoBar.paint();
      if (turn.step(signs, Date.now()) !== was) updateControls();
    },
    onBackToLatest: sync.onBackToLatest,
  });
  const composer = mountThreadComposer({
    ctx,
    sidePanel: overlays.sidePanel,
    isSideOpen: () => overlays.isSideOpen(),
    closeSide: () => overlays.closeSide(),
    openLimits: () => overlays.openLimits(),
    openCopy: () => overlays.openCopy(),
    onSubmitted: () => void (transcript.follow(), sync.read(undefined, 0)),
    updateControls: () => updateControls(),
  });
  element = h(
    'section.worker-thread',
    { 'aria-label': `${worker.name} thread` },
    transcript.search.element,
    transcript.scroll,
    transcript.latestAnchor,
    overlays.feedbackBar,
    overlays.limitsBar,
    overlays.blockedNote,
    todoBar.element,
    composer.form,
  );
  const applyViewPrefs = () => {
    for (const [name, value] of Object.entries(threadViewVars(viewPrefs()))) element.style.setProperty(name, value);
  };
  void (applyViewPrefs(),
  element.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') void (event.preventDefault(), transcript.search.open());
  }));
  composer.attachQuote(element);
  const updateControls = () => {
    if (!ctx.answering() && question.coming) cardTimer ??= setTimeout(() => void ((cardTimer = undefined), disposed || updateControls()), CARD_WAIT_MS);
    else void (clearTimeout(cardTimer), (cardTimer = undefined));
    void (overlays.updateControls(), composer.updateControls(), transcript.updateControls(), element.classList.toggle('has-feedback', !!overlays.noticeText()), todoBar.paint(), composer.paintQueue());
    composer.paintSettings();
  };
  const off = net.onMessage(sync.receive);
  const refreshTeam = () => {
    const remote = opts.floor === net.projectFloor ? net.projectFloor : undefined;
    const inScope = worker.id === ORCHESTRATOR_ID || opts.floor === store.floor || remote;
    const owner = !opts.sharedView && !guestTokenOn();
    const rows = active && connected && !disposed && inScope && !cloud && opts.team ? activeTeammates(worker.id, store, owner, remote) : [];
    if (
      rows.length === ctx.activeTeam.length &&
      rows.every(({ id, name, activity }, i) => {
        const current = ctx.activeTeam[i];
        return id === current.id && name === current.name && activity === current.activity;
      })
    )
      return;
    ctx.activeTeam = rows;
    transcript.paintLive();
  };
  const offWorkers = store.on('workers', refreshTeam);
  const offBuilding = store.on('building', () => {
    if (worker.id === ORCHESTRATOR_ID || net.projectFloor) refreshTeam();
  });
  const offFactory = store.on('factory', () => void (composer.paintSlash(), updateControls()));
  document.addEventListener('visibilitychange', sync.onVisibility);
  const offViewPrefs = (opts.sharedView ? sharedThreadView.on : onThreadViewPrefs)(() => {
    if (disposed) return;
    if (opts.sharedView) transcript.clearToggles();
    applyViewPrefs();
    transcript.paintEntries();
  });
  return {
    element,
    entries: () => history.entries,
    update(next, online) {
      const reconnected = online && !connected;
      const workerChanged = next.id !== worker.id;
      const fresh = workerChanged || next.createdAt !== worker.createdAt;
      const sessionChanged = next.sessionId !== worker.sessionId || fresh;
      if (sessionChanged) void (sync.onSessionChanged(worker, next), transcript.resetSession(fresh));
      worker = next;
      if (fresh) turn.reset(isBusy(next.status));
      if (workerChanged) composer.syncScope();
      connected = online;
      if (!online) sync.onDisconnected();
      if (reconnected || sessionChanged || !online) refreshTeam();
      void (sync.syncAttach(), sync.syncWatch());
      transcript.paintFirst();
      updateControls();
      if (reconnected || sessionChanged) sync.read(undefined, 0);
      else sync.read(undefined, received && sync.hasPushed() ? RECONCILE_INTERVAL_MS : 1000);
    },
    dropZone: (zone, mark) => composer.dropZone(zone, mark),
    activate(on) {
      if (active === on) return;
      if (!on) transcript.onDeactivate();
      void ((active = on), (pending = undefined), sync.syncTimer(), sync.syncAttach(), sync.syncWatch());
      refreshTeam();
      if (on) void (transcript.onActivate(), sync.read(undefined, 0), composer.loadSlash());
      if (on) transcript.paintFirst();
      updateControls();
    },
    cardChanged: () => void (updateControls(), transcript.paintLive()),
    dispose() {
      if (disposed) return;
      clearTimeout(cardTimer);
      void ((disposed = true), (active = false), sync.syncTimer(), sync.syncAttach(), sync.syncWatch(), composer.dispose(), transcript.dispose());
      void (document.removeEventListener('visibilitychange', sync.onVisibility), off(), offFactory(), offViewPrefs(), offWorkers(), offBuilding());
    },
  };
}
