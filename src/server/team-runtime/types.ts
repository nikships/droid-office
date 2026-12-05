import type { BenchmarkModel } from '../../shared/benchmarks.js';
import type { FactoryState } from '../../shared/factory.js';
import type { WakeTraffic } from '../../shared/gemini-decisions.js';
import type { GuestNamed } from '../../shared/guest-policy.js';
import type { DeskDef } from '../../shared/layout.js';
import type { PipelinesState } from '../../shared/pipelines.js';
import type { AgentChoice, AgentEffort, GhPull, SubagentSettings, WorkerInfo, WorkerStatus, WorkerTask } from '../../shared/protocol.js';
import type { ModelAvailability, ModelUsage, SubscriptionProviderKey } from '../../shared/subscriptions.js';
import type { DroidModelCatalogue } from '../droid-models.js';
import type { FloorTreeContext } from '../floor-watch.js';
import type { PullHost, PullRef } from '../forge.js';
import type { StoredImageMeta } from '../office-images.js';
import type { PromptSource } from '../prompts.js';
import type { WakeGate, WakeLeadView, WakeTeammate } from '../wake-filter.js';
import type { BlockingToolState, WorkerQueueState } from '../worker-queue.js';
import type { FactoryModelUsage, ProviderQuotaSummary, WorkerInspection, WorkerModelCooldown, WorkerPlanStatus, WorkerPullStatus, WorkerRunStatus, WorkerRuntimeSnapshot, WorkerTaskLabel } from '../worker-status.js';

/** What the team needs from the floor's workers. Narrow on purpose, so a test can fake it. */
export interface TeamWorkers {
  list(): WorkerInfo[];
  get(id: string): WorkerInfo | undefined;
  /** `id` is a building agent, leading now or not: the news kept for it outlives a restart while it is away. */
  buildingAgent?(id: string): boolean;
  deskOccupied(deskId: string): boolean;
  /** The seat `choose` picks for an automatic hire (WorkerManager.pickSeat); unset, `choose` skips every deskOccupied seat. */
  pickSeat?(choose: (taken: (id: string) => boolean) => DeskDef | undefined): DeskDef | undefined;
  readonly officeDefault: AgentChoice | undefined;
  /**
   * Hires `lead`'s subagent at `deskId`; returns it, or why not. Its worktree starts from `from` (a
   * branch, tag or commit), else where its lead is.
   */
  hire(deskId: string, by: string, prompt: string, worktree: boolean, choice: Partial<AgentChoice>, lead: string, from?: string, branch?: string, images?: string[]): WorkerInfo | string;
  prompt(id: string, text: string, queue?: boolean, images?: readonly string[]): string | undefined;
  urgentPrompt?(id: string, text: string, images?: readonly string[]): Promise<{ error?: string; interrupted?: boolean }>;
  cancelTurn?(id: string): boolean;
  notice?(id: string, text: string, images?: readonly string[]): boolean;
  hasImage?(id: string): boolean;
  queueState?(id: string, now?: number): WorkerQueueState | undefined;
  blockingTool?(id: string, now?: number): BlockingToolState | undefined;
  resume(id: string, prompt?: string, images?: readonly string[]): string | undefined;
  /** Moves an agent to `model` (`name` is how Droid's /model picker lists it): now in a running session, at its next launch otherwise. */
  switchModel?(id: string, model: { id: string; name: string }, effort?: AgentEffort): Promise<{ applied: 'now' | 'next_launch' } | { error: string }>;
  kill(id: string): Promise<{ note?: string; error?: string }>;
  dismiss?(id: string, pruneWorktree: boolean, keepBranch: boolean): Promise<{ note?: string; error?: string }>;
  tail(id: string, lines: number): string | undefined;
  runtime?(id: string): WorkerRuntimeSnapshot | undefined;
  setTask(id: string, task: WorkerTask): void;
  fetchStart?(lead: string, from?: string): Promise<void> | undefined;
}

export interface TeamOptions {
  dataDir: string;
  /** The floor's checkout, which worktree paths are relative to. */
  dir: string;
  /** Optional floor identity, used when describing independent floor workers in team_status. */
  floorId?: string;
  floorName?: string;
  /** It's a git checkout, so subagents can have worktrees. */
  git: boolean;
  pulls?: Pick<PullHost, 'createPull'>;
  pullItems?: () => readonly GhPull[];
  pipelineState?: () => PipelinesState | undefined;
  labelsOn?: () => boolean;
  baseBranch?(): string | undefined;
  checkoutBranch?(): string | undefined;
  onPull?(worker: string, pr: PullRef): void;
  settings(): SubagentSettings;
  /** Droid's model list, for team_models. None: only what the settings name. */
  models?: () => Promise<DroidModelCatalogue>;
  /** Subscriptions: whether a subscription model can run now; undefined when it isn't one or nobody can tell (docs/subscriptions.md). */
  availability?: (model: string) => ModelAvailability | undefined;
  /** Subscriptions: what the plan behind a subscription model has left at `now`, for team_models. */
  usage?: (model: string, now: number) => ModelUsage | undefined;
  /** Artificial Analysis benchmarks for a model by its display name, for team_models. */
  benchmarks?: (name: string) => BenchmarkModel | undefined;
  /** Throttled DroidProxy `/models` recheck so recently exhausted subscription windows show up without waiting 60s. */
  recheckModels?: () => Promise<void>;
  factory?: () => FactoryState;
  recheckFactoryLimits?: () => Promise<void>;
  prompts?: PromptSource;
  /** `about`: workers the text names besides `workerId`. */
  toast(text: string, level: 'info' | 'warn', workerId?: string, about?: readonly GuestNamed[]): void;
  /** How long news waits before a lead at rest is told, so a report and the turn ending with it go as one. */
  nudgeDelayMs?: number;
  now?: () => number;
  /** The inter-agent noise gate (docs/office-mcp.md#inter-agent-noise-gate); none delivers every event at once, as before. */
  wakeFilter?: WakeGate;
  /** What a lead that is not on this floor (a building agent) is doing, for the noise gate. */
  leadView?(lead: string): Partial<WakeLeadView> | undefined;
  /** A building lead's subagents on the other open floors; `rich` adds tasks, areas, notes and reports. */
  teammatesElsewhere?(lead: string, rich: boolean): WakeTeammate[];
  /** The longest a held completion waits for its batch before waking its lead anyway. */
  holdMaxMs?: number;
}

/** Ten minutes: a hung teammate never strands its lead behind a held batch. */
export const HOLD_MAX_MS = 10 * 60_000;

export type TeamEventKind = 'report' | 'question' | 'pr' | 'done' | 'needs_input' | 'stopped' | 'left' | 'sent_home';

export type ResultStatus = 'ok' | 'blocked' | 'failed' | 'partial';

export interface WorkerResult {
  status: ResultStatus;
  summary: string;
  artifacts?: { prUrl?: string; prNumber?: number; mergeCommit?: string; commits?: string[]; files?: string[] };
  remaining?: string[];
  conflicts?: Array<{ path: string; hunks?: Array<{ header?: string; ours?: string; theirs?: string }> }>;
}

export type ReviewVerdict = 'approve' | 'request_changes' | 'comment';

export interface WorkerReview {
  verdict: ReviewVerdict;
  notes: string;
  by: string;
  at: number;
}

export const RESULT_STATUSES: readonly ResultStatus[] = ['ok', 'blocked', 'failed', 'partial'];
export const REVIEW_VERDICTS: readonly ReviewVerdict[] = ['approve', 'request_changes', 'comment'];

/** What a subagent is doing, as team tools show it: its own status, or that it waits on an answer from its lead or the person. */
export type TeamState = WorkerStatus | 'blocked_on_question';

/** Delivered to subscribers (team_wait) as it happens: news for a lead, or a subagent's changed status. */
export type TeamSignal =
  | { type: 'event'; event: TeamEvent }
  | { type: 'worker'; worker: WorkerInfo }
  /** The noise gate routed an event recorded earlier: woken (released) leads hear it now; held or silent ones wait. */
  | { type: 'gate'; event: TeamEvent; traffic: WakeTraffic };

/** Something a lead hasn't heard yet about one of its subagents. */
export interface TeamEvent {
  seq: number;
  lead: string;
  worker: string;
  /** The subagent's name, which outlives it. */
  name: string;
  kind: TeamEventKind;
  text?: string;
  /** A question's suggested answers, which the lead may pick with question_answer. */
  options?: string[];
  at: number;
  /** Drained by this lead's status request. */
  seen?: boolean;
  /** A question its lead has since answered, or that the subagent moved on from in a new turn. */
  answered?: boolean;
  pushedSha?: string;
  prUrl?: string;
  /**
   * A report a subagent sent as it ends its turn before its task is finished, saying what it waits
   * on (a background job it started, which wakes it when it exits). Its status still goes to done.
   */
  progress?: true;
  /** Emitted because `lead` watches this worker on the floor rather than having hired it as a subagent. */
  watched?: true;
  images?: StoredImageMeta[];
  result?: WorkerResult;
  review?: WorkerReview;
  /**
   * Noise gate routing: `held` waits for its batch (or for the gate's answer) before waking the lead,
   * `silent` never wakes it. Either way it is recorded and readable through status, reports and inbox.
   */
  gate?: 'held' | 'silent';
}

/** A subagent (or watched floor worker) as the team tools show it. */
export interface TeamMember {
  id: string;
  name: string;
  status: WorkerStatus;
  /** Its status, or blocked_on_question while an asked question or a terminal question waits for an answer. */
  state: TeamState;
  desk: string;
  /** Present when followed via team_watch rather than hired as this caller's subagent. */
  watched?: true;
  model?: string;
  effort?: string;
  /** Its own worktree, by its full path, and the branch (or commit) it started from. */
  worktree?: { path: string; branch: string; from?: string };
  /** Active working directory and branch, including when working directly in the shared checkout. */
  cwd?: string;
  branch?: string;
  sharedCheckout?: true;
  warnings?: string[];
  activity?: string;
  task?: string;
  taskLabel?: WorkerTaskLabel;
  plan?: WorkerPlanStatus;
  currentTool?: WorkerInspection['currentTool'];
  lastTool?: WorkerInspection['lastTool'];
  lastActivityAt?: string;
  silentForMs?: number;
  queued?: WorkerInspection['queued'];
  retryingModel?: WorkerInspection['retryingModel'];
  modelError?: string;
  modelStatus?: WorkerModelCooldown;
  areas?: string[];
  note?: { text: string; at: number };
  pr?: { number: number; url: string };
  prStatus?: WorkerPullStatus;
  ci?: WorkerRunStatus;
  releaseRun?: WorkerRunStatus;
  /** It has been given its task and isn't in the middle of a turn now. */
  settled: boolean;
  /** What it last reported or asked. */
  report?: { text: string; question: boolean; at: number; seq: number; pushedSha?: string; prUrl?: string; progress?: true; images?: StoredImageMeta[]; result?: WorkerResult; review?: WorkerReview };
  /** The event seq of a team_report question nobody has answered yet. */
  openQuestion?: number;
  /** At rest after a progress report, with nothing since: not finished, waiting on its own background work to wake it. */
  awaitingJob?: true;
  idleSince?: number;
  idleForMs?: number;
  queuedMessages?: WorkerQueueState;
  blockingTool?: BlockingToolState;
}

export interface TeamReply {
  status: number;
  body: Record<string, unknown>;
}

export interface TeamDelivery {
  id: string;
  name?: string;
  floor?: string;
  worker?: TeamMember;
  delivery?: string;
  blockingTool?: BlockingToolState;
  warning?: string;
  error?: string;
}

export interface TeamNote {
  areas: string[];
  text: string;
  at: number;
}

export interface SubagentRecord {
  id: string;
  name: string;
  lead: string;
  deskId?: string;
  model?: string;
  effort?: string;
  task?: string;
  worktree?: { path: string; branch: string; base?: string; from?: string };
  pr?: { number: number; url: string };
}

export interface TeamBoardMember {
  id: string;
  name: string;
  status: WorkerStatus;
  state: TeamState;
  task?: string;
  activity?: string;
  branch?: string;
  areas: string[];
  note?: { text: string; at: number };
  report?: { summary: string; kind: 'report' | 'question' | 'progress'; at: number };
  result?: Pick<WorkerResult, 'status' | 'summary'>;
}

/** A model as team_models shows it to a lead choosing one. */
export interface TeamModel {
  id: string;
  name: string;
  provider?: string;
  /** Droid's credit multiplier; unset for a model on the owner's own key, or one droid didn't describe. */
  multiplier?: number;
  /** On the owner's own API key (BYOK): it costs no Factory credits. */
  custom?: true;
  legacy?: true;
  defaultEffort?: string;
  efforts?: string[];
  noImages?: true;
  promo?: string;
  /** What the office's owner says it's for. */
  note?: string;
  /** What a subagent runs when the lead leaves --model out. */
  default?: true;
  /** Allowed in Settings, but droid doesn't list it now. */
  unlisted?: true;
  /** Why a worker on it can't run now (out of quota, nobody signed in): hire refuses it. */
  cannotRun?: string;
  /** Subscription provider backing this model when DroidProxy manages it. */
  subscriptionProvider?: SubscriptionProviderKey;
  /** Active subscription cooldown window and reset time when exhausted. */
  cooldown?: { until: string | null; window: string; remainingMs?: number; resetsIn?: string };
  /** A subscription model: what its plan has left, so a lead can weigh a nearly spent plan against a full one. */
  usage?: ModelUsage;
  factoryUsage?: FactoryModelUsage;
  /** Artificial Analysis benchmarks at each reasoning effort, when the office is connected and knows the model. */
  benchmarks?: BenchmarkModel;
  enabled?: boolean;
}

export type { ProviderQuotaSummary };

export const TASK_MAX = 20_000;
export const TITLE_MAX = 80;
export const FROM_MAX = 200;
export const READ_MAX = 400;
export const OPTIONS_MAX = 9;
export const OPTION_MAX = 200;
/** How many events the floor keeps, all leads together. */
export const LOG_MAX = 400;
/** Someone typed into the lead this recently: they may be mid-sentence, so news waits. */
export const TYPING_MS = 5000;

/** The most telling news about one subagent, when there's more than one. */
export const WEIGHT: Record<TeamEventKind, number> = { question: 5, report: 4, pr: 3, needs_input: 3, stopped: 2, left: 2, sent_home: 2, done: 1 };
export const NEWS: Record<TeamEventKind, string> = {
  question: 'asked you a question',
  report: 'reported back',
  pr: 'updated its pull request',
  needs_input: 'needs someone to answer it in its own terminal',
  stopped: 'stopped',
  left: 'left the floor',
  sent_home: 'was sent home by the owner',
  done: 'finished its turn without reporting',
};
export const PROGRESS_NEWS = 'sent a progress report: it is not finished, and waits on its own background work to wake it';

export const TEAM_EVENT_KINDS = Object.keys(WEIGHT) as TeamEventKind[];

/** The read and watch side of a team that structured status, team_wait and questions use. */
export type TeamViews = 'subscribe' | 'latest' | 'news' | 'markSeen' | 'questions' | 'reports' | 'roster' | 'isWatching';

export interface KnownWorker {
  name: string;
  lead?: string;
  status: WorkerStatus;
  prNumber?: number;
}

/** Narrow internal surface shared by Team and its runtime helper modules. */
export interface TeamRuntimeContext {
  readonly workers: TeamWorkers;
  readonly opts: TeamOptions;
  readonly now: () => number;
  log: TeamEvent[];
  readonly nudged: Map<string, number>;
  readonly timers: Map<string, NodeJS.Timeout>;
  readonly known: Map<string, KnownWorker>;
  readonly watched: Map<string, Set<string>>;
  readonly pullStates: Map<string, 'open' | 'merged' | 'closed'>;
  readonly reported: Set<string>;
  readonly spoke: Set<string>;
  readonly sending: Map<string, 'lead' | 'owner'>;
  readonly idleSince: Map<string, number>;
  readonly notes: Map<string, TeamNote>;
  readonly subagents: Map<string, SubagentRecord>;
  readonly holdTimers: Map<string, NodeJS.Timeout>;
  readonly pendingGates: Set<number>;
  persist(): void;
  emit(signal: TeamSignal): void;
  push(e: Omit<TeamEvent, 'seq' | 'at' | 'gate'>, gated?: boolean): TeamEvent;
  settleQuestions(worker: string): void;
  scheduleNudge(lead: string): void;
  recheckHolds(lead: string): void;
  releaseHolds(lead: string): void;
  teamOf(leadId: string): WorkerInfo[];
  watchedOf(leadId: string): WorkerInfo[];
  followedOf(leadId: string): WorkerInfo[];
  watchersOf(workerId: string): string[];
  resolve(lead: WorkerInfo, ref: unknown): WorkerInfo | string;
  resolveWithFormer(lead: WorkerInfo, ref: unknown): { live?: WorkerInfo; record: SubagentRecord } | TeamReply;
  rememberSubagent(w: WorkerInfo): SubagentRecord | undefined;
  member(w: WorkerInfo, leadId?: string, warnings?: readonly string[]): TeamMember;
  formerMember(rec: SubagentRecord): TeamMember;
  board(lead: string): TeamBoardMember[];
  canControlWatched(lead: WorkerInfo): boolean;
  cannotHire(w: WorkerInfo): string | undefined;
  floorTreeContext(): FloorTreeContext & { workers: WorkerInfo[] };
  onPullState(w: WorkerInfo, pr: { number: number; url: string; title?: string; state: 'open' | 'merged' | 'closed'; createdAt?: number }, opts?: { excludeLead?: string; initialScan?: boolean }): void;
  inspectWorker(w: WorkerInfo, precomputed?: { last?: TeamEvent; open?: TeamEvent }): WorkerInspection;
  recheckIfRetrying(workers: readonly WorkerInfo[]): Promise<void>;
}
