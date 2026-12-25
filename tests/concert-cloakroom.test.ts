import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { EYE_HEIGHT, PlayerController } from '../src/client/player.js';
import { canStand, checkIn } from '../src/client/runtime/cloakroom.js';
import { DESK_SIZE, LOFT, STAIRS } from '../src/shared/layout.js';
import type { CarriedIssue } from '../src/shared/protocol.js';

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

test('a checked issue returns on its own floor but never follows a worker link to another project', () => {
  const issue = { issue: 17, title: 'Fix the lift' };
  const store = { floor: 'one' };
  const world = {
    carrying: issue as CarriedIssue | null,
    setCarrying(card: CarriedIssue | null) {
      this.carrying = card;
    },
    standUp() {},
  };
  const owner: PlayerController = Object.assign(Object.create(PlayerController.prototype), { pos: new THREE.Vector3(), height: EYE_HEIGHT, camYaw: 0 });
  const enter = () => checkIn({ player: owner, store, world, me: { sit() {} }, sidearm: { gunOut: false, holsterGun() {}, toggleGun() {} }, stopWalking() {} });
  const first = enter();
  assert.equal(world.carrying, null);
  first.back(first.at, 0, 0);
  assert.equal(world.carrying, issue);

  const next = enter();
  store.floor = 'two';
  owner.pos.set(10, 0, 2);
  next.back(next.at, 0, 0);
  assert.equal(world.carrying, null);
  assert.deepEqual(owner.pos.toArray(), [10, 0, 2]);
});

test('somebody the show leaves on the office stairs stays there, and nobody stays inside a desk or in the air', () => {
  for (let i = 0; i < STAIRS.steps; i++) for (const along of [0.1, 0.5, 0.9]) assert.ok(stands(STAIRS.fromX + (i + along) * run, (i + 1) * rise, (minZ + maxZ) / 2), `step ${i + 1}, ${along} along it`);
  assert.ok(stands(-5, 0, 0));
  assert.equal(stands(0, 0, 4.5), false);
  assert.equal(stands(STAIRS.fromX + 6.5 * run, 0, (minZ + maxZ) / 2), false, 'under the stairs');
  assert.equal(stands(-5, 1.6, 0), false, 'over the floor');
});
