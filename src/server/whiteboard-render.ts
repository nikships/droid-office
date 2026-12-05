// The Whiteboard's renderer (docs/whiteboard.md, "Rendering"): turns pinned cards into PNGs with the
// pinned headless Chromium in whiteboard-browser.ts. One RenderEngine serves the whole office; each
// floor's store gets its own FloorRenderer view of it (`engine.floor(id, hooks)`), which is the
// WhiteboardRenderer the store calls.
//
// One render:
//   - A fresh isolated context (whiteboard-browser.ts: no permissions, no service workers, no
//     downloads), with the office's own addresses blocked. Its one permission is local network
//     access for the harness, so a card reaches the owner's network as it does in the window.
//   - A harness page on an internal origin (HARNESS_ORIGIN, answered by route interception, never the
//     network) that loads the card exactly as the window does: `<iframe sandbox="${CARD_SANDBOX}"
//     allow="">` on the card's page, served byte for byte by `pin.serve(rel)` with CARD_HEADERS, so the
//     frame's origin is opaque. The harness speaks the bridge as host (source and nonce checked):
//     init with rendering: true, the snapshot's state, mode 'use', width CANONICAL_WIDTH.
//   - Settling: the SDK's ready, the frame's fonts, network quiet and a quiet period of DOM
//     mutations, each bounded by the settle limit. Then the frame grows to the page's height.
//   - Marks: `locate` for every anchor, then the card module's placement records (point plus box;
//     a comment is a pin centered on its point) drawn over the frame. A canvas card has no frame:
//     its marks are drawn at those records' bounds plus CANVAS_MARGIN (48; the window fits with 80).
//   - Capture: TILE_HEIGHT-tall PNG tiles top to bottom, at most MAX_TILES (the cap), and a thumb of
//     the top THUMB_SOURCE region at half size, all at device scale 1.
//
// The whole render has a hard timeout. One that fails or times out keeps the card's last good image
// and records the error. A finished image becomes the card's latest only if nothing newer (by board
// revision) finished first.

import type { Browser } from 'playwright-core';
import type { WhiteboardRendererStatus } from '../shared/protocol.js';
import { sameKey, type CardRenders, type PinnedCard, type RenderImage, type RenderKey, type RenderOutcome, type WhiteboardRenderer } from './whiteboard.js';
import { BrowserLifecycle, createOfficeBlocker } from './whiteboard-render/browser-lifecycle.js';
import { capture } from './whiteboard-render/capture.js';
import { capRenderMediaRange } from './whiteboard-render/harness.js';
import { canvasPlan } from './whiteboard-render/marks.js';
import {
  CANVAS_MARGIN,
  MAX_TILES,
  THUMB_WIDTH,
  TILE_HEIGHT,
  TIMEOUT,
  errorText,
  seconds,
  within,
  type Capture,
  type CaptureOptions,
  type FloorHooks,
  type RenderEngineOptions,
  type Slot,
  type WhiteboardRenderers,
} from './whiteboard-render/types.js';

export { CANVAS_MARGIN, THUMB_WIDTH, canvasPlan, capRenderMediaRange, type Capture, type CaptureOptions, type FloorHooks, type RenderEngineOptions, type WhiteboardRenderers };

/** Changes after which a card is rendered again wait this long for the next one. */
const DEBOUNCE_MS = 400;
/** Background renders running at once, across every floor. */
const CONCURRENCY = 2;
/** Cards waiting for a background render, across every floor; the oldest gives way. */
const MAX_QUEUE = 64;
/** A background render's hard timeout. A read's comes with the read. */
const RENDER_TIMEOUT_MS = 45_000;
/** The longest a render waits for a page to settle before it captures it as it is. */
const SETTLE_MS = 10_000;

interface Job {
  floor: FloorRenderer;
  slot: Slot;
}

/** Renders every floor's cards with one browser, one queue and one status. */
export class RenderEngine implements WhiteboardRenderers {
  private readonly floors = new Set<FloorRenderer>();
  private readonly queue: Job[] = [];
  private active = 0;
  private closed = false;
  private readonly now: () => number;
  private readonly lifecycle: BrowserLifecycle;

  constructor(private readonly opts: RenderEngineOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.lifecycle = new BrowserLifecycle(opts, this.now, () => this.retryWaiting());
  }

  floor(floorId: string, hooks: FloorHooks = {}): FloorRenderer {
    const f = new FloorRenderer(this, floorId, hooks);
    this.floors.add(f);
    return f;
  }

  /** Whether renders can happen, and why not: never throws. */
  status(): WhiteboardRendererStatus {
    return this.lifecycle.status();
  }

  /** Stops every floor's renders and the browser. */
  async close(): Promise<void> {
    this.closed = true;
    this.lifecycle.clearIdleClose();
    for (const f of [...this.floors]) f.stop();
    this.queue.length = 0;
    await this.lifecycle.close();
  }

  private scheduleIdleClose() {
    this.lifecycle.scheduleIdleClose(() => this.active === 0 && this.queue.length === 0);
  }

  // ---- For FloorRenderer ----

  /** @internal */
  dropFloor(f: FloorRenderer) {
    this.floors.delete(f);
    for (let i = this.queue.length - 1; i >= 0; i--) if (this.queue[i].floor === f) this.queue.splice(i, 1);
  }

  /** @internal */
  dequeue(f: FloorRenderer, slot: Slot) {
    const i = this.queue.findIndex((j) => j.floor === f && j.slot === slot);
    if (i >= 0) this.queue.splice(i, 1);
    slot.queued = false;
  }

  /** @internal A card changed: render it again once it has been quiet for the debounce. */
  changed(f: FloorRenderer, slot: Slot, key: RenderKey, pin: () => PinnedCard | undefined) {
    slot.wanted = key;
    slot.pin = pin;
    clearTimeout(slot.timer);
    slot.timer = undefined;
    if (slot.image && sameKey(slot.image.key, key)) return;
    slot.timer = setTimeout(() => {
      slot.timer = undefined;
      this.enqueue(f, slot);
    }, this.opts.debounceMs ?? DEBOUNCE_MS);
    slot.timer.unref?.();
  }

  /** @internal A read's render of exactly this snapshot (or the cached image of exactly it). */
  async renderRead(f: FloorRenderer, slot: Slot, pin: PinnedCard, timeoutMs: number): Promise<RenderOutcome> {
    if (slot.image && sameKey(slot.image.key, pin.key)) return { ok: true, image: slot.image };
    this.lifecycle.clearIdleClose();
    this.active++;
    const start = this.now();
    try {
      try {
        const ready = await within(this.lifecycle.prepare(), timeoutMs);
        if (ready === TIMEOUT) return this.settle(f, slot, pin, { ok: false, error: this.status().reason ?? `Chromium wasn't ready within ${seconds(timeoutMs)}` });
      } catch (err) {
        return this.settle(f, slot, pin, { ok: false, error: errorText(err) });
      }
      return await this.run(f, slot, pin, Math.max(1000, timeoutMs - (this.now() - start)));
    } finally {
      this.active--;
      this.scheduleIdleClose();
    }
  }

  private enqueue(f: FloorRenderer, slot: Slot) {
    if (this.closed || f.stopped || f.slot(slot.id, false) !== slot) return;
    this.lifecycle.clearIdleClose();
    if (slot.running) {
      slot.dirty = true;
      return;
    }
    if (slot.queued) return;
    slot.queued = true;
    this.queue.push({ floor: f, slot });
    const max = this.opts.maxQueue ?? MAX_QUEUE;
    while (this.queue.length > max) {
      const old = this.queue.shift()!;
      old.slot.queued = false;
      // It renders again on its next change; until then it says why it's behind.
      old.slot.error = { message: `The renderer had more than ${max} cards waiting, so this one was skipped; it renders again on its next change.`, at: this.now(), rev: old.slot.image?.rev ?? 0 };
      old.floor.hooks.onRendered?.(old.slot.id);
    }
    this.pump();
  }

  private pump() {
    const max = this.opts.concurrency ?? CONCURRENCY;
    while (!this.closed && this.active < max && this.queue.length) {
      const job = this.queue.shift()!;
      job.slot.queued = false;
      void this.background(job);
    }
  }

  private async background({ floor: f, slot }: Job) {
    this.active++;
    slot.running = true;
    let pin: PinnedCard | undefined;
    try {
      let unavailable: string | undefined;
      try {
        await this.lifecycle.prepare();
      } catch (err) {
        unavailable = errorText(err);
      }
      // Pinned only now, so a render that waited for the download shows the card as it is.
      if (this.closed || f.stopped || f.slot(slot.id, false) !== slot) return;
      pin = slot.pin?.();
      if (!pin) return;
      if (slot.image && sameKey(slot.image.key, pin.key)) return;
      if (unavailable) this.settle(f, slot, pin, { ok: false, error: unavailable });
      else await this.run(f, slot, pin, this.opts.timeoutMs ?? RENDER_TIMEOUT_MS);
    } catch (err) {
      if (pin) this.settle(f, slot, pin, { ok: false, error: errorText(err) });
    } finally {
      pin?.release();
      this.active--;
      slot.running = false;
      if (slot.dirty) {
        slot.dirty = false;
        this.enqueue(f, slot);
      }
      this.pump();
      this.scheduleIdleClose();
    }
  }

  /** One render of `pin` with a hard timeout; whatever comes of it is settled into the card's slot. */
  private async run(f: FloorRenderer, slot: Slot, pin: PinnedCard, timeoutMs: number): Promise<RenderOutcome> {
    const ac = new AbortController();
    const o: CaptureOptions = {
      signal: ac.signal,
      settleMs: Math.min(this.opts.settleMs ?? SETTLE_MS, Math.max(500, timeoutMs / 2)),
      tileHeight: this.opts.tileHeight ?? TILE_HEIGHT,
      maxTiles: this.opts.maxTiles ?? MAX_TILES,
      blocked: createOfficeBlocker(this.opts.office),
    };
    const work = (async () => {
      const browser = this.opts.capture ? undefined : await this.lifecycle.prepare();
      return this.opts.capture ? this.opts.capture(pin, o) : capture(browser as Browser, pin, o);
    })();
    let cap: Capture | typeof TIMEOUT;
    try {
      cap = await within(work, timeoutMs);
    } catch (err) {
      ac.abort();
      return this.settle(f, slot, pin, { ok: false, error: `The card couldn't be rendered: ${errorText(err)}` });
    }
    if (cap === TIMEOUT) {
      ac.abort();
      return this.settle(f, slot, pin, { ok: false, error: `The card didn't finish rendering within ${seconds(timeoutMs)} (its page kept loading or running scripts). The last good image is kept.` });
    }
    const image: RenderImage = {
      key: pin.key,
      rev: pin.rev,
      at: this.now(),
      width: cap.width,
      height: cap.height,
      tiles: cap.tiles,
      tileHeight: cap.tileHeight,
      ...(cap.capped ? { capped: cap.capped } : {}),
      ...(cap.thumb ? { thumb: cap.thumb } : {}),
      ...(cap.origin && (cap.origin.x || cap.origin.y) ? { origin: cap.origin } : {}),
      ...(cap.scale !== undefined && cap.scale !== 1 ? { scale: cap.scale } : {}),
      marks: cap.marks,
    };
    const out = this.settle(f, slot, pin, { ok: true, image });
    const live = (id: string) => [...pin.card.threads, ...pin.card.stickies, ...pin.card.pictures].find((m) => m.id === id);
    const differ = cap.verdicts.filter((v) => {
      const m = live(v.id);
      return !!m && !!m.detached !== v.detached;
    });
    if (differ.length && !f.stopped) {
      try {
        f.hooks.resolveMarks?.(pin.card.id, pin.key, differ);
      } catch (err) {
        console.error(`droid-office: the Whiteboard couldn't record which marks are detached: ${(err as Error).message}`);
      }
    }
    return out;
  }

  /**
   * Keeps what a render came to, if it's the newest thing known about the card: a success becomes the
   * latest image unless a newer one finished first; a failure is the last error unless something newer
   * finished, and the last good image stays.
   */
  private settle(f: FloorRenderer, slot: Slot, pin: PinnedCard, out: RenderOutcome): RenderOutcome {
    if (this.closed || f.stopped || f.slot(slot.id, false) !== slot) return out;
    if (out.ok) {
      if (slot.image && slot.image.rev >= out.image.rev) return out;
      slot.image = out.image;
      if (slot.error && slot.error.rev <= out.image.rev) slot.error = undefined;
    } else {
      if (slot.image && slot.image.rev >= pin.rev) return out;
      if (slot.error && slot.error.rev > pin.rev) return out;
      slot.error = { message: out.error, at: this.now(), rev: pin.rev };
    }
    try {
      f.hooks.onRendered?.(slot.id);
    } catch (err) {
      console.error(`droid-office: a Whiteboard render couldn't be announced: ${(err as Error).message}`);
    }
    return out;
  }

  /** Renders that failed while the browser was down go again once it's up. */
  private retryWaiting() {
    for (const f of this.floors) {
      for (const slot of f.slots()) {
        if (slot.pin && slot.wanted && (!slot.image || !sameKey(slot.image.key, slot.wanted))) this.enqueue(f, slot);
      }
    }
  }
}

/** One floor's view of the engine: the WhiteboardRenderer its store calls. */
export class FloorRenderer implements WhiteboardRenderer {
  stopped = false;
  private readonly cards = new Map<string, Slot>();

  constructor(
    private readonly engine: RenderEngine,
    readonly floorId: string,
    readonly hooks: FloorHooks,
  ) {}

  status(): WhiteboardRendererStatus {
    return this.engine.status();
  }

  async render(pin: PinnedCard, opts: { timeoutMs: number }): Promise<RenderOutcome> {
    if (this.stopped) return { ok: false, error: 'This floor is closing' };
    try {
      return await this.engine.renderRead(this, this.slot(pin.card.id)!, pin, opts.timeoutMs);
    } catch (err) {
      return { ok: false, error: errorText(err) };
    }
  }

  changed(cardId: string, key: RenderKey, pin: () => PinnedCard | undefined): void {
    if (this.stopped) return;
    this.engine.changed(this, this.slot(cardId)!, key, pin);
  }

  latest(cardId: string): CardRenders {
    const s = this.cards.get(cardId);
    return { ...(s?.image ? { image: s.image } : {}), ...(s?.error ? { error: s.error } : {}) };
  }

  forget(cardId: string): void {
    const s = this.cards.get(cardId);
    if (!s) return;
    clearTimeout(s.timer);
    this.engine.dequeue(this, s);
    this.cards.delete(cardId);
  }

  stop(): void {
    if (this.stopped) return;
    for (const id of [...this.cards.keys()]) this.forget(id);
    this.stopped = true;
    this.engine.dropFloor(this);
  }

  /** @internal */
  slot(cardId: string, make = true): Slot | undefined {
    let s = this.cards.get(cardId);
    if (!s && make) {
      s = { id: cardId, queued: false, running: false, dirty: false };
      this.cards.set(cardId, s);
    }
    return s;
  }

  /** @internal */
  slots(): Slot[] {
    return [...this.cards.values()];
  }
}
