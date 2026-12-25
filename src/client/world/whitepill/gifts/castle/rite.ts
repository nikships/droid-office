import * as THREE from 'three';
import { footprint, wrap, type Owner } from '../../../concert/owner';
import { ease } from '../../monuments/motion';
import { clamp01 } from '../../stage/kit';
import { boarded, kerb, middle, wayOut } from '../ride/shape';
import { ON } from '../times';
import { CASTLE } from './shape';

const { abs, sin, cos, PI, hypot, max, min, sqrt, atan2 } = Math;

/** When the headliner comes up behind the wall, takes off its crown, bows to whoever wears it, and gets up again. */
export const RITE = { comes: ON.courses[0] - 0.05, lowers: ON.courses[2] - 0.1, on: ON.crown, bows: ON.vassal - 0.4, rises: ON.drive - 0.15, done: ON.eject };
/** At its own size: metres in front of its feet that it holds the crown over somebody. */
export const HELD = 0.705;
/** It is never less than this many times its size, and stands this far outside the wall. */
const LEAST = 24;
const OUTSIDE = 3;
/** The gaps between the towers. One of them is where the owner looks. */
const GAPS = 8;
/** When it checks that they are looking at it, and jumps round the outside of the wall to where they look if not. The last is with the crown on their head, before it bows. */
const LOOKS = [RITE.comes + 0.42, RITE.lowers - 0.08, RITE.on + 0.12];
const JUMP = 0.4;
/** Radians off the middle of their view it may be, and how much later than now the view it goes for is, as they may be turning. */
const LOOSE = 0.62;
const SOON = 0.5;

export type Stance = {
  x: number;
  z: number;
  /** The way it faces, 0 to +z. */
  yaw: number;
  scale: number;
  /** Whether the road goes out between its legs. */
  gate: boolean;
  /** How far off the ground a jump has it, 0 to 1, and when it last came down. */
  air: number;
  landed: number;
};

const [then, now, before] = [footprint(), footprint(), footprint()];
const spot = new THREE.Vector3();
/** How far it is from a point along a way to a ring round the middle. */
const toRing = (x: number, z: number, wx: number, wz: number, radius: number) => {
  const along = x * wx + z * wz;
  return sqrt(max(0, along * along - x * x - z * z + radius * radius)) - along;
};
/** The way out through a gap, from wherever somebody stands. */
const through = (gap: number, x: number, z: number) => [sin(gap) * CASTLE.radius * 2 - x, -cos(gap) * CASTLE.radius * 2 - z] as const;
/** How far to one side of where they look a gap is. */
const beside = (gap: number, x: number, z: number, yaw: number) => {
  const [dx, dz] = through(gap, x, z);
  return abs(wrap(atan2(-dx, -dz) - yaw));
};
/** The gap between two towers that is most nearly where somebody looks, as an angle round the castle, 0 to -z. */
export function gapSeen(x: number, z: number, yaw: number): number {
  let [best, least] = [0, Infinity];
  for (let i = 0; i < GAPS; i++) {
    const gap = (i / GAPS) * 2 * PI;
    const aside = beside(gap, x, z, yaw);
    if (aside < least - 1e-9) [best, least] = [gap, aside];
  }
  return best;
}

type Round = { gap: number; from: number; since: number };
const round: Round = { gap: 0, from: 0, since: 0 };
/** The gap it is at or on its way to, where it came from and when it left there. */
function rounds({ trail }: Owner, time: number): Round {
  // Its shadow is there before it is.
  const came = trail.seen(min(time, RITE.comes), then);
  round.gap = round.from = came ? gapSeen(came.at.x, came.at.z, came.yaw) : 0;
  round.since = 0;
  if (!came) return round;
  for (const look of LOOKS) {
    if (time < look || !trail.seen(look, then) || !trail.seen(look - 0.15, before)) break;
    const turning = max(-1, min(1, (wrap(then.yaw - before.yaw) / 0.15) * SOON));
    const { x, z } = then.at;
    if (beside(round.gap, x, z, then.yaw + turning) < LOOSE) continue;
    const gap = gapSeen(x, z, then.yaw + turning);
    if (gap !== round.gap) Object.assign(round, { from: round.gap, gap, since: look });
  }
  return round;
}

/** Where it stands: outside the gap the owner looks through, and just far enough off to reach them wherever they have run to. */
export function stance(owner: Owner, time: number, out: Stance): Stance {
  const { gap: to, from: left, since } = rounds(owner, time);
  const way = wrap(to - left);
  const gap = left + way * ease(time, since, JUMP);
  out.air = sin(PI * clamp01((time - since) / JUMP)) * min(1, abs(way));
  out.landed = time > since + JUMP ? max(RITE.comes, since + JUMP) : RITE.comes;
  // Once it is on their head it stays where it is.
  const { at } = (time > RITE.on && owner.trail.seen(RITE.on, now)) || owner;
  const [dx, dz] = through(gap, at.x, at.z);
  const d = hypot(dx, dz);
  const [wx, wz] = [dx / d, dz / d];
  const reach = max(LEAST * HELD, toRing(at.x, at.z, wx, wz, CASTLE.radius + OUTSIDE));
  out.scale = reach / HELD;
  out.x = at.x + wx * reach;
  out.z = at.z + wz * reach;
  out.yaw = atan2(-wx, -wz);
  const from = boarded(owner) ?? kerb(owner);
  out.gate = abs(wrap(to)) < 0.1 && abs(wayOut(from)) < 0.5;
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
