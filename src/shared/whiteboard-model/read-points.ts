import { type Board, OWNER, type ReaderId, readerOf, TOMBSTONE_TTL_MS } from './model.js';

/** A reader's read point for a card; 0 for one they never read. */
export function readPoint(board: Board, reader: ReaderId, card: string): number {
  const mine = Object.hasOwn(board.reads, reader) ? board.reads[reader] : undefined;
  return mine && Object.hasOwn(mine, card) ? mine[card] : 0;
}

export function advanced(board: Board, reads: Board['reads'], reader: ReaderId, cardIds: readonly string[], rev: number): Board['reads'] {
  const known = (id: string) => board.cards.some((c) => c.id === id) || board.tombstones.some((t) => t.kind === 'card' && t.id === id);
  const mine = { ...(Object.hasOwn(reads, reader) ? reads[reader] : {}) };
  let moved = false;
  for (const id of cardIds) {
    if (!known(id) || (Object.hasOwn(mine, id) && mine[id] >= rev)) continue;
    mine[id] = rev;
    moved = true;
  }
  return moved ? { ...reads, [reader]: mine } : reads;
}

/**
 * Drops tombstones every reader other than its author has read past, and any older than the TTL, then
 * read points for cards that are gone for good. `readers` are the readers that count (the owner and
 * the floor's workers); by default the owner and everyone with a read point.
 */
export function pruneTombstones(board: Board, now: number, readers?: readonly ReaderId[]): Board {
  const who = readers ?? [OWNER, ...Object.keys(board.reads).filter((r) => r !== OWNER)];
  const tombstones = board.tombstones.filter((t) => now - t.at < TOMBSTONE_TTL_MS && who.some((r) => r !== readerOf(t.author) && readPoint(board, r, t.card) < t.rev));
  const live = new Set([...board.cards.map((c) => c.id), ...tombstones.filter((t) => t.kind === 'card').map((t) => t.id)]);
  const reads = Object.fromEntries(Object.entries(board.reads).map(([reader, points]) => [reader, Object.fromEntries(Object.entries(points).filter(([id]) => live.has(id)))]));
  return { ...board, tombstones, reads };
}
