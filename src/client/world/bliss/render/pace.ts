import type * as THREE from 'three';
import { heightAt } from '../hill/shape';
import { RUN, STRIDE } from '../performer/moves';

/** Beats into the act at which everything stops, one step short. */
export const STOP = 31;
/** Where they stop: the brow of the hill is one more stride. */
const BROW = 6.5;
const EARLY = -3;
/** Points to a beat. */
const FINE = 16;
/** How far through its cycle the run is when it stops: off the ground, reaching for the brow. */
const REACHING = 0.4;

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const weave = (z: number) => 3.2 * Math.sin(z * 0.045);
/** Metres of ground a beat: a walk, a run by the time anyone can see his legs, and flat out at the brow. */
const speedAt = (beat: number) => (beat < 7 ? 0.75 + 1.45 * clamp((beat + 2) / 9) : 2.2 + 1.4 * clamp((beat - 7) / (STOP - 7)));
/** 0 walking, 1 running. */
export const runningAt = (beat: number) => clamp((beat - 2) / 4);

/** Worked back from the brow, along the ground. `steps` is the gait's own clock, which only moves as the ground does. */
const TRACK = [{ z: BROW, steps: REACHING }];
for (let i = 0; i < (STOP - EARLY) * FINE; i++) {
  const beat = STOP - (i + 0.5) / FINE;
  const ground = speedAt(beat) / FINE;
  const { z, steps } = TRACK[i];
  const [x, y] = [weave(z), heightAt(weave(z), z)];
  const slant = Math.hypot(ground, weave(z + ground) - x, heightAt(weave(z + ground), z + ground) - y) / ground;
  const eased = runningAt(beat) ** 2 * (3 - 2 * runningAt(beat));
  TRACK.push({ z: z + ground / slant, steps: steps - ground / (STRIDE + (RUN - STRIDE) * eased) });
}
/** Whole cycles, to keep the clock above 0. */
const LEAD = Math.ceil(-TRACK[TRACK.length - 1].steps);

/** Puts `into` where the headliner is, and returns how many beats of his gait he has got through. */
export function pace(beat: number, into: THREE.Vector3): number {
  const back = Math.max(0, Math.min(TRACK.length - 1.001, (STOP - beat) * FINE));
  const i = Math.floor(back);
  const [near, far] = [TRACK[i], TRACK[i + 1]];
  const z = near.z + (far.z - near.z) * (back - i);
  into.set(weave(z), heightAt(weave(z), z), z);
  return LEAD + near.steps + (far.steps - near.steps) * (back - i);
}

/** Which way he is facing and how far he is tipped to the slope, as a `YXZ` rotation. */
export function facing(beat: number, into: THREE.Euler, a: THREE.Vector3, b: THREE.Vector3): void {
  const at = Math.min(beat, STOP - 0.1);
  pace(at + 0.1, a);
  pace(at - 0.1, b);
  a.sub(b);
  into.set(-Math.atan2(a.y, Math.hypot(a.x, a.z)), Math.atan2(a.x, a.z), 0, 'YXZ');
}
