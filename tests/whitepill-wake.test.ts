import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Solid } from '../src/client/world/concert/venue';
import { landing, NEAREST } from '../src/client/world/whitepill/office/places';
import { DESK_SIZE, DESKS, FLOOR, LOFT, STAIRS } from '../src/shared/layout';

const WIDE = 5;
const TALL = 3.1;
const solids: Solid[] = [
  ...DESKS.map((d): Solid => ({ x: d.x, z: d.z, half: [DESK_SIZE.width / 2, DESK_SIZE.depth / 2], top: DESK_SIZE.height })),
  { x: 10.5, z: 0, half: [0.5, 2.2], top: 0.55 },
  { x: 13, z: 0, half: [0.8, 0.8], top: 0.46 },
];

test('the card finds the owner wherever they stand and whichever way they face', () => {
  let ahead = 0;
  let stands = 0;
  for (let x = FLOOR.minX + 0.5; x < FLOOR.maxX; x += 1.5)
    for (let z = FLOOR.minZ + 0.5; z < FLOOR.maxZ; z += 1.5)
      for (let i = 0; i < 8; i++) {
        const yaw = (i * Math.PI) / 4;
        const spot = landing(solids, { x, z, yaw }, WIDE, TALL);
        const where = `standing at ${x}, ${z}, facing ${i * 45}, it lands at ${spot.x.toFixed(1)}, ${spot.z.toFixed(1)}`;
        const away = Math.hypot(spot.x - x, spot.z - z);
        assert.ok(away > NEAREST && away < 12.1, where);
        for (const side of [-1, 0, 1]) {
          const px = spot.x + (Math.cos(spot.yaw) * side * WIDE) / 2;
          const pz = spot.z - (Math.sin(spot.yaw) * side * WIDE) / 2;
          assert.ok(px > FLOOR.minX && px < FLOOR.maxX && pz > FLOOR.minZ && pz < FLOOR.maxZ, `${where}, in a wall`);
          assert.ok(!(px > LOFT.minX && pz > LOFT.minZ), `${where}, under the loft`);
          assert.ok(!(px > STAIRS.fromX && px < STAIRS.toX && pz > STAIRS.minZ), `${where}, in the stairs`);
        }
        const facing = Math.sin(spot.yaw) * (x - spot.x) + Math.cos(spot.yaw) * (z - spot.z);
        assert.ok(facing > away * 0.999, `${where}, turned away`);
        stands++;
        const seen = (-Math.sin(yaw) * (spot.x - x) - Math.cos(yaw) * (spot.z - z)) / away;
        if (seen > Math.cos(Math.PI / 4)) ahead++;
      }
  // The rest have a wall in front of them, and it lands as near to their gaze as the room allows.
  assert.ok(ahead / stands > 0.6, `only ${ahead} of ${stands} are already looking at it`);
});
