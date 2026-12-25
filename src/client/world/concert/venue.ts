import type * as THREE from 'three';
import { STREET_Y } from '../../../shared/layout';
import { RADIUS, STEP } from '../../player';
import type { Collider } from '../office';

export const LENS = 60;
/** The office's own camera, so that walking out of the last place changes nothing. */
export const OFFICE_LENS = 55;

/** What the ground is made of, for the sound of it. */
export type Footing = 'floor' | 'metal' | 'glass' | 'sand' | 'grass' | 'water' | 'soft';

/** Something in the way: a box, turned by `yaw`, or a round post. Its top can be stood on. */
export type Solid = {
  x: number;
  z: number;
  top: number;
  /** Open underneath from here down. Left out, it reaches the ground. */
  bottom?: number;
  /** Half its width and depth. Give this or `radius`. */
  half?: readonly [x: number, z: number];
  radius?: number;
  yaw?: number;
  /** Metres a second it is travelling. Whoever stands on it goes along, and keeps the speed when they jump off. */
  moves?: THREE.Vector3;
  /** Radians a second it turns about its middle, the way `yaw` counts. Whoever stands on it goes round, and looks where they like. */
  turns?: number;
  /** Share of the speed it gives back to whoever lands on it or is thrown against it: an awning, a drum, a bumper. */
  bounce?: number;
  /** The place's own unless given. */
  slick?: number;
  /** The place's own unless given. */
  footing?: Footing;
};

/**
 * What the owner's body meets in a place, for one frame. The place moves and pushes the body, but never turns the
 * owner's head: where they look is theirs from the first beat to the last.
 */
export type Venue = {
  /** Height of the ground under a point, given the height of the feet. -Infinity over nothing. */
  ground(x: number, z: number, y: number): number;
  /** A yielding floor can change its height at touchdown, with the remaining seconds of the step to give. */
  impact?(at: THREE.Vector3, speed: number, left: number): void;
  solids?: readonly Solid[];
  /** What the ground is made of, where the owner is now. Left out, a hard floor. */
  footing?: Footing;
  /** How much is between them and whatever makes a sound: 0 the open air, 1 deep water. The song is never muffled. */
  muffled?: number;
  /** How slippery it is, from 0, dry, to 1, a slide: slow to start and to stop on, and a slope takes them down it. */
  slick?: number;
  /** Share of the speed the ground gives back to whoever lands on it. Solids say it for themselves. */
  bounce?: number;
  /**
   * 'walk' is the office's own walking. 'fly' steers through the air towards wherever the owner looks. 'fall' drops,
   * and steers across. Left out, 'walk'.
   */
  mode?: 'walk' | 'fly' | 'fall';
  /** Share of the office's gravity. */
  gravity?: number;
  /** Metres a second added to whatever the owner does: wind, a current, a moving road. */
  drift?: THREE.Vector3;
  /** The body slides along the inside of this circle. */
  bounds?: { x: number; z: number; radius: number };
  /** Flying and falling keep between these heights. */
  between?: readonly [low: number, high: number];
  /** Share of the office's walking or flying speed. */
  pace?: number;
  /** Share of the office's jump. */
  jump?: number;
  /** What happens where the ground stops: nobody walks off the edge unless this is 'fall'. */
  edge?: 'stop' | 'fall';
  /** The owner's size against the size they are in the office. */
  size?: number;
  /** The last word on where the body is, for a shape no circle fits: a pipe, a track, the inside of a ball. */
  keep?(at: THREE.Vector3): void;
  /** Radians the view tips as the owner leans left or right. A little in the air and nothing on foot, unless given. */
  tip?: number;
  /** Vertical field of view in degrees at 16:10. */
  lens?: number;
  /** Nearest and furthest the camera draws, in metres. */
  near?: number;
  far?: number;
};

export const FLAT = () => 0;

const local = { x: 0, z: 0 };
/** A point in a box's own axes. */
function into(solid: Solid, x: number, z: number) {
  const dx = x - solid.x;
  const dz = z - solid.z;
  if (!solid.yaw) {
    local.x = dx;
    local.z = dz;
    return local;
  }
  const c = Math.cos(solid.yaw);
  const s = Math.sin(solid.yaw);
  local.x = dx * c - dz * s;
  local.z = dx * s + dz * c;
  return local;
}

/** Metres from a point to the side of a solid, negative inside it. */
export function distance(solid: Solid, x: number, z: number): number {
  if (solid.radius !== undefined) return Math.hypot(x - solid.x, z - solid.z) - solid.radius;
  const [hx, hz] = solid.half!;
  const at = into(solid, x, z);
  const qx = Math.abs(at.x) - hx;
  const qz = Math.abs(at.z) - hz;
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
}

/** The highest thing under the feet, and which solid it is, if it is one. `reach` is how far above them it may have come up. */
export function under(venue: Venue, x: number, z: number, y: number, size: number, out: { y: number; on: Solid | null }, reach = STEP) {
  out.y = venue.ground(x, z, y);
  out.on = null;
  for (const solid of venue.solids ?? []) {
    if (solid.top <= out.y || solid.top > y + (reach + 1e-3) * size) continue;
    // A balcony overhead is not a floor coming up.
    if (reach > STEP && (solid.bottom ?? -Infinity) > y + 0.4 * size) continue;
    // Half a foot over the edge still holds.
    if (distance(solid, x, z) > RADIUS * size * 0.5) continue;
    out.y = solid.top;
    out.on = solid;
  }
  return out;
}

const pushed: { x: number; z: number; touched: boolean; on: Solid | null } = { x: 0, z: 0, touched: false, on: null };
/** Slides a body out of the side of anything it has walked into. */
export function clear(venue: Venue, x: number, z: number, y: number, height: number, size: number) {
  pushed.x = x;
  pushed.z = z;
  pushed.touched = false;
  pushed.on = null;
  const room = RADIUS * size;
  // Twice, for the corner where two meet.
  for (let pass = 0; pass < 2; pass++) {
    for (const solid of venue.solids ?? []) {
      if (y >= solid.top - STEP * size || y + height <= (solid.bottom ?? -Infinity)) continue;
      const near = distance(solid, pushed.x, pushed.z);
      if (near >= room) continue;
      pushed.touched = true;
      pushed.on = solid;
      const out = room - near;
      if (solid.radius !== undefined) {
        const away = Math.hypot(pushed.x - solid.x, pushed.z - solid.z);
        const nx = away > 1e-6 ? (pushed.x - solid.x) / away : 1;
        const nz = away > 1e-6 ? (pushed.z - solid.z) / away : 0;
        pushed.x += nx * out;
        pushed.z += nz * out;
        continue;
      }
      const [hx, hz] = solid.half!;
      const at = into(solid, pushed.x, pushed.z);
      const ox = Math.abs(at.x) - hx;
      const oz = Math.abs(at.z) - hz;
      let lx = 0;
      let lz = 0;
      if (ox > 0 && oz > 0) {
        const far = Math.hypot(ox, oz);
        lx = (Math.sign(at.x) * ox * out) / far;
        lz = (Math.sign(at.z) * oz * out) / far;
      } else if (ox > oz) lx = Math.sign(at.x || 1) * out;
      else lz = Math.sign(at.z || 1) * out;
      const c = Math.cos(solid.yaw ?? 0);
      const s = Math.sin(solid.yaw ?? 0);
      pushed.x += lx * c + lz * s;
      pushed.z += -lx * s + lz * c;
    }
  }
  return pushed;
}

/** The lowest thing overhead that a rising head would meet. */
export function overhead(venue: Venue, x: number, z: number, y: number, size: number): number {
  let low = Infinity;
  for (const solid of venue.solids ?? []) {
    const bottom = solid.bottom ?? -Infinity;
    if (bottom <= y + 0.1 * size || bottom >= low) continue;
    if (distance(solid, x, z) < RADIUS * size) low = bottom;
  }
  return low;
}

/** The live office, as solid as it is on any other day. */
export function officeVenue(colliders: readonly Collider[]): Venue {
  const solids = colliders.map(({ minX, maxX, minZ, maxZ, top, bottom }) => ({ x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, half: [(maxX - minX) / 2, (maxZ - minZ) / 2] as const, top, bottom }));
  return { ground: () => STREET_Y, solids, lens: OFFICE_LENS };
}
