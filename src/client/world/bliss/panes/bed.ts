import type * as THREE from 'three';
import { liftAt, type Mound, type Ripple, rippleAt } from '../hill/shape';
import { timeOfBar, timeOfBeat } from '../score';

/** The headliner comes down on "Bliss" and jumps on the hill as if it were a bed: every second kick, from then on. */
export const STOMPS = [102, 104, 106, 108, 110].map((beat) => timeOfBeat(beat));
export const DOWN = STOMPS[0];
/** The landing that has everything in the air at once. */
export const TOSS = 1;
/** Seconds from one landing to the next, and the share of them he spends on the ground. */
export const EVERY = STOMPS[1] - STOMPS[0];
export const CROUCH = 0.24;
/** The way out opens then, and whoever is still up in the air would not come out where they are. */
const OPENS = timeOfBar(29) - 1.5;

export const GRAVITY = 18;
/** Where he does it, seen from where they came down: behind the meeting, in the middle of the view. */
const REST = { x: 0.6, z: -49 } as const;
/** How fast a landing runs through the hill, in metres a second. It gets to whoever stands where they came down a beat after him. */
const RUNS = -REST.z / (EVERY / 2);
/** How hard it throws whoever just stands there, so that they are down again in time for the next. */
const HOP = (GRAVITY * EVERY * 0.9) / 2;
/** And how hard the big one does: up for two of his jumps. */
const FLING = (GRAVITY * EVERY * 1.86) / 2;
const DENT = { radius: 25, deep: 2.6 } as const;
/** Half as wide as the wave is, and how high it goes by near him and far away. */
const WAVE = { wide: 10, near: 1.5, far: 0.55 } as const;

/** How far through his jump he is: 0 as he lands, up to 1. */
export const jumping = (time: number) => {
  const jumps = Math.max(0, (time - DOWN) / EVERY);
  return { jump: Math.floor(jumps), k: jumps % 1 };
};

/** The hill as somebody of that size finds it: a hollow under him, a wave that rolls out from there, and everybody it throws into the air. */
export function buildBed(foot: THREE.Vector3, soft: boolean) {
  const at = { x: foot.x + REST.x, z: foot.z + REST.z };
  const calm = soft ? 0.4 : 1;
  const basin: Mound = { at, radius: DENT.radius, high: 0 };
  const mound: Mound = { at, radius: DENT.radius, high: 0 };
  const ripple: Ripple = { at, radius: 0, wide: WAVE.wide, high: 0 };
  const away = (x: number, z: number) => Math.hypot(x - at.x, z - at.z);
  /** When landing `i` gets to a place. */
  const reaches = (i: number, x: number, z: number) => STOMPS[i] + away(x, z) / RUNS;
  const speeds = { hop: HOP * (soft ? 0.7 : 1), fling: FLING * (soft ? 0.6 : 1) };

  return {
    at,
    reaches,
    basin,
    mound,
    ripple,
    /** Call it before anything that asks how the ground lies. */
    set(time: number) {
      const { jump } = jumping(time);
      const age = time - DOWN - jump * EVERY;
      const on = time >= DOWN && jump < STOMPS.length;
      const give = on ? DENT.deep * calm * Math.sin(age * 12) * Math.exp(-4.6 * age) : 0;
      basin.high = Math.max(0, give);
      mound.high = Math.max(0, -give);
      const far = RUNS * age;
      ripple.radius = far;
      ripple.high = on ? calm * (WAVE.far + (WAVE.near - WAVE.far) * Math.exp(-((far / 30) ** 2))) * Math.min(1, far / 8) * Math.max(0, 1 - far / 130) : 0;
    },
    /** How much higher the ground is just now than it was. */
    lift: (x: number, z: number) => liftAt(mound, x, z) - liftAt(basin, x, z) + rippleAt(ripple, x, z),
    /** The same without the wave, for feet that it throws off the ground as it gets to them. */
    sinks: (x: number, z: number) => liftAt(mound, x, z) - liftAt(basin, x, z),
    /**
     * How far off the ground somebody is who stands there, and how far through the air: 0 to 1, and 0 on their feet.
     * `share` is how hard the big landing throws them, from the least to the most.
     */
    tossed(time: number, x: number, z: number, share = 1): { up: number; k: number; big: boolean } {
      const { hop, fling } = speeds;
      const hard = hop + (fling - hop) * share;
      for (let i = STOMPS.length - 1; i >= 0; i--) {
        const age = time - reaches(i, x, z);
        if (age < 0) continue;
        // Still up there from the one before, they miss this one.
        const missed = i === TOSS + 1 && age + EVERY < (2 * hard) / GRAVITY;
        const big = i === TOSS || missed;
        const speed = big ? hard : hop;
        const t = missed ? age + EVERY : age;
        const flight = (2 * speed) / GRAVITY;
        return t < flight ? { up: speed * t - (GRAVITY / 2) * t * t, k: t / flight, big } : { up: 0, k: 0, big: false };
      }
      return { up: 0, k: 0, big: false };
    },
    /** How hard a landing throws the owner. Whoever jumps with it goes as high as the big one throws them. */
    throws: (time: number, big: boolean) => Math.min(big ? FLING : HOP, (GRAVITY * (OPENS - time)) / 2),
  };
}
export type Bed = ReturnType<typeof buildBed>;
