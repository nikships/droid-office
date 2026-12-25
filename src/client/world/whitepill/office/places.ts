import { FLOOR, JUKEBOX, LOFT, STAIRS } from '../../../../shared/layout';
import { distance, type Solid } from '../../concert/venue';
import type { Patch } from './money';

/** Somewhere on the office floor and a way to face, with -z as 0, as the owner's own yaw is counted. */
export type Stand = { x: number; z: number; yaw: number };

/** How near the card may land to whoever is looking, in metres. */
export const NEAREST = 5;
const AWAY = [6, 5.4, 7, 8.5, 10, 12] as const;
const TURNS = 36;

const inside = (x: number, z: number, box: { minX: number; maxX: number; minZ: number; maxZ: number }, room: number) => x > box.minX - room && x < box.maxX + room && z > box.minZ - room && z < box.maxZ + room;
const stairs = { minX: STAIRS.fromX, maxX: STAIRS.toX, minZ: STAIRS.minZ, maxZ: STAIRS.maxZ };

/** The slab reaches under the old walls. Neither the street nor the loft goes with it when it leaves. */
export const SILL = 0.3;
/** The solid the jukebox is, among the office's own. */
export const isJukebox = ({ x, z }: { x: number; z: number }) => Math.hypot(x - JUKEBOX.x, z - JUKEBOX.z) < 0.3;
export const onDeck = (x: number, z: number) => inside(x, z, FLOOR, SILL);
export const onBoard = ({ x, z, top }: Solid) => top > 0.05 && top < 2.9 && inside(x, z, FLOOR, 0) && !(x > LOFT.minX - 6 && z > LOFT.minZ);

/** How much of a person's width somebody at `star` takes out of what is `wide` across and `away` metres off, from 0 to 1. */
export function covered(from: { x: number; z: number }, way: number, away: number, wide: number, star: { x: number; z: number }): number {
  const [dx, dz] = [star.x - from.x, star.z - from.z];
  const along = -dx * Math.sin(way) - dz * Math.cos(way);
  if (along < 0.3 || along > away + 1) return 0;
  const off = Math.abs(dx * Math.cos(way) - dz * Math.sin(way));
  const body = 0.7;
  return Math.min(1, Math.max(0, (wide / 2) * Math.min(1, along / away) + body - off) / (body * 2));
}

/** What there is on the floor to land on, or to be hidden by, for something this tall. */
export const inTheWay = (solids: readonly Solid[], tall: number) => solids.filter((solid) => solid.top > 0.12 && (solid.bottom ?? 0) < tall && solid.top < 90);

/**
 * Where something `wide` metres across can come down through the ceiling and be seen by somebody at `from`:
 * as near the middle of their view as there is a clear piece of floor, and turned to face them. It never lands under
 * the loft or in a wall, and lands on furniture only if there is nowhere else. `star` is somebody standing in the room
 * who would hide the middle of it, so it comes down to one side of them. `near` is what `inTheWay` left. A long search, so ask once.
 */
export function landing(near: readonly Solid[], from: Stand, wide: number, star?: { x: number; z: number }): Stand {
  let best: Stand = { x: 0, z: 0, yaw: 0 };
  let least = Infinity;
  for (const away of AWAY)
    for (let i = 0; i < TURNS; i++) {
      const turn = ((i + 1) >> 1) * (i % 2 ? 1 : -1) * ((Math.PI * 2) / TURNS);
      const way = from.yaw + turn;
      const x = from.x - Math.sin(way) * away;
      const z = from.z - Math.cos(way) * away;
      let cost = Math.abs(turn) * 1.1 + Math.abs(away - 6) * 0.12;
      if (star) cost += 1.6 * covered(from, way, away, wide, star);
      if (cost >= least) continue;
      let fits = true;
      // Across the line of sight, along its own width.
      for (let k = -5; k <= 5 && fits; k++) {
        const px = x + (Math.cos(way) * k * wide) / 10;
        const pz = z - (Math.sin(way) * k * wide) / 10;
        fits = inside(px, pz, FLOOR, -0.5) && !inside(px, pz, LOFT, 0.5) && !inside(px, pz, stairs, 0.3);
        if (fits && near.some((solid) => distance(solid, px, pz) < 0.3)) cost += 1.5;
      }
      if (!fits || cost >= least) continue;
      least = cost;
      best = { x, z, yaw: Math.atan2(from.x - x, from.z - z) };
    }
  return best;
}

const scatter = (i: number, k: number) => {
  const v = Math.sin(i * 53.9 + k * 78.2) * 31415.9265;
  return v - Math.floor(v);
};
type Panel = { at: { x: number; y: number; z: number }; facing: { x: number; z: number }; width: number; height: number; desk: number };
/** Where notes stick to the four walls, thickest round the jukebox, where most shows begin, and never over a screen. */
export function plaster(count: number, screens: readonly Panel[]): Patch[] {
  const patches: Patch[] = [];
  const off = 0.035;
  for (let i = 0; patches.length < count && i < count * 4; i++) {
    const [u, up, pick] = [scatter(i, 1), 0.35 + scatter(i, 2) ** 1.3 * 3.9, scatter(i, 3)];
    const lengthwise = FLOOR.minZ + 0.4 + u * (FLOOR.maxZ - FLOOR.minZ - 0.8);
    const across = FLOOR.minX + 0.4 + u * (FLOOR.maxX - FLOOR.minX - 0.8);
    let patch: Patch;
    if (pick < 0.3) patch = { x: FLOOR.maxX - off, y: up, z: JUKEBOX.z + (u - 0.5) * 6.5, facing: [-1, 0] };
    else if (pick < 0.45) patch = { x: FLOOR.maxX - off, y: up, z: lengthwise, facing: [-1, 0] };
    else if (pick < 0.63) patch = { x: FLOOR.minX + off, y: up, z: lengthwise, facing: [1, 0] };
    else if (pick < 0.82) patch = { x: across, y: up, z: FLOOR.minZ + off, facing: [0, 1] };
    else patch = { x: across, y: up, z: FLOOR.maxZ - off, facing: [0, -1] };
    const { x, y, z, facing } = patch;
    if (facing[0] < 0 && Math.abs(z - JUKEBOX.z) < 0.8 && y < 2.4) continue;
    if (screens.some((s) => s.desk < 0 && s.facing.x * facing[0] + s.facing.z * facing[1] > 0.9 && Math.hypot(x - s.at.x, z - s.at.z) < s.width / 2 + 0.2 && Math.abs(y - s.at.y) < s.height / 2 + 0.15)) continue;
    patches.push(patch);
  }
  return patches;
}
