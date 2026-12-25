import { starter } from './scale-plan';

const SECTION = 4;
const FLOOR = 60;
const STEP = 6;

/** Drawn area per second relative to the display where the fixed-size passes were recorded. */
export function songCeilings(id: keyof typeof starter, pixelsPerSecond: number, saved: unknown) {
  const reference = starter[id];
  if (Array.isArray(saved) && saved.length === reference.length && saved.every((p) => Number.isInteger(p) && p >= FLOOR && p <= 100)) return [...saved] as number[];
  const ratio = Math.sqrt((3456 * 2168 * 120) / pixelsPerSecond);
  return reference.map((p) => Math.max(FLOOR, Math.min(100, Math.round(p * ratio))));
}

/** Hold a correction for the rest of the passage. Probe for more detail only on a later play. */
export class SongScale {
  private section = -1;
  private missed = new Set<number>();
  private nextStep = 0;
  private lastTime?: number;
  private complete = true;
  private target = 100;
  private busy = false;
  percent = 100;

  constructor(private readonly ceilings: number[]) {}

  measured(percent: number, ms: number, interval: number) {
    // A Metal timer can include work queued by another frame. It sizes a cut, never triggers one.
    if (this.percent === percent && Number.isFinite(ms) && ms > 0) this.busy = ms >= interval * 0.8;
  }

  gap(percent: number, ms: number, interval: number) {
    const i = this.section;
    if (i < 0 || percent !== this.percent || percent !== this.target || !Number.isFinite(ms) || ms <= 1.5 * interval) return;
    if (this.missed.has(i)) return;
    this.missed.add(i);
    this.ceilings[i] = Math.max(FLOOR, percent - (this.busy ? 2 : 1));
    this.nextStep = 0;
  }

  draw(time: number, ceiling: number, at: number) {
    if (this.lastTime === undefined ? time > 0.2 : Math.abs(time - this.lastTime) > 0.5) this.complete = false;
    this.lastTime = time;
    let i = Math.min(this.ceilings.length - 1, Math.floor(time / SECTION));
    // Begin descending before the boundary. Never start an upward ramp until the lighter section.
    if ((i + 1) * SECTION - time <= 0.65 && this.ceilings[i + 1] < (this.ceilings[i] ?? ceiling)) i++;
    // Don't undo a correction at the next boundary only to discover the same limit again.
    if (i >= 0 && i !== this.section && this.ceilings[i] > this.percent && this.ceilings[i] <= this.percent + 2) this.ceilings[i] = this.percent;
    this.section = i;
    this.target = Math.min(ceiling, this.ceilings[i] ?? ceiling);
    this.percent = Math.min(ceiling, this.percent);
    const delta = this.target - this.percent;
    if (delta && at >= this.nextStep) {
      this.percent += Math.round(delta / Math.ceil(Math.abs(delta) / STEP));
      this.nextStep = at + 75;
    }
    return this.percent;
  }

  finish(ended: boolean) {
    if (!ended || !this.complete || this.section !== this.ceilings.length - 1) return null;
    return this.ceilings.map((p, i) => (this.missed.has(i) ? p : Math.min(100, p + 2)));
  }
}
