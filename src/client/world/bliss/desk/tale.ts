import * as THREE from 'three';
import { type Deed, footprint, type Owner } from '../../concert/owner';
import { type Cue, ramp } from '../score';
import { told } from './drag';
import { KEY_TOP } from './place';
import { T } from './times';

/** How far back Ctrl+Z reaches: to the rocket still on its way down, so that the last thing to be undone is its landing. */
const FLOOR = T.touch - 1.1;
/** A second of standing still runs back this many times as fast, and nobody is ever moved quicker than this, in metres a second. */
const HASTE = 9;
const FASTEST = 68;
/** As much of it as fits a bar, whatever they have been up to. */
const BUDGET = 1.9;
const GRAIN = 1 / 60;
/** Between the two keys everything comes off the ground and hangs, going backwards slowly, for this much of the way. */
const HANGS = 0.09;
const LET_GO = (T.z - T.undo) / (T.home - T.undo);
/** Speeding up and slowing down take this much of the rest. */
const [IN, OUT] = [0.1, 0.14];
const LEVEL = 1 / (1 - (IN + OUT) / 2);
const run = (u: number) => (u < IN ? (LEVEL * u * u) / (2 * IN) : u < 1 - OUT ? LEVEL * (u - IN / 2) : 1 - (LEVEL * (1 - u) ** 2) / (2 * OUT));
const eased = (u: number) => (u < LET_GO ? HANGS * ramp(u, 0, LET_GO) : HANGS + (1 - HANGS) * run((u - LET_GO) / (1 - LET_GO)));

const print = footprint();
/** Where the owner was at a moment. A stretch they were not here for, after a jump in the song, is taken as told. */
export function was(owner: Owner, time: number, out: THREE.Vector3): THREE.Vector3 {
  return owner.trail.when(time, print) ? out.copy(print.at) : told(time, out);
}

type Way = { points?: { key: string; at: THREE.Vector3[] /** Metres from the start of it. */; gone: number[] }; key: string /** The moment of the story after each `GRAIN` of effort. */; moments: number[]; until: number };
const ways = new WeakMap<object, Way>();
const [here, next] = [new THREE.Vector3(), new THREE.Vector3()];
/** The way back, worked out once from the way they came: still moments are skipped through and long ones are run. */
function wayBack(owner: Owner): Way {
  const key = [0, 1.1, 2.3, 3.4, 5.9].map((ago) => was(owner, T.undo - ago, here).toArray()).join();
  const known = ways.get(owner.trail);
  if (known?.key === key) return known;
  const spent = [0];
  const at = [T.undo];
  was(owner, T.undo, here);
  while (at.at(-1)! > FLOOR && spent.at(-1)! < BUDGET) {
    const time = Math.max(FLOOR, at.at(-1)! - GRAIN);
    was(owner, time, next);
    spent.push(spent.at(-1)! + (at.at(-1)! - time) / HASTE + next.distanceTo(here) / FASTEST);
    at.push(time);
    here.copy(next);
  }
  const whole = spent.at(-1)!;
  const moments: number[] = [];
  for (let i = 0, n = 0; i <= 240; i++) {
    const want = (i / 240) * whole;
    while (n < spent.length - 2 && spent[n + 1] < want) n++;
    const k = spent[n + 1] > spent[n] ? (want - spent[n]) / (spent[n + 1] - spent[n]) : 1;
    moments.push(THREE.MathUtils.lerp(at[n], at[n + 1], Math.min(1, k)));
  }
  const way: Way = { key, moments, until: at.at(-1)! };
  ways.set(owner.trail, way);
  return way;
}

/** The song's time, and the story's. They part on "Z": the story runs back while the song goes on. */
export type Tale = {
  time: number;
  /** The moment being shown. */
  t: number;
  undoing: boolean;
  /** Everything after `kept` never happened. */
  undone: boolean;
  kept: number;
  /** Seconds since a deed as the story has it, below 0 if it has not happened, or not any more. */
  age(deed: Pick<Deed, 'time'>): number;
};
export function tale({ time }: Pick<Cue, 'time'>, owner: Owner): Tale {
  if (time < T.undo) return { time, t: time, undoing: false, undone: false, kept: Infinity, age: (deed) => time - deed.time };
  const { moments, until } = wayBack(owner);
  if (time < T.home) {
    const n = eased((time - T.undo) / (T.home - T.undo)) * (moments.length - 1);
    const i = Math.min(moments.length - 2, Math.floor(n));
    const t = THREE.MathUtils.lerp(moments[i], moments[i + 1], n - i);
    return { time, t, undoing: true, undone: false, kept: Infinity, age: (deed) => t - deed.time };
  }
  return { time, t: time, undoing: false, undone: true, kept: until, age: (deed) => (deed.time >= T.home ? time - deed.time : deed.time <= until ? until - deed.time + time - T.home : -1) };
}

/** The way back as places, evenly by effort, for whatever flies along it with them. */
export function wayPoints(owner: Owner): { key: string; at: THREE.Vector3[]; gone: number[] } {
  const way = wayBack(owner);
  if (!way.points) {
    const at = way.moments.map((moment) => was(owner, moment, new THREE.Vector3()));
    const gone = [0];
    for (let i = 1; i < at.length; i++) gone.push(gone[i - 1] + at[i].distanceTo(at[i - 1]));
    way.points = { key: way.key, at, gone };
  }
  return way.points;
}
/** How far along it they are at a moment of the song, 0 to 1. */
export const backBy = (time: number) => eased(THREE.MathUtils.clamp((time - T.undo) / (T.home - T.undo), 0, 1));

/** The owner's feet run on the same tape as the litter. Round the corners in distance, not in the original recording's time. */
export function rewind(owner: Owner, time: number, out: THREE.Vector3) {
  const { at } = wayPoints(owner);
  const last = at.length - 1;
  const n = backBy(time) * last;
  out.set(0, 0, 0);
  let total = 0;
  for (let i = Math.ceil(n - 12); i <= n + 12; i++) {
    const weight = (1 - ((i - n) / 12) ** 2) ** 2;
    // Extend each end by reflection so the exact first and last marks stay put.
    if (i < 0) out.addScaledVector(at[0], 2 * weight).addScaledVector(at[-i], -weight);
    else if (i > last) out.addScaledVector(at[last], 2 * weight).addScaledVector(at[2 * last - i], -weight);
    else out.addScaledVector(at[i], weight);
    total += weight;
  }
  return out.divideScalar(total);
}

/** Whether they were put back somewhere high, and are thrown from there into the middle of the dancing. */
export const dropped = (owner: Owner, { kept }: Tale) => was(owner, kept, here).y > 3;
/** The middle of the dancing: the spot they were put back to, or the keys in front of wherever they are thrown from. */
export function floor(owner: Owner, story: Tale, out: THREE.Vector3): THREE.Vector3 {
  const high = dropped(owner, story);
  out.copy(here);
  return high ? out.set(THREE.MathUtils.clamp(out.x, -10.5, 4.5), KEY_TOP, 3.4) : out;
}

/** 0 by day and 1 at three in the morning. The sun comes back up as they come back in. */
export const nightAt = ({ time, t, undone }: Tale) => (undone ? 0 : ramp(t, T.dark - 0.03, T.dark + 0.1) * (1 - ramp(time, T.home - 0.62, T.home - 0.04)));
