import * as THREE from 'three';
import { FLOOR } from '../../../../shared/layout';
import type { Owner } from '../../concert/owner';
import { footprint } from '../../concert/owner';
import { distance, type Solid } from '../../concert/venue';
import { ramp, sung, timeOfBar } from '../score';
import { clamp01, mix } from '../stage/kit';
import type { Stand } from './places';

const SKYNET = 'Skynet woke up';
const BABE = 'Wake up, babe';
export const HUNT = {
  dark: timeOfBar(1),
  opens: sung(SKYNET, 'Skynet'),
  woke: sung(SKYNET, 'woke'),
  up: sung(SKYNET, 'up'),
  folding: sung(SKYNET, 'folding'),
  socks: sung(SKYNET, 'socks'),
  /** It has gone past them, and it stops. */
  stops: timeOfBar(2.4),
  back: timeOfBar(3),
  wake: sung(BABE, 'Wake'),
  babe: sung(BABE, 'babe'),
  ending: sung(BABE, 'ending'),
  dropped: sung(BABE, 'dropped'),
} as const;

const step = footprint();
/** Where the owner's feet were at a moment, or are now if that moment is still to come. */
export function stood(owner: Owner, time: number, out: THREE.Vector3): THREE.Vector3 {
  const found = owner.trail.when(time, step);
  if (found) return out.copy(found.at);
  return out.copy(owner.trail.steps[0]?.at ?? owner.at);
}
export function facing(owner: Owner, time: number): number {
  return owner.trail.when(time, step)?.yaw ?? owner.trail.steps[0]?.yaw ?? owner.yaw;
}

/** Metres to one side of the owner the beam falls. It comes from far off, slides over them, stops just past, and comes back. */
const SWEEP: readonly (readonly [time: number, off: number])[] = [
  [HUNT.opens, 17],
  [HUNT.up, 8.5],
  [HUNT.folding, 5],
  [HUNT.socks, 0.3],
  [HUNT.stops, -3.3],
  [HUNT.back - 0.42, -3.6],
  [HUNT.back, 0],
];
export function sweep(time: number, unseen: boolean): number {
  if (time <= SWEEP[0][0]) return SWEEP[0][1];
  for (let i = 1; i < SWEEP.length; i++) {
    const [to, off] = SWEEP[i];
    const [from, was] = SWEEP[i - 1];
    if (time < to) return mix(was, off, ramp(time, from, to));
  }
  // Nobody there after all: it looks either side of the washing before it gives up.
  const t = time - HUNT.back;
  return unseen ? 2.4 * Math.sin(t * 5.2) * Math.min(1, t * 3) : 0;
}

/** Four sheets hung between the owner and whatever is looking for them, the nearest a stride and a half away. */
export function lines(from: THREE.Vector3, eye: THREE.Vector3): Stand[] {
  const away = Math.max(0.01, Math.hypot(eye.x - from.x, eye.z - from.z));
  const [ux, uz] = [(eye.x - from.x) / away, (eye.z - from.z) / away];
  const yaw = Math.atan2(ux, uz);
  return (
    [
      [1.5, 1.5, 0.08],
      [2.7, -1.9, -0.16],
      [0.5, 4.3, 0.2],
      [4.2, 2.6, 0.1],
    ] as const
  ).flatMap(([on, side, turn]) => {
    const x = from.x + ux * on - uz * side;
    const z = from.z + uz * on + ux * side;
    if (on > away - 1.4 || x < FLOOR.minX + 1.4 || x > FLOOR.maxX - 1.4 || z < FLOOR.minZ + 1.4 || z > FLOOR.maxZ - 1.4) return [];
    return [{ x, z, yaw: yaw + turn }];
  });
}

export const PAIRS = 44;
const RINGS = [
  { radius: 1.25, pairs: 9 },
  { radius: 1.95, pairs: 14 },
  { radius: 2.7, pairs: 21 },
] as const;
export type Marcher = { x: number; y: number; z: number; heading: number; stride: number; fold: number; tumble: number; lean: number };
const middle = new THREE.Vector3();
const BEAT = (timeOfBar(2) - timeOfBar(1)) / 4;
/** Steps the socks have marched since `since`, two to a beat, with a foot planted between each. */
export function paced(time: number, since: number = HUNT.socks): number {
  const steps = Math.max(0, (time - since) / BEAT) * 2;
  const whole = Math.floor(steps);
  return whole + ramp(steps - whole, 0, 0.7);
}
/** Seconds a kicked pair is in the air, and then until it is back in line. */
const FLIGHT = 0.95;
const RETURN = 1.6;

/** One pair of socks of the guard that marches round the owner. Rings go opposite ways, a step to every half beat. */
export function marcher(i: number, time: number, owner: Owner, solids: readonly Solid[], out: Marcher): Marcher {
  let ring = 0;
  let place = i;
  while (place >= RINGS[ring].pairs) place -= RINGS[ring++].pairs;
  const { radius, pairs } = RINGS[ring];
  const way = ring % 2 ? -1 : 1;
  const pace = paced(time);
  // They march round where the owner was a moment ago, so somebody who runs goes through the ranks.
  stood(owner, time - 0.4, middle);
  const come = ramp(time, HUNT.folding + ring * 0.16 + (place % 5) * 0.03, HUNT.folding + 0.75 + ring * 0.2 + (place % 5) * 0.05);
  const turn = (place / pairs) * Math.PI * 2 + ring * 0.5 + (way * pace * 0.17) / radius;
  const reach = radius * mix(3.2, 1, come);
  let x = middle.x + Math.cos(turn) * reach;
  let z = middle.z + Math.sin(turn) * reach;
  let y = 0;
  let tumble = 0;
  let heading = way > 0 ? -turn : Math.PI - turn;

  // Scattered by feet that come through, and hopping while they are.
  const dx = x - owner.at.x;
  const dz = z - owner.at.z;
  const near = Math.max(0.05, Math.hypot(dx, dz));
  const crowded = clamp01((1.05 - near) / 0.7) * (owner.at.y < 1.2 ? 1 : 0);
  x += (dx / near) * crowded * 0.9;
  z += (dz / near) * crowded * 0.9;
  y += Math.abs(Math.sin(time * 13 + i)) * crowded * 0.22;

  const kick = owner.deeds.log.findLast((deed) => deed.kind === 'kick' && deed.what === String(i));
  const since = kick ? time - kick.time : Infinity;
  if (kick && since < FLIGHT + RETURN) {
    const t = Math.min(since, FLIGHT);
    const drag = (1 - Math.exp(-1.4 * t)) / 1.4;
    const fx = kick.at.x + kick.toward.x * 7.5 * drag;
    const fz = kick.at.z + kick.toward.z * 7.5 * drag;
    const back = ramp(since, FLIGHT + 0.25, FLIGHT + RETURN);
    x = mix(fx, x, back);
    z = mix(fz, z, back);
    y = since < FLIGHT ? Math.max(0, 4.4 * t - 4.9 * t * t + 0.1) : y;
    tumble = since < FLIGHT ? t * 15 : 0;
    if (back > 0 && back < 1) heading = Math.atan2(middle.x - fx, middle.z - fz);
  }
  x = THREE.MathUtils.clamp(x, FLOOR.minX + 0.2, FLOOR.maxX - 0.2);
  z = THREE.MathUtils.clamp(z, FLOOR.minZ + 0.2, FLOOR.maxZ - 0.2);
  // Furniture in the way is marched straight over.
  let floor = 0;
  for (const solid of solids) if (solid.top > floor && solid.top < 1.3 && distance(solid, x, z) < 0.12) floor = solid.top;
  // Every eighth beat they stop and salute whoever they are guarding.
  const bar = ((time - HUNT.dark) / BEAT) % 8;
  const lean = ramp(bar, 6.8, 7) * (1 - ramp(bar, 7.7, 7.9)) * (1 - crowded);
  if (lean > 0) heading = heading + Math.atan2(Math.sin(Math.atan2(-dx, -dz) - heading), Math.cos(Math.atan2(-dx, -dz) - heading)) * lean;
  return Object.assign(out, { x, y: y + floor, z, heading, stride: lean > 0.5 ? 0.5 : pace, fold: come, tumble, lean });
}
