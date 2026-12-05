import type { GhPull, TodoProgress, WorkerStatus } from '../../shared/protocol.js';
import type { RunState } from '../../shared/pipelines.js';
import type { TodoItem } from '../../shared/todos.js';
import type { WorkerResult, WorkerReview } from '../team.js';

export interface WorkerToolSpan {
  name: string;
  summary: string;
  at: number;
}

export interface WorkerRuntimeSnapshot {
  todoSteps?: TodoItem[];
  currentTool?: WorkerToolSpan;
  lastTool?: WorkerToolSpan;
  lastHookAt?: number;
  lastOutputAt?: number;
  queuedMessages?: string[];
  queuedNotices?: number;
  screenRows?: string[];
}

export interface WorkerRetryStatus {
  retrying: boolean;
  attempt?: number;
  maxAttempts?: number;
  detail: string;
}

export interface WorkerQuotaWindow {
  name: string;
  leftPercent: number;
  resetsAt: string | null;
  resetsIn?: string;
}

export interface WorkerModelCooldown {
  state: 'ok' | 'cooldown' | 'retrying' | 'rate_limited' | 'signed-out' | 'disabled' | 'proxy-down' | 'unavailable';
  model: string;
  provider?: string;
  providerName?: string;
  window?: string;
  resetsAt?: string | null;
  remainingMs?: number;
  resetsIn?: string;
  summary: string;
  windows?: WorkerQuotaWindow[];
  overageHint?: string;
}

export interface WorkerPullStatus {
  number: number;
  url: string;
  state: 'open' | 'draft' | 'merged' | 'closed' | 'unknown';
  checks: GhPull['checks'];
  title?: string;
  headSha?: string;
  baseBranch?: string;
}

export interface WorkerRunStatus {
  id: number;
  number: number;
  workflow: string;
  state: RunState;
  status: string;
  event: string;
  branch: string;
  sha: string;
  url: string;
  jobs?: { done: number; total: number; current?: string; failed: number };
}

export interface WorkerForgeStatus {
  pr?: WorkerPullStatus;
  ci?: WorkerRunStatus;
  releaseRun?: WorkerRunStatus;
}

export interface WorkerPlanStatus extends TodoProgress {
  steps?: TodoItem[];
}

export interface WorkerLastReport {
  kind: 'report' | 'question' | 'progress';
  at: string;
  summary: string;
  status?: WorkerResult['status'];
  review?: { verdict: WorkerReview['verdict']; by: string; notes: string };
}

export interface WorkerTaskLabel {
  source: 'generated' | 'lead' | 'prompt';
  generated: boolean;
  updatedAt?: string;
  stale?: true;
}

export interface WorkerInspection {
  id: string;
  name: string;
  status: WorkerStatus;
  state: WorkerStatus | 'blocked_on_question';
  model?: string;
  effort?: string;
  task?: string;
  taskLabel?: WorkerTaskLabel;
  doing?: string;
  plan?: WorkerPlanStatus;
  currentTool?: { name: string; summary: string; startedAt: string; runningForMs: number };
  lastTool?: { name: string; summary: string; at: string; agoMs: number };
  lastActivityAt?: string;
  silentForMs?: number;
  lastOutputAt?: string;
  queued?: { terminal: number; notices: number; messages?: string[] };
  retryingModel?: { attempt?: number; maxAttempts?: number; detail: string };
  modelError?: string;
  modelStatus?: WorkerModelCooldown;
  lastReport?: WorkerLastReport;
  pr?: WorkerPullStatus;
  ci?: WorkerRunStatus;
  releaseRun?: WorkerRunStatus;
}

export interface SlimWorkerPullStatus {
  number: number;
  url: string;
  state: WorkerPullStatus['state'];
  checks: GhPull['checks'];
}

export interface SlimWorkerRunStatus {
  number: number;
  workflow: string;
  state: RunState;
  branch: string;
  url: string;
  jobs?: WorkerRunStatus['jobs'];
}

export interface SlimWorkerInspection {
  id: string;
  name: string;
  state: WorkerStatus | 'blocked_on_question';
  model?: string;
  effort?: string;
  task?: string;
  taskLabelStale?: true;
  doing?: string;
  plan?: WorkerPlanStatus;
  currentTool?: { name: string; summary: string; runningForMs: number };
  lastTool?: { name: string; summary: string; agoMs: number };
  silentForMs?: number;
  queuedMessages?: { terminal: number; notices: number; messages?: string[] };
  retryingModel?: { attempt?: number; maxAttempts?: number; detail: string };
  modelError?: string;
  modelStatus?: WorkerModelCooldown;
  lastReport?: WorkerLastReport;
  pr?: SlimWorkerPullStatus;
  ci?: SlimWorkerRunStatus;
  releaseRun?: SlimWorkerRunStatus;
}

export interface SlimWorkerInspectionOpts {
  detail?: 'compact' | 'full';
  /** Include `plan.steps[]` (defaults to true; pass false when scanning terminal scrollback). */
  includeSteps?: boolean;
  /** Omit queued summary when caller already emits a top-level `queuedMessages` field. */
  omitQueued?: boolean;
}
