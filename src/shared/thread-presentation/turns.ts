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
    if (text === 'Turn cancelled' || reason === 'cancelled') return row('Turn cancelled', 'quiet');
    return !reason || reason === 'completed' ? undefined : row(threadStop(reason), 'danger');
  }
  if (text === IMAGE_PLACEHOLDER) return row('Image attached', 'attachment');
  return text ? row(text, entry.error ? 'danger' : 'quiet') : undefined;
}

/** Every diff starts closed, as Factory's file rows do, in every turn. */
export function closeChangeFiles(rows: ThreadRow[]): void {
  for (const row of rows) {
    if (row.kind !== 'activity') continue;
    for (const block of row.blocks) {
      if (block.kind !== 'tools' || block.card !== 'change') continue;
      for (const action of block.actions) {
        for (const change of action.changes ?? []) change.open = false;
      }
    }
  }
}
