import * as THREE from 'three';
import { footprint, type Owner } from '../../../concert/owner';
import { ease } from '../../monuments/motion';
import { boarded, kerb, middle, wayOut } from '../ride/shape';
import { ON } from '../times';
import { CASTLE } from './shape';

const { sin, cos, PI, hypot, max, sqrt, atan2, round } = Math;

/** When the headliner comes up behind the wall, takes off its crown, bows to whoever wears it, and gets up again. */
export const RITE = { comes: ON.courses[0] - 0.05, lowers: ON.courses[2] - 0.1, on: ON.crown, bows: ON.vassal - 0.4, rises: ON.drive - 0.15, done: ON.eject };
/** At its own size: metres in front of its feet that it holds the crown over somebody. */
export const HELD = 0.705;
/** It is never less than this many times its size, and stands this far outside the wall. */
const LEAST = 24;
const OUTSIDE = 3;
/** The gaps between the towers. One of them is where the owner looks. */
const GAPS = 8;

export type Stance = {
  x: number;
  z: number;
  /** The way it faces, 0 to +z. */
  yaw: number;
  scale: number;
  /** Whether the road goes out between its legs. */
  gate: boolean;
};

const [then, now] = [footprint(), footprint()];
const spot = new THREE.Vector3();
/** How far it is from a point along a way to a ring round the middle. */
const toRing = (x: number, z: number, wx: number, wz: number, radius: number) => {
  const along = x * wx + z * wz;
  return sqrt(max(0, along * along - x * x - z * z + radius * radius)) - along;
};
/** The gap between two towers that somebody looks out through, as an angle round the castle, 0 to -z. */
export function gapSeen(x: number, z: number, yaw: number): number {
  const out = hypot(x, z);
  const share = out > CASTLE.radius - 4 ? (CASTLE.radius - 4) / out : 1;
  const [px, pz, wx, wz] = [x * share, z * share, -sin(yaw), -cos(yaw)];
  const far = toRing(px, pz, wx, wz, CASTLE.radius);
  const angle = atan2(px + wx * far, -(pz + wz * far));
  return (round((angle / (2 * PI)) * GAPS) * 2 * PI) / GAPS;
}

/** Where it kneels: outside the gap the owner was looking through as it came up, and just far enough off to reach them wherever they have run to since. */
export function stance(owner: Owner, time: number, out: Stance): Stance {
  const came = owner.trail.seen(RITE.comes, then);
  const gap = came ? gapSeen(came.at.x, came.at.z, came.yaw) : 0;
  // Once it is on their head it stays where it is.
  const { at } = (time > RITE.on && owner.trail.seen(RITE.on, now)) || owner;
  const far = CASTLE.radius * 2;
  const [dx, dz] = [sin(gap) * far - at.x, -cos(gap) * far - at.z];
  const d = hypot(dx, dz);
  const [wx, wz] = [dx / d, dz / d];
  const reach = max(LEAST * HELD, toRing(at.x, at.z, wx, wz, CASTLE.radius + OUTSIDE));
  out.scale = reach / HELD;
  out.x = at.x + wx * reach;
  out.z = at.z + wz * reach;
  out.yaw = atan2(-wx, -wz);
  const from = boarded(owner) ?? kerb(owner);
  out.gate = Math.abs(gap) < 0.1 && Math.abs(wayOut(from)) < 0.5;
  if (!out.gate || time < RITE.rises) return out;
  // Up, and over the road, so that they drive out between its feet.
  let u = -out.z + from.z;
  for (let i = 0; i < 4; i++) u -= out.z - middle(u, from, spot).z;
  const k = ease(time, RITE.rises, 0.9);
  middle(u, from, spot);
  out.x += (spot.x - out.x) * k;
  out.yaw *= 1 - k;
  return out;
}

/** How big the crown is, 1 as they hold it and 0 on the owner's head, and how far it has come down to them. */
export const closed = (time: number) => 1 - ease(time, RITE.on - 0.14, 0.2);
export const lowered = (time: number) => ease(time, RITE.lowers, RITE.on - RITE.lowers);
