import { FLOOR, LOFT, STAIRS } from '../../../../shared/layout';
import { distance, type Solid } from '../../concert/venue';

/** Somewhere on the office floor and a way to face, with -z as 0, as the owner's own yaw is counted. */
export type Stand = { x: number; z: number; yaw: number };

/** How near the card may land to whoever is looking, in metres. */
export const NEAREST = 3.6;
const AWAY = [5, 4.2, 6, 7.5, 9.5, 12] as const;
const TURNS = 36;

const inside = (x: number, z: number, box: { minX: number; maxX: number; minZ: number; maxZ: number }, room: number) => x > box.minX - room && x < box.maxX + room && z > box.minZ - room && z < box.maxZ + room;
const stairs = { minX: STAIRS.fromX, maxX: STAIRS.toX, minZ: STAIRS.minZ, maxZ: STAIRS.maxZ };

/**
 * Where something `wide` metres across and `tall` can come down through the ceiling and be seen by somebody at `from`:
 * as near the middle of their view as there is a clear piece of floor, and turned to face them. It never lands under
 * the loft or in a wall, and lands on furniture only if there is nowhere else.
 */
export function landing(solids: readonly Solid[], from: Stand, wide: number, tall: number): Stand {
  let best: Stand = { x: 0, z: 0, yaw: 0 };
  let least = Infinity;
  const near = solids.filter((solid) => solid.top > 0.12 && (solid.bottom ?? 0) < tall && solid.top < 90);
  for (const away of AWAY)
    for (let i = 0; i < TURNS; i++) {
      const turn = ((i + 1) >> 1) * (i % 2 ? 1 : -1) * ((Math.PI * 2) / TURNS);
      const way = from.yaw + turn;
      const x = from.x - Math.sin(way) * away;
      const z = from.z - Math.cos(way) * away;
      let cost = Math.abs(turn) * 1.1 + Math.abs(away - 5) * 0.12;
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
