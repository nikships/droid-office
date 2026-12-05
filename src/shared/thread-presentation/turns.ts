import type { ThreadEntry } from '../worker-thread.js';
import { IMAGE_PLACEHOLDER } from './tool-entry.js';
import type { ThreadModelAction, ThreadRow, ThreadTurnFile } from './types.js';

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
    if (text === 'Turn cancelled' || reason === 'cancelled') return row('Turn cancelled', 'quiet');
    return !reason || reason === 'completed' ? undefined : row(threadStop(reason), 'danger');
  }
  if (text === IMAGE_PLACEHOLDER) return row('Image attached', 'attachment');
  return text ? row(text, entry.error ? 'danger' : 'quiet') : undefined;
}

const TURN_FILES = 20;

/** What finished change cards changed, by file in first-changed order. A failed or unfinished edit changed nothing known. */
function changeTotals(actions: readonly ThreadModelAction[]): { files: ThreadTurnFile[]; additions: number; deletions: number } {
  const byPath = new Map<string, ThreadTurnFile>();
  let additions = 0;
  let deletions = 0;
  for (const action of actions) {
    if (action.card !== 'change' || action.state !== 'complete') continue;
    for (const change of action.changes ?? []) {
      const file = byPath.get(change.path) ?? { path: change.path, shortPath: change.shortPath, additions: 0, deletions: 0 };
      file.additions += change.additions;
      file.deletions += change.deletions;
      byPath.set(change.path, file);
      additions += change.additions;
      deletions += change.deletions;
    }
  }
  return { files: [...byPath.values()], additions, deletions };
}

/**
 * Turns run from one owner message to the next. Every diff starts closed, as Factory's file rows do; a
 * finished turn's last message or Activity says what it changed.
 */
export function finishTurns(rows: ThreadRow[], busy: boolean): void {
  const turns: ThreadRow[][] = [[]];
  for (const row of rows) {
    if (row.kind === 'message' && row.role === 'user') turns.push([]);
    else turns[turns.length - 1].push(row);
  }
  for (const [index, turn] of turns.entries()) {
    const latest = index === turns.length - 1;
    const actions = turn.flatMap((row) => (row.kind === 'activity' ? row.blocks.flatMap((block) => (block.kind === 'tools' && block.card === 'change' ? block.actions : [])) : []));
    for (const change of actions.flatMap((action) => action.changes ?? [])) change.open = false;
    if (latest && busy) continue;
    const totals = changeTotals(actions);
    let last: ThreadRow | undefined;
    for (const row of turn) if (row.kind !== 'notice') last = row;
    if (!totals.files.length || !last || last.kind === 'notice') continue;
    last.turnChanges = { count: totals.files.length, additions: totals.additions, deletions: totals.deletions, files: totals.files.slice(0, TURN_FILES) };
  }
}
