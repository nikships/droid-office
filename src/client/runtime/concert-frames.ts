import { ConcertResolution } from '../world/concert/resolution';
import type { Show } from '../world/concert/director';

/** One query covers the scene and hands. On Metal, two adjacent queries can time the same command buffer. */
export class ConcertFrames {
  private scale: ConcertResolution | null = null;
  private time = 0;
  private paused = false;
  private interval = 0;
  percent: number | null = null;

  reset() {
    this.scale = null;
    this.percent = null;
  }

  begin(show: { cue: { time: number }; ahead: Show['ahead'] }, ceiling: number, paused: boolean, interval: number, timed: boolean) {
    const time = show.cue.time;
    // Detach pending measurements from a previous view or clock.
    if (paused !== this.paused || Math.abs(interval - this.interval) > 2 || Math.abs(time - this.time) > 0.2) this.scale = null;
    this.time = time;
    this.paused = paused;
    this.interval = interval;
    const scale = (this.scale ??= new ConcertResolution(Math.min(ceiling, this.percent ?? ceiling)));
    const percent = paused ? Math.min(scale.percent, ceiling) : scale.frame(ceiling, show.ahead, timed);
    this.percent = percent;
    return { percent, measured: paused || !timed ? undefined : (ms: number) => scale.sample(percent, ms, interval) };
  }
}
