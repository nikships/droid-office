import type { ActionPing, Anchor, Box, CardContent, CardKind, CardLink, CardView, FileRef, Json, ReaderId, Selection, StateObject, StickyColor } from './model.js';

/**
 * Everything that changes a board. New pieces carry their ids, made by whoever sends the operation,
 * so a queued batch can refer to a card or mark it made before the server saw it. Files are referenced
 * by blob hash: the server writes the blobs before it applies the batch.
 */
export type Op =
  // Cards.
  | { op: 'card.create'; card: string; kind: CardKind; title: string; content?: CardContent }
  | { op: 'card.title'; card: string; title: string }
  /** Replaces an html card's files. Refused on a linked card unless `viaLink` (server-only: the watcher's update). */
  | { op: 'card.content'; card: string; content: CardContent; viaLink?: boolean }
  | { op: 'card.rm'; card: string }
  /** Server-only: link status, or null to unlink. */
  | { op: 'card.link'; card: string; link: CardLink | null }
  | { op: 'card.view'; card: string; view: CardView | null }
  // State. `path` is a list of keys; [] is the whole state.
  | { op: 'state.set'; card: string; path: string[]; value: Json }
  | { op: 'state.merge'; card: string; path: string[]; value: StateObject }
  | { op: 'state.del'; card: string; path: string[] }
  /**
   * The last press of a named action: sets `state.actions[name]` to `{ name, data, at }`. With `ping`
   * (a `data-wb-ping` button), also sets `state.pinged[name]` unless it's already there, and the office
   * then tells the worker who last edited the card's page.
   */
  | { op: 'state.action'; card: string; name: string; data?: Json; ping?: ActionPing }
  // Comment threads.
  | { op: 'comment.add'; card: string; thread: string; message: string; anchor: Anchor; text: string }
  | { op: 'comment.reply'; card: string; thread: string; message: string; text: string }
  | { op: 'comment.edit'; card: string; thread: string; message: string; text: string }
  | { op: 'comment.resolve'; card: string; thread: string }
  | { op: 'comment.reopen'; card: string; thread: string }
  /** Moves a thread's pin, which is also how a detached thread is reattached. */
  | { op: 'comment.reattach'; card: string; thread: string; anchor: Anchor }
  /** Removes a thread, or one message (the thread goes with its last one). */
  | { op: 'comment.rm'; card: string; thread: string; message?: string }
  // Stickies.
  | { op: 'sticky.add'; card: string; id: string; anchor: Anchor; box?: Partial<Box>; text?: string; color?: StickyColor }
  | { op: 'sticky.edit'; card: string; id: string; text?: string; color?: StickyColor }
  | { op: 'sticky.move'; card: string; id: string; box: Partial<Box> }
  | { op: 'sticky.reattach'; card: string; id: string; anchor: Anchor }
  | { op: 'sticky.rm'; card: string; id: string }
  // Pictures.
  | { op: 'picture.add'; card: string; id: string; file: FileRef; anchor: Anchor; box: Partial<Box> & { w: number; h: number } }
  | { op: 'picture.file'; card: string; id: string; file: FileRef }
  | { op: 'picture.move'; card: string; id: string; box: Partial<Box> }
  | { op: 'picture.reattach'; card: string; id: string; anchor: Anchor }
  | { op: 'picture.rm'; card: string; id: string }
  // The wall.
  | { op: 'show'; selection: Selection }
  /** Anchor resolution's verdict on marks (threads, stickies, pictures) by id; unknown ids are skipped. */
  | { op: 'marks.resolve'; card: string; marks: { id: string; detached: boolean }[] }
  /** Moves the actor's read point for these cards to a snapshot revision (never backwards). */
  | { op: 'read'; cards: string[]; rev: number }
  /** Server-only: drops tombstones every reader has seen, or that are older than the TTL. */
  | { op: 'prune'; readers?: ReaderId[] }
  /** Server-only: forgets a reader's read points (a dismissed worker), so it no longer holds tombstones. */
  | { op: 'reader.forget'; reader: ReaderId };

export type OpName = Op['op'];

export const OP_NAMES: readonly OpName[] = [
  'card.create',
  'card.title',
  'card.content',
  'card.rm',
  'card.link',
  'card.view',
  'state.set',
  'state.merge',
  'state.del',
  'state.action',
  'comment.add',
  'comment.reply',
  'comment.edit',
  'comment.resolve',
  'comment.reopen',
  'comment.reattach',
  'comment.rm',
  'sticky.add',
  'sticky.edit',
  'sticky.move',
  'sticky.reattach',
  'sticky.rm',
  'picture.add',
  'picture.file',
  'picture.move',
  'picture.reattach',
  'picture.rm',
  'show',
  'marks.resolve',
  'read',
  'prune',
  'reader.forget',
];

/** Operations only the office itself applies: the server refuses them from a window or an agent. */
export function isServerOnly(op: Op): boolean {
  return op.op === 'card.link' || op.op === 'prune' || op.op === 'reader.forget' || (op.op === 'card.content' && !!op.viaLink);
}
