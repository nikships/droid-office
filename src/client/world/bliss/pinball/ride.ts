import * as THREE from 'three';
import { EYE_HEIGHT } from '../../../player';
import type { Deed, Owner } from '../../concert/owner';
import { footprint } from '../../concert/owner';
import { LENS, type Solid, type Venue } from '../../concert/venue';
import { BEAT } from '../saver/way';
import { standing } from './piles';
import { AHEAD, ASIDE, BALL, clear, DRAIN, FLIP, FORK, LAUNCH, rolled, room, type Branch } from './path';

const { clamp, smoothstep } = THREE.MathUtils;
/** Where somebody stands who walks into the reading room: across the desk from the reader. */
export const STAND = new THREE.Vector3(0, 0, -4.5);
/** Just inside the door, where the ride before this one lets go of them, and how fast they skid in from there. */
export const STEP_IN = { at: new THREE.Vector3(0, 0, -6.6), slide: 14.5 } as const;
/** How far they can tuck forward or hang back, and how high they can jump the ball. */
const TUCK = 1.1;
const HOP = 0.8;
/** How far their eyes stay from anything solid. */
const ELBOW = 0.95;
/** On the two tracks from the fork they sit still: the ball is quick enough there without their help. */
const tracked = (beat: number) => smoothstep(beat, FORK.settled, FORK.from + 0.25) * (1 - smoothstep(beat, FORK.until - 0.25, FORK.until + 0.3));
const DESK: readonly Solid[] = [
  { x: 0, z: -0.66, top: 0.57, half: [0.78, 0.4] },
  { x: 0, z: 0.04, top: 1.6, radius: 0.34 },
];
const UP = new THREE.Vector3(0, 1, 0);

/** The owner in the reading room, and then as the ball. */
export function ride(startOf: (beat: number) => number) {
  const step = footprint();
  const on = new THREE.Vector3();
  const off = new THREE.Vector3();
  const speed = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const side = new THREE.Vector3();
  const gap = new THREE.Vector3();
  const drift = new THREE.Vector3();
  let now = 0;
  let branch: Branch = 'loop';
  const start = new THREE.Vector3();
  const way = new THREE.Vector3();

  /** Where the owner's soles belong for their eyes to be just over the ball, on whichever side of it the track is not. */
  const seat = (beat: number, out: THREE.Vector3): THREE.Vector3 => {
    rolled(beat, out, branch, off);
    out.x -= ASIDE * Math.tanh(out.x / 3) * (1 - tracked(beat));
    gathered(beat, out);
    out.y -= BALL * (1 - smoothstep(beat, LAUNCH, LAUNCH + 0.3));
    return out
      .addScaledVector(off, EYE_HEIGHT)
      .addScaledVector(UP, -EYE_HEIGHT)
      .addScaledVector(heading(beat), -AHEAD * smoothstep(beat, LAUNCH + 0.1, LAUNCH + 0.6));
  };
  /** From where they stood when the stamp came down to the middle of the way. Through the door quickly, but never so quickly along it that whoever stood far down it rolls backwards. */
  const gathered = (beat: number, out: THREE.Vector3) => {
    out.x += start.x * (1 - smoothstep(beat, LAUNCH, LAUNCH + 0.42));
    out.z += start.z * (1 - smoothstep(beat, LAUNCH, LAUNCH + 0.42 + 0.05 * Math.max(0, start.z)));
    return out;
  };
  /** The way the ball is going, with the corners taken off. */
  const heading = (beat: number) => {
    rolled(beat + 0.07, way, branch);
    return way.sub(rolled(beat - 0.07, spare, branch)).normalize();
  };
  /** Which way they leaned at the fork, and where they stood when the stamp came down. */
  const settle = (beat: number, owner: Owner) => {
    now = beat;
    const fork = beat >= FORK.settled ? owner.trail.when(startOf(FORK.settled), step) : null;
    branch = 'loop';
    if (fork && fork.at.x - seat(FORK.settled, on).x > 0.45) branch = 'leap';
    const from = beat >= LAUNCH ? owner.trail.when(startOf(LAUNCH), step) : null;
    if (from && Math.hypot(from.at.x, from.at.z) < 8) start.set(from.at.x - STAND.x, 0, from.at.z - STAND.z);
    else start.set(0, 0, 0);
  };
  const lay = () => {
    seat(now, on);
    seat(now + 0.01, speed);
    seat(now - 0.01, gap);
    speed.sub(gap).divideScalar(0.02 * BEAT);
    dir.copy(speed).normalize();
    // Across the track and not across the ground, which has no answer where the loop goes straight up.
    rolled(now, spare, branch, off);
    side.crossVectors(off, dir).normalize();
  };
  const venue: Venue = { ground: () => 0, near: 0.06, drift };
  const keep = (p: THREE.Vector3) => {
    lay();
    gap.copy(p).sub(on);
    const sits = 1 - 0.75 * tracked(now);
    const along = clamp(gap.dot(dir), -TUCK * sits, TUCK * sits);
    const wide = room(now);
    const lean = clamp(gap.dot(side), -wide, wide);
    const high = clamp(gap.y - dir.y * along - side.y * lean, 0, HOP * sits * Math.min(1, 5 * Math.abs(now - FLIP)));
    p.copy(on).addScaledVector(dir, along).addScaledVector(side, lean).addScaledVector(UP, high);
    clear(p, p.y + EYE_HEIGHT, ELBOW);
  };

  return {
    venue(beat: number, owner: Owner): Venue {
      settle(beat, owner);
      drift.set(0, 0, 0);
      if (beat < LAUNCH) {
        return Object.assign(venue, { mode: 'walk', bounds: { x: 0, z: 0, radius: 6.7 }, solids: beat < 6.9 ? [...DESK, ...standing(beat)] : undefined, keep: undefined, lens: LENS, pace: 1, ground: () => 0 });
      }
      lay();
      gap.copy(owner.at).sub(on);
      // It rolls back under them by itself, and they are always a little heavier than their jump.
      drift.copy(speed).addScaledVector(gap, -2.2);
      drift.y -= 3.6;
      return Object.assign(venue, { mode: 'fly', bounds: undefined, solids: undefined, keep, lens: 68, pace: 1.1 - 0.5 * tracked(beat), ground: () => -Infinity });
    },
    spawn(beat: number, out: THREE.Vector3): THREE.Vector3 {
      now = beat;
      branch = 'loop';
      start.set(0, 0, 0);
      return beat < LAUNCH ? out.copy(STAND) : seat(beat, out);
    },
    /** The middle of the ball under somebody, given where their soles are. */
    ball(beat: number, owner: Owner, out: THREE.Vector3): THREE.Vector3 {
      settle(beat, owner);
      if (beat < LAUNCH) return out.copy(owner.at).setY(BALL);
      rolled(beat, spare, branch, off);
      seat(beat, on);
      out
        .copy(owner.at)
        .sub(on)
        .add(rolled(beat, spare, branch));
      return clear(gathered(beat, out), out.y, BALL);
    },
    /** Where their soles will be when the drain has them. */
    leaves(beat: number, owner: Owner): THREE.Vector3 {
      settle(beat, owner);
      return seat(DRAIN, on);
    },
    branch: (beat: number, owner: Owner): Branch => (settle(beat, owner), branch),
    /** How far off the table somebody has jumped the ball. */
    hopped(beat: number, owner: Owner): number {
      settle(beat, owner);
      return beat > LAUNCH + 0.5 && beat < FLIP ? owner.at.y - seat(beat, on).y : 0;
    },
  };
}
const spare = new THREE.Vector3();

/** How far up the flippers are: for every click on the table, and for the headliner's own turn at the end. */
export function flipped(presses: readonly Deed[], time: number, startOf: (beat: number) => number): number {
  let up = 0;
  for (const at of [...presses.map((deed) => deed.time).filter((when) => when > startOf(LAUNCH)), startOf(FLIP)]) {
    const age = time - at;
    if (age < 0 || age > 0.45) continue;
    up = Math.max(up, (1 - (1 - Math.min(1, age / 0.06)) ** 2) * (1 - smoothstep(age, 0.24, 0.42)));
  }
  return up;
}
/** Where each of the owner's friends rolls, in beats from the owner and metres to the side. */
export const PACK = [
  [0.26, 2.1],
  [0.34, -2.3],
  [-0.2, 1.9],
  [-0.26, -2],
] as const;
export const packed = (beat: number) => beat >= LAUNCH + 0.3 && beat < DRAIN - 0.3;
