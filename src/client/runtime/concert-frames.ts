import { ConcertResolution } from '../world/concert/resolution';
import { SongScale } from '../world/concert/song-scale';
import type { Show } from '../world/concert/director';

/** One query covers the scene and hands. On Metal, two adjacent queries can time the same command buffer. */
export class ConcertFrames {
  private scale: ConcertResolution | null = null;
  private plan?: SongScale;
  private generation = 0;
  private time = 0;
  private paused = false;
  private interval = 0;
  private packed = false;
  private drawnAt?: number;
  percent: number | null = null;

  start(ceilings: number[]) {
    this.reset();
    this.plan = new SongScale(ceilings);
  }

  finish(ended: boolean) {
    const learned = this.plan?.finish(ended);
    this.plan = undefined;
    this.reset();
    return learned;
  }

  reset(packed = this.packed) {
    this.generation++;
    this.packed = packed;
    this.drawnAt = undefined;
    this.scale = null;
    this.percent = null;
  }

  presented(percent: number, ms: number) {
    if (this.packed && !this.paused) this.plan?.gap(percent, ms, this.interval);
  }

  begin(show: { cue: { time: number }; ahead: Show['ahead'] }, ceiling: number, paused: boolean, interval: number, timed: boolean, at?: number) {
    const time = show.cue.time;
    // Detach pending measurements from a previous view or clock.
    if (paused !== this.paused || Math.abs(interval - this.interval) > 2 || Math.abs(time - this.time) > 0.2) {
      this.generation++;
      this.scale = null;
      this.drawnAt = undefined;
    }
    this.time = time;
    this.paused = paused;
    this.interval = interval;
    if (this.plan && at !== undefined) {
      const { plan, generation } = this;
      if (!this.packed && !paused && this.drawnAt !== undefined) plan.gap(plan.percent, at - this.drawnAt, interval);
      this.drawnAt = at;
      const percent = paused ? Math.min(plan.percent, ceiling) : plan.draw(time, ceiling, at);
      this.percent = percent;
      return { percent, measured: paused || !timed ? undefined : (ms: number) => generation === this.generation && plan.measured(percent, ms, interval) };
    }
    const scale = (this.scale ??= new ConcertResolution(Math.min(ceiling, this.percent ?? ceiling)));
    const percent = paused ? Math.min(scale.percent, ceiling) : scale.frame(ceiling, show.ahead, timed);
    this.percent = percent;
    return { percent, measured: paused || !timed ? undefined : (ms: number) => scale.sample(percent, ms, interval) };
  }
}
