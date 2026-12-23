import { Engine } from './rust-engine.js';
import { readDroidPending, type DroidPendingGroup, type DroidPendingSnapshot } from '../shared/droid-queue.js';
import { QUEUE_GRACE_MS } from '../shared/thread-queue.js';
import type { WorkerStatus } from '../shared/protocol.js';
export type QueuedMessageDelivery = 'next_step' | 'steering' | 'after_turn';
export type QueuedMessageSource = 'outbox' | 'droid';
export type QueuedMessageItem = { index: number; text: string; preview: boolean; moreLines: number; source: QueuedMessageSource; delivery: QueuedMessageDelivery };
export type WorkerQueueState = { count: number; items: QueuedMessageItem[]; moreSteering: number; moreQueued: number };
export type BlockingToolState = { tool: string; command?: string; runningForMs: number; reason: 'watch_command' | 'long_running' };
export type ActiveToolCall = { tool: string; input: unknown; startedAt: number };
export type SentPendingMessage = { id: number; text: string; group: DroidPendingGroup; at: number; seen?: number };
export const BLOCKING_TOOL_MS = 15_000;
const engine = new Engine('workers', { kind: 'turns' });
const terminal = new Engine('terminal');
export function detectBlockingTool(status: WorkerStatus, activeTools: ReadonlyMap<string, ActiveToolCall>, now = Date.now()): BlockingToolState | undefined {
  if (status !== 'working' || !activeTools.size) return undefined;
  return engine.call<BlockingToolState | null>('blocking', { calls: [...activeTools.values()], now, blockingMs: BLOCKING_TOOL_MS }) ?? undefined;
}
export function formatDurationShort(ms: number): string {
  const secs = Math.max(1, Math.round(ms / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem ? `${mins}m ${rem}s` : `${mins}m`;
}
export function formatBlockingSummary(b: BlockingToolState): string {
  const what = b.command ? `${b.tool}: \`${b.command}\`` : b.tool;
  return `${what} (${formatDurationShort(b.runningForMs)})`;
}
export const formatBlockingSteerWarning = (name: string, b: BlockingToolState): string =>
  `${name} is inside a blocking command (${formatBlockingSummary(b)}) — steers wait until this tool call finishes. Pass urgent: true (or call office_worker_interrupt) to interrupt it now.`;
export function formatQueueBrief(queue: WorkerQueueState): string | undefined {
  return terminal.call<string | null>('queue.brief', queue) ?? undefined;
}
export type BuildQueueInput = { outbox: readonly string[]; sent: readonly SentPendingMessage[]; inFlight: readonly { text: string; queued: boolean }[]; rows?: readonly string[]; now?: number };
export type ResolvedQueueItem = QueuedMessageItem & { outboxIndex?: number; droidIndex?: number; sentId?: number; inFlightIndex?: number };
export type ResolvedWorkerQueue = WorkerQueueState & { items: QueuedMessageItem[]; resolved: ResolvedQueueItem[]; keptSent: SentPendingMessage[]; droid?: DroidPendingSnapshot };
export function resolveWorkerQueue(input: BuildQueueInput): ResolvedWorkerQueue {
  const droid = input.rows ? readDroidPending(input.rows) : undefined;
  const { outbox, sent, inFlight } = input;
  const state = engine.call<ResolvedWorkerQueue>('queue', { outbox, sent, inFlight, droid, now: input.now ?? Date.now(), grace: QUEUE_GRACE_MS });
  return { ...state, droid };
}
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export type QueueDriveTarget = { group: DroidPendingGroup; text: string };
type QueueIO = { write(data: string): void; rows(): readonly string[] | undefined; current?(): boolean };
type QueueStep = { write?: string; delay?: number; done?: boolean };
async function drive(io: QueueIO, command: object) {
  const driver = new Engine('terminal');
  let initial: object | undefined = command;
  for (;;) {
    if (io.current && !io.current()) return false;
    const lines = io.rows();
    const step = driver.call<QueueStep>('queue.step', { ...initial, snapshot: lines ? readDroidPending(lines) : undefined });
    initial = undefined;
    if (step.write) io.write(step.write);
    if (step.delay) await pause(step.delay);
    if (step.done !== undefined) return step.done;
  }
}
export function driveDroidQueueItem(io: QueueIO, droidIndex: number, totalOnScreen: number, action: 'promote' | 'delete', target?: QueueDriveTarget): Promise<boolean> {
  return drive(io, { index: droidIndex, total: totalOnScreen, action, target });
}
export function clearDroidPendingAll(io: QueueIO): Promise<boolean> {
  return drive(io, { action: 'clear' });
}
