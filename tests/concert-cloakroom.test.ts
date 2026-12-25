import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { PlayerController } from '../src/client/player.js';
import { canStand } from '../src/client/runtime/cloakroom.js';
import { DESK_SIZE, LOFT, STAIRS } from '../src/shared/layout.js';

const run = (STAIRS.toX - STAIRS.fromX) / STAIRS.steps;
const rise = LOFT.y / STAIRS.steps;
const { minZ, maxZ } = STAIRS;
/** The floor, the stairs up to the loft, and a desk in front of them. */
const colliders = [
  { minX: -20, maxX: 20, minZ: -20, maxZ: 20, top: 0 },
  ...Array.from({ length: STAIRS.steps }, (_, i) => ({ minX: STAIRS.fromX + i * run, maxX: STAIRS.fromX + (i + 1) * run, minZ, maxZ, top: (i + 1) * rise })),
  { minX: -1, maxX: 1, minZ: 4, maxZ: 5, top: DESK_SIZE.height },
];
const player: PlayerController = Object.assign(Object.create(PlayerController.prototype), { colliders });
const stands = (x: number, y: number, z: number) => canStand(player, new THREE.Vector3(x, y, z));

test('somebody the show leaves on the office stairs stays there, and nobody stays inside a desk or in the air', () => {
  for (let i = 0; i < STAIRS.steps; i++) for (const along of [0.1, 0.5, 0.9]) assert.ok(stands(STAIRS.fromX + (i + along) * run, (i + 1) * rise, (minZ + maxZ) / 2), `step ${i + 1}, ${along} along it`);
  assert.ok(stands(-5, 0, 0));
  assert.equal(stands(0, 0, 4.5), false);
  assert.equal(stands(STAIRS.fromX + 6.5 * run, 0, (minZ + maxZ) / 2), false, 'under the stairs');
  assert.equal(stands(-5, 1.6, 0), false, 'over the floor');
});
