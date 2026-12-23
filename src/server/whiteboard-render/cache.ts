import { Engine } from '../rust-engine.js';
import type { RenderImage } from '../whiteboard/render-contract.js';
import { MAX_TILES } from './types.js';

const cache = new Engine('renderer', { maxTiles: MAX_TILES });
type Cached = { image: Omit<RenderImage, 'tiles' | 'thumb'>; sizes: number[]; count: number };
export const renderCacheKey = (cardId: string): string => cache.call('cache.key', cardId);

export function readCachedRender(cacheDir: string, card: string): RenderImage | undefined {
  const { meta, bytes } = cache.callBytes<Cached | null>('cache.read', { cacheDir, card });
  if (!meta) return;
  let offset = 0;
  const tiles = meta.sizes.map((size) => {
    const start = offset;
    offset += size;
    return bytes.subarray(start, offset);
  });
  const thumb = tiles.length > meta.count ? tiles.pop() : undefined;
  return { ...meta.image, tiles, ...(thumb ? { thumb } : {}) };
}

export function writeCachedRender(cacheDir: string, render: RenderImage) {
  const { tiles, thumb, ...image } = render;
  try {
    // The engine publishes the metadata after every part is written.
    cache.call('cache.begin', { cacheDir, card: image.key.card, image });
    for (const tile of tiles) cache.callBytes('cache.tile', null, tile);
    if (thumb) cache.callBytes('cache.thumb', null, thumb);
    cache.call('cache.commit');
  } catch (err) {
    console.error(`droid-office: couldn't persist Whiteboard render for ${image.key.card}: ${(err as Error).message}`);
  }
}
export function deleteCachedRender(cacheDir: string, card: string) {
  cache.call('cache.delete', { cacheDir, card });
}
export function pruneCachedRenders(cacheDir: string, keepCardIds: ReadonlySet<string>) {
  cache.call('cache.prune', { cacheDir, keep: [...keepCardIds] });
}
