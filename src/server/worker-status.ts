import { Engine } from './rust-engine.js';
import type { GhPull, WorkerInfo, WorkerStatus } from '../shared/protocol.js';
import type { PipelinesState } from '../shared/pipelines.js';
import { durationWords, type ModelAvailability, type ModelUsage } from '../shared/subscriptions.js';
import { todoCount } from '../shared/todos.js';
import type { WorkerResult } from './team.js';
import type { FactoryState } from '../shared/factory.js';
import { inspectWorkerForge } from './worker-status/forge.js';
import { inspectFactoryModelStatus, inspectModelStatus } from './worker-status/models.js';
import { inspectTerminalRetry } from './worker-status/terminal-retry.js';
import { clipText, iso } from './worker-status/text.js';
import type { SlimWorkerInspection, SlimWorkerInspectionOpts, WorkerInspection, WorkerRuntimeSnapshot, WorkerTaskLabel } from './worker-status/types.js';
export { inspectWorkerForge } from './worker-status/forge.js';
export {
  factoryModelUsage,
  factoryUsageWords,
  formatProviderQuotas,
  inspectModelStatus,
  modelPlanName,
  shortIso,
  summarizeFactoryQuotas,
  summarizeProviderQuotas,
  type FactoryModelUsage,
  type ProviderQuotaSummary,
} from './worker-status/models.js';
export { inspectTerminalRetry } from './worker-status/terminal-retry.js';
export type {
  WorkerToolSpan,
  WorkerRuntimeSnapshot,
  WorkerRetryStatus,
  WorkerQuotaWindow,
  WorkerModelCooldown,
  WorkerPullStatus,
  WorkerRunStatus,
  WorkerForgeStatus,
  WorkerPlanStatus,
  WorkerLastReport,
  WorkerTaskLabel,
  WorkerInspection,
  SlimWorkerPullStatus,
  SlimWorkerRunStatus,
  SlimWorkerInspection,
  SlimWorkerInspectionOpts,
} from './worker-status/types.js';
export function describeTaskLabel(worker: Pick<WorkerInfo, 'task' | 'lead'>, labelsOn = true): WorkerTaskLabel | undefined {
  const t = worker.task;
  if (!t) return undefined;
  if (t.generated) return { source: 'generated', generated: true, ...(t.updatedAt !== undefined ? { updatedAt: iso(t.updatedAt) } : {}), ...(!labelsOn ? { stale: true as const } : {}) };
  return { source: worker.lead ? 'lead' : 'prompt', generated: false };
}
export type BuildWorkerInspectionInput = {
  worker: WorkerInfo;
  state?: WorkerStatus | 'blocked_on_question';
  runtime?: WorkerRuntimeSnapshot;
  availability?: ModelAvailability;
  usage?: ModelUsage;
  factory?: FactoryState;
  pulls?: readonly GhPull[];
  pipelines?: PipelinesState;
  labelsOn?: boolean;
  report?: { text: string; question: boolean; progress?: true; at: number; prUrl?: string; result?: WorkerResult };
  now?: number;
};
const terminal = new Engine('terminal');
export function buildWorkerInspection(input: BuildWorkerInspectionInput): WorkerInspection {
  const now = input.now ?? Date.now();
  const { worker, runtime, report } = input;
  const model = worker.activeModel ?? worker.model;
  const effort = worker.activeEffort ?? worker.effort;
  const retry = inspectTerminalRetry(runtime?.screenRows, worker.status, Boolean(runtime?.currentTool));
  const modelStatus = inspectFactoryModelStatus(input.factory, model, now, retry) ?? inspectModelStatus(model, input.availability, input.usage, now, retry);
  const forge = inspectWorkerForge(worker, input.pulls, input.pipelines, {
    reportedPrNumber: report?.result?.artifacts?.prNumber,
    reportedPrUrl: report?.result?.artifacts?.prUrl ?? report?.prUrl,
    mergeCommit: report?.result?.artifacts?.mergeCommit,
  });
  const { screenRows: _screen, ...spans } = runtime ?? {};
  const { id, name, status, todos, activity, title } = worker;
  return terminal.call('inspect', {
    worker: { id, name, status, todos, activity, title, question: worker.ask?.kind === 'question', task: worker.task && { name: worker.task.name, summary: worker.task.summary } },
    state: input.state,
    now,
    model,
    effort,
    taskLabel: describeTaskLabel(worker, input.labelsOn ?? true),
    retry,
    modelStatus,
    runtime: spans,
    forge,
    report: report && { at: report.at, question: report.question, progress: report.progress, summary: clipText(report.result?.summary ?? report.text, 240), status: report.result?.status },
  });
}
export function slimWorkerInspection(inspection: WorkerInspection, opts?: SlimWorkerInspectionOpts): SlimWorkerInspection | WorkerInspection {
  return terminal.call('slim', { inspection, opts });
}
export function formatTaskTag(label: WorkerTaskLabel | undefined): string {
  if (!label?.generated) return '';
  const details = ['generated label', ...(label.stale ? ['stale (worker labels off)'] : []), ...(label.updatedAt ? [`updated ${label.updatedAt}`] : [])];
  return ` [${details.join(', ')}]`;
}
export const briefAge = (ms: number): string => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}s` : durationWords(ms));
export function formatForgeLines(forge: Pick<WorkerInspection, 'pr' | 'ci' | 'releaseRun'> | Pick<SlimWorkerInspection, 'pr' | 'ci' | 'releaseRun'>): string[] {
  const lines: string[] = [];
  if (forge.pr)
    if (forge.pr.state === 'unknown') lines.push(`PR #${forge.pr.number}: ${forge.pr.url}`);
    else {
      const checks = forge.pr.state === 'merged' ? 'merged' : forge.pr.checks === 'none' ? forge.pr.state : `${forge.pr.state}, checks ${forge.pr.checks}`;
      lines.push(`PR #${forge.pr.number} (${checks}): ${forge.pr.url}`);
    }
  if (forge.ci) {
    const jobs = forge.ci.jobs ? ` (${forge.ci.jobs.done}/${forge.ci.jobs.total} jobs${forge.ci.jobs.failed ? `, ${forge.ci.jobs.failed} failed` : ''}${forge.ci.jobs.current ? ` · ${forge.ci.jobs.current}` : ''})` : '';
    lines.push(`CI: ${forge.ci.workflow} #${forge.ci.number} ${forge.ci.state}${jobs} on ${forge.ci.branch} (${forge.ci.url})`);
  }
  if (forge.releaseRun) {
    const jobs = forge.releaseRun.jobs ? ` (${forge.releaseRun.jobs.done}/${forge.releaseRun.jobs.total} jobs${forge.releaseRun.jobs.failed ? `, ${forge.releaseRun.jobs.failed} failed` : ''})` : '';
    lines.push(`Post-merge CI: ${forge.releaseRun.workflow} #${forge.releaseRun.number} ${forge.releaseRun.state}${jobs} on ${forge.releaseRun.branch} (${forge.releaseRun.url})`);
  }
  return lines;
}
export function formatWorkerInspection(s: WorkerInspection | SlimWorkerInspection, opts?: { includeSteps?: boolean; detail?: 'compact' | 'full' }): string {
  const full = opts?.detail === 'full';
  const lines: string[] = [];
  const lastActivityAt = 'lastActivityAt' in s ? s.lastActivityAt : undefined;
  const head = [
    `State: ${s.state}`,
    ...(s.model ? [`model ${s.model}${s.effort ? ` (${s.effort})` : ''}`] : []),
    ...(s.silentForMs !== undefined ? [`last hook ${briefAge(s.silentForMs)} ago${full && lastActivityAt ? ` (${lastActivityAt})` : ''}`] : []),
  ];
  lines.push(head.join(' · '));
  if (s.task) {
    const taskTag = full && 'taskLabel' in s ? formatTaskTag(s.taskLabel) : ('taskLabelStale' in s && s.taskLabelStale) || ('taskLabel' in s && s.taskLabel?.stale) ? ' [stale label]' : '';
    lines.push(`Task: ${s.task}${taskTag}`);
  }
  if (s.modelStatus && s.modelStatus.state !== 'ok') {
    const label = s.modelStatus.state === 'cooldown' ? 'Model cooldown' : 'Model alert';
    lines.push(`${label}: ${s.modelStatus.summary}`);
  }
  if (s.retryingModel && s.modelStatus?.state !== 'retrying') lines.push(`Retrying model: ${s.retryingModel.detail}`);
  else if (s.modelError && s.modelStatus?.state !== 'rate_limited') lines.push(`Model error: ${s.modelError}`);
  if (s.currentTool) lines.push(`Current tool: ${s.currentTool.summary} (running ${briefAge(s.currentTool.runningForMs)})`);
  else if (s.state === 'working') {
    const prev = s.lastTool ? `; last tool ${s.lastTool.summary} (${briefAge(s.lastTool.agoMs)} ago)` : '';
    const what = s.retryingModel ? s.retryingModel.detail : 'Model thinking/streaming (no tool running)';
    lines.push(`Activity: ${what}${prev}`);
  } else if (s.doing) lines.push(`Doing: ${s.doing}`);
  if (s.plan) {
    lines.push(`Plan: ${todoCount(s.plan)}${s.plan.current ? ` · ${s.plan.current}` : ' done'}`);
    if (opts?.includeSteps !== false && s.plan.steps?.length)
      for (const [idx, step] of s.plan.steps.entries()) {
        const mark = step.status === 'completed' ? '[x]' : step.status === 'in_progress' ? '[>]' : '[ ]';
        lines.push(`  ${idx + 1}. ${mark} ${step.content}`);
      }
  }
  const queued = 'queued' in s && s.queued ? s.queued : 'queuedMessages' in s ? s.queuedMessages : undefined;
  if (queued) {
    const parts = [
      ...(queued.terminal ? [`${queued.terminal} terminal queued${queued.messages?.length ? ` (${queued.messages.map((m) => `"${clipText(m, 60)}"`).join(', ')})` : ''}`] : []),
      ...(queued.notices ? [`${queued.notices} next-step notice${queued.notices === 1 ? '' : 's'}`] : []),
    ];
    lines.push(`Queued: ${parts.join(', ')}`);
  }
  if (s.lastReport) lines.push(`Last ${s.lastReport.kind}${s.lastReport.status ? ` (${s.lastReport.status})` : ''} at ${s.lastReport.at}: ${s.lastReport.summary}`);
  return lines.push(...formatForgeLines(s)), lines.join('\n');
}
