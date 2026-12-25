import * as THREE from 'three';
import { EYE_HEIGHT } from '../../../player';
import { type Arrival, outside } from '../../concert/seam';

/**
 * How the rooms of the ending fit inside one another. Every room is in a pill, and the pill is on a stand in the next
 * room, so one step out is always the same step: a similarity that takes the hull round this room onto the pill in that
 * one. The owner grows along the straight line that keeps the pill exactly where it was in their view, which is what
 * makes it a thing getting smaller and not a lens pulling back.
 */

/** The pill as it is in anybody's hands, in the owner's own sizes: its radius, and half its straight part. */
export const PILL = { radius: 0.1, half: 0.108 } as const;
/** How many times over the owner grows from one room to the next. */
export const GROWS = 60;
/** The hull round a room, in the sizes of whoever stands in it. */
export const HULL = { radius: PILL.radius * GROWS, half: PILL.half * GROWS } as const;
/** From the soles of the feet of somebody at rest to the middle of the pill in front of them, in their own sizes. */
export const HELD = { away: 1, up: 1.2 } as const;

/** Bars on which the eyes go through a wall. */
export const WALLS = [115, 116, 117, 118, 119, 122.25] as const;
/** Bars after a wall in which the pill they came out of goes white again. */
export const SHUTS = 0.62;
/** Bars they grow for before the glass and after it. The first time it comes on slowly. */
const BEFORE = [0.6, 0.25, 0.25, 0.25, 0.25, 0.4] as const;
const AFTER = 0.45;
/** The share of the growing behind somebody in front of the pill as their eyes go through the glass. */
const THROUGH = 0.357;

/** Slow to start, quickest as the glass goes by, and slower still to stop. */
const eased = (k: number) => {
  const t = THREE.MathUtils.clamp(k, 0, 1);
  return t * t * (6 - 8 * t + 3 * t * t);
};
/** For each wall the share of the growing it takes to get the eyes out of the glass, which hangs on where they stand. */
export type Shares = readonly (number | undefined)[];
/** Walls behind them, as a number that goes up by one for each. Whole while they stand still. */
export const passed = (bar: number, shares: Shares = []) =>
  WALLS.reduce((sum, wall, i) => {
    const share = shares[i] ?? THROUGH;
    return sum + eased(bar < wall ? share * (1 + (bar - wall) / BEFORE[i]) : share + ((1 - share) * (bar - wall)) / AFTER);
  }, 0);
/** When they start to grow towards a wall, and when they have come to rest behind it, in bars. */
export const span = (wall: number) => [WALLS[wall] - BEFORE[wall], WALLS[wall] + AFTER] as const;
/** How big they are in the room behind so many walls, against the size they come to rest at there. */
export const grown = (bar: number, room: number, shares?: Shares) => GROWS ** (passed(bar, shares) - room);

/** One way out: where the hull lies in the room being left, and the points the growing goes away from, in both rooms. */
export type Wall = {
  /** The middle of the hull. On the floor, unless the place has a shell of its own. */
  at: THREE.Vector3;
  /** The way it lies: across the view of whoever is in it. */
  along: THREE.Vector3;
  /** What stays where it is while everything grows about it, in the room being left and in the next. */
  from: THREE.Vector3;
  to: THREE.Vector3;
};
/** A room as one of these sees it. `size` is how big the owner is in it at rest. */
export type Room = {
  size: number;
  /** The middle of its floor, and how far the floor goes each way. */
  floor: { x: number; z: number; half: readonly [x: number, z: number] };
  /** For a place that is a pill already: its middle, and the yaw of somebody who looks down the length of it. */
  shell?: { at: THREE.Vector3; yaw: number };
  /** For a place whose pill hangs in it already, to be seen: the middle of the hull, the way somebody looks at it, its shape in sizes, and how many times that it comes in from. */
  hull?: { at: THREE.Vector3; yaw: number; radius: number; half: number; far: number };
};
/** Where the pill is in a room, and the way somebody faces who has come to rest in front of it. */
export type Stand = {
  size: number;
  pill: THREE.Vector3;
  yaw: number;
  /** `HELD` unless given. */
  held?: { away: number; up: number };
  /** How far it is turned from lying straight across their view. */
  lies?: number;
  /** The ground they may come to rest on, in their own sizes: how far to the right of it, and how far back. */
  lands?: { aside: readonly [number, number]; back: readonly [number, number] };
};
/** The hull round a room, in the sizes of whoever stands in it. */
export const hullOf = ({ hull }: Room): { radius: number; half: number } => hull ?? HULL;

/** The soles of somebody at rest in front of a pill. */
export const before = ({ size, pill, yaw, held = HELD }: Stand, out = new THREE.Vector3()) => out.set(pill.x + Math.sin(yaw) * held.away * size, pill.y - held.up * size, pill.z + Math.cos(yaw) * held.away * size);
/** The way something lies that is across the view of somebody who looks along `yaw`. */
const across = (yaw: number) => new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));

/** How far from the middle line of the hull somebody may stand, as a share of its radius. */
const WELL_IN = 0.7;
/** Lays the hull round somebody at `at`, looking along `yaw`, with as much of it over the floor as there is room for without leaving them outside. */
export function hullRound({ size, floor }: Room, at: THREE.Vector3, yaw: number): Pick<Wall, 'at' | 'along'> {
  const along = across(yaw);
  const within = (value: number, middle: number, half: number, lies: number) => {
    const spare = Math.max(0, half - (HULL.radius + HULL.half * Math.abs(lies)) * size);
    return THREE.MathUtils.clamp(value, middle - spare, middle + spare);
  };
  const middle = new THREE.Vector3(within(at.x, floor.x, floor.half[0], along.x), at.y, within(at.z, floor.z, floor.half[1], along.z));
  const off = new THREE.Vector3().subVectors(at, middle);
  const beside = off.dot(along);
  off.addScaledVector(along, -THREE.MathUtils.clamp(beside, -HULL.half * size, HULL.half * size));
  const over = off.length() - WELL_IN * HULL.radius * size;
  if (over > 0) middle.addScaledVector(off.normalize(), over);
  return { along, at: middle };
}

/** How far to the side of a pill that hangs in a room somebody can look and still see it, as a cosine. */
const IN_SIGHT = 0.62;
/** The way out for somebody standing at `at` in one room and looking along `yaw`, to where they come to rest in the next. */
export function wayOut(room: Room, at: THREE.Vector3, looks: number, stand: Stand): Wall & { arrival: Arrival } {
  const { shell } = room;
  // Whoever has their back to the pill that hangs there cannot tell that theirs closes round them on the side they are looking to.
  const missed = room.hull && Math.cos(looks - room.hull.yaw) < IN_SIGHT;
  const hull = missed
    ? {
        ...room.hull!,
        yaw: looks,
        at: room
          .hull!.at.clone()
          .sub(at)
          .applyAxisAngle(UP, looks - room.hull!.yaw)
          .add(at),
      }
    : room.hull;
  // They leave by one round end or the other, whichever is behind them.
  const yaw = hull ? hull.yaw : !shell ? looks : Math.cos(looks - shell.yaw) < 0 ? shell.yaw + Math.PI : shell.yaw;
  const { at: middle, along } = hull ? { at: hull.at, along: across(yaw) } : shell ? { at: shell.at, along: new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)) } : hullRound(room, at, yaw);
  const share = 1 / GROWS;
  // Their feet, as seen from the next room before they grow.
  const start = new THREE.Vector3()
    .subVectors(at, middle)
    .applyAxisAngle(UP, stand.yaw - yaw)
    .multiplyScalar(stand.size / (room.size * GROWS))
    .add(stand.pill);
  const to = start
    .clone()
    .addScaledVector(before(stand), -share)
    .divideScalar(1 - share);
  const from = to
    .clone()
    .sub(stand.pill)
    .multiplyScalar((room.size * GROWS) / stand.size)
    .applyAxisAngle(UP, yaw - stand.yaw)
    .add(middle);
  return { at: middle, along, from, to, arrival: { at: stand.pill.clone(), yaw: stand.yaw, from: { at: middle.clone(), yaw } } };
}

const eye = new THREE.Vector3();
const nose = new THREE.Vector3();
const lies = new THREE.Vector2();
/** The share of the growing after which the eyes of somebody standing at `at` are out of the glass. */
export function share(room: Room, { at: middle, along, from }: Pick<Wall, 'at' | 'along' | 'from'>, at: THREE.Vector3): number {
  const { size } = room;
  const { radius, half } = hullOf(room);
  const hull = { at: middle, normal: along, radius: radius * size, half: lies.set(half * size, 0) };
  eye.copy(at).setY(at.y + EYE_HEIGHT * size);
  let [inside, out] = [0, 1];
  for (let i = 0; i < 24; i++) {
    const k = (inside + out) / 2;
    if (outside(hull, grow(nose.copy(eye), from, GROWS ** eased(k))) < 0) inside = k;
    else out = k;
  }
  return out;
}

/** Moves the feet of somebody who grows from one size to another about a point that stays where it is. */
export const grow = (feet: THREE.Vector3, about: THREE.Vector3, times: number) => feet.sub(about).multiplyScalar(times).add(about);

/** How far the hull has come in from the horizon by a bar, as a multiple of its size. It is there before they start to grow, or as they do. From beyond the stars it takes its time over the sky, which goes from the top and the bottom towards the middle, and then it is there. */
export function closing(bar: number, wall: number, lead: number, far = 2.6): number {
  const from = WALLS[wall] - lead / 4;
  const k = THREE.MathUtils.clamp((bar - from) / (Math.max(span(wall)[0], from + 0.12) - from), 0, 1);
  if (far < 10) return 1 + far * (1 - k) ** 2.2;
  return 1 + far * (k < SKY ? 1 - (0.18 * k) / SKY : 0.82 * (1 - (k - SKY) / (1 - SKY)) ** 5);
}

/** The share of its way in that the glass spends on the sky. */
const SKY = 0.42;
const UP = new THREE.Vector3(0, 1, 0);
