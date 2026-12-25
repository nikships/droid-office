import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { FLOOR } from '../src/shared/layout';
import { Body } from '../src/client/world/concert/body';
import { newOwner, wrap } from '../src/client/world/concert/owner';
import { faceAt, HAULS } from '../src/client/world/whitepill/colony/figurehead';
import { aboard, landfall, ploughed, skidded, skidFor, SPINS, STOPPED, STRAIGHT } from '../src/client/world/whitepill/colony/voyage';
import { LEVEL, sites, STOPS, survey } from '../src/client/world/whitepill/street/plan';

const { PI, abs, cos, hypot, sin } = Math;
const looks = Array.from({ length: 16 }, (_, i) => (i / 16) * 2 * PI);
const toward = (yaw: number) => ({ x: -sin(yaw), z: -cos(yaw) });
const spots = [-15, 0, 15].flatMap((x) => [-10, 0, 10].map((z) => new THREE.Vector3(x, 0, z)));

test('the raft comes to rest with the street in front of whoever is on it, whichever way they look', () => {
  for (const yaw of looks) {
    const skid = skidFor(toward(yaw));
    assert.ok(abs(skidded(SPINS, skid)) < 1e-12);
    assert.ok(abs(skidded(STOPPED, skid) - skid.turn) < 1e-9);
    for (const at of spots) assert.ok(abs(wrap(landfall({ at, yaw }, skid).yaw!)) < 1e-9);
  }
});

test('it turns at a pace somebody can follow, and nobody goes without a slide', () => {
  for (const yaw of looks) {
    const skid = skidFor(toward(yaw));
    let [fastest, furthest] = [0, 0];
    for (let time = SPINS; time < STOPPED; time += 1 / 60) {
      fastest = Math.max(fastest, abs(skidded(time + 1 / 60, skid) - skidded(time, skid)) * 60);
      furthest = Math.max(furthest, abs(skidded(time, skid)));
    }
    assert.ok(fastest < 2.3, `${fastest.toFixed(2)} radians a second`);
    assert.ok(furthest > 0.6, `it only turns ${furthest.toFixed(2)} for somebody looking ${yaw.toFixed(2)}`);
  }
});

test('somebody who never turns round has every monument of the street in front of their eyes', () => {
  for (const at of spots)
    for (const yaw of looks) {
      const land = landfall({ at, yaw }, skidFor(toward(yaw)));
      const owner = newOwner(new Body(false));
      owner.at.copy(land.at).setY(0);
      owner.yaw = land.yaw!;
      owner.ahead.set(-sin(owner.yaw), 0, -cos(owner.yaw));
      for (let time = STOPS[0].call; time < STOPS.at(-1)!.word; time += 0.1) survey(owner, time);
      for (const site of sites(owner, STOPS.at(-1)!.word)) {
        if (site.name === 'clock') continue;
        const [dx, dz] = [site.x - owner.at.x, site.z - owner.at.z];
        const where = `${site.name} for somebody at ${at.x}, ${at.z} looking ${yaw.toFixed(2)}`;
        assert.ok((dx * owner.ahead.x + dz * owner.ahead.z) / hypot(dx, dz) > cos(PI / 3), `${where} is out of their sight`);
        assert.ok(abs(site.x) < LEVEL, `${where} is up the side of the valley`);
      }
    }
});

test('the giant that stops the raft has its face in front of whoever is on it, whichever way they look', () => {
  const face = new THREE.Vector3();
  for (const at of spots)
    for (const yaw of looks) {
      const skid = skidFor(toward(yaw));
      for (let time = HAULS.digs + 0.4; time < STOPPED; time += 0.05) {
        faceAt(time, at, skid, face).sub(at);
        const { x, z } = toward(yaw);
        const [flat, where] = [hypot(face.x, face.z), `at ${at.x}, ${at.z} looking ${yaw.toFixed(2)} at ${time.toFixed(2)}`];
        assert.ok((face.x * x + face.z * z) / flat > cos(PI / 3), `it is out of sight ${where}`);
        assert.ok((face.y - 1.6) / flat < 0.6, `it is over their head ${where}`);
      }
    }
});

test('no wheat comes up through the deck, at any moment of the slide', () => {
  const ship = new THREE.Matrix4();
  const edge = new THREE.Vector3();
  for (const yaw of looks) {
    const skid = skidFor(toward(yaw));
    for (let time = SPINS + 0.6; time <= STOPPED; time += 0.1) {
      const furrow = ploughed(time, skid);
      if (!furrow) continue;
      aboard(time, false, ship, skid);
      for (let k = 0; k < 1; k += 0.05)
        for (const [x, z] of [
          [FLOOR.minX + 36 * k, FLOOR.minZ],
          [FLOOR.minX + 36 * k, FLOOR.maxZ],
          [FLOOR.minX, FLOOR.minZ + 26 * k],
          [FLOOR.maxX, FLOOR.minZ + 26 * k],
        ]) {
          edge.set(x, 0, z).applyMatrix4(ship);
          const u = ((edge.z - furrow.from) / (furrow.to - furrow.from)) * (furrow.sides.length - 1);
          assert.ok(u >= 0 && u <= furrow.sides.length - 1);
          const i = Math.min(furrow.sides.length - 2, Math.floor(u));
          const side = THREE.MathUtils.lerp(furrow.sides[i], furrow.sides[i + 1], u - i);
          assert.ok(abs(edge.x) < side + 0.05, `${edge.x.toFixed(1)}, ${edge.z.toFixed(1)} is outside ${side.toFixed(1)} at ${time.toFixed(2)}, looking ${yaw.toFixed(2)}`);
        }
    }
  }
  assert.ok(ploughed(STOPPED, STRAIGHT)!.sides.every((side) => abs(side - FLOOR.maxZ - 0.2) < 1e-6));
});
