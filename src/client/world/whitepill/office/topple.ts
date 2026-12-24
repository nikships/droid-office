import type { Solid } from '../../concert/venue';
import { CARD } from './card';
import type { Stand } from './places';

/** Pushed over at `time`, by somebody in front of its picture (1) or behind it (-1). It falls away from them. */
export type Tip = { time: number; way: 1 | -1 };
/** Seconds from the push until it hits the floor. */
export const TOPPLES = 0.62;
/** Radians from the floor. On its back it rests on its own strut, like a picture frame, and that makes a ramp of it. */
const RAMP = 0.29;
/** How near somebody gets before it goes, and never nearer than arm's length while it is still up. */
const REACH = 3.1;
const ARM = 0.95;
const STRIPS = 9;

export const fallen = (tip: Tip | null, time: number): tip is Tip => tip !== null && time >= tip.time + TOPPLES;

/** How far over it is, in radians: positive on to its back. */
export function leaning(tip: Tip | null, time: number): number {
  if (!tip) return 0;
  const flat = Math.PI / 2 - (tip.way > 0 ? RAMP : 0.02);
  const t = time - tip.time;
  if (t <= 0) return 0;
  const k = Math.min(1, t / TOPPLES);
  const after = Math.max(0, t - TOPPLES);
  // Hesitates on its edge, goes, and bounces once.
  return tip.way * flat * (k ** 2.7 - 0.09 * Math.exp(-7 * after) * Math.abs(Math.sin(after * 15)));
}

/** Metres in front of its picture, and to one side of its middle. */
export function beside(spot: Stand, x: number, z: number) {
  const [dx, dz] = [x - spot.x, z - spot.z];
  const [s, c] = [Math.sin(spot.yaw), Math.cos(spot.yaw)];
  return { front: dx * s + dz * c, across: dx * c - dz * s };
}

/** Which way it goes if somebody is close enough to push it. */
export function pushed(spot: Stand, x: number, z: number, reach = REACH): 1 | -1 | null {
  const { front, across } = beside(spot, x, z);
  if (Math.abs(front) > reach || Math.abs(across) > CARD.width / 2 + 0.6) return null;
  return front >= 0 ? 1 : -1;
}

/** Standing, a wall an arm deep. Down, a ramp that rises away from whoever pushed it, or a board flat on the floor. */
export function cardSolids(spot: Stand, tip: Tip | null, time: number): Solid[] {
  const [s, c] = [Math.sin(spot.yaw), Math.cos(spot.yaw)];
  if (!fallen(tip, time)) return [{ x: spot.x, z: spot.z, half: [CARD.width / 2, tip ? 0.3 : ARM], yaw: spot.yaw, top: CARD.height }];
  const slope = tip.way > 0 ? RAMP : 0;
  const long = CARD.height * Math.cos(slope);
  return Array.from({ length: STRIPS }, (_, i) => {
    const d = ((i + 0.5) / STRIPS) * long * -tip.way;
    return { x: spot.x + s * d, z: spot.z + c * d, half: [CARD.width / 2, long / STRIPS / 2 + 0.01] as const, yaw: spot.yaw, top: CARD.depth * 0.6 + Math.abs(d) * Math.tan(slope) };
  });
}
