import type { ThreadRow, ThreadSegment } from '../../../shared/thread-presentation';
import { turnDuration } from '../../../shared/thread-status';
import { h } from '../dom';
import type { ThreadContext } from './types';

// A turn's line over its work: "Working for 12s" while the worker is in it, settling in place to
// "Worked for 23s" (or "Work details", "Stopped after 4s") once it ends. Only the turn's first stretch
// carries the clock; the live line under the transcript says what the turn is doing.

type ActivityRow = Extract<ThreadRow, { kind: 'activity' }>;

/** Where the current turn's clock starts (server time), or undefined while it must not tick: disconnected, waiting on the owner, or idle. */
export interface TurnClock {
  since?: number;
  skew: number;
}

export function turnClock(ctx: ThreadContext): TurnClock {
  const live = ctx.liveView();
  const current = !!live && ctx.connected() && !ctx.history.historical && live.status !== 'idle' && (live.after === undefined || live.after === ctx.history.entries.at(-1)?.id);
  const blocked = ctx.worker().status === 'needs_input' || !!live?.waiting || !!live?.prompt || live?.working === 'waiting_for_tool_confirmation';
  return { ...(current && !blocked && live.turnStartedAt !== undefined ? { since: live.turnStartedAt } : {}), skew: live?.skew ?? 0 };
}

/** What a row's paint depends on beyond the row itself: the running turn's clock start. */
export const turnClockKey = (row: ThreadRow, clock: TurnClock) => (row.kind === 'activity' && row.turn?.current && row.turn.first ? String(clock.since ?? '') : '');

const elapsed = (since: number, skew: number) => turnDuration(Date.now() - skew - since);

/** The turn line's label element and its words. */
export function turnHead(row: ActivityRow, clock: TurnClock): { label: HTMLElement; text: string } {
  const turn = row.turn;
  if (turn?.current && turn.first) {
    if (clock.since === undefined) return { label: h('span.wt-turn-label', {}, 'Working'), text: 'Working' };
    const time = h('span.wt-turn-clock', { 'data-since': clock.since }, elapsed(clock.since, clock.skew));
    return { label: h('span.wt-turn-label', {}, 'Working for ', time), text: 'Working' };
  }
  const text = turn?.label ?? 'Work details';
  return { label: h('span.wt-turn-label', { class: turn?.outcome === 'failed' ? 'is-failed' : '' }, text), text };
}

/** Moves every running turn clock under `root` on; only the time's text node changes. */
export function tickTurnClocks(root: ParentNode, skew: number): void {
  for (const el of root.querySelectorAll<HTMLElement>('.wt-turn-clock[data-since]')) {
    const text = elapsed(Number(el.dataset.since), skew);
    if (el.textContent !== text) el.textContent = text;
  }
}

/** The row's pinned actions alone, each as its own row, for under a shut fold; null when it has none. */
export function pinnedRow(row: ActivityRow): ActivityRow | null {
  const pinned = new Set(row.turn?.pinned ?? []);
  if (!pinned.size) return null;
  const blocks = row.blocks.flatMap((block) => {
    if (block.kind !== 'tools') return [];
    const actions = block.actions.filter((action) => pinned.has(action.id));
    return actions.length ? [{ ...block, actions }] : [];
  });
  const segments: ThreadSegment[] = blocks.flatMap((block) => block.actions.map((action) => ({ kind: 'tool' as const, blockId: block.id, actionId: action.id })));
  return blocks.length ? { ...row, live: false, blocks, segments, stepSegments: undefined } : null;
}
