import { STICKY_COLORS, type Anchor, type Card, type Picture, type Point, type Sticky, type StickyColor, type Thread } from '../../../shared/whiteboard';
import { dragMarkOps, dragPreview } from '../../../shared/whiteboard-marks';
import { claimEscape, h } from '../dom';
import { colorDot } from '../kit';
import { authorColor, authorName } from '../whiteboard-view';
import { DRAG_PX, findCardMark, placeEl, type MarkKind, type SurfaceHost } from './storage';

export interface MarkRendererHost {
  readonly surfaceHost: SurfaceHost;
  getCard(): Card;
  getEl(): HTMLElement;
  getMarksEl(): HTMLElement;
  getZoom(): number;
  isPanActive(): boolean;
  detached(kind: MarkKind, id: string): boolean;
  markPoint(mark: Thread | Sticky | Picture): Point;
  anchorAt(p: Point): Promise<Anchor>;
}

/** Renders comment pins, stickies, pictures, inline sticky editing, and drag/resize handles. */
export class MarkRenderer {
  private markEls = new Map<string, HTMLElement>();
  private editing: { id: string; release: () => void } | null = null;
  selected: string | null = null;
  flashId: string | null = null;

  constructor(private ctx: MarkRendererHost) {}

  dispose() {
    this.editing?.release();
  }

  /** Draws every mark, reusing elements by id so a drag or an edit in progress isn't thrown away. */
  renderMarks() {
    const changed = this.ctx.surfaceHost.changedMarks();
    const keep = new Set<string>();
    const card = this.ctx.getCard();
    card.threads.forEach((t, i) => {
      keep.add(t.id);
      this.drawPin(t, i + 1, changed.has(t.id));
    });
    for (const s of card.stickies) {
      keep.add(s.id);
      this.drawSticky(s, changed.has(s.id));
    }
    for (const p of card.pictures) {
      keep.add(p.id);
      this.drawPicture(p, changed.has(p.id));
    }
    for (const [id, el] of this.markEls) {
      if (keep.has(id) || this.editing?.id === id) continue;
      el.remove();
      this.markEls.delete(id);
    }
  }

  private drawPin(t: Thread, n: number, changed: boolean) {
    let el = this.markEls.get(t.id);
    if (!el) {
      el = h('button.wb-pin', { type: 'button', 'data-mark': t.id });
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selected = t.id;
        this.ctx.surfaceHost.selectMark('thread', t.id);
        this.renderMarks();
      });
      this.ctx.getMarksEl().append(el);
      this.markEls.set(t.id, el);
    }
    const p = this.ctx.markPoint(t);
    placeEl(el, p.x, p.y);
    el.textContent = String(n);
    const first = t.messages[0];
    el.title = `${first ? `${authorName(first.author)}: ${first.text}` : 'Comment'}${t.messages.length > 1 ? ` (+${t.messages.length - 1})` : ''}`;
    el.style.setProperty('--who', first ? authorColor(first.author) : '#eee');
    this.flags(el, t.id, { resolved: t.resolved, detached: this.ctx.detached('thread', t.id), changed });
  }

  private flags(el: HTMLElement, id: string, f: { resolved?: boolean; detached: boolean; changed: boolean }) {
    el.classList.toggle('resolved', !!f.resolved);
    el.classList.toggle('detached', f.detached);
    el.classList.toggle('changed', f.changed);
    el.classList.toggle('on', this.selected === id);
    el.classList.toggle('flash', this.flashId === id);
  }

  private drawSticky(s: Sticky, changed: boolean) {
    let el = this.markEls.get(s.id);
    if (!el) {
      el = this.makeSticky(s.id);
      this.ctx.getMarksEl().append(el);
      this.markEls.set(s.id, el);
    }
    if (el.classList.contains('dragging')) return;
    const p = this.ctx.markPoint(s);
    placeEl(el, p.x + s.box.x, p.y + s.box.y, s.box.w, s.box.h);
    el.style.setProperty('--sticky', STICKY_COLORS[s.color]);
    const text = el.querySelector<HTMLElement>('.wb-sticky-text');
    if (text && this.editing?.id !== s.id) {
      text.textContent = s.text;
      text.classList.toggle('blank', !s.text);
    }
    const who = el.querySelector<HTMLElement>('.wb-sticky-who');
    if (who) {
      const a = s.stamps.text.author;
      who.replaceChildren(colorDot(authorColor(a)), authorName(a));
    }
    this.flags(el, s.id, { detached: this.ctx.detached('sticky', s.id), changed });
  }

  private makeSticky(id: string): HTMLElement {
    const colors = h(
      'div.wb-colors',
      {},
      ...(Object.keys(STICKY_COLORS) as StickyColor[]).map((c) => {
        const b = h('button.wb-swatch', { type: 'button', title: c, 'aria-label': `Make it ${c}` });
        b.style.background = STICKY_COLORS[c];
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          void this.ctx.surfaceHost.apply([{ op: 'sticky.edit', card: this.ctx.getCard().id, id, color: c }], 'Recoloring the sticky');
        });
        return b;
      }),
    );
    const del = h('button.wb-mark-x', { type: 'button', title: 'Delete the sticky', 'aria-label': 'Delete the sticky' }, '✕');
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.ctx.surfaceHost.apply([{ op: 'sticky.rm', card: this.ctx.getCard().id, id }], 'Deleting the sticky');
    });
    const bar = h('div.wb-sticky-bar', {}, h('span.wb-sticky-who'), colors, del);
    const text = h('div.wb-sticky-text');
    const grip = h('div.wb-resize', { title: 'Resize' });
    const el = h('div.wb-sticky', { 'data-mark': id }, bar, text, grip);
    el.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      this.editSticky(id);
    });
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.dragMark(bar, el, 'sticky', id, 'move');
    this.dragMark(grip, el, 'sticky', id, 'resize');
    return el;
  }

  /** Edits a sticky's text in place: Enter with ⌘/Ctrl or a click away saves, Esc puts it back. */
  editSticky(id: string) {
    if (this.ctx.surfaceHost.readOnly) return;
    const card = this.ctx.getCard();
    const el = this.markEls.get(id);
    const s = card.stickies.find((x) => x.id === id);
    const text = el?.querySelector<HTMLElement>('.wb-sticky-text');
    if (!el || !s || !text || this.editing?.id === id) return;
    this.editing?.release();
    const ta = h('textarea.wb-sticky-edit', { 'aria-label': 'Sticky note text', maxlength: '2000', placeholder: 'Write a note…' });
    ta.value = s.text;
    text.replaceChildren(ta);
    let done = false;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      releaseEsc();
      this.editing = null;
      const value = ta.value;
      text.textContent = keep ? value : s.text;
      if (keep && value !== s.text) void this.ctx.surfaceHost.apply([{ op: 'sticky.edit', card: this.ctx.getCard().id, id, text: value }], 'Saving the sticky');
      this.renderMarks();
    };
    const releaseEsc = claimEscape(this.ctx.getEl(), () => {
      finish(false);
      return true;
    });
    this.editing = { id, release: () => finish(true) };
    ta.addEventListener('blur', () => finish(true));
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        finish(true);
      }
    });
    ta.addEventListener('pointerdown', (e) => e.stopPropagation());
    setTimeout(() => ta.focus(), 0);
  }

  private drawPicture(p: Picture, changed: boolean) {
    let el = this.markEls.get(p.id);
    if (!el) {
      const img = h('img.wb-picture-img', { alt: 'Picture', draggable: 'false' });
      const del = h('button.wb-mark-x', { type: 'button', title: 'Delete the picture', 'aria-label': 'Delete the picture' }, '✕');
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        void this.ctx.surfaceHost.apply([{ op: 'picture.rm', card: this.ctx.getCard().id, id: p.id }], 'Deleting the picture');
      });
      const grip = h('div.wb-resize', { title: 'Resize' });
      el = h('div.wb-picture', { 'data-mark': p.id }, img, del, grip);
      el.addEventListener('pointerdown', (e) => e.stopPropagation());
      this.dragMark(img, el, 'picture', p.id, 'move');
      this.dragMark(grip, el, 'picture', p.id, 'resize');
      this.ctx.getMarksEl().append(el);
      this.markEls.set(p.id, el);
    }
    if (el.classList.contains('dragging')) return;
    const img = el.querySelector<HTMLImageElement>('img');
    const src = this.ctx.surfaceHost.fileUrl(p.file.hash);
    if (img && img.getAttribute('src') !== src) img.src = src;
    const at = this.ctx.markPoint(p);
    placeEl(el, at.x + p.box.x, at.y + p.box.y, p.box.w, p.box.h);
    el.title = `Picture from ${authorName(p.stamps.file.author)}`;
    this.flags(el, p.id, { detached: this.ctx.detached('picture', p.id), changed });
  }

  /** Moving or resizing a sticky or picture by a handle; it's sent when the drag ends. */
  private dragMark(handle: HTMLElement, el: HTMLElement, kind: 'sticky' | 'picture', id: string, what: 'move' | 'resize') {
    handle.addEventListener('pointerdown', (e) => {
      if (this.ctx.surfaceHost.readOnly || this.ctx.isPanActive()) return;
      if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      e.stopPropagation();
      const card = this.ctx.getCard();
      const mark = findCardMark(card, kind, id) as Sticky | Picture | undefined;
      if (!mark) return;
      const start = { x: e.clientX, y: e.clientY };
      const box = { ...mark.box };
      const origin = this.ctx.markPoint(mark);
      let moved = false;
      handle.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        const zoom = this.ctx.getZoom();
        const dx = (ev.clientX - start.x) / zoom;
        const dy = (ev.clientY - start.y) / zoom;
        if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_PX) return;
        moved = true;
        el.classList.add('dragging');
        const next = dragPreview(origin, box, dx, dy, what);
        if (what === 'move') placeEl(el, next.x, next.y);
        else placeEl(el, next.x, next.y, next.w, next.h);
      };
      const up = async (ev: PointerEvent) => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        if (!moved) {
          el.classList.remove('dragging');
          return;
        }
        const zoom = this.ctx.getZoom();
        const dx = (ev.clientX - start.x) / zoom;
        const dy = (ev.clientY - start.y) / zoom;
        // On an artifact a moved mark is anchored again where it was dropped, so it follows that element.
        const currentCard = this.ctx.getCard();
        const anchor = what === 'move' && currentCard.kind !== 'canvas' && mark.anchor.kind !== 'point' ? await this.ctx.anchorAt(dragPreview(origin, box, dx, dy, 'move')) : undefined;
        const ops = dragMarkOps({ card: currentCard.id, kind, id, what, box, dx, dy, anchor });
        // The board has it at once (the batch is applied here first), even while it waits to be sent.
        void this.ctx.surfaceHost.apply(ops, what === 'move' ? `Moving the ${kind}` : `Resizing the ${kind}`);
        el.classList.remove('dragging');
        this.renderMarks();
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
  }
}
