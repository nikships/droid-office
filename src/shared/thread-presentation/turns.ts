import { threadDeliverable } from '../thread-diff.js';
import { turnDuration } from '../thread-status.js';
import type { ThreadEntry } from '../worker-thread.js';
import { IMAGE_PLACEHOLDER } from './tool-entry.js';
import type { ThreadRow } from './types.js';
function threadStop(reason: string): string {
  const copy: Record<string, string> = {
    error: 'The turn stopped on an error',
    model_authentication_failed: "The turn stopped: the model's sign-in failed",
    model_provider_unavailable: "The turn stopped: the model's provider couldn't be reached",
    model_provider_unreachable: "The turn stopped: the model's provider couldn't be reached",
    model_rate_limited: 'The turn stopped: the model was rate limited',
    model_request_rejected: 'The turn stopped: the model rejected the request',
    model_usage_exhausted: "The turn stopped: the model's usage ran out",
    permission_rejected: 'The turn stopped: a permission was refused',
  };
  return copy[reason] ?? `The turn stopped: ${reason.replace(/_/g, ' ')}`;
}
export function notice(entry: ThreadEntry): Extract<ThreadRow, { kind: 'notice' }> | undefined {
  const text = entry.text?.trim() || entry.name || '';
  const row = (text: string, tone: 'quiet' | 'danger' | 'attachment'): Extract<ThreadRow, { kind: 'notice' }> => ({ kind: 'notice', id: entry.id, from: entry.seq, to: entry.seq, role: entry.role, text, tone });
  if (entry.id.startsWith('turn:') || text.startsWith('Turn ended') || text === 'Turn cancelled') {
    const reason = entry.id.startsWith('turn:') ? entry.id.split(':').at(-1) : text.split('·')[1]?.trim();
    return text === 'Turn cancelled' || reason === 'cancelled' ? row('Turn cancelled', 'quiet') : !reason || reason === 'completed' ? undefined : row(threadStop(reason), 'danger');
  }
  return text === IMAGE_PLACEHOLDER ? row('Image attached', 'attachment') : text ? row(text, entry.error ? 'danger' : 'quiet') : undefined;
}
export function closeChangeFiles(rows: ThreadRow[]): void {
  for (const row of rows) {
    if (row.kind !== 'activity') continue;
    for (const block of row.blocks) {
      if (block.kind !== 'tools' || block.card !== 'change') continue;
      for (const action of block.actions) for (const change of action.changes ?? []) change.open = false;
    }
  }
}
type ActivityRow = Extract<ThreadRow, { kind: 'activity' }>;
type TurnRow = Extract<ThreadRow, { kind: 'turn' }>;
function outcomeOf(entry: ThreadEntry): { turnId?: string; reason: string } | undefined {
  if (entry.kind !== 'notice') return undefined;
  if (entry.id.startsWith('turn:')) {
    const rest = entry.id.slice('turn:'.length);
    const at = rest.lastIndexOf(':');
    return { turnId: rest.slice(0, at), reason: rest.slice(at + 1) };
  }
  const text = entry.text?.trim() ?? '';
  return text === 'Turn cancelled' ? { reason: 'cancelled' } : text.startsWith('Turn ended') ? { reason: text.split('·')[1]?.trim() ?? '' } : undefined;
}
const OFFICE = 'office:';
const recordOf = (id: string) => {
  const own = id.startsWith(OFFICE) ? id.slice(OFFICE.length) : id;
  return own.slice(0, Math.max(0, own.lastIndexOf(':'))) || own;
};
const opens = (entry: ThreadEntry) => (entry.kind === 'text' && entry.role === 'user') || entry.id.startsWith(OFFICE);
/** The turn a window of entries starts inside of, when its prompt is older than the window. */
export type ThreadTurnHead = { id: string; startedAt?: number };
/** Folds an entry leaving the window into the turn the rest of the window belongs to. */
export function turnHeadAfter(head: ThreadTurnHead | undefined, entry: ThreadEntry): ThreadTurnHead | undefined {
  if (outcomeOf(entry)) return undefined;
  return head ?? { id: entry.id, ...(opens(entry) && entry.at !== undefined ? { startedAt: entry.at } : {}) };
}
type Turn = { id: string; record?: string; at: number; startAt?: number; end?: { reason: string; seq: number; at?: number; matched: boolean }; lastTool: boolean; rows: ThreadRow[] };
export type ThreadTurns = { turns: Turn[]; turnAt: Map<number, Turn>; current?: Turn };
export function turnsOf(entries: readonly ThreadEntry[], busy: boolean, head?: ThreadTurnHead): ThreadTurns {
  const outcomes = new Set(entries.flatMap((entry) => outcomeOf(entry)?.turnId ?? []));
  const turns: Turn[] = [];
  const turnAt = new Map<number, Turn>();
  let turn: Turn | undefined;
  let recorded = false;
  const start = (id: string, at: number, record?: string, startAt?: number) => void ((turn = { id, at, ...(record ? { record } : {}), ...(startAt !== undefined ? { startAt } : {}), lastTool: false, rows: [] }), turns.push(turn));
  if (head && entries.length) start(head.id, entries[0].seq, recordOf(head.id), head.startedAt);
  // A prompt that arrives before the running turn has its outcome steers it. Sessions written
  // without outcome records only show that by the tool call the prompt follows.
  const steers = (entry: ThreadEntry, record: string) => !!turn && !turn.end && (entry.steer ?? (!outcomes.has(record) && ((!!turn.record && outcomes.has(turn.record)) || recorded || turn.lastTool)));
  for (const entry of entries) {
    if (opens(entry)) {
      const record = recordOf(entry.id);
      if (turn?.record !== record && !steers(entry, record)) start(entry.id, entry.seq, record, entry.at);
    } else if (!turn || (turn.end && entry.role === 'assistant')) start(entry.id, entry.seq);
    if (!turn) continue;
    if (turn.record && recordOf(entry.id) === turn.record && !outcomeOf(entry)) turn.at = entry.seq;
    turnAt.set(entry.seq, turn);
    if (entry.role === 'assistant') turn.lastTool = entry.kind === 'tool';
    const outcome = outcomeOf(entry);
    if (!outcome) continue;
    recorded = true;
    turn.end ??= { reason: outcome.reason, seq: entry.seq, ...(entry.at !== undefined ? { at: entry.at } : {}), matched: !!turn.record && outcome.turnId === turn.record };
  }
  const latest = turns.at(-1);
  return { turns, turnAt, ...(busy && latest && !latest.end ? { current: latest } : {}) };
}
function pinnedActions(row: ActivityRow): string[] {
  const out: string[] = [];
  for (const block of row.blocks) {
    if (block.kind !== 'tools') continue;
    for (const action of block.actions) {
      const handoff = action.card === 'delegate' && !!(action.delegation?.workerId || action.delegation?.workerName);
      const deliverable = action.state === 'complete' && (action.changes ?? []).some((change) => change.kind === 'added' && threadDeliverable(change.path));
      if (handoff || deliverable) out.push(action.id);
    }
  }
  return out;
}
export function turnLabel(turn: Pick<TurnRow, 'current' | 'outcome' | 'durationMs' | 'steps'>): string | undefined {
  if (turn.current) return 'Working';
  const took = turn.durationMs !== undefined ? turnDuration(turn.durationMs) : undefined;
  if (turn.outcome === 'cancelled') return took ? `Stopped after ${took}` : 'Stopped';
  if (turn.outcome === 'failed') return took ? `Turn failed after ${took}` : 'Turn failed';
  return took ? `Worked for ${took}` : turn.steps ? 'Work details' : undefined;
}
/** Gives every turn its row, after the prompt that starts it, and tells each stretch of work whose turn it is. */
export function placeTurns(rows: readonly ThreadRow[], { turns, turnAt, current: running }: ThreadTurns): ThreadRow[] {
  for (const row of rows) turnAt.get(row.from)?.rows.push(row);
  const heads = new Map<Turn, TurnRow>();
  const said = new Set<ThreadRow>();
  for (const turn of turns) {
    const current = turn === running;
    const outcome: TurnRow['outcome'] = !turn.end ? undefined : !turn.end.reason || turn.end.reason === 'completed' ? 'completed' : turn.end.reason === 'cancelled' ? 'cancelled' : 'failed';
    const durationMs = turn.end?.matched && turn.startAt !== undefined && turn.end.at !== undefined && turn.end.at >= turn.startAt ? turn.end.at - turn.startAt : undefined;
    let steps = 0;
    let failed = 0;
    for (const row of turn.rows) {
      if (row.kind !== 'activity') continue;
      const pinned = pinnedActions(row);
      row.turn = { id: turn.id, current, pinned };
      failed += row.failed.length;
      for (const block of row.blocks) steps += block.kind === 'thought' ? 1 : block.actions.filter((action) => !pinned.includes(action.id)).length;
    }
    const facts = { current, ...(outcome ? { outcome } : {}), ...(durationMs !== undefined ? { durationMs } : {}), steps };
    const label = turnLabel(facts);
    if (!label) continue;
    heads.set(turn, { kind: 'turn', id: `turn:${turn.id}`, from: turn.at, to: turn.at, turnId: turn.id, ...facts, ...(turn.startAt !== undefined ? { startedAt: turn.startAt } : {}), label, failed });
    if (outcome === 'cancelled') for (const row of turn.rows) if (row.kind === 'notice' && row.text === 'Turn cancelled') said.add(row);
  }
  const out: ThreadRow[] = [];
  const waiting = [...heads.values()];
  for (const row of rows) {
    // The row sits after everything its prompt's record shows, and before anything newer.
    while (waiting.length && (row.from > waiting[0].from || (row.from === waiting[0].from && row.kind === 'activity'))) out.push(waiting.shift()!);
    if (!said.has(row)) out.push(row);
  }
  return [...out, ...waiting];
}
