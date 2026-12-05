import { checkCardBytes, contentOf, linkOf, pictureFile } from './card-content.js';
import { anchorOf, boxOf, selectionOf, viewOf } from './geometry.js';
import {
  type Author,
  type Board,
  type Card,
  MAX_CARDS,
  MAX_COMMENT_LENGTH,
  MAX_MESSAGES_PER_THREAD,
  MAX_PICTURES_PER_CARD,
  MAX_STATE_BYTES,
  MAX_STICKIES_PER_CARD,
  MAX_STICKY_TEXT_LENGTH,
  MAX_THREADS_PER_CARD,
  MAX_TITLE_LENGTH,
  type Message,
  type Picture,
  type PieceKind,
  readerOf,
  type Selection,
  type Stamp,
  type StateObject,
  type Sticky,
  STICKY_SIZE,
  type Thread,
  type Tombstone,
} from './model.js';
import { type Op, OP_NAMES, type OpName } from './operations.js';
import { advanced, pruneTombstones } from './read-points.js';
import { jsonEqual, stateLeaves, stateWrite, utf8Length } from './state.js';
import { bytes, copyAuthor, fail, isObject, pieceId, stickyColor, text } from './validation.js';

/** One batch in progress: cards it touches are copied first, so the board it started from is never changed. */
export class Tx {
  private readonly cards: Card[];
  private readonly copied = new Set<string>();
  private tombstones: Tombstone[];
  private reads: Board['reads'];
  private selection: Selection;
  private readonly actor: Author;

  constructor(
    private readonly base: Board,
    actor: Author,
    private readonly rev: number,
    private readonly now: number,
  ) {
    this.actor = copyAuthor(actor);
    this.cards = base.cards.slice();
    this.tombstones = base.tombstones.slice();
    this.reads = base.reads;
    this.selection = base.selection;
  }

  finish(): Board {
    return { v: 1, rev: this.rev, cards: this.cards, selection: this.selection, reads: this.reads, tombstones: this.tombstones };
  }

  private stamp(): Stamp {
    return { rev: this.rev, author: this.actor };
  }

  /** A card this batch may change. */
  private card(id: unknown): Card {
    const i = this.cards.findIndex((c) => c.id === id);
    if (i < 0) fail(typeof id === 'string' ? `There is no card "${id}" on the board` : 'card must be a card id');
    if (!this.copied.has(this.cards[i].id)) {
      this.cards[i] = JSON.parse(JSON.stringify(this.cards[i]));
      this.copied.add(this.cards[i].id);
    }
    return this.cards[i];
  }

  /** A stamped piece changed or went: the card was updated, and so was this part of its render. */
  private touch(card: Card, part: keyof Card['revs']) {
    card.updatedAt = this.now;
    card.revs[part] = this.rev;
  }

  private bury(card: string, kind: PieceKind, id: string, parent?: string) {
    this.unbury(card, kind, id);
    const t: Tombstone = { kind, id, card, rev: this.rev, author: this.actor, at: this.now };
    if (parent) t.parent = parent;
    this.tombstones.push(t);
  }

  private unbury(card: string, kind: PieceKind, id: string) {
    this.tombstones = this.tombstones.filter((t) => !(t.card === card && t.kind === kind && t.id === id));
  }

  /** Mark and message ids are unique within a card, and never reuse one whose tombstone is still there. */
  private freshMarkId(card: Card, v: unknown, what: string): string {
    const id = pieceId(v, what);
    const taken =
      card.threads.some((t) => t.id === id || t.messages.some((m) => m.id === id)) ||
      card.stickies.some((s) => s.id === id) ||
      card.pictures.some((p) => p.id === id) ||
      this.tombstones.some((t) => t.card === card.id && t.kind !== 'card' && t.kind !== 'state' && t.id === id);
    if (taken) fail(`The id "${id}" is already used on card "${card.id}"`);
    return id;
  }

  private thread(card: Card, id: unknown): Thread {
    const t = card.threads.find((x) => x.id === id);
    if (!t) fail(`There is no comment thread "${String(id)}" on card "${card.id}"`);
    return t;
  }

  private sticky(card: Card, id: unknown): Sticky {
    const s = card.stickies.find((x) => x.id === id);
    if (!s) fail(`There is no sticky "${String(id)}" on card "${card.id}"`);
    return s;
  }

  private picture(card: Card, id: unknown): Picture {
    const p = card.pictures.find((x) => x.id === id);
    if (!p) fail(`There is no picture "${String(id)}" on card "${card.id}"`);
    return p;
  }

  /** Sets a stamped field, keeping its stamp when the value doesn't change. True when it changed. */
  private setPiece<T extends object, K extends keyof T & string>(target: T, stamps: Partial<Record<K, Stamp>>, field: K, value: T[K]): boolean {
    if (jsonEqual(target[field], value)) return false;
    target[field] = value;
    stamps[field] = this.stamp();
    return true;
  }

  apply(raw: Op) {
    if (!isObject(raw)) fail('An operation must be an object');
    const o = raw as Record<string, any>;
    const op = o.op as OpName;
    switch (op) {
      case 'card.create': {
        const id = pieceId(o.card, 'card');
        if (this.cards.some((c) => c.id === id) || this.tombstones.some((t) => t.kind === 'card' && t.id === id)) fail(`The card id "${id}" is already used`);
        if (this.cards.length >= MAX_CARDS) fail(`The board already has ${MAX_CARDS} cards, its limit; remove one first`);
        if (o.kind !== 'html' && o.kind !== 'canvas') fail('kind must be "html" or "canvas"');
        const title = text(o.title, 'title', MAX_TITLE_LENGTH).trim();
        const card: Card = {
          id,
          kind: o.kind,
          title,
          author: this.actor,
          createdAt: this.now,
          updatedAt: this.now,
          state: {},
          threads: [],
          stickies: [],
          pictures: [],
          stamps: { title: this.stamp(), state: {} },
          revs: { content: this.rev, state: this.rev, marks: this.rev },
        };
        if (o.kind === 'html') {
          if (o.content === undefined) fail('An html card needs its content');
          card.content = contentOf(o.content);
          card.stamps.content = this.stamp();
        } else if (o.content !== undefined) fail("A canvas card has no content; it's a blank surface for marks");
        this.cards.push(card);
        this.copied.add(id);
        checkCardBytes(card, this.cards);
        return;
      }
      case 'card.title': {
        const card = this.card(o.card);
        if (this.setPiece(card, card.stamps, 'title', text(o.title, 'title', MAX_TITLE_LENGTH).trim())) card.updatedAt = this.now;
        return;
      }
      case 'card.content': {
        const card = this.card(o.card);
        if (card.kind !== 'html') fail(`Card "${card.id}" is a canvas; it has no content`);
        if (card.link && !o.viaLink) fail(`Card "${card.id}" is linked to ${card.link.path}; edit that file, or unlink the card first`);
        if (this.setPiece(card, card.stamps, 'content', contentOf(o.content))) this.touch(card, 'content');
        checkCardBytes(card, this.cards);
        return;
      }
      case 'card.rm': {
        const card = this.card(o.card);
        this.cards.splice(this.cards.indexOf(card), 1);
        this.tombstones = this.tombstones.filter((t) => t.card !== card.id);
        this.bury(card.id, 'card', card.id);
        if (this.selection.kind === 'card' && this.selection.id === card.id) this.selection = { kind: 'grid' };
        return;
      }
      case 'card.link': {
        const card = this.card(o.card);
        if (card.kind !== 'html') fail(`Card "${card.id}" is a canvas; only an html card can be linked`);
        if (o.link === null) delete card.link;
        else card.link = linkOf(o.link);
        return;
      }
      case 'card.view': {
        const card = this.card(o.card);
        if (o.view === null) delete card.view;
        else card.view = viewOf(o.view);
        return;
      }
      case 'state.set':
      case 'state.merge':
      case 'state.del':
      case 'state.action':
        this.writeState(this.card(o.card), stateWrite(op, o, this.now));
        return;
      case 'comment.add': {
        const card = this.card(o.card);
        if (card.threads.length >= MAX_THREADS_PER_CARD) fail(`Card "${card.id}" already has ${MAX_THREADS_PER_CARD} comment threads, its limit`);
        const id = this.freshMarkId(card, o.thread, 'thread');
        const anchor = anchorOf(o.anchor, card.kind);
        const message = this.message(card, o.message, o.text);
        card.threads.push({ id, anchor, resolved: false, messages: [message], stamps: { resolved: this.stamp(), anchor: this.stamp() } });
        this.touch(card, 'marks');
        return;
      }
      case 'comment.reply': {
        const card = this.card(o.card);
        const t = this.thread(card, o.thread);
        if (t.messages.length >= MAX_MESSAGES_PER_THREAD) fail(`Thread "${t.id}" already has ${MAX_MESSAGES_PER_THREAD} messages, its limit`);
        t.messages.push(this.message(card, o.message, o.text));
        this.touch(card, 'marks');
        return;
      }
      case 'comment.edit': {
        const card = this.card(o.card);
        const t = this.thread(card, o.thread);
        const m = t.messages.find((x) => x.id === o.message);
        if (!m) fail(`There is no message "${String(o.message)}" in thread "${t.id}"`);
        const body = text(o.text, 'text', MAX_COMMENT_LENGTH);
        if (m.text !== body) {
          m.text = body;
          m.stamp = this.stamp();
          this.touch(card, 'marks');
        }
        return;
      }
      case 'comment.resolve':
      case 'comment.reopen': {
        const card = this.card(o.card);
        const t = this.thread(card, o.thread);
        if (this.setPiece(t, t.stamps, 'resolved', o.op === 'comment.resolve')) this.touch(card, 'marks');
        return;
      }
      case 'comment.reattach': {
        const card = this.card(o.card);
        this.reattach(card, this.thread(card, o.thread), o.anchor);
        return;
      }
      case 'comment.rm': {
        const card = this.card(o.card);
        const t = this.thread(card, o.thread);
        if (o.message !== undefined) {
          const i = t.messages.findIndex((m) => m.id === o.message);
          if (i < 0) fail(`There is no message "${String(o.message)}" in thread "${t.id}"`);
          t.messages.splice(i, 1);
          this.touch(card, 'marks');
          if (t.messages.length > 0) {
            this.bury(card.id, 'message', String(o.message), t.id);
            return;
          }
        }
        card.threads.splice(card.threads.indexOf(t), 1);
        this.tombstones = this.tombstones.filter((x) => !(x.card === card.id && x.kind === 'message' && x.parent === t.id));
        this.bury(card.id, 'thread', t.id);
        this.touch(card, 'marks');
        return;
      }
      case 'sticky.add': {
        const card = this.card(o.card);
        if (card.stickies.length >= MAX_STICKIES_PER_CARD) fail(`Card "${card.id}" already has ${MAX_STICKIES_PER_CARD} stickies, its limit`);
        const id = this.freshMarkId(card, o.id, 'id');
        const anchor = anchorOf(o.anchor, card.kind);
        const base = { x: 0, y: 0, ...STICKY_SIZE };
        const box = o.box === undefined ? base : boxOf(o.box, base);
        const body = o.text === undefined ? '' : text(o.text, 'text', MAX_STICKY_TEXT_LENGTH, { empty: true });
        const color = o.color === undefined ? 'yellow' : stickyColor(o.color);
        const s = this.stamp();
        card.stickies.push({ id, text: body, color, anchor, box, stamps: { text: s, color: s, box: s, anchor: s } });
        this.touch(card, 'marks');
        return;
      }
      case 'sticky.edit': {
        const card = this.card(o.card);
        const s = this.sticky(card, o.id);
        if (o.text === undefined && o.color === undefined) fail('sticky.edit needs text or color');
        let changed = false;
        if (o.text !== undefined) changed = this.setPiece(s, s.stamps, 'text', text(o.text, 'text', MAX_STICKY_TEXT_LENGTH, { empty: true })) || changed;
        if (o.color !== undefined) changed = this.setPiece(s, s.stamps, 'color', stickyColor(o.color)) || changed;
        if (changed) this.touch(card, 'marks');
        return;
      }
      case 'sticky.move':
      case 'picture.move': {
        const card = this.card(o.card);
        const mark = o.op === 'sticky.move' ? this.sticky(card, o.id) : this.picture(card, o.id);
        if (this.setPiece(mark as Sticky, mark.stamps, 'box', boxOf(o.box, mark.box))) this.touch(card, 'marks');
        return;
      }
      case 'sticky.reattach': {
        const card = this.card(o.card);
        this.reattach(card, this.sticky(card, o.id), o.anchor);
        return;
      }
      case 'picture.reattach': {
        const card = this.card(o.card);
        this.reattach(card, this.picture(card, o.id), o.anchor);
        return;
      }
      case 'sticky.rm':
      case 'picture.rm': {
        const card = this.card(o.card);
        const kind = o.op === 'sticky.rm' ? 'sticky' : 'picture';
        const list: { id: string }[] = kind === 'sticky' ? card.stickies : card.pictures;
        const mark = kind === 'sticky' ? this.sticky(card, o.id) : this.picture(card, o.id);
        list.splice(list.indexOf(mark), 1);
        this.bury(card.id, kind, mark.id);
        this.touch(card, 'marks');
        return;
      }
      case 'picture.add': {
        const card = this.card(o.card);
        if (card.pictures.length >= MAX_PICTURES_PER_CARD) fail(`Card "${card.id}" already has ${MAX_PICTURES_PER_CARD} pictures, its limit`);
        const id = this.freshMarkId(card, o.id, 'id');
        const file = pictureFile(o.file);
        const anchor = anchorOf(o.anchor, card.kind);
        if (!isObject(o.box) || o.box.w === undefined || o.box.h === undefined) fail('A picture needs its size: box { w, h }');
        const box = boxOf(o.box, { x: 0, y: 0, w: 0, h: 0 });
        const s = this.stamp();
        card.pictures.push({ id, file, anchor, box, stamps: { file: s, box: s, anchor: s } });
        this.touch(card, 'marks');
        checkCardBytes(card, this.cards);
        return;
      }
      case 'picture.file': {
        const card = this.card(o.card);
        const p = this.picture(card, o.id);
        if (this.setPiece(p, p.stamps, 'file', pictureFile(o.file))) this.touch(card, 'marks');
        checkCardBytes(card, this.cards);
        return;
      }
      case 'show': {
        this.selection = selectionOf(o.selection, this.cards);
        return;
      }
      case 'marks.resolve': {
        const card = this.card(o.card);
        if (!Array.isArray(o.marks)) fail('marks must be a list of { id, detached }');
        let changed = false;
        for (const m of o.marks) {
          if (!isObject(m) || typeof m.detached !== 'boolean') fail('Each of marks must be { id, detached }');
          const mark = card.threads.find((t) => t.id === m.id) ?? card.stickies.find((s) => s.id === m.id) ?? card.pictures.find((p) => p.id === m.id);
          if (!mark || !!mark.detached === m.detached) continue;
          if (m.detached) mark.detached = true;
          else delete mark.detached;
          changed = true;
        }
        if (changed) card.revs.marks = this.rev;
        return;
      }
      case 'read': {
        if (!Array.isArray(o.cards) || !o.cards.every((c: unknown) => typeof c === 'string')) fail('cards must be a list of card ids');
        if (!Number.isSafeInteger(o.rev) || o.rev < 0 || o.rev > this.base.rev) fail(`rev must be a snapshot revision no later than ${this.base.rev}`);
        this.reads = advanced({ ...this.base, cards: this.cards, tombstones: this.tombstones }, this.reads, readerOf(this.actor), o.cards, o.rev);
        return;
      }
      case 'prune': {
        if (o.readers !== undefined && !(Array.isArray(o.readers) && o.readers.every((r: unknown) => typeof r === 'string'))) fail('readers must be a list of reader ids');
        const pruned = pruneTombstones({ ...this.finish() }, this.now, o.readers);
        this.tombstones = pruned.tombstones;
        this.reads = pruned.reads;
        return;
      }
      case 'reader.forget': {
        if (typeof o.reader !== 'string') fail('reader must be a reader id');
        if (Object.hasOwn(this.reads, o.reader)) {
          this.reads = { ...this.reads };
          delete this.reads[o.reader];
        }
        return;
      }
      default:
        fail(`Unknown operation "${String(o.op)}"; it must be one of ${OP_NAMES.join(', ')}`);
    }
  }

  private message(card: Card, id: unknown, body: unknown): Message {
    return { id: this.freshMarkId(card, id, 'message'), author: this.actor, text: text(body, 'text', MAX_COMMENT_LENGTH), at: this.now, stamp: this.stamp() };
  }

  private reattach(card: Card, mark: Thread | Sticky | Picture, anchor: unknown) {
    const changed = this.setPiece(mark as Sticky, mark.stamps, 'anchor', anchorOf(anchor, card.kind));
    if (mark.detached) {
      delete mark.detached;
      card.revs.marks = this.rev;
    }
    if (changed) this.touch(card, 'marks');
  }

  /**
   * Runs a write on a card's state, then stamps what it did leaf by leaf: a new or changed leaf takes
   * this batch's stamp, an unchanged one keeps its own, and a leaf that's gone leaves a tombstone.
   */
  private writeState(card: Card, write: (state: StateObject) => StateObject) {
    const before = stateLeaves(card.state);
    card.state = write(card.state);
    const size = utf8Length(JSON.stringify(card.state));
    if (size > MAX_STATE_BYTES) fail(`Card "${card.id}"'s state would be ${bytes(size)}; the limit is ${bytes(MAX_STATE_BYTES)}`);
    const after = stateLeaves(card.state);
    const old = card.stamps.state;
    const stamps: Record<string, Stamp> = {};
    let changed = false;
    for (const [key, value] of after) {
      if (before.has(key) && Object.hasOwn(old, key) && jsonEqual(before.get(key), value)) stamps[key] = old[key];
      else {
        stamps[key] = this.stamp();
        this.unbury(card.id, 'state', key);
        changed = true;
      }
    }
    for (const key of before.keys()) {
      if (after.has(key)) continue;
      this.bury(card.id, 'state', key);
      changed = true;
    }
    card.stamps.state = stamps;
    if (changed) this.touch(card, 'state');
  }
}
