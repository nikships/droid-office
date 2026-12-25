import type { ConcertId } from '../../ui/concert';
import { make, type Part, parts } from './bake';

export type Order = { show: ConcertId; rate: number };
export type Baked = { part: Part; l: Float32Array<ArrayBuffer>; r: Float32Array<ArrayBuffer> };

/** Makes every sound of a show off the main thread, hands each over as it is done, and says `null` after the last. */
self.onmessage = ({ data: { show, rate } }: MessageEvent<Order>) => {
  for (const part of parts(show)) {
    const { l, r } = make(part, show, rate);
    self.postMessage({ part, l, r } satisfies Baked, { transfer: [l.buffer, r.buffer] });
  }
  self.postMessage(null);
};
