import type { KittyControlParams, KittyImageFormat, KittyImageRecord, KittyPlaceRequest, KittyProcessResult, KittyStoreCheckpoint } from './graphics-types.js';
import { b64ChunkedApc, formatKittyReply, parseKittyControl, validFormat } from './graphics-wire.js';

const MAX_STORED_IMAGES = 64;
const MAX_IMAGE_B64_CHARS = 32 * 1024 * 1024;
const MAX_STORE_B64_CHARS = 48 * 1024 * 1024;
const FIRST_AUTO_IMAGE_ID = 0x7f000001;

/**
 * Stateful Kitty graphics store for a single terminal: reassembles `m=1..0` chunked uploads,
 * answers `a=q` / `OK` / `EINVAL` / `ENOENT` replies, enforces bounded LRU memory, and serializes
 * stored images for late-attaching snapshots.
 */
export class KittyGraphicsStore {
  private readonly images = new Map<number, KittyImageRecord>();
  private totalChars = 0;
  private nextAutoId = FIRST_AUTO_IMAGE_ID;
  private pendingParams: KittyControlParams | null = null;
  private pendingChunks: string[] = [];
  private pendingChars = 0;

  reset(): void {
    this.images.clear();
    this.totalChars = 0;
    this.pendingParams = null;
    this.pendingChunks = [];
    this.pendingChars = 0;
  }

  get(id: number): KittyImageRecord | undefined {
    return this.images.get(id >>> 0);
  }

  values(): IterableIterator<KittyImageRecord> {
    return this.images.values();
  }

  get size(): number {
    return this.images.size;
  }

  checkpoint(): KittyStoreCheckpoint | undefined {
    if (!this.images.size && !this.pendingParams && this.nextAutoId === FIRST_AUTO_IMAGE_ID) return;
    const checkpoint: KittyStoreCheckpoint = { images: Array.from(this.images.values()), nextAutoId: this.nextAutoId };
    if (this.pendingParams) {
      const { rawKeys, ...params } = this.pendingParams;
      checkpoint.pending = { params, keys: Array.from(rawKeys ?? []), data: this.pendingChunks.join('') };
    }
    return checkpoint;
  }

  restore(checkpoint?: KittyStoreCheckpoint): void {
    this.reset();
    this.nextAutoId = FIRST_AUTO_IMAGE_ID;
    if (!checkpoint) return;
    for (const image of checkpoint.images) this.storeImage(image);
    this.nextAutoId = checkpoint.nextAutoId;
    const pending = checkpoint.pending;
    if (pending) {
      this.pendingParams = { ...pending.params, rawKeys: new Set(pending.keys) };
      this.pendingChunks = pending.data ? [pending.data] : [];
      this.pendingChars = pending.data.length;
    }
  }

  /** Processes one complete `APC G` body (`<header>;<payload>`) and returns any PTY reply + visual effect. */
  processApc(body: string): KittyProcessResult {
    const { params: cur, payload } = parseKittyControl(body);
    const cleanPayload = payload.includes('\n') || payload.includes('\r') ? payload.replace(/[\r\n]+/g, '') : payload;

    // Reassemble multi-chunk (`m=1` ... `m=0`) uploads and animation frames.
    if (this.pendingParams) {
      const merged: KittyControlParams = { ...this.pendingParams };
      if (cur.q !== undefined) merged.q = cur.q;
      if (cur.m !== undefined) merged.m = cur.m;
      this.pendingChars += cleanPayload.length;
      if (this.pendingChars > MAX_IMAGE_B64_CHARS) {
        this.pendingParams = null;
        this.pendingChunks = [];
        this.pendingChars = 0;
        return { reply: formatKittyReply(merged, 'ENOMEM:Image payload too large', false), effect: { type: 'none' } };
      }
      if (cleanPayload) this.pendingChunks.push(cleanPayload);
      if ((cur.m ?? 0) === 1) {
        this.pendingParams = merged;
        return { effect: { type: 'none' } };
      }
      const fullPayload = this.pendingChunks.join('');
      this.pendingParams = null;
      this.pendingChunks = [];
      this.pendingChars = 0;
      return this.execute(merged, fullPayload);
    }

    if (cur.m === 1) {
      this.pendingParams = cur;
      this.pendingChunks = cleanPayload ? [cleanPayload] : [];
      this.pendingChars = cleanPayload.length;
      return { effect: { type: 'none' } };
    }

    return this.execute(cur, cleanPayload);
  }

  private execute(p: KittyControlParams, data: string): KittyProcessResult {
    const action = p.a ?? 't';

    // 1. Capability / validation query (`a=q`): never stores images.
    if (action === 'q') {
      if (p.t && p.t !== 'd') {
        return { reply: formatKittyReply(p, 'EINVAL:Direct transmission only', false), effect: { type: 'query' } };
      }
      if (!validFormat(p.f)) {
        return { reply: formatKittyReply(p, 'EINVAL:Unsupported format', false), effect: { type: 'query' } };
      }
      if (p.o && p.o !== 'z') {
        return { reply: formatKittyReply(p, 'EINVAL:Unsupported compression', false), effect: { type: 'query' } };
      }
      return { reply: formatKittyReply(p, 'OK', true), effect: { type: 'query' } };
    }

    // 2. Delete (`a=d`).
    if (action === 'd') {
      const sel = p.d ?? 'a';
      const lower = sel.toLowerCase();
      const free = sel !== lower || lower === 'a';
      if (lower === 'a') {
        if (sel === 'A') this.clearImages();
        return { effect: { type: 'delete', selector: sel, free: sel === 'A' } };
      }
      if (lower === 'i' && p.i) {
        const id = p.i >>> 0;
        if (sel === 'I' || !p.p) this.removeImage(id);
        return { effect: { type: 'delete', selector: sel, imageId: id, placementId: p.p, free } };
      }
      if (lower === 'n' && p.I) {
        const found = this.findByNumber(p.I);
        if (found && (sel === 'N' || !p.p)) this.removeImage(found.id);
        return { effect: { type: 'delete', selector: sel, imageId: found?.id, placementId: p.p, free } };
      }
      return { effect: { type: 'delete', selector: sel, imageId: p.i, placementId: p.p, z: p.z, free } };
    }

    // 3. Put / display existing image (`a=p`).
    if (action === 'p') {
      const img = p.i ? this.images.get(p.i >>> 0) : p.I ? this.findByNumber(p.I) : undefined;
      if (!img) {
        return { reply: formatKittyReply(p, 'ENOENT:Image not found', false), effect: { type: 'none' } };
      }
      this.touch(img);
      if (p.U === 1) {
        img.unicode = true;
        if (p.c) img.cols = p.c;
        if (p.r) img.rows = p.r;
      }
      const display = this.makePlaceRequest(img.id, p);
      return { reply: formatKittyReply(p, 'OK', true), effect: { type: 'place', image: img, display } };
    }

    // 4. Animation frame (`a=f`).
    if (action === 'f') {
      const img = p.i ? this.images.get(p.i >>> 0) : p.I ? this.findByNumber(p.I) : undefined;
      if (!img) {
        return { reply: formatKittyReply(p, 'ENOENT:Image not found', false), effect: { type: 'none' } };
      }
      if (p.t && p.t !== 'd') {
        return { reply: formatKittyReply(p, 'EINVAL:Direct transmission only', false), effect: { type: 'none' } };
      }
      const fmt = validFormat(p.f) ? (p.f ?? 32) : 32;
      if (img.frames.length < 120 && data) {
        img.frames.push({
          format: fmt,
          compression: p.o === 'z' ? 'z' : undefined,
          width: p.s ?? img.width,
          height: p.v ?? img.height,
          delayMs: Math.max(10, p.z ?? 100),
          data,
        });
        this.totalChars += data.length;
        this.evictIfNeeded(img.id);
      }
      return { reply: formatKittyReply(p, 'OK', true), effect: { type: 'animate', image: img } };
    }

    // 5. Animation control (`a=a`).
    if (action === 'a') {
      const img = p.i ? this.images.get(p.i >>> 0) : p.I ? this.findByNumber(p.I) : undefined;
      if (!img) return { effect: { type: 'none' } };
      if (p.r === 1 && p.z !== undefined) img.rootDelayMs = Math.max(10, p.z);
      if (p.s !== undefined) img.animState = p.s;
      return { reply: formatKittyReply(p, 'OK', true), effect: { type: 'animate', image: img } };
    }

    // 6. Transmit (`a=t`) or Transmit & Display (`a=T`).
    if (action === 't' || action === 'T') {
      if (p.t && p.t !== 'd') {
        return { reply: formatKittyReply(p, 'EINVAL:Direct transmission only', false), effect: { type: 'none' } };
      }
      if (!validFormat(p.f)) {
        return { reply: formatKittyReply(p, 'EINVAL:Unsupported format', false), effect: { type: 'none' } };
      }
      if (p.o && p.o !== 'z') {
        return { reply: formatKittyReply(p, 'EINVAL:Unsupported compression', false), effect: { type: 'none' } };
      }
      const fmt: KittyImageFormat = p.f ?? 32;
      if ((fmt === 24 || fmt === 32) && (!(p.s && p.s > 0) || !(p.v && p.v > 0))) {
        return { reply: formatKittyReply(p, 'EINVAL:Missing dimensions', false), effect: { type: 'none' } };
      }
      const id = p.i && p.i > 0 ? p.i >>> 0 : this.nextAutoId++;
      const record: KittyImageRecord = {
        id,
        number: p.I,
        format: fmt,
        compression: p.o === 'z' ? 'z' : undefined,
        width: p.s ?? 0,
        height: p.v ?? 0,
        cols: p.c,
        rows: p.r,
        unicode: action === 'T' && p.U === 1 ? true : undefined,
        data,
        frames: [],
      };
      this.storeImage(record);
      const display = action === 'T' ? this.makePlaceRequest(id, p) : undefined;
      return {
        reply: formatKittyReply({ ...p, i: p.i ?? (p.I ? id : undefined) }, 'OK', true),
        effect: { type: 'image', image: record, display },
      };
    }

    return { effect: { type: 'none' } };
  }

  private makePlaceRequest(imageId: number, p: KittyControlParams): KittyPlaceRequest {
    return {
      imageId,
      placementId: p.p ?? 0,
      unicode: p.U === 1,
      cols: p.c,
      rows: p.r,
      srcX: p.x,
      srcY: p.y,
      srcW: p.w,
      srcH: p.h,
      offsetX: p.X,
      offsetY: p.Y,
      noCursorMove: p.C === 1 || p.U === 1,
      z: p.z ?? 0,
    };
  }

  private findByNumber(num: number): KittyImageRecord | undefined {
    let match: KittyImageRecord | undefined;
    for (const img of this.images.values()) {
      if (img.number === num) match = img;
    }
    return match;
  }

  private recordChars(img: KittyImageRecord): number {
    let n = img.data.length;
    for (const f of img.frames) n += f.data.length;
    return n;
  }

  private storeImage(img: KittyImageRecord): void {
    this.removeImage(img.id);
    this.images.set(img.id, img);
    this.totalChars += this.recordChars(img);
    this.evictIfNeeded(img.id);
  }

  private touch(img: KittyImageRecord): void {
    this.images.delete(img.id);
    this.images.set(img.id, img);
  }

  private removeImage(id: number): void {
    const prev = this.images.get(id);
    if (!prev) return;
    this.images.delete(id);
    this.totalChars = Math.max(0, this.totalChars - this.recordChars(prev));
  }

  private clearImages(): void {
    this.images.clear();
    this.totalChars = 0;
  }

  private evictIfNeeded(keepId: number): void {
    for (const [id] of this.images) {
      if (this.images.size <= MAX_STORED_IMAGES && this.totalChars <= MAX_STORE_B64_CHARS) break;
      if (id === keepId) continue;
      this.removeImage(id);
    }
  }

  /**
   * Serializes stored images referenced by `keepIds` (or all stored images if `keepIds` is omitted)
   * as quiet `a=t` / `a=T,U=1` + `a=f` + `a=a` APC sequences suitable for prepending to a terminal snapshot.
   */
  serialize(keepIds?: ReadonlySet<number>): string {
    if (!this.images.size) return '';
    let out = '';
    for (const img of this.images.values()) {
      if (keepIds && !keepIds.has(img.id)) continue;
      const headParts = [
        img.unicode ? 'a=T,U=1' : 'a=t',
        'q=2',
        `f=${img.format}`,
        ...(img.compression ? [`o=${img.compression}`] : []),
        ...(img.width ? [`s=${img.width}`] : []),
        ...(img.height ? [`v=${img.height}`] : []),
        `i=${img.id}`,
        ...(img.number ? [`I=${img.number}`] : []),
        ...(img.cols ? [`c=${img.cols}`] : []),
        ...(img.rows ? [`r=${img.rows}`] : []),
      ];
      out += b64ChunkedApc(headParts.join(','), img.data);
      for (const frame of img.frames) {
        const fParts = [
          'a=f',
          `i=${img.id}`,
          'q=2',
          `f=${frame.format}`,
          ...(frame.compression ? [`o=${frame.compression}`] : []),
          ...(frame.width ? [`s=${frame.width}`] : []),
          ...(frame.height ? [`v=${frame.height}`] : []),
          `z=${frame.delayMs}`,
        ];
        out += b64ChunkedApc(fParts.join(','), frame.data, 'a=f,q=2');
      }
      if (img.rootDelayMs !== undefined) out += `\x1b_Ga=a,i=${img.id},r=1,z=${img.rootDelayMs},q=2\x1b\\`;
      if (img.animState !== undefined) out += `\x1b_Ga=a,i=${img.id},s=${img.animState},v=1,q=2\x1b\\`;
    }
    return out;
  }
}
