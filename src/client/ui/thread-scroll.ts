import { afterFolds, newestFold, reducedMotion } from './retained';
import { LineReveal } from './thread-lines';
/** How fast following closes the gap to the end; critically damped, so it never overshoots. */
const STIFFNESS = 16;
const AT_END_PX = 2;
const REJOIN_PX = 24;
/** How long an opened row may keep growing before the page stops making room for it. */
const REVEAL_MS = 320;
const REVEAL_MARGIN = 40;
/** Free space above the ink of the line under the rows, which a new line may already use. */
export const ROOM_PX = 16;
/** How long the page waits for a message that was just sent before it settles back at its end. */
const SENT_MS = 1500;
/** The page may move this fast for the last words of a reply. */
const HASTE_PX_S = 1500;
/** How fast to close `gap` for the last words of a reply: such a glide is at its fastest at `gap * pace / e`. */
export const hastyPace = (gap: number): number => Math.min(45, Math.max(STIFFNESS, (HASTE_PX_S * Math.E) / gap));
/** One step of a critically damped approach from `x` with velocity `v` to `target`, exact for any step length. */
export function approach(x: number, v: number, target: number, seconds: number, pace = STIFFNESS): { x: number; v: number } {
  const gap = x - target;
  const drive = v + pace * gap;
  const decay = Math.exp(-pace * seconds);
  const next = target + (gap + drive * seconds) * decay;
  return next >= target || target - next < 0.5 ? { x: target, v: 0 } : { x: next, v: (v - pace * drive * seconds) * decay };
}
type Anchor = { row: HTMLElement; offset: number }[];
export type ParkedSpot = { following: boolean; anchor: Anchor };
type Layout = { width: number; bottom: number; list: number; still: number; last?: HTMLElement; lastTop: number };
/**
 * The only thing that moves the transcript. Either it follows the end, or the reader has it: then the
 * first row on screen keeps its place whatever changes around it.
 *
 * While it follows, `lag` is how much of the page has yet to be shown, or how far the page stands past its end. What stands under the transcript is
 * still `cover` of that above its place; as it glides down, the new lines it makes room for fade in.
 */
export class ThreadScroll {
  private attached = true;
  private x = 0;
  private lag = 0;
  private cover = 0;
  private v = 0;
  /** The last words of a reply are on their way in; its pace is known once there is a gap to close. */
  private haste?: { pace?: number };
  /** The page is not where the last frame left it, so `lag` has to be read from it again. */
  private adrift = false;
  private layout: Layout = { width: 0, bottom: 0, list: 0, still: 0, lastTop: 0 };
  private anchor: Anchor = [];
  private pressed = false;
  private folds?: { clock: Animation; from: number; to: number; cover: number };
  /** Room under the page while it stands past its end: a fold took it there, or the message box got smaller. */
  private slack = 0;
  /** A message was sent, and its row will want the room that the emptied message box gave back. */
  private sent?: { top: number; until: number };
  private view = { width: 0, height: 0 };
  private opened?: { el: HTMLElement; left: number; v: number };
  private touchY = 0;
  private readonly offs: (() => void)[] = [];
  private readonly lines: LineReveal;
  constructor(
    private readonly scroll: HTMLElement,
    private readonly list: HTMLElement,
    /** Stands under the rows and opens and closes by its own motion, which the end simply goes along with. */
    private readonly still: readonly HTMLElement[],
    private readonly rows: () => HTMLElement[],
    private readonly on: { wake: () => void; moved: () => void },
  ) {
    this.lines = new LineReveal(list);
    const listen = <K extends keyof HTMLElementEventMap>(type: K, fn: (event: HTMLElementEventMap[K]) => void) => {
      scroll.addEventListener(type, fn, { passive: true });
      this.offs.push(() => scroll.removeEventListener(type, fn));
    };
    const stay = () => void (this.opened = undefined);
    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const) listen(type, stay);
    listen('wheel', (event) => {
      if (event.deltaY < 0 && !event.ctrlKey && !this.innerTakes(event.target)) this.release();
    });
    listen('touchstart', (event) => void (this.touchY = event.touches[0]?.clientY ?? 0));
    listen('touchmove', (event) => {
      if ((event.touches[0]?.clientY ?? 0) - this.touchY > 4 && !this.innerTakes(event.target)) this.release();
    });
    listen('keydown', (event) => {
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable]')) return;
      if (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || (event.key === ' ' && event.shiftKey)) this.release();
    });
    listen('pointerdown', (event) => void (this.pressed = event.pointerType === 'mouse' && event.button === 0));
    listen('scroll', () => this.scrolled());
    const lift = () => {
      if (!this.pressed) return;
      this.pressed = false;
      this.adrift = true;
      const selection = getSelection();
      if (selection && !selection.isCollapsed && scroll.contains(selection.anchorNode)) this.detach();
      this.on.wake();
    };
    for (const type of ['pointerup', 'pointercancel'] as const) void (window.addEventListener(type, lift, true), this.offs.push(() => window.removeEventListener(type, lift, true)));
  }
  get following(): boolean {
    return this.attached;
  }
  /** The end is all but on screen. */
  get arrived(): boolean {
    return !this.attached || this.lag < 4;
  }
  get distance(): number {
    return this.end() - this.scroll.scrollTop;
  }
  private end(): number {
    // Lifting what stands under the list makes the page look shorter than it is.
    return Math.max(0, (this.cover ? this.layout.bottom : this.scroll.scrollHeight) - this.scroll.clientHeight);
  }
  private measure(): Layout {
    let last: HTMLElement | undefined;
    for (let el = this.list.lastElementChild; el; el = el.previousElementSibling)
      if (el instanceof HTMLElement && !el.hidden) {
        last = el;
        break;
      }
    let foot: HTMLElement = this.list;
    for (let el = this.scroll.lastElementChild; el && el !== this.list; el = el.previousElementSibling)
      if (el instanceof HTMLElement && el.offsetHeight) {
        foot = el;
        break;
      }
    const list = this.list.offsetHeight;
    return {
      width: this.list.offsetWidth,
      bottom: foot.offsetTop + foot.offsetHeight + Number.parseFloat(getComputedStyle(this.scroll).paddingBottom) - this.slack,
      list,
      still: this.still.reduce((sum, el) => sum + (el.hidden ? 0 : el.offsetHeight + Number.parseFloat(getComputedStyle(el).marginTop)), 0),
      ...(last ? { last } : {}),
      lastTop: last ? last.offsetTop - this.list.offsetTop : 0,
    };
  }
  /**
   * Takes in what changed since the last frame. Only what was added has to be caught up with: text that wraps
   * differently, or rows that fold away, leave the end where it is.
   */
  private grow(): void {
    const was = this.layout;
    const now = this.measure();
    this.layout = now;
    if (now.width !== was.width) {
      this.lines.open(now.list);
      return;
    }
    const foot = now.bottom - now.list - now.still - (was.bottom - was.list - was.still);
    if (now.list < was.list) {
      // Text only gets shorter above the end, so what is still to be shown moves up with it.
      this.lines.shift(now.list - was.list);
      this.lag += Math.max(0, foot);
      return;
    }
    const kept = !!was.last && was.last.parentElement === this.list && !was.last.hidden;
    const lastTop = kept && was.last ? was.last.offsetTop - this.list.offsetTop : was.lastTop;
    const above = lastTop - was.lastTop;
    const below = now.list - lastTop - (was.list - was.lastTop);
    this.cover = Math.max(0, this.cover + below);
    if (above) this.lines.shift(above);
    this.lag = Math.max(this.cover - this.slack, this.lag + below + Math.max(0, above) + Math.max(0, foot));
  }
  /** True while lines are still fading in. */
  private show(ms = 0, top?: number): boolean {
    const { clientHeight } = this.scroll;
    const px = (value: number) => Math.round(value * devicePixelRatio) / devicePixelRatio;
    const cover = px(this.cover);
    const lift = cover ? `translateY(${-cover}px)` : '';
    for (let el = this.list.nextElementSibling; el; el = el.nextElementSibling) if (el instanceof HTMLElement && el.style.transform !== lift) el.style.transform = lift;
    if (this.attached && !this.pressed) this.write(top === undefined ? Math.max(0, this.layout.bottom - clientHeight - cover - px(this.lag - this.cover)) : px(top));
    if (!ms) return this.lines.open(this.layout.list), false;
    return this.lines.update(this.layout.list, cover ? this.layout.list - cover + ROOM_PX : this.layout.list, ms);
  }
  private innerTakes(target: EventTarget | null): boolean {
    for (let el = target instanceof Element ? target : null; el && el !== this.scroll; el = el.parentElement) if (el.scrollTop > 0) return true;
    return false;
  }
  private release(): void {
    if (this.scroll.scrollTop > 0) this.detach();
  }
  private write(top: number): void {
    void ((this.scroll.scrollTop = top), (this.x = top));
  }
  private scrolled(): void {
    if (!this.scroll.clientHeight) return;
    const top = this.scroll.scrollTop;
    const mine = Math.abs(top - this.x) < 1.5;
    const by = top - this.x;
    const { scrollHeight } = this.scroll;
    const most = scrollHeight - this.scroll.clientHeight;
    // A shorter page or a taller view leaves the old place out of range, and the browser moves it.
    const clamped = this.x > most && most - top <= AT_END_PX;
    if (!mine) {
      this.x = top;
      if (this.attached && by < 0 && !clamped) this.detach();
      else if (!this.attached && by > 0 && this.distance <= REJOIN_PX) this.attach();
      else this.adrift = !clamped;
    }
    if (!this.attached) this.anchor = this.capture();
    this.on.moved();
  }
  /** The rows on screen and where they are, first one first. */
  private capture(): Anchor {
    const rows = this.rows();
    const box = this.scroll.getBoundingClientRect();
    let low = 0;
    let high = rows.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (rows[mid].getBoundingClientRect().bottom > box.top + 1) high = mid;
      else low = mid + 1;
    }
    const anchor: Anchor = [];
    for (let i = low; i < rows.length; i++) {
      const { top } = rows[i].getBoundingClientRect();
      if (top > box.bottom) break;
      anchor.push({ row: rows[i], offset: top - box.top });
    }
    return anchor;
  }
  private restore(anchor: Anchor): boolean {
    const held = anchor.find(({ row }) => row.isConnected && row.offsetHeight > 0);
    if (!held) return false;
    const by = held.row.getBoundingClientRect().top - this.scroll.getBoundingClientRect().top - held.offset;
    if (Math.abs(by) >= 0.5) this.write(this.scroll.scrollTop + by);
    return true;
  }
  /** First row the reader has on screen, when they have left the end. */
  get reading(): HTMLElement[] {
    return this.attached ? [] : this.anchor.map(({ row }) => row);
  }
  private attach(): void {
    void ((this.attached = true), (this.adrift = true), this.on.wake());
  }
  detach(): void {
    if (!this.attached) return;
    void ((this.attached = false), (this.x = this.scroll.scrollTop), (this.anchor = this.capture()), this.on.moved());
  }
  /** Changes the transcript without moving what the reader is looking at. */
  hold(change: () => void): void {
    const anchor = this.attached ? undefined : this.capture();
    change();
    if (anchor) void (this.restore(anchor), (this.anchor = this.capture()));
  }
  /**
   * Folds rows away while following. Rows and page move on one clock, so every row goes straight from where it
   * is to where it ends up.
   */
  fold(change: () => void): void {
    if (!this.attached || this.pressed || reducedMotion() || !this.scroll.clientHeight) {
      this.hold(change);
      return;
    }
    this.unfold();
    const anchor = this.capture();
    const before = newestFold();
    change();
    // Rows out of sight are gone at once; what is on screen starts from where it was.
    this.restore(anchor);
    const from = this.scroll.scrollTop;
    const clock = newestFold();
    if (!clock || clock === before) return;
    const spare = afterFolds(() => this.measure()).bottom - this.scroll.clientHeight;
    void ((this.folds = { clock, from, to: Math.max(0, spare), cover: this.cover }), this.pad(Math.max(0, -spare)), this.on.wake());
  }
  private pad(px: number): void {
    if (this.slack === px) return;
    this.scroll.style.paddingBottom = '';
    this.slack = px;
    if (px) this.scroll.style.paddingBottom = `${Number.parseFloat(getComputedStyle(this.scroll).paddingBottom) + px}px`;
  }
  private unfold(): void {
    if (!this.folds) return;
    void ((this.folds = undefined), this.pad(0));
  }
  private stepFold(): boolean {
    const { folds } = this;
    if (!folds) return false;
    const done = folds.clock.effect?.getComputedTiming().progress ?? 1;
    this.layout = this.measure();
    if (this.attached) void ((this.cover = folds.cover * (1 - done)), (this.lag = this.cover), (this.v = 0), this.show(0, folds.from + (folds.to - folds.from) * done));
    if (done < 1) return true;
    void (this.unfold(), (this.adrift = true));
    return true;
  }
  /** Something changed size by itself: a picture arrived, a fold is moving. */
  relaid(): void {
    if (this.attached) this.on.wake();
    else this.restore(this.anchor);
  }
  resized(): void {
    const { clientWidth: width, clientHeight: height } = this.scroll;
    const was = this.view;
    this.view = { width, height };
    if (width === was.width && height === was.height) return;
    if (this.folds && width === was.width) {
      const by = was.height - height;
      void ((this.folds.from = Math.max(0, this.folds.from + by)), (this.folds.to = Math.max(0, this.folds.to + by)), this.stepFold());
      return;
    }
    this.unfold();
    this.layout = this.measure();
    if (this.attached) void (this.keepRoom(height), this.show());
    else this.restore(this.anchor);
  }
  /** A sent message empties its box and lands a moment later: the page must not drop and rise again in between. */
  private keepRoom(height: number): void {
    if (!this.sent || performance.now() > this.sent.until || !this.sent.top) return;
    const lag = this.layout.bottom - height - this.sent.top;
    if (lag >= 0) return;
    void ((this.lag = lag), (this.v = 0), this.pad(Math.max(this.slack, this.cover - lag)), this.on.wake());
  }
  /** The reader sent a message: follow it, from where the page stands. */
  follow(): void {
    if (!this.attached || reducedMotion()) this.jump();
    else this.sent = { top: this.scroll.scrollTop < this.x ? this.x : this.scroll.scrollTop, until: performance.now() + SENT_MS };
  }
  snap(): void {
    void (this.unfold(), this.pad(0));
    void ((this.attached = true), (this.adrift = false), (this.lag = 0), (this.cover = 0), (this.v = 0), (this.layout = this.measure()), this.show(), this.on.moved());
  }
  jump(): void {
    void (this.attach(), this.on.moved());
  }
  /** The reader opened `el`: brings what it shows into view, without pushing its own line off the top. */
  reveal(el: HTMLElement): void {
    void (this.detach(), (this.opened = { el, left: REVEAL_MS, v: 0 }), this.on.wake());
  }
  private makeRoom(ms: number): boolean {
    const { opened } = this;
    if (!opened) return false;
    const port = this.scroll.getBoundingClientRect();
    const box = opened.el.getBoundingClientRect();
    const top = this.scroll.scrollTop;
    const by = Math.min(box.bottom - port.bottom + REVEAL_MARGIN, box.top - port.top - REVEAL_MARGIN, this.end() - top);
    opened.left -= ms;
    if (by > 0.5) {
      const next = reducedMotion() ? { x: top + by, v: 0 } : approach(top, opened.v, top + by, Math.min(ms, 64) / 1000);
      void (this.write(next.x), (opened.v = next.v), (this.anchor = this.capture()));
    } else if (opened.left <= 0) this.opened = undefined;
    return !!this.opened;
  }
  /** A disclosure closed again and left the reader at the end. */
  rejoin(): void {
    if (!this.attached && this.distance <= AT_END_PX) void (this.attach(), this.on.moved());
  }
  /** The reply is complete: what is left of it should be read right away. */
  hasten(): void {
    void ((this.haste = {}), this.on.wake());
  }
  /** Moves one frame towards the end; true while there is more to do. */
  step(ms: number): boolean {
    const { clientHeight } = this.scroll;
    if (!clientHeight) return false;
    if (this.stepFold()) return true;
    const follows = this.attached && !this.pressed;
    if (follows || (!this.pressed && !this.opened)) this.grow();
    else this.layout = this.measure();
    // Away from the end the page stays put, and only what stands under the rows makes way for new ones.
    if (!follows) this.lag = this.cover;
    if (follows && this.adrift) void ((this.adrift = false), (this.lag = Math.max(this.cover, this.layout.bottom - clientHeight - this.scroll.scrollTop)));
    if (this.haste) this.haste.pace ??= hastyPace(Math.max(1, this.lag));
    const gap = Math.max(Math.abs(this.lag), this.cover);
    const waits = follows && this.lag < 0 && !this.cover && !!this.sent && performance.now() < this.sent.until;
    if (gap < 0.5 || reducedMotion()) void ((this.lag = 0), (this.cover = 0), (this.v = 0), this.pad(0));
    else if (!waits) {
      const next = approach(-gap, this.v, 0, Math.min(ms, 64) / 1000, this.haste?.pace);
      void ((this.cover *= -next.x / gap), (this.lag *= -next.x / gap), (this.v = next.v));
    }
    const fading = this.show(reducedMotion() ? 0 : this.haste ? ms * 2 : ms);
    if (!this.lag && !fading) this.haste = undefined;
    const opening = !this.attached && this.makeRoom(ms);
    return !!this.lag || !!this.cover || opening || fading;
  }
  park(): ParkedSpot {
    return { following: this.attached, anchor: this.attached ? [] : this.capture() };
  }
  unpark(spot: ParkedSpot): void {
    if (spot.following || !this.restore(spot.anchor)) this.snap();
    else void ((this.attached = false), (this.anchor = this.capture()), this.on.moved());
  }
  dispose(): void {
    for (const off of this.offs) off();
  }
}
