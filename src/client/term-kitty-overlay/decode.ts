import { decodeBase64, kittyImageSignature, type KittyGraphicsStore, type KittyImageFormat, type KittyImageRecord } from '../../shared/kitty';
import type { ScreenImage } from '../../shared/protocol';
import type { DecodedEntry } from './types';

export async function inflateBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error('DecompressionStream unavailable');
  for (const format of ['deflate', 'deflate-raw'] as const) {
    try {
      const ds = new DecompressionStream(format);
      const writer = ds.writable.getWriter();
      const writeDone = writer.write(compressed as unknown as BufferSource).then(() => writer.close());
      const buf = await new Response(ds.readable).arrayBuffer();
      await writeDone;
      return new Uint8Array(buf);
    } catch {
      // try raw deflate fallback
    }
  }
  throw new Error('Failed to inflate Kitty image payload');
}

/** Decodes a Kitty image payload (`f=24|32|100`, optional `o='z'`) into a GPU-backed `ImageBitmap`. */
export async function decodeKittyImageBitmap(format: KittyImageFormat, compression: 'z' | undefined, width: number, height: number, b64: string): Promise<ImageBitmap | null> {
  if (!b64 || typeof createImageBitmap === 'undefined') return null;
  try {
    let bytes = decodeBase64(b64);
    if (compression === 'z') bytes = await inflateBytes(bytes);
    if (format === 100) {
      const blob = new Blob([bytes as unknown as BlobPart], { type: 'image/png' });
      return await createImageBitmap(blob);
    }
    if (width <= 0 || height <= 0) return null;
    const pixelCount = width * height;
    const rgba = new Uint8ClampedArray(pixelCount * 4);
    if (format === 32) {
      rgba.set(bytes.subarray(0, Math.min(bytes.length, rgba.length)));
    } else {
      const limit = Math.min(pixelCount, Math.floor(bytes.length / 3));
      for (let i = 0, s = 0, d = 0; i < limit; i++, s += 3, d += 4) {
        rgba[d] = bytes[s];
        rgba[d + 1] = bytes[s + 1];
        rgba[d + 2] = bytes[s + 2];
        rgba[d + 3] = 255;
      }
    }
    return await createImageBitmap(new ImageData(rgba, width, height));
  } catch {
    return null;
  }
}

/** Convenience wrapper for decoding `ScreenImage` payloads on 3D laptop and monitor textures. */
export function decodeScreenBitmap(img: ScreenImage): Promise<ImageBitmap | null> {
  return decodeKittyImageBitmap(img.format, img.compression, img.width, img.height, img.data);
}

/** Converts a decoded Kitty image record into a PNG Blob for the lightbox viewer. */
export async function encodeKittyImageBlob(rec: KittyImageRecord, root: ImageBitmap): Promise<Blob | null> {
  if (rec.format === 100) {
    let bytes = decodeBase64(rec.data);
    if (rec.compression === 'z') bytes = await inflateBytes(bytes);
    return new Blob([bytes as unknown as BlobPart], { type: 'image/png' });
  }
  if (typeof document === 'undefined') return null;
  const off = document.createElement('canvas');
  off.width = root.width;
  off.height = root.height;
  const g = off.getContext('2d');
  if (!g) return null;
  g.drawImage(root, 0, 0);
  return await new Promise<Blob | null>((resolve) => off.toBlob(resolve, 'image/png'));
}

export interface KittyDecodeCache {
  get(id: number): DecodedEntry | undefined;
  decodeRecord(img: KittyImageRecord): void;
  prune(): void;
  clear(): void;
}

export function createKittyDecodeCache(opts: { graphics: KittyGraphicsStore; isDisposed: () => boolean; onFrame: () => void }): KittyDecodeCache {
  const { graphics, isDisposed, onFrame } = opts;
  const decoded = new Map<number, DecodedEntry>();

  const closeEntry = (entry: DecodedEntry) => {
    if (entry.timer !== undefined) clearTimeout(entry.timer);
    entry.root?.close?.();
    for (const f of entry.frames) f?.close?.();
  };

  const clear = () => {
    for (const entry of decoded.values()) closeEntry(entry);
    decoded.clear();
  };

  const prune = () => {
    for (const [id, entry] of decoded) {
      if (!graphics.get(id)) {
        closeEntry(entry);
        decoded.delete(id);
      }
    }
  };

  const syncAnimation = (img: KittyImageRecord, entry: DecodedEntry) => {
    if (entry.timer !== undefined) {
      clearTimeout(entry.timer);
      entry.timer = undefined;
    }
    const totalFrames = 1 + entry.frames.length;
    if (isDisposed() || totalFrames <= 1 || img.animState === 1) return;
    const step = () => {
      entry.timer = undefined;
      if (isDisposed() || decoded.get(img.id) !== entry) return;
      const count = 1 + entry.frames.length;
      if (count <= 1 || img.animState === 1) return;
      entry.frameIdx = (entry.frameIdx + 1) % count;
      onFrame();
      const delay = entry.frameIdx === 0 ? (img.rootDelayMs ?? 100) : (img.frames[entry.frameIdx - 1]?.delayMs ?? 100);
      entry.timer = setTimeout(step, Math.max(16, delay));
    };
    const initialDelay = entry.frameIdx === 0 ? (img.rootDelayMs ?? 100) : (img.frames[entry.frameIdx - 1]?.delayMs ?? 100);
    entry.timer = setTimeout(step, Math.max(16, initialDelay));
  };

  const decodeRecord = (img: KittyImageRecord) => {
    prune();
    const sig = kittyImageSignature(img);
    const existing = decoded.get(img.id);
    if (existing?.sig === sig) return;
    void (async () => {
      const root = await decodeKittyImageBitmap(img.format, img.compression, img.width, img.height, img.data);
      if (isDisposed() || graphics.get(img.id) !== img) {
        root?.close?.();
        return;
      }
      const frames: ImageBitmap[] = [];
      for (const f of img.frames) {
        const bmp = await decodeKittyImageBitmap(f.format, f.compression, f.width, f.height, f.data);
        if (isDisposed() || graphics.get(img.id) !== img) {
          root?.close?.();
          for (const prev of frames) prev.close?.();
          bmp?.close?.();
          return;
        }
        if (bmp) frames.push(bmp);
      }
      const prev = decoded.get(img.id);
      if (prev) closeEntry(prev);
      const entry: DecodedEntry = { sig, root, frames, frameIdx: 0 };
      decoded.set(img.id, entry);
      if (frames.length > 0 && img.animState !== 1) syncAnimation(img, entry);
      onFrame();
    })();
  };

  return {
    get: (id) => decoded.get(id),
    decodeRecord,
    prune,
    clear,
  };
}
