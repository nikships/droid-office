import type {
  BundledSkillsState,
  FloorInfo,
  FloorRoster,
  FloorView,
  GhIssue,
  GhPull,
  GhState,
  LeaveOnMergeState,
  FreshMainState,
  ShellIntegrationState,
  MachineState,
  ProjectInfo,
  ProjectsDirState,
  PromptsState,
  RepoChoice,
  Run,
  ServerMsg,
  SubagentsState,
  TelemetryState,
  WorkerInfo,
  ClientMsg,
} from '../shared/protocol';
import { SUBAGENT_DEFAULTS } from '../shared/protocol';
import { WORKER_LABEL_DEFAULTS, type WorkerLabelState } from '../shared/worker-labels';
import { forgeWords, type ForgeWords } from '../shared/floors';
import type { JiraBoardState, JiraFloorState } from '../shared/jira';
import { emptyFactoryState, type FactoryState } from '../shared/factory';
import { emptyBenchmarksState, type BenchmarksState } from '../shared/benchmarks';
import { emptyGeminiState, type GeminiConnectionState } from '../shared/gemini-decisions';
import { emptySetupState, type SetupState } from '../shared/setup';
import { emptySubscriptionsState, type SubscriptionsState } from '../shared/subscriptions';
import { teamOf } from '../shared/team';
import { DEFAULT_LIMIT_AUTO_CONTINUE, type LimitAutoContinueState } from '../shared/limit-auto-continue';
import { missionAgent, type MissionControlState } from '../shared/mission-control';
import type { WorktreeSetupState } from '../shared/worktree-setup';
import { NO_PIPELINES, type PipelinesState } from '../shared/pipelines';
import { WhiteboardSync } from './whiteboard-sync';
type Topic =
  | 'workers'
  | 'building'
  | 'issues'
  | 'pulls'
  | 'project'
  | 'screens'
  | 'pipelines'
  | 'machine'
  | 'floors'
  | 'floor'
  | 'projectsDir'
  | 'repos'
  | 'leaveOnMerge'
  | 'freshMain'
  | 'limitAutoContinue'
  | 'shellIntegration'
  | 'telemetry'
  | 'subagents'
  | 'bundledSkills'
  | 'hiddenModels'
  | 'workerLabels'
  | 'prompts'
  | 'jira'
  | 'jiraBoard'
  | 'factory'
  | 'gemini'
  | 'benchmarks'
  | 'setup'
  | 'subscriptions'
  | 'worktreeSetup'
  | 'whiteboard'
  | 'missionControl';
export type ScreenState = { cols: number; rows: number; lines: Run[][]; version: number };
export const SETTINGS_KEY = 'droid-office.settings';
export function rememberDeskModels(): boolean {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null')?.rememberDeskModels !== false;
  } catch {
    return true;
  }
}
export function setRememberDeskModels(on: boolean) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ rememberDeskModels: on }));
  } catch {
    // storage blocked
  }
}
export function workerForPull(workers: Iterable<WorkerInfo>, pr: { number: number; headRefName: string }): WorkerInfo | undefined {
  for (const w of workers) if (w.pr?.number === pr.number || (w.worktree && w.worktree.branch === pr.headRefName)) return w;
  return undefined;
}
let whiteboardSend: (msg: ClientMsg) => boolean = () => false;
export const connectWhiteboard = (send: (msg: ClientMsg) => boolean) => void (whiteboardSend = send);
const EMPTY_RUNS: Run[] = [];
export class Store {
  localOwner = false;
  workers = new Map<string, WorkerInfo>();
  screens = new Map<string, ScreenState>();
  project: ProjectInfo | null = null;
  floors: FloorInfo[] = [];
  building = new Map<string, FloorRoster>();
  floor: string | null = null;
  projectsDir: ProjectsDirState = { dir: '', custom: false };
  repos: { list: RepoChoice[]; error?: string; loading: boolean; at: number } = { list: [], loading: false, at: 0 };
  issues: GhState<GhIssue> = { items: [], fetchedAt: 0, loading: true };
  pulls: GhState<GhPull> = { items: [], fetchedAt: 0, loading: true };
  pipelines: PipelinesState = NO_PIPELINES;
  jira: JiraFloorState = {};
  jiraBoard: JiraBoardState | null = null;
  machine: MachineState = { cpu: 0, cores: 0, memUsed: 0, memTotal: 0, history: [], workers: 0 };
  leaveOnMerge: LeaveOnMergeState = { on: false };
  freshMain: FreshMainState = { on: true };
  limitAutoContinue: LimitAutoContinueState = { ...DEFAULT_LIMIT_AUTO_CONTINUE };
  shellIntegration: ShellIntegrationState = { on: true };
  telemetry?: TelemetryState;
  subagents: SubagentsState = { ...SUBAGENT_DEFAULTS };
  bundledSkills: BundledSkillsState = { on: true, disabled: [], skills: [] };
  hiddenModels: string[] = [];
  hideNativeModels = false;
  workerLabels: WorkerLabelState = { settings: { ...WORKER_LABEL_DEFAULTS }, running: 0, queued: 0 };
  workerAnswerMultiSelect = false;
  readonly whiteboard = new WhiteboardSync((msg) => whiteboardSend(msg));
  prompts: PromptsState = { custom: {} };
  factory: FactoryState = emptyFactoryState();
  gemini: GeminiConnectionState = emptyGeminiState();
  benchmarks: BenchmarksState = emptyBenchmarksState();
  setup: SetupState = emptySetupState();
  subscriptions: SubscriptionsState = emptySubscriptionsState();
  worktreeSetup: WorktreeSetupState | null = null;
  missionControl: MissionControlState | undefined;
  private subs = new Map<Topic, Set<(workerId?: string) => void>>();
  on(topic: Topic, fn: (workerId?: string) => void) {
    let set = this.subs.get(topic);
    if (!set) this.subs.set(topic, (set = new Set()));
    return set.add(fn), () => set!.delete(fn);
  }
  emit(topic: Topic, workerId?: string) {
    this.subs.get(topic)?.forEach((fn) => fn(workerId));
  }
  currentFloor(): FloorInfo | undefined {
    return this.floors.find((f) => f.id === this.floor);
  }
  worker(id: string): WorkerInfo | undefined {
    return this.workers.get(id) ?? missionAgent(this.missionControl, id)?.worker;
  }
  workerAtDesk(deskId: string): WorkerInfo | undefined {
    for (const w of this.workers.values()) if (w.deskId === deskId) return w;
    return undefined;
  }
  teamOf(leadId: string): WorkerInfo[] {
    return teamOf(this.workers.values(), leadId);
  }
  private enter(v: FloorView) {
    void ((this.floor = v.floor), (this.project = v.project), (this.workers = new Map(v.workers.map((w) => [w.id, w]))));
    if (v.floor) this.building.set(v.floor, { floor: v.floor, workers: [...v.workers], pulls: [...v.pulls.items] });
    void (this.screens.clear(), (this.issues = v.issues), (this.pulls = v.pulls), (this.pipelines = v.pipelines ?? NO_PIPELINES), (this.jira = v.jira ?? {}), (this.jiraBoard = v.jiraBoard ?? null));
    this.worktreeSetup = null;
    for (const t of ['floor', 'project', 'workers', 'issues', 'pulls', 'pipelines', 'jira', 'jiraBoard', 'worktreeSetup'] as Topic[]) this.emit(t);
  }
  constructor() {
    this.whiteboard.subscribe((floor) => {
      if (floor === this.floor) this.emit('whiteboard');
    });
  }
  apply(msg: ServerMsg) {
    this.whiteboard.handle(msg);
    switch (msg.t) {
      case 'welcome':
        this.localOwner = msg.localOwner;
        this.floors = msg.floors;
        this.projectsDir = msg.projectsDir ?? { dir: '', custom: false };
        this.machine = msg.machine ?? { cpu: 0, cores: 0, memUsed: 0, memTotal: 0, history: [], workers: 0 };
        this.leaveOnMerge = msg.leaveOnMerge ?? { on: false };
        this.freshMain = msg.freshMain ?? { on: true };
        this.limitAutoContinue = msg.limitAutoContinue ?? { ...DEFAULT_LIMIT_AUTO_CONTINUE };
        this.shellIntegration = msg.shellIntegration ?? { on: true };
        this.subagents = msg.subagents ?? { ...SUBAGENT_DEFAULTS };
        this.bundledSkills = msg.bundledSkills ?? { on: true, disabled: [], skills: [] };
        this.hiddenModels = msg.hiddenModels ?? [];
        this.hideNativeModels = msg.hideNativeModels === true;
        this.workerLabels = msg.workerLabels ?? { settings: { ...WORKER_LABEL_DEFAULTS }, running: 0, queued: 0 };
        this.emit('workerLabels');
        this.workerAnswerMultiSelect = msg.workerAnswerMultiSelect === true;
        this.emit('hiddenModels');
        this.prompts = msg.prompts ?? { custom: {} };
        this.factory = msg.factory ?? emptyFactoryState();
        this.gemini = msg.gemini ?? emptyGeminiState();
        this.benchmarks = msg.benchmarks ?? emptyBenchmarksState();
        this.setup = msg.setup ?? emptySetupState();
        this.subscriptions = msg.subscriptions ?? emptySubscriptionsState();
        this.missionControl = msg.missionControl;
        this.building = new Map((msg.building ?? []).map((r) => [r.floor, { floor: r.floor, workers: [...r.workers], pulls: [...r.pulls] }]));
        this.enter(msg);
        for (const t of [
          'machine',
          'floors',
          'building',
          'projectsDir',
          'leaveOnMerge',
          'freshMain',
          'limitAutoContinue',
          'shellIntegration',
          'subagents',
          'bundledSkills',
          'prompts',
          'factory',
          'gemini',
          'benchmarks',
          'setup',
          'subscriptions',
          'missionControl',
        ] as Topic[])
          this.emit(t);
        break;
      case 'floor.enter':
        this.enter(msg);
        this.emit('building');
        break;
      case 'floors':
        this.floors = msg.floors;
        for (const id of this.building.keys()) if (!msg.floors.some((f) => f.id === id)) this.building.delete(id);
        for (const f of msg.floors) if (!this.building.has(f.id)) this.building.set(f.id, { floor: f.id, workers: [], pulls: [] });
        if (this.project) {
          const floor = this.currentFloor();
          if (floor) this.project.branch = floor.branch;
        }
        this.emit('floors');
        this.emit('building');
        break;
      case 'building.worker': {
        let r = this.building.get(msg.floor);
        if (!r) this.building.set(msg.floor, (r = { floor: msg.floor, workers: [], pulls: [] }));
        const idx = r.workers.findIndex((w) => w.id === msg.worker.id);
        if (idx >= 0) r.workers[idx] = msg.worker;
        else r.workers.push(msg.worker);
        this.emit('building');
        break;
      }
      case 'building.remove': {
        const r = this.building.get(msg.floor);
        if (r) r.workers = r.workers.filter((w) => w.id !== msg.workerId);
        if (msg.floor !== this.floor) {
          if (this.screens.delete(msg.workerId)) this.emit('screens');
        }
        this.emit('building');
        break;
      }
      case 'building.pulls': {
        const r = this.building.get(msg.floor);
        if (r) r.pulls = msg.pulls;
        else this.building.set(msg.floor, { floor: msg.floor, workers: [], pulls: msg.pulls });
        this.emit('building');
        break;
      }
      case 'projectsDir':
        this.projectsDir = msg.state;
        this.emit('projectsDir');
        break;
      case 'floor.repos':
        this.repos = { list: msg.repos, error: msg.error, loading: false, at: Date.now() };
        this.emit('repos');
        break;
      case 'worker.update':
        this.workers.set(msg.worker.id, msg.worker);
        this.emit('workers');
        break;
      case 'worker.remove': {
        this.workers.delete(msg.workerId);
        if (this.screens.delete(msg.workerId)) this.emit('screens');
        this.emit('workers');
        break;
      }
      case 'screen': {
        let s = this.screens.get(msg.workerId);
        let changed = false;
        let fresh = false;
        if (!s || s.cols !== msg.cols || s.rows !== msg.rows) {
          s = { cols: msg.cols, rows: msg.rows, lines: Array.from({ length: msg.rows }, () => EMPTY_RUNS), version: s?.version ?? 0 };
          void (this.screens.set(msg.workerId, s), (changed = true), (fresh = true));
        } else if (msg.full) {
          for (let y = 0; y < msg.rows; y++) {
            const next = msg.lines[y] ?? EMPTY_RUNS;
            if (!sameRuns(s.lines[y], next)) void ((s.lines[y] = next), (changed = true));
          }
          if (s.lines.length > msg.rows) void ((s.lines.length = msg.rows), (changed = true));
        }
        if (!msg.full || fresh)
          for (const [k, v] of Object.entries(msg.lines)) {
            const y = Number(k);
            if (!sameRuns(s.lines[y], v)) void ((s.lines[y] = v), (changed = true));
          }
        if (changed) void (s.version++, this.emit('screens', msg.workerId));
        break;
      }
      case 'gh.issues':
        this.issues = msg.state;
        this.emit('issues');
        break;
      case 'gh.pulls':
        this.pulls = msg.state;
        this.emit('pulls');
        break;
      case 'pipelines':
        this.pipelines = msg.state;
        this.emit('pipelines');
        break;
      case 'jira':
        this.jira = msg.state;
        this.emit('jira');
        break;
      case 'jira.board':
        this.jiraBoard = msg.state;
        this.emit('jiraBoard');
        break;
      case 'machine':
        this.machine = msg.state;
        this.emit('machine');
        break;
      case 'leaveOnMerge':
        this.leaveOnMerge = msg.state;
        this.emit('leaveOnMerge');
        break;
      case 'freshMain':
        this.freshMain = msg.state;
        this.emit('freshMain');
        break;
      case 'limitAutoContinue':
        this.limitAutoContinue = msg.state;
        this.emit('limitAutoContinue');
        break;
      case 'shellIntegration':
        this.shellIntegration = msg.state;
        this.emit('shellIntegration');
        break;
      case 'telemetry':
        this.telemetry = msg.state;
        this.emit('telemetry');
        break;
      case 'models.hidden':
        this.hiddenModels = msg.ids;
        this.hideNativeModels = msg.hideNative === true;
        this.emit('hiddenModels');
        break;
      case 'workerLabels':
        this.workerLabels = msg.state;
        this.emit('workerLabels');
        break;
      case 'subagents':
        this.subagents = msg.state;
        this.emit('subagents');
        break;
      case 'bundledSkills':
        this.bundledSkills = msg.state;
        this.emit('bundledSkills');
        break;
      case 'prompts':
        this.prompts = msg.state;
        this.emit('prompts');
        break;
      case 'factory':
        this.factory = msg.state;
        this.emit('factory');
        break;
      case 'gemini':
        this.gemini = msg.state;
        this.emit('gemini');
        break;
      case 'benchmarks':
        this.benchmarks = msg.state;
        this.emit('benchmarks');
        break;
      case 'setup':
        this.setup = msg.state;
        this.emit('setup');
        break;
      case 'subscriptions':
        this.subscriptions = msg.state;
        this.emit('subscriptions');
        break;
      case 'missionControl':
        this.missionControl = msg.state;
        this.emit('missionControl');
        break;
      case 'worktreeSetup':
        if (msg.state.floor !== this.floor) break;
        this.worktreeSetup = msg.state;
        this.emit('worktreeSetup');
        break;
    }
  }
}
export const store = new Store();
function sameRuns(a: Run[] | undefined, b: Run[] | undefined): boolean {
  if (a === b) return true;
  const al = a?.length ?? 0;
  const bl = b?.length ?? 0;
  if (al !== bl) return false;
  for (let i = 0; i < al; i++) {
    const ar = a![i];
    const br = b![i];
    if (ar[0] !== br[0] || ar[1] !== br[1] || ar[2] !== br[2] || ar[3] !== br[3] || ar[4] !== br[4] || ar[5] !== br[5]) return false;
  }
  return true;
}
export const words = (): ForgeWords => forgeWords(store.project?.forge);
