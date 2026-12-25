import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Solid } from '../src/client/world/concert/venue';
import { piled, pressure } from '../src/client/world/whitepill/colony/plough';
import { BREAK } from '../src/client/world/whitepill/office/plan';
import { covered, inTheWay, landing, NEAREST, onBoard, onDeck, SILL } from '../src/client/world/whitepill/office/places';
import { cardSolids, leaning, pushed, TOPPLES } from '../src/client/world/whitepill/office/topple';
import { DESK_SIZE, DESKS, FLOOR, LOFT, STAIRS } from '../src/shared/layout';

const WIDE = 5;
const TALL = 3.1;
const solids: Solid[] = [
  ...DESKS.map((d): Solid => ({ x: d.x, z: d.z, half: [DESK_SIZE.width / 2, DESK_SIZE.depth / 2], top: DESK_SIZE.height })),
  { x: 10.5, z: 0, half: [0.5, 2.2], top: 0.55 },
  { x: 13, z: 0, half: [0.8, 0.8], top: 0.46 },
];
const near = inTheWay(solids, TALL);

test('the bow rejoins the deck without shoving somebody back a whole step at once', () => {
  assert.ok(piled(BREAK.whole) > 0.4);
  let x = -17.882;
  for (let frame = Math.ceil(BREAK.whole * 60); frame <= (BREAK.whole + 0.5) * 60; frame++) {
    const bank = pressure(frame / 60);
    const next = Math.max(x, FLOOR.minX - SILL + (SILL + 1.5) * bank);
    assert.ok(next - x < 0.3);
    x = next;
  }
  assert.equal(x, FLOOR.minX + 1.5);
});

test('the floating deck extends under the wall without carrying the street below it', () => {
  assert.ok(onDeck(FLOOR.maxX + 0.01, 2.38));
  assert.ok(!onDeck(FLOOR.maxX + 0.4, 2.38));
  assert.ok(!onBoard({ x: 0, z: 0, top: -3.6, half: [25, 25] }));
  assert.ok(onBoard({ x: 0, z: 0, top: 0.8, half: [1, 1] }));
});

test('the card finds the owner wherever they stand and whichever way they face', () => {
  let ahead = 0;
  let stands = 0;
  for (let x = FLOOR.minX + 0.5; x < FLOOR.maxX; x += 1.5)
    for (let z = FLOOR.minZ + 0.5; z < FLOOR.maxZ; z += 1.5)
      for (let i = 0; i < 8; i++) {
        const yaw = (i * Math.PI) / 4;
        const spot = landing(near, { x, z, yaw }, WIDE);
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

test('the card comes down where the star of the show does not stand in front of it', () => {
  const star = { x: -1.4, z: 0 };
  let hidden = 0;
  let stands = 0;
  for (let x = FLOOR.minX + 1; x < FLOOR.maxX; x += 1.5)
    for (let z = FLOOR.minZ + 1; z < FLOOR.maxZ; z += 1.5) {
      if (Math.hypot(x - star.x, z - star.z) < 1.5) continue;
      const spot = landing(solids, { x, z, yaw: Math.atan2(x - star.x, z - star.z) }, WIDE, star);
      const away = Math.hypot(spot.x - x, spot.z - z);
      stands++;
      if (covered({ x, z }, spot.yaw, away, WIDE, star) > 0.5) hidden++;
    }
  assert.ok(hidden / stands < 0.06, `${hidden} of ${stands} looking straight at the star have the card behind them`);
});

test('the ending card falls away from whoever pushes it, and can be walked up once it is down', () => {
  for (const yaw of [0, 0.9, Math.PI / 2, 3]) {
    const spot = { x: 1, z: -2, yaw };
    const front = { x: spot.x + Math.sin(yaw) * 2.5, z: spot.z + Math.cos(yaw) * 2.5 };
    const behind = { x: spot.x - Math.sin(yaw) * 2.5, z: spot.z - Math.cos(yaw) * 2.5 };
    assert.equal(pushed(spot, front.x, front.z), 1);
    assert.equal(pushed(spot, behind.x, behind.z), -1);
    assert.equal(pushed(spot, spot.x + Math.sin(yaw) * 5, spot.z + Math.cos(yaw) * 5), null);
    for (const [way, who, other] of [
      [1, front, behind],
      [-1, behind, front],
    ] as const) {
      const tip = { time: 10, way };
      const wall = cardSolids(spot, tip, 10.1);
      assert.equal(wall.length, 1);
      const down = cardSolids(spot, tip, 10 + TOPPLES);
      const near = down.map((solid) => ({ solid, away: Math.hypot(solid.x - who.x, solid.z - who.z) })).sort((a, b) => a.away - b.away);
      assert.ok(near[0].away > 2.4, 'none of it lands on whoever pushed it');
      assert.ok(near.at(-1)!.away < Math.hypot(other.x - who.x, other.z - who.z) + 0.6);
      let step = 0;
      for (const { solid } of near) {
        assert.ok(solid.top - step >= -1e-9 && solid.top - step < 0.3, 'every step up is one a foot can take');
        step = solid.top;
      }
    }
  }
  assert.equal(leaning(null, 12), 0);
  assert.ok(leaning({ time: 10, way: 1 }, 10.2) < 0.2, 'it hesitates');
  assert.ok(leaning({ time: 10, way: 1 }, 12) > 1.2);
  assert.ok(leaning({ time: 10, way: -1 }, 12) < -1.5);
});
