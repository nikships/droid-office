import type { WorkerInfo } from '../../shared/protocol';
import type { Project } from '../../shared/projects';
import { isAsleep } from '../../shared/status';
import { workersByTeam } from '../../shared/team';
import type { Pane, PaneHost } from '../dashboard-pane';
import {
  assign,
  closeSlot,
  boardPaneAllowed,
  emptyWorkspace,
  fillPanes,
  focusedWorker,
  openInSplit,
  paneOf,
  prune,
  restoreWorkspace,
  serializeWorkspace,
  setLayout,
  SLOT_COUNT,
  swap,
  syncWorkspace,
  toggleMax,
  WHITEBOARD_PANE_ID,
  workerView,
  type LayoutMode,
  type Workspace,
} from '../dashboard-workspace';
import { missionWorker } from '../mission';
import { store } from '../state';
import { toast } from '../ui/dom';
import type { DashboardConnection } from './connection';
import { read, remember } from './storage';
export function createWorkspace(connection: DashboardConnection, paint: () => void, usable: (id: string, floor: string) => boolean, showWorkspace: () => void, onLeavePresented?: (card: string) => void) {
  const { live, status } = connection;
  const WS_KEY = 'droid-office.companion-workspace';
  let ws: Workspace = emptyWorkspace();
  let wsFloor = '';
  const panes: (Pane | undefined)[] = [];
  const parked: (Pane | undefined)[] = [];
  let takeFocus = true;
  const names = new Map<string, string>();
  const onFloor = new Map<string, number>();
  const onProject = new Map<string, number>();
  let suspended: { floor: string; ws: Workspace } | undefined;
  let project: Project | undefined;
  function listed() {
    if (!project) return [...store.workers.values()];
    const ids = new Set([project.leadId, ...project.members.map((m) => m.workerId)]);
    return store.workersOn(project.floorId).filter((w) => ids.has(w.id));
  }
  const ordered = () => workersByTeam(listed());
  // Keep each project conversation until the worker leaves or the project changes.
  // Panes borrowed from the original floor survive either case.
  function parkThreads(shown: readonly (string | null)[], leaving = false) {
    if (!suspended) return;
    const keep = new Set(suspended.ws.slots);
    if (!leaving) for (const w of listed()) keep.add(w.id);
    for (const [i, pane] of parked.entries()) {
      if (pane?.workerId() && !keep.has(pane.workerId())) {
        pane.dispose();
        parked[i] = undefined;
      }
    }
    for (const [i, pane] of panes.entries()) {
      const id = pane?.workerId();
      if (pane && id && keep.has(id) && !shown.includes(id)) {
        pane.suspend();
        parked.push(pane);
        panes[i] = undefined;
      }
    }
  }
  function selectProject(next?: Project, returnToArtifact = false, hideFloor = false) {
    const reset = next?.id !== project?.id;
    if (project && reset) parkThreads([], true);
    if (!project && (next || hideFloor)) {
      for (const pane of panes.splice(0)) {
        pane?.suspend();
        parked.push(pane);
      }
    }
    if (next && !project) suspended = { floor: wsFloor, ws };
    connection.net.projectFloor = next?.floorId !== status.floor ? next?.floorId : undefined;
    project = next;
    if (next && (reset || returnToArtifact)) {
      onProject.clear();
      ws = emptyWorkspace('single');
      ws.auto = false;
    }
    if (reset) for (const pane of panes.splice(0)) pane?.dispose();
    if (reset && !next) {
      if (suspended?.floor === status.floor) ws = suspended.ws;
      else loadWorkspace(status.floor);
      suspended = undefined;
    }
    if (!next && !hideFloor) panes.push(...parked.splice(0));
  }
  const staff = () => ordered().map((w) => w.id);
  function loadWorkspace(f: string) {
    if (project) {
      wsFloor = f;
      return;
    }
    void (disposePanes(), (wsFloor = f), (ws = restoreWorkspace(read(`${WS_KEY}:${f}`), ordered(), onFloor, keepSlot)), saveWorkspace());
  }
  function saveWorkspace() {
    if (wsFloor && !project) remember(`${WS_KEY}:${wsFloor}`, serializeWorkspace(ws));
  }
  function changed() {
    void (saveWorkspace(), paint());
  }
  function disposePanes() {
    for (const p of parked.splice(0)) p?.dispose();
    for (const p of panes) p?.dispose();
    panes.length = 0;
  }
  function viewOf(id: string) {
    if (project) return workerView(ws, id, 'thread');
    const w = store.workers.get(id);
    return !(id in ws.views) && w?.kind === 'agent' && isAsleep(w.status) ? 'thread' : workerView(ws, id);
  }
  function checkPresentedHidden(fn: () => void) {
    const before = paneOf(ws, WHITEBOARD_PANE_ID);
    const pane = before >= 0 ? panes[before] : undefined;
    const card = pane?.boardPresented() ? pane.boardCard() : null;
    fn();
    if (card && paneOf(ws, WHITEBOARD_PANE_ID) < 0) onLeavePresented?.(card);
  }
  function changeLayout(mode: LayoutMode) {
    void (checkPresentedHidden(() => void (setLayout(ws, mode), fillPanes(ws, staff()))), changed());
  }
  function toggleMaxPane(i: number) {
    void (toggleMax(ws, i), changed());
  }
  function workerOf(id: string): WorkerInfo | undefined {
    if (project) return listed().find((w) => w.id === id);
    return store.workers.get(id) ?? missionWorker(store.missionControl, id) ?? (id === connection.abilities.worker ? pinnedLast : undefined);
  }
  let pinnedLast: WorkerInfo | undefined;
  function workerAbsent() {
    return !!connection.abilities.worker && status.authorized && status.fresh && !floorClosed() && !store.workers.has(connection.abilities.worker);
  }
  function floorClosed() {
    return !!connection.abilities.floors?.length && status.authorized && status.fresh && (!status.floor || !connection.abilities.floors.includes(status.floor));
  }
  function pinWorkspace(id: string) {
    const w = store.workers.get(id);
    if (w) pinnedLast = w;
    void ((ws.layout = 'single'), (ws.auto = false), (ws.slots[0] = id), (ws.focused = 0), (ws.maximized = null));
  }
  const inMission = (id: string) => !store.workers.has(id) && !!missionWorker(store.missionControl, id);
  const keepSlot = (id: string) => inMission(id) || (id === WHITEBOARD_PANE_ID && boardPaneAllowed(connection.abilities));
  function openBesideHere(id: string) {
    if (!workerOf(id)) return;
    void (openInSplit(ws, id), fillPanes(ws, staff()), changed(), panes[ws.focused]?.focusContent());
  }
  function openBoardPane() {
    if (!live() || !store.currentFloor() || !boardPaneAllowed(connection.abilities)) return;
    void (showWorkspace(), panes[paneOf(ws, WHITEBOARD_PANE_ID)]?.showBoardGrid(), openInSplit(ws, WHITEBOARD_PANE_ID), fillPanes(ws, staff()), changed(), panes[ws.focused]?.focusContent());
  }
  let previewFrame = 0;
  let previewAt = 0;
  function schedulePreviews(changedId?: string) {
    if (document.hidden || previewFrame || !panes.some((p) => p?.mode() === 'info' && (!changedId || p.workerId() === changedId))) return;
    const wait = Math.max(0, 250 - (performance.now() - previewAt));
    previewFrame = window.setTimeout(() => {
      void ((previewFrame = 0), (previewAt = performance.now()));
      for (const p of panes) p?.paintPreview();
    }, wait);
  }
  function sync() {
    const { abilities } = connection;
    const { floor, fresh } = status;
    if (project) {
      const team = listed();
      if (ws.auto) syncWorkspace(ws, team, onProject);
      else prune(ws, (id) => team.some((w) => w.id === id));
      return;
    }
    if (abilities.worker) pinWorkspace(abilities.worker);
    else if (fresh && wsFloor === floor) {
      const { gone, filled } = syncWorkspace(ws, ordered(), onFloor, keepSlot);
      for (const id of gone) if (names.has(id)) toast(`${names.get(id)} has left the floor.`, 'info');
      if (gone.length || filled) saveWorkspace();
    }
    for (const w of store.workers.values()) names.set(w.id, w.name);
  }
  function cancelPreviews() {
    if (previewFrame) void (clearTimeout(previewFrame), (previewFrame = 0));
  }
  const paneControls: Pick<PaneHost, 'setView' | 'focus' | 'close' | 'toggleMax' | 'assign' | 'swap'> = {
    setView(id, view) {
      void ((ws.views[id] = view), changed());
    },
    focus(i) {
      if (ws.focused === i) return;
      void ((ws.focused = i), changed());
    },
    close(i) {
      if (connection.abilities.worker) return;
      const pane = panes[i];
      if (pane?.workerId() === WHITEBOARD_PANE_ID && pane.boardPresented()) {
        const card = pane.boardCard();
        if (card) onLeavePresented?.(card);
      }
      void (closeSlot(ws, i), changed(), panes[ws.focused]?.focusContent());
    },
    toggleMax: (i) => toggleMaxPane(i),
    assign(i, id) {
      if (!usable(id, project?.floorId ?? status.floor)) return;
      const pane = panes[i];
      if (pane?.workerId() === WHITEBOARD_PANE_ID && id !== WHITEBOARD_PANE_ID && pane.boardPresented()) {
        const card = pane.boardCard();
        if (card) onLeavePresented?.(card);
      }
      void (assign(ws, i, id), changed());
      if (ws.maximized === null || ws.maximized === i) panes[i]?.focusContent();
    },
    swap(from, to) {
      if (!Number.isInteger(from) || from < 0 || from >= SLOT_COUNT[ws.layout]) return;
      void (swap(ws, from, to), changed());
    },
  };
  return {
    listed,
    ordered,
    selectProject,
    parkThreads,
    resumePane(id: string) {
      const index = parked.findIndex((pane) => pane?.workerId() === id);
      if (index >= 0) return parked.splice(index, 1)[0];
    },
    get workerFloor() {
      return project?.floorId ?? status.floor;
    },
    get ws() {
      return ws;
    },
    get floor() {
      return wsFloor;
    },
    get pinnedLast() {
      return pinnedLast;
    },
    get takeFocus() {
      return takeFocus;
    },
    set takeFocus(value: boolean) {
      takeFocus = value;
    },
    panes,
    loadWorkspace,
    saveWorkspace,
    changed,
    disposePanes,
    viewOf,
    changeLayout,
    toggleMaxPane,
    workerOf,
    workerAbsent,
    floorClosed,
    inMission,
    keepSlot,
    applyPresentLayout(next: Workspace) {
      void ((ws.layout = next.layout), (ws.slots = next.slots), (ws.col = next.col), (ws.row = next.row), (takeFocus = false), changed(), (takeFocus = true));
    },
    openBesideHere,
    openBoardPane,
    schedulePreviews,
    cancelPreviews,
    sync,
    paneControls,
    focusedWorker: () => focusedWorker(ws) ?? undefined,
    scopeChanged() {
      disposePanes();
      suspended = undefined;
      wsFloor = '';
    },
  };
}
export type DashboardWorkspace = ReturnType<typeof createWorkspace>;
