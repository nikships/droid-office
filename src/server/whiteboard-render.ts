import { Engine } from './rust-engine.js';
import type { Browser } from 'playwright-core';
import type { WhiteboardRendererStatus } from '../shared/protocol.js';
import { sameKey, type CardRenders, type PinnedCard, type RenderImage, type RenderKey, type RenderOutcome, type WhiteboardRenderer } from './whiteboard.js';
import { BrowserLifecycle, createOfficeBlocker } from './whiteboard-render/browser-lifecycle.js';
import { deleteCachedRender, pruneCachedRenders, readCachedRender, writeCachedRender } from './whiteboard-render/cache.js';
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
const DEBOUNCE_MS = 400;
const RENDER_TIMEOUT_MS = 45_000;
const SETTLE_MS = 10_000;
type Job = { floor: FloorRenderer; slot: Slot };
export class RenderEngine implements WhiteboardRenderers {
  private readonly floors = new Set<FloorRenderer>();
  private readonly scheduler: Engine;
  private readonly jobs = new Map<number, Job>();
  private nextToken = 0;
  private closed = false;
  private readonly now: () => number;
  private readonly lifecycle: BrowserLifecycle;
  constructor(private readonly opts: RenderEngineOptions = {}) {
    this.scheduler = new Engine('renderer', { concurrency: opts.concurrency, maxQueue: opts.maxQueue });
    void ((this.now = opts.now ?? Date.now), (this.lifecycle = new BrowserLifecycle(opts, this.now, () => this.retryWaiting())));
  }
  floor(floorId: string, hooks: FloorHooks = {}): FloorRenderer {
    const f = new FloorRenderer(this, floorId, hooks);
    return this.floors.add(f), f;
  }
  status(): WhiteboardRendererStatus {
    return this.lifecycle.status();
  }
  async close(): Promise<void> {
    void ((this.closed = true), this.lifecycle.clearIdleClose());
    for (const f of [...this.floors]) f.stop();
    this.scheduler.call('close');
    this.jobs.clear();
    await this.lifecycle.close();
  }
  private scheduleIdleClose() {
    this.lifecycle.scheduleIdleClose(() => this.scheduler.call<boolean>('idle'));
  }
  dropFloor(f: FloorRenderer) {
    this.floors.delete(f);
  }
  register(floor: FloorRenderer, slot: Slot) {
    slot.token = ++this.nextToken;
    this.jobs.set(slot.token, { floor, slot });
  }
  dequeue(slot: Slot) {
    this.scheduler.call('dequeue', slot.token);
    this.jobs.delete(slot.token);
  }
  changed(f: FloorRenderer, slot: Slot, key: RenderKey, pin: () => PinnedCard | undefined) {
    void ((slot.wanted = key), (slot.pin = pin), clearTimeout(slot.timer), (slot.timer = undefined));
    if (slot.image && sameKey(slot.image.key, key)) return;
    void ((slot.timer = setTimeout(() => void ((slot.timer = undefined), this.enqueue(f, slot)), this.opts.debounceMs ?? DEBOUNCE_MS)), slot.timer.unref?.());
  }
  async renderRead(f: FloorRenderer, slot: Slot, pin: PinnedCard, timeoutMs: number): Promise<RenderOutcome> {
    if (slot.image && sameKey(slot.image.key, pin.key)) return { ok: true, image: slot.image };
    void (this.lifecycle.clearIdleClose(), this.scheduler.call('beginRead'));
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
      void (this.scheduler.call('endRead'), this.pump(), this.scheduleIdleClose());
    }
  }
  private enqueue(f: FloorRenderer, slot: Slot) {
    if (this.closed || f.stopped || f.slot(slot.id, false) !== slot) return;
    this.lifecycle.clearIdleClose();
    const skipped = this.scheduler.call<{ skipped: number; message: string } | null>('enqueue', slot.token);
    if (skipped) {
      const old = this.jobs.get(skipped.skipped);
      if (old) {
        old.slot.error = { message: skipped.message, at: this.now(), rev: old.slot.image?.rev ?? 0 };
        old.floor.hooks.onRendered?.(old.slot.id);
      }
    }
    this.pump();
  }
  private pump() {
    while (!this.closed) {
      const token = this.scheduler.call<number | null>('next');
      if (token === null) return;
      const job = this.jobs.get(token);
      if (job) void this.background(job);
      else this.scheduler.call('finish', token);
    }
  }
  private async background({ floor: f, slot }: Job) {
    let pin: PinnedCard | undefined;
    try {
      let unavailable: string | undefined;
      try {
        await this.lifecycle.prepare();
      } catch (err) {
        unavailable = errorText(err);
      }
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
      if (this.scheduler.call<boolean>('finish', slot.token)) this.enqueue(f, slot);
      void (this.pump(), this.scheduleIdleClose());
    }
  }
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
      return ac.abort(), this.settle(f, slot, pin, { ok: false, error: `The card couldn't be rendered: ${errorText(err)}` });
    }
    if (cap === TIMEOUT) return ac.abort(), this.settle(f, slot, pin, { ok: false, error: `The card didn't finish rendering within ${seconds(timeoutMs)} (its page kept loading or running scripts). The last good image is kept.` });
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
    if (differ.length && !f.stopped)
      try {
        f.hooks.resolveMarks?.(pin.card.id, pin.key, differ);
      } catch (err) {
        console.error(`droid-office: the Whiteboard couldn't record which marks are detached: ${(err as Error).message}`);
      }
    return out;
  }
  private settle(f: FloorRenderer, slot: Slot, pin: PinnedCard, out: RenderOutcome): RenderOutcome {
    if (this.closed || f.stopped || f.slot(slot.id, false) !== slot) return out;
    const decision = this.scheduler.call<{ accept: boolean; clearError: boolean }>('settle', { success: out.ok, rev: pin.rev, image: slot.image?.rev, error: slot.error?.rev });
    if (!decision.accept) return out;
    if (out.ok) {
      slot.image = out.image;
      if (decision.clearError) slot.error = undefined;
      f.persist(out.image);
    } else {
      slot.error = { message: out.error, at: this.now(), rev: pin.rev };
    }
    try {
      f.hooks.onRendered?.(slot.id);
    } catch (err) {
      console.error(`droid-office: a Whiteboard render couldn't be announced: ${(err as Error).message}`);
    }
    return out;
  }
  private retryWaiting() {
    for (const f of this.floors) for (const slot of f.slots()) if (slot.pin && slot.wanted && (!slot.image || !sameKey(slot.image.key, slot.wanted))) this.enqueue(f, slot);
  }
}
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
    const image = s?.image ?? (!this.stopped && this.hooks.cacheDir ? readCachedRender(this.hooks.cacheDir, cardId) : undefined);
    return { ...(image ? { image } : {}), ...(s?.error ? { error: s.error } : {}) };
  }
  forget(cardId: string): void {
    this.dropSlot(cardId, true);
  }
  prune(keepCardIds: ReadonlySet<string>): void {
    if (this.hooks.cacheDir) pruneCachedRenders(this.hooks.cacheDir, keepCardIds);
  }
  persist(image: RenderImage): void {
    if (this.hooks.cacheDir) writeCachedRender(this.hooks.cacheDir, image);
  }
  private dropSlot(cardId: string, deleteDisk: boolean): void {
    const s = this.cards.get(cardId);
    if (s) void (clearTimeout(s.timer), this.engine.dequeue(s), this.cards.delete(cardId));
    if (deleteDisk && this.hooks.cacheDir) deleteCachedRender(this.hooks.cacheDir, cardId);
  }
  stop(): void {
    if (this.stopped) return;
    for (const id of [...this.cards.keys()]) this.dropSlot(id, false);
    void ((this.stopped = true), this.engine.dropFloor(this));
  }
  slot(cardId: string, make = true): Slot | undefined {
    let s = this.cards.get(cardId);
    if (!s && make) {
      const cached = this.hooks.cacheDir ? readCachedRender(this.hooks.cacheDir, cardId) : undefined;
      void ((s = { id: cardId, ...(cached ? { image: cached } : {}), token: 0 }), this.cards.set(cardId, s), this.engine.register(this, s));
    }
    return s;
  }
  slots(): Slot[] {
    return [...this.cards.values()];
  }
}
