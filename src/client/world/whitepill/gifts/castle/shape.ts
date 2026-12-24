import type * as THREE from 'three';
import type { Owner } from '../../../concert/owner';
import { footprint } from '../../../concert/owner';
import { inFlight } from '../../../concert/thrown';
import type { Solid } from '../../../concert/venue';
import { ease } from '../../monuments/motion';
import { clamp01, seeded } from '../../stage/kit';
import { CALLED, ON } from '../times';

const { sin, cos, PI, hypot, min, floor } = Math;

/** A castle fifty metres across, that comes up under somebody who only stands there. */
export const CASTLE = { radius: 24, course: 2, flag: 1.2, parapet: 1.25 };
export const TOP = CASTLE.course * ON.courses.length;
/** Seconds a course takes. It slows down more gently than a body falls, or it would throw them off. */
const RISE = 0.48;
const rise = (t: number) => (t <= 0 ? 0 : t >= RISE ? 1 : 1 - (1 - t / RISE) ** 2);

/** How high the floor of the castle is, where it comes up `late` seconds after the beat. */
export function risen(time: number, soft: boolean, late = 0): number {
  if (soft) return TOP * ease(time - late, ON.courses[0], ON.crown + 0.6 - ON.courses[0]);
  let y = 0;
  for (const at of ON.courses) y += CASTLE.course * rise(time - at - late);
  return y;
}

/** The step somebody is crowned on, and the two round it. */
const DAIS = [
  { radius: 2, high: 0.84 },
  { radius: 2.9, high: 0.56 },
  { radius: 3.8, high: 0.28 },
];
/** Metres from the owner within which the floor comes up all together, and from where it comes up as it likes. */
const LEVEL = { from: 1.6, to: 7 };

const print = footprint();
export type Mark = { x: number; z: number; way: number };
/** Where they were at a moment, and which way they were going. In the middle, if nobody was there. */
export function markAt(owner: Owner, time: number): Mark {
  const step = owner.trail.seen(time, print);
  if (!step || time < ON.start - 0.1) return { x: 0, z: 0, way: 0 };
  // What was brought along from the last place can be anywhere.
  const out = hypot(step.at.x, step.at.z);
  const share = out > CASTLE.radius ? CASTLE.radius / out : 1;
  return { x: step.at.x * share, z: step.at.z * share, way: step.way };
}

/** Whether each flagstone comes up early or late: a different one each, between -1 and 1. */
export const LATES = (() => {
  const random = seeded(53);
  return Float32Array.from({ length: 4096 }, () => random() * 2 - 1);
})();
const cell = (x: number) => floor(x / CASTLE.flag + 0.5);
export const lateOf = (i: number, j: number) => LATES[(((i * 73 + j * 151) % 4096) + 4096) % 4096];

/** What the floor looks like right now, wherever the owner is on it. */
export type Floor = { time: number; soft: boolean; at: THREE.Vector3; keep: Mark; crowned: number };
export const floorAt = (owner: Owner, time: number, soft: boolean): Floor => ({ time, soft, at: owner.at, keep: markAt(owner, ON.crown), crowned: ease(time, ON.crown, 0.4) * (1 - ease(time, ON.drive, 0.5)) });

/** The floor under a point: level round the owner's feet, and a flight of stones coming up on every side of that. */
export function paving({ time, soft, at, keep, crowned }: Floor, x: number, z: number): number {
  const [i, j] = [cell(x), cell(z)];
  const [cx, cz] = [i * CASTLE.flag, j * CASTLE.flag];
  const away = clamp01((hypot(cx - at.x, cz - at.z) - LEVEL.from) / (LEVEL.to - LEVEL.from));
  const late = soft ? 0 : away * (0.12 * lateOf(i, j) - 0.07);
  let y = risen(time, soft, late);
  const step = DAIS.find(({ radius }) => hypot(cx - keep.x, cz - keep.z) < radius);
  if (step) y += step.high * crowned;
  return y;
}

export type Tower = {
  x: number;
  z: number;
  radius: number;
  /** Over the floor, to its battlements. */
  high: number;
  /** When its first course lands. */
  since: number;
  /** 0 is a plain wall top, or how tall its roof is. */
  roof: number;
  roofColor: number;
};
export type Arch = { x: number; z: number; yaw: number; since: number };
/** Half the opening of an arch, how thick its legs are, and its height. */
export const ARCH = { half: 2.5, leg: 1, high: 5.6, deep: 1.4 };

/** Eight towers round the wall. The gaps between them are what the road needs. */
const ROUND: readonly Tower[] = Array.from({ length: 8 }, (_, i) => {
  const angle = ((i + 0.5) / 8) * PI * 2;
  const big = i % 2 === 0;
  return { x: sin(angle) * CASTLE.radius, z: -cos(angle) * CASTLE.radius, radius: big ? 3.3 : 2.7, high: big ? 8.5 : 5, since: ON.courses[1] + 0.12 * ((i * 3) % 8), roof: big ? 7.5 : 6, roofColor: i % 3 };
});

export type Keep = { towers: readonly Tower[]; arch: Arch | null; keep: Mark };
let known: { owner: Owner; stage: number; first: number; keep: Keep } | null = null;
/** What has gone up inside the wall. It goes up round wherever they happen to be running, and then it stays. */
export function built(owner: Owner, time: number): Keep {
  const stage = ON.courses.filter((at) => time >= at).length + (time >= ON.crown ? 10 : 0);
  const first = owner.trail.steps[0]?.time ?? 0;
  if (known?.owner === owner && known.stage === stage && known.first === first) return known.keep;
  const towers: Tower[] = [...ROUND];
  const inside = (x: number, z: number, room: number) => hypot(x, z) < CASTLE.radius - room;
  const pair = (since: number, ahead: number, beside: number, size: Pick<Tower, 'radius' | 'high' | 'roof'>, color: number) => {
    if (time < since) return;
    const { x, z, way } = markAt(owner, since);
    for (const side of [-1, 1]) {
      const at = { x: x - sin(way) * ahead + cos(way) * beside * side, z: z - cos(way) * ahead - sin(way) * beside * side };
      if (inside(at.x, at.z, size.radius + 3.4) && towers.every((t) => hypot(t.x - at.x, t.z - at.z) > t.radius + size.radius + 1.8)) towers.push({ ...at, ...size, since, roofColor: color });
    }
  };
  pair(ON.courses[1], 9, 5.2, { radius: 1.5, high: 4.6, roof: 3.6 }, 1);
  pair(ON.courses[3], 13, 7, { radius: 1.8, high: 6.4, roof: 4.4 }, 2);
  let arch: Arch | null = null;
  if (time >= ON.courses[2]) {
    const { x, z, way } = markAt(owner, ON.courses[2]);
    const at = { x: x - sin(way) * 9, z: z - cos(way) * 9 };
    const wide = ARCH.half + ARCH.leg;
    if (inside(at.x, at.z, wide + 1) && towers.every((t) => hypot(t.x - at.x, t.z - at.z) > t.radius + wide + 0.6)) arch = { ...at, yaw: way, since: ON.courses[2] };
  }
  known = { owner, stage, first, keep: { towers, arch, keep: markAt(owner, ON.crown) } };
  return known.keep;
}

/** How much of a tower stands: whatever is in the way of the road goes back into the floor. */
export function stands(at: { x: number; z: number; radius: number }, time: number, road: ((x: number, z: number) => number) | null): number {
  if (!road || time < CALLED) return 1;
  // The road still moves with them until they are in the car, and by then nothing may be left halfway.
  const between = 0.5 * (1 - ease(time, CALLED, ON.aboard - CALLED)) + 0.001;
  return 1 - ease(time, CALLED, 0.6) * (1 - ease(road(at.x, at.z), at.radius + 2.4, between));
}

/** How high a tower or an arch has been stacked, over the floor. */
export const stacked = (since: number, high: number, time: number) => high * clamp01((time - since) / 0.62);

/** A roof comes down on its tower this long after the first course does, and is this long in the air whenever the owner hits its tower. */
export const ROOF = { lands: 0.94, off: 0.92 };
/** Every tower the owner has hit with something lately, and when. */
export function knocks({ deeds }: Owner, time: number) {
  const all: { x: number; z: number; time: number }[] = [];
  for (const { at, hits } of inFlight(deeds, { time })) for (const { on, after } of hits) if (on?.radius && at + after <= time) all.push({ x: on.x, z: on.z, time: at + after });
  return all;
}

const solids: Solid[] = [];
/** Everything inside the wall that can be walked into, stood on or hit. */
export function masonry({ towers, arch }: Keep, floorNow: number, time: number, road: ((x: number, z: number) => number) | null): Solid[] {
  solids.length = 0;
  for (const tower of towers) {
    const up = stacked(tower.since, tower.high, time) * stands(tower, time, road);
    if (up > 0.05) solids.push({ x: tower.x, z: tower.z, radius: tower.radius, top: floorNow + up });
  }
  if (arch) {
    const up = min(ARCH.high, stacked(arch.since, ARCH.high, time)) * stands({ ...arch, radius: ARCH.half + ARCH.leg }, time, road);
    if (up > 0.05)
      for (const side of [-1, 1]) {
        const out = side * (ARCH.half + ARCH.leg / 2);
        solids.push({ x: arch.x + cos(arch.yaw) * out, z: arch.z - sin(arch.yaw) * out, half: [ARCH.leg / 2, ARCH.deep / 2], yaw: arch.yaw, top: floorNow + up });
      }
  }
  return solids;
}

/** The colour of a roof, by number. */
export const ROOFS = ['#ef6a57', '#4e9fd6', '#f3b23f'];
