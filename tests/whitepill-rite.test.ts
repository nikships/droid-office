import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Body } from '../src/client/world/concert/body';
import { newOwner, wrap } from '../src/client/world/concert/owner';
import { closed, gapSeen, HELD, lowered, RITE, stance, type Stance } from '../src/client/world/whitepill/gifts/castle/rite';
import { CASTLE } from '../src/client/world/whitepill/gifts/castle/shape';
import { kerb, middle, ROAD } from '../src/client/world/whitepill/gifts/ride/shape';
import { ON } from '../src/client/world/whitepill/gifts/times';
import * as THREE from 'three';

const { PI, abs, atan2, cos, hypot, sin } = Math;
const at: Stance = { x: 0, z: 0, yaw: 0, scale: 1, gate: false };

/** Somebody who stands or runs about in the castle until a moment, and never looks round. */
function somebody(from: { x: number; z: number; yaw: number }, pace: number, way: number, until: number) {
  const owner = newOwner(new Body(false));
  owner.at.set(from.x, 0, from.z);
  owner.yaw = from.yaw;
  for (let time = ON.start; time <= until; time += 1 / 30) {
    owner.at.x -= (sin(way) * pace) / 30;
    owner.at.z -= (cos(way) * pace) / 30;
    const out = hypot(owner.at.x, owner.at.z);
    if (out > CASTLE.radius - 1.4) owner.at.multiplyScalar((CASTLE.radius - 1.4) / out);
    owner.trail.note({ time, at: owner.at, yaw: owner.yaw, size: 1, grounded: true });
  }
  return owner;
}
const spots = [0, 9, 18].flatMap((out) => [0, 1.3, 2.6, 3.9, 5.2].map((angle) => ({ x: sin(angle) * out, z: cos(angle) * out })));
const looks = Array.from({ length: 12 }, (_, i) => ((i + 0.3) / 12) * 2 * PI);

test('the headliner comes up in front of whoever is in the castle, whichever way they look', () => {
  for (const spot of spots)
    for (const yaw of looks) {
      const owner = somebody({ ...spot, yaw }, 0, 0, RITE.comes + 0.4);
      stance(owner, RITE.comes + 0.4, at);
      const seen = atan2(owner.at.x - at.x, owner.at.z - at.z);
      assert.ok(abs(wrap(seen - yaw)) < 0.75, `${JSON.stringify(spot)} looking ${yaw.toFixed(2)} has it ${wrap(seen - yaw).toFixed(2)} to one side`);
    }
});

test('it stays outside the wall and its hands reach the head they are for, however far they run', () => {
  for (const spot of spots)
    for (const yaw of looks)
      for (const pace of [0, 6, 9]) {
        for (const time of [RITE.lowers, RITE.on, RITE.bows]) {
          const owner = somebody({ ...spot, yaw }, pace, yaw + 2, time);
          stance(owner, time, at);
          assert.ok(hypot(at.x, at.z) > CASTLE.radius + 2.9);
          assert.ok(at.scale < 80);
          if (time <= RITE.on) assert.ok(abs(hypot(at.x - owner.at.x, at.z - owner.at.z) - HELD * at.scale) < 1e-6);
        }
      }
});

test('the crown is all the way down before it closes, and closed as it lands', () => {
  assert.equal(closed(RITE.lowers), 1);
  assert.ok(lowered(RITE.on - 0.14) > 0.9);
  assert.equal(lowered(RITE.on), 1);
  assert.ok(closed(RITE.on) < 0.25);
  assert.equal(closed(RITE.on + 0.1), 0);
});

test('the road goes out between its feet', () => {
  const road = new THREE.Vector3();
  let gates = 0;
  for (const spot of spots) {
    const time = ON.aboard + 0.3;
    const owner = somebody({ ...spot, yaw: 0 }, 0, 0, time);
    stance(owner, time, at);
    if (!at.gate) continue;
    gates++;
    const from = kerb(owner);
    let nearest = Infinity;
    for (let u = 0; u < ROAD.length; u += 0.25) {
      middle(u, from, road);
      if (abs(road.z - at.z) < 0.2) nearest = Math.min(nearest, abs(road.x - at.x));
    }
    // Feet 0.36 of its height to either side, less a leg, and half a road with a car to each side of it.
    assert.ok(nearest + ROAD.half + 1.2 < 0.3 * at.scale, `${nearest} off the middle at ${at.scale}`);
  }
  assert.ok(gates >= 8, `${gates} of ${spots.length} drive out under it`);
});

test('every gap between the towers can be the one', () => {
  const gaps = new Set(looks.map((yaw) => ((Math.round((gapSeen(0, 0, yaw) / (2 * PI)) * 8) % 8) + 8) % 8));
  assert.equal(gaps.size, 8);
});
