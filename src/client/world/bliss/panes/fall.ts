import { timeOfBeat } from '../score';

/** The beats of the fall, counted from the first of bar 21. */
export const B = (beat: number) => timeOfBeat((21 - 1) * 4 + beat);
/** The air that rushes up through the last floor catches whoever is falling: this fast, this far up, and it lets them down on the next bar line. */
export const CUSHION = { at: B(7), speed: 12, height: 0 };
export const LAND = B(8);
const GRAVITY = 18;
CUSHION.height = CUSHION.speed * (LAND - CUSHION.at) + (GRAVITY / 2) * (LAND - CUSHION.at) ** 2;

const STEP = 1 / 240;
const FROM = B(-6);
const FIRST = 8;

/** Metres a second, down. Every window that closes sucks them on a little faster. */
export function falling(time: number, soft = false): number {
  const age = time - B(0);
  if (age < 0) return FIRST;
  if (soft) return FIRST + 12 * (1 - Math.exp(-age * 2));
  const beat = Math.min(6, Math.floor(age / (B(1) - B(0))));
  return FIRST + 50 * (1 - Math.exp(-age * 2.4)) + (beat > 0 ? 9 * Math.exp(-(time - B(beat)) * 5) : 0);
}

const table = (soft: boolean) => {
  const steps = Math.ceil((CUSHION.at - FROM) / STEP);
  const out = new Float32Array(steps + 1);
  out[steps] = CUSHION.height;
  for (let i = steps - 1; i >= 0; i--) out[i] = out[i + 1] + falling(CUSHION.at - (steps - i - 0.5) * STEP, soft) * STEP;
  return out;
};
const heights = [table(false), table(true)];

/** Metres above the ground the soles of the feet are. */
export function height(time: number, soft = false): number {
  if (time >= CUSHION.at) {
    const t = Math.min(time, LAND) - CUSHION.at;
    return Math.max(0, CUSHION.height - CUSHION.speed * t - (GRAVITY / 2) * t * t);
  }
  const all = heights[Number(soft)];
  const at = Math.max(0, all.length - 1 - (CUSHION.at - time) / STEP);
  const i = Math.min(all.length - 2, Math.floor(at));
  return all[i] + (all[i + 1] - all[i]) * (at - i);
}
