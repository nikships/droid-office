import * as THREE from 'three';
import { footprint, type Owner } from '../../concert/owner';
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
/** Just before the way out opens. Whoever was still up in the air then would not come out where they are. */
const OPENS = timeOfBar(29) - 1.5 - 0.12;

export const GRAVITY = 18;
/** Where he lands, seen from where they came down: behind the meeting, in the middle of the view, and then nearer every time. */
const LANDS = [
  [0.6, -49],
  [0.6, -49],
  [-2.5, -39],
  [2, -28],
  [2, -28],
] as const;
/** He never lands nearer to the owner than this. */
const BESIDE = 9;
/** How high he jumps, and how much higher from the big landing. */
const BOUNCE = 5.5;
const HIGHER = 1.5;
/** How fast a landing runs through the hill, in metres a second. It gets to whoever stands where they came down a beat after him. */
const RUNS = -LANDS[0][1] / (EVERY / 2);
/** How hard it throws whoever just stands there, so that they are down again in time for the next. */
const HOP = (GRAVITY * EVERY * 0.9) / 2;
/** And how hard the big one does: up for two of his jumps. */
const FLING = (GRAVITY * EVERY * 1.86) / 2;
const DENT = { radius: 25, deep: 2.6 } as const;
/** Half as wide as the wave is, and how high it goes by near him and far away. */
const WAVE = { wide: 10, near: 1.5, far: 0.55 } as const;
/** It goes by under the owner no higher than this, or it would close over their eyes. */
const UNDER = 0.22;

/** How far through his jump he is: 0 as he lands, up to 1. */
export const jumping = (time: number) => {
  const jumps = Math.max(0, (time - DOWN) / EVERY);
  return { jump: Math.floor(jumps), k: jumps % 1 };
};

/** The hill as somebody of that size finds it: a hollow under him, a wave that rolls out from there, and everybody it throws into the air. */
export function buildBed(foot: THREE.Vector3, soft: boolean) {
  const spots = LANDS.map(([x, z]) => ({ x: foot.x + x, z: foot.z + z }));
  const at = { ...spots[0] };
  const print = footprint();
  const calm = soft ? 0.4 : 1;
  const basin: Mound = { at: spots[0], radius: DENT.radius, high: 0 };
  const mound: Mound = { at: spots[0], radius: DENT.radius, high: 0 };
  const ripple: Ripple = { at: spots[0], radius: 0, wide: WAVE.wide, high: 0 };
  const away = (i: number, x: number, z: number) => Math.hypot(x - spots[i].x, z - spots[i].z);
  /** When landing `i` gets to a place. */
  const reaches = (i: number, x: number, z: number) => STOMPS[i] + away(i, x, z) / RUNS;
  const speeds = { hop: HOP * (soft ? 0.7 : 1), fling: FLING * (soft ? 0.6 : 1) };

  /** How far through the air he is, 0 to 1, and how high above the ground. */
  const flight = (time: number) => {
    const { jump, k } = jumping(time);
    const q = Math.max(0, Math.min(1, (k - CROUCH) / (1 - CROUCH)));
    return { q, high: BOUNCE * (jump === TOSS ? HIGHER : 1) * (soft ? 0.5 : 1) * 4 * q * (1 - q) };
  };

  return {
    /** Where he is, or where he first comes down if he has not yet. */
    at,
    /** Where each landing is. */
    spots,
    flight,
    reaches,
    basin,
    mound,
    ripple,
    /** Call it before anything that asks how the ground lies or where he is. */
    set(time: number, owner: Pick<Owner, 'at' | 'trail'>) {
      const { jump } = jumping(time);
      for (let i = TOSS + 1; i < spots.length; i++) {
        const [x, z] = [foot.x + LANDS[i][0], foot.z + LANDS[i][1]];
        // He sees where they are as he takes off, and goes to one side of them.
        const off = STOMPS[i - 1] + CROUCH * EVERY;
        const here = (time > off && owner.trail.when(off, print)?.at) || owner.at;
        const gap = here.z - z;
        const clear = Math.sqrt(Math.max(0, BESIDE * BESIDE - gap * gap));
        const side = x < here.x ? -1 : 1;
        spots[i].x = (x - here.x) * side < clear ? here.x + side * clear : x;
        spots[i].z = z;
      }
      const last = Math.min(jump, spots.length - 1);
      const next = Math.min(last + 1, spots.length - 1);
      const { q } = flight(time);
      at.x = THREE.MathUtils.lerp(spots[last].x, spots[next].x, q);
      at.z = THREE.MathUtils.lerp(spots[last].z, spots[next].z, q);
      basin.at = mound.at = ripple.at = spots[last];
      const age = time - DOWN - jump * EVERY;
      const on = time >= DOWN && jump < STOMPS.length;
      const give = on ? DENT.deep * calm * Math.sin(age * 12) * Math.exp(-4.6 * age) : 0;
      basin.high = Math.max(0, give);
      mound.high = Math.max(0, -give);
      const far = RUNS * age;
      ripple.radius = far;
      const high = on ? calm * (WAVE.far + (WAVE.near - WAVE.far) * Math.exp(-((far / 30) ** 2))) * Math.min(1, far / 8) * Math.max(0, 1 - far / 130) : 0;
      const off = Math.abs(far - away(last, owner.at.x, owner.at.z)) / WAVE.wide;
      const clear = Math.max(0, Math.min(1, off - 0.8));
      ripple.high = Math.min(high, UNDER + (WAVE.near - UNDER) * clear);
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
        const since = i > 0 ? time - reaches(i - 1, x, z) : 0;
        const missed = i === TOSS + 1 && since < (2 * hard) / GRAVITY;
        const big = i === TOSS || missed;
        const speed = big ? hard : hop;
        const t = missed ? since : age;
        const lasts = (2 * speed) / GRAVITY;
        return t < lasts ? { up: speed * t - (GRAVITY / 2) * t * t, k: t / lasts, big } : { up: 0, k: 0, big: false };
      }
      return { up: 0, k: 0, big: false };
    },
    /** How hard a landing throws the owner. Whoever jumps with it goes as high as the big one throws them. */
    throws: (time: number, big: boolean) => Math.min(big ? FLING : HOP, (GRAVITY * (OPENS - time)) / 2),
  };
}
export type Bed = ReturnType<typeof buildBed>;
