import { Engine } from './rust-engine.js';
import { CLEAR_DROID_QUEUE, DELETE_DROID_QUEUE_ITEM, DROID_QUEUE_DOWN, DROID_QUEUE_UP, REVIEW_DROID_QUEUE, readDroidPending, showsAs, type DroidPendingGroup, type DroidPendingSnapshot } from '../shared/droid-queue.js';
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
function clipOneLine(text: string, max = 120): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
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
  if (!queue.count) return undefined;
  const previews = queue.items.slice(0, 3).map((item) => {
    const tag = item.delivery === 'after_turn' ? 'after turn' : item.delivery === 'steering' ? 'steering' : 'next step';
    return `#${item.index} [${tag}] "${clipOneLine(item.text, 60)}"`;
  });
  const extra = queue.count - previews.length;
  return `Queued (${queue.count}): ${previews.join('; ')}${extra > 0 ? ` (+${extra} more)` : ''}`;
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
export async function driveDroidQueueItem(io: { write(data: string): void; rows(): readonly string[] | undefined }, droidIndex: number, totalOnScreen: number, action: 'promote' | 'delete', target?: QueueDriveTarget): Promise<boolean> {
  const before = io.rows();
  const snap = before ? readDroidPending(before) : undefined;
  const wasActive = snap?.reviewActive === true;
  let reviewSnap = wasActive ? snap : undefined;
  if (!reviewSnap) {
    io.write(REVIEW_DROID_QUEUE);
    for (let attempt = 0; attempt < 20 && !reviewSnap; attempt++) {
      await pause(20);
      const cur = io.rows();
      const parsed = cur ? readDroidPending(cur) : undefined;
      if (parsed?.reviewActive) reviewSnap = parsed;
    }
    if (!reviewSnap) return false;
  }
  if (wasActive) {
    const rewind = Math.max(reviewSnap.items.length, totalOnScreen) - 1;
    for (let step = 0; step < rewind; step++) void (io.write(DROID_QUEUE_UP), await pause(10));
  }
  let navIndex = droidIndex;
  if (target) {
    const atIndex = reviewSnap.items[navIndex];
    if (!atIndex || atIndex.group !== target.group || !showsAs(atIndex, target.text)) {
      const found = reviewSnap.items.findIndex((it) => it.group === target.group && showsAs(it, target.text));
      if (found < 0) return io.write(REVIEW_DROID_QUEUE), await pause(20), false;
      navIndex = found;
    }
  } else if (navIndex >= reviewSnap.items.length) return io.write(REVIEW_DROID_QUEUE), await pause(20), false;
  for (let step = 0; step < navIndex; step++) void (io.write(DROID_QUEUE_DOWN), await pause(15));
  if (action === 'promote') {
    io.write('\r');
    for (let attempt = 0; attempt < 15; attempt++) {
      await pause(20);
      const cur = io.rows();
      const after = cur ? readDroidPending(cur) : undefined;
      if (!after?.reviewActive) return true;
    }
    return io.write(REVIEW_DROID_QUEUE), await pause(20), false;
  }
  const effectiveTotal = Math.max(totalOnScreen, reviewSnap.items.length);
  void (io.write(DELETE_DROID_QUEUE_ITEM), await pause(25));
  if (effectiveTotal > 1) {
    const after = io.rows();
    if (!after || readDroidPending(after)?.reviewActive !== false) void (io.write(REVIEW_DROID_QUEUE), await pause(15));
  }
  return true;
}
export async function clearDroidPendingAll(io: { write(data: string): void; rows(): readonly string[] | undefined }): Promise<boolean> {
  const rows = io.rows();
  const snap = rows ? readDroidPending(rows) : undefined;
  if (!snap || (!snap.items.length && !snap.moreQueued && !snap.moreSteering)) return false;
  if (snap.reviewActive) void (io.write(REVIEW_DROID_QUEUE), await pause(20));
  return io.write('\x15'), await pause(15), io.write(CLEAR_DROID_QUEUE), await pause(25), true;
}
