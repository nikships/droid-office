import { ORCHESTRATOR_ID } from '../../shared/mission-control';
import type { WorkerInfo } from '../../shared/protocol';

import type { Net } from '../net';
import { store } from '../state';
import { ThreadHistory } from '../thread-history';
import { h } from './dom';
import { openFilePreviewModal } from './file-preview';
import type { LiveTool, LiveView } from './thread-live-view';
import type { WorkspacePathRef } from './thread-markdown';
import { onThreadViewPrefs, sharedThreadView, THREAD_VIEW_DEFAULTS, threadViewPrefs, threadViewRowKey, threadViewVars, type ThreadViewPrefs } from './thread-view-prefs';
import { mountThreadComposer } from './worker-thread/composer';
import { openContextPopover } from './worker-thread/context-popover';
import { mountDaemonControls } from './worker-thread/controls';
import { openMcpDrawer } from './worker-thread/mcp-drawer';
import { mountThreadOverlays } from './worker-thread/overlays';
import { mountPromptCard } from './worker-thread/prompt-card';
import { createRowRenderer } from './worker-thread/row-renderer';
import { mountSetupCard } from './worker-thread/setup-card';
import { createThreadSync } from './worker-thread/sync';
import { mountTodoBar } from './worker-thread/todo-bar';
import { mountTranscript } from './worker-thread/transcript';
import { RECONCILE_INTERVAL_MS, type PendingRead, type ThreadContext, type ThreadOptions, type WorkerThread } from './worker-thread/types';

export type { ThreadOptions, WorkerThread };

/**
 * A worker's conversation: a local session's JSONL, or a cloud worker's Factory session, which the
 * office projects into the same entries. It uses the existing worker actions, never a second Droid.
 * A cloud worker has no terminal here: no Raw TTY, slash commands or screen to read its queue from,
 * Stop interrupts its session, and Factory holds a message sent during a turn until the turn is over.
 */
export function mountWorkerThread(net: Net, opts: ThreadOptions): WorkerThread {
  let worker = opts.worker;
  const cloud = !!worker.cloud;
  const readOnly = !!opts.readOnly;
  const sharedLevel = () => (opts.sharedView ? sharedThreadView.get().level : undefined);
  const viewPrefs = (): ThreadViewPrefs => {
    const level = sharedLevel();
    if (!level) return threadViewPrefs();
    return { ...THREAD_VIEW_DEFAULTS, work: level === 'Detailed' ? 'steps' : 'fold' };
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
  /** Why the last thing the owner tried wasn't sent: shown until they change the draft. */
  let told = '';
  let pending: PendingRead | undefined;
  const history = new ThreadHistory();

  const resolveFloorDir = (): string | undefined => {
    if (!opts.floor) return undefined;
    return floorDirs.get(opts.floor) ?? store.floors.find((f) => f.id === opts.floor)?.dir;
  };
  // Watching only, the worker's files aren't readable: their paths stay plain text and their pictures aren't fetched.
  const canOpenFiles = (author: WorkerInfo): boolean => !readOnly && !author.cloud && (Boolean(opts.floor) || author.id === ORCHESTRATOR_ID);
  const onOpenPathFor = (author: WorkerInfo): ((ref: WorkspacePathRef) => void) | undefined =>
    canOpenFiles(author)
      ? (ref) => {
          openFilePreviewModal({ floor: opts.floor ?? '', workerId: author.id, workerName: author.name, ...ref });
        }
      : undefined;

  const ctx: ThreadContext = {
    opts,
    cloud,
    readOnly,
    orFallback,
    history,
    liveTools,
    worker: () => worker,
    connected: () => connected,
    active: () => active,
    disposed: () => disposed,
    received: () => received,
    error: () => error,
    setError: (next) => {
      error = next;
    },
    told: () => told,
    setTold: (next) => {
      told = next;
    },
    pending: () => pending,
    liveView: () => liveView,
    sharedLevel,
    viewPrefs,
    viewRowKey,
    resolveFloorDir,
    canOpenFiles,
    onOpenPathFor,
    introNow: () => (history.entries.length ? undefined : opts.intro?.()),
  };

  let element: HTMLElement;
  const todoBar = mountTodoBar({ worker: () => worker, entries: () => history.entries });
  const daemonControls = mountDaemonControls({ net, ctx });
  const promptCard = mountPromptCard({ net, ctx });
  const setupCard = mountSetupCard({ net, ctx });

  const sync = createThreadSync({
    net,
    ctx,
    rootElement: () => element,
    floorDirs,
    transcript: () => transcript,
    composer: () => composer,
    overlays: () => overlays,
    daemonControls: () => daemonControls,
    promptCard: () => promptCard,
    setupCard: () => setupCard,
    setReceived: (next) => {
      received = next;
    },
    setPending: (next) => {
      pending = next;
    },
    setLiveView: (next) => {
      liveView = next;
    },
    updateControls: () => updateControls(),
  });

  const overlays = mountThreadOverlays({
    net,
    ctx,
    onRetry: () => sync.read(undefined, 0),
    onRewound: () => {
      history.clear(worker.sessionId);
      transcript.clearRendered();
      received = false;
      liveView = undefined;
      liveTools.clear();
      sync.read(undefined, 0);
    },
    updateControls: () => updateControls(),
  });
  let renderRowRef: ReturnType<typeof createRowRenderer>;
  const transcript = mountTranscript({
    ctx,
    rootElement: () => element,
    renderRow: (row, loaded, asking, renderOpts) => renderRowRef(row, loaded, asking, renderOpts),
    read: sync.read,
    onAfterEntries: () => todoBar.paint(),
    onBackToLatest: sync.onBackToLatest,
  });
  renderRowRef = createRowRenderer({
    ctx,
    expandedMessages: transcript.expandedMessages,
    userToggles: transcript.userToggles,
    expandedDiffs: transcript.expandedDiffs,
    onLayoutChange: () => transcript.updateLatest(),
    updateClamps: (within) => transcript.updateClamps(within),
    rewindConversation: (entryId) => overlays.rewindConversation(entryId),
  });
  const composer = mountThreadComposer({
    net,
    ctx,
    daemonControls,
    isPromptShowing: () => promptCard.isShowing(),
    openMcp: (tab = 'mcp') => openMcpDrawer({ net, workerId: worker.id, workerName: worker.name, initialTab: tab, readOnly }),
    openContext: () => openContextPopover({ net, workerId: worker.id, workerName: worker.name, usage: liveView?.context, readOnly }),
    sidePanel: overlays.sidePanel,
    isSideOpen: () => overlays.isSideOpen(),
    closeSide: () => overlays.closeSide(),
    openLimits: () => overlays.openLimits(),
    openCopy: () => overlays.openCopy(),
    onSubmitted: () => {
      transcript.follow();
      sync.read(undefined, 0);
    },
    updateControls: () => updateControls(),
  });
  element = h(
    'section.worker-thread',
    { 'aria-label': `${worker.name} thread` },
    daemonControls.topBar,
    setupCard.element,
    transcript.search.element,
    transcript.scroll,
    transcript.latestAnchor,
    overlays.feedbackBar,
    overlays.limitsBar,
    overlays.blockedNote,
    todoBar.element,
    promptCard.element,
    composer.form,
  );
  const applyViewPrefs = () => {
    for (const [name, value] of Object.entries(threadViewVars(viewPrefs()))) element.style.setProperty(name, value);
  };
  applyViewPrefs();
  element.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      transcript.search.open();
    }
  });
  composer.attachQuote(element);

  const updateControls = () => {
    daemonControls.paint();
    promptCard.paint();
    setupCard.paint();
    overlays.updateControls();
    composer.updateControls();
    transcript.updateControls();
    element.classList.toggle('has-feedback', !!overlays.noticeText());
    todoBar.paint();
    composer.paintQueue();
  };

  const off = net.onMessage(sync.receive);
  const offFactory = store.on('factory', () => {
    composer.paintSlash();
    updateControls();
  });
  document.addEventListener('visibilitychange', sync.onVisibility);
  // Text, font, spacing and width are CSS variables. Fold, tool and thinking choices change how rows are built, and each row's paint key carries them.
  const offViewPrefs = (opts.sharedView ? sharedThreadView.on : onThreadViewPrefs)(() => {
    if (disposed) return;
    if (opts.sharedView) {
      transcript.clearToggles();
    }
    applyViewPrefs();
    if (received) transcript.paintEntries(false);
    transcript.paintLive();
  });

  return {
    element,
    entries: () => history.entries,
    update(next, online) {
      const reconnected = online && !connected;
      const workerChanged = next.id !== worker.id;
      const sessionChanged = next.sessionId !== worker.sessionId || workerChanged;
      const runtimeChanged = next.runtime !== worker.runtime;
      if (sessionChanged) {
        sync.onSessionChanged(worker, next);
        transcript.resetSession();
        transcript.paintEntries(false);
      } else if (runtimeChanged) {
        sync.onRuntimeChanged();
      }
      worker = next;
      if (workerChanged) composer.syncScope();
      connected = online;
      if (!online) {
        sync.onDisconnected();
      }
      sync.syncAttach();
      sync.syncWatch();
      if (received) transcript.paintEntries(false);
      updateControls();
      if (reconnected || sessionChanged) sync.read(undefined, 0);
      else sync.read(undefined, received && sync.hasPushed() ? RECONCILE_INTERVAL_MS : 1000);
    },
    dropZone: (zone, mark) => composer.dropZone(zone, mark),
    activate(on) {
      if (active === on) return;
      if (!on) transcript.onDeactivate();
      active = on;
      pending = undefined;
      sync.syncTimer();
      sync.syncAttach();
      sync.syncWatch();
      if (on) {
        transcript.onActivate();
        sync.read(undefined, 0);
        composer.loadSlash();
      }
      updateControls();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      active = false;
      sync.syncTimer();
      sync.syncAttach();
      sync.syncWatch();
      daemonControls.dispose();
      promptCard.dispose();
      composer.dispose();
      transcript.dispose();
      overlays.dispose();
      document.removeEventListener('visibilitychange', sync.onVisibility);
      off();
      offFactory();
      offViewPrefs();
    },
  };
}
