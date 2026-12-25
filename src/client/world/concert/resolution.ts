import type { Seam } from './seam';

type Ahead = { seam: Seam; starts: number; ends: number };
const FLOOR = 60;

/** Percent of each output dimension. The query may be several frames older than the picture on screen. */
export class ConcertResolution {
  private room = 0;
  private recovering = false;
  private busy = false;
  private sinceMiss = Infinity;
  percent: number;

  constructor(private ceiling: number) {
    this.percent = ceiling;
  }

  sample(percent: number, gpuMs: number, interval: number, live = false) {
    if (percent !== this.percent || !Number.isFinite(gpuMs) || gpuMs <= 0) return;
    const load = gpuMs / interval;
    // On Metal a query can include work queued for other frames. At real-time cadence
    // use it to size the response, not to infer a miss. The offline stage has no cadence.
    if (live) {
      this.busy = load >= 0.8;
      return;
    }
    if (load >= 0.8) {
      const target = Math.floor(percent * Math.sqrt(0.7 / load));
      this.percent = Math.max(FLOOR, percent - 6, target);
    }
    if (load >= 0.62 || this.percent >= this.ceiling) {
      this.room = 0;
      this.recovering = false;
    } else {
      this.room += interval;
      if (this.room >= (this.recovering ? 100 : 400)) {
        this.percent++;
        this.recovering = true;
        this.room = 0;
      }
    }
  }

  gap(percent: number, ms: number, interval: number) {
    if (percent !== this.percent || !Number.isFinite(ms) || ms <= 1.5 * interval) return;
    const repeated = this.sinceMiss < 350;
    const cut = (this.busy ? 3 : 2) * (repeated ? 2 : 1);
    this.percent = Math.max(FLOOR, percent - cut);
    this.sinceMiss = 0;
    this.room = 0;
  }

  frame(ceiling: number, ahead: Ahead | null, timed: boolean, liveInterval?: number) {
    // Ease into a two-place frame before the first query for it could arrive.
    let limit = ceiling;
    if (ahead && ahead.seam !== 'cut' && ahead.ends > 0 && ahead.starts < 0.35) {
      const both = ahead.seam === 'mix' || ahead.seam === 'white' ? 80 : 74;
      limit -= Math.round(Math.max(0, ceiling - both) * (1 - Math.max(0, ahead.starts) / 0.35));
    }
    this.ceiling = limit;
    if (liveInterval !== undefined) {
      this.sinceMiss += liveInterval;
      if (this.percent >= limit || this.sinceMiss < 350) this.room = 0;
      else {
        this.room += liveInterval;
        if (this.room >= (this.busy ? 80 : 50)) {
          this.percent++;
          this.room = 0;
        }
      }
    } else if (!timed) this.percent++;
    if (this.percent > limit) {
      this.percent = limit;
      this.room = 0;
      this.recovering = false;
    }
    return this.percent;
  }
}
