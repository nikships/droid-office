import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import type { Screen } from '../src/client/world/concert/office/screens.js';
import { Body } from '../src/client/world/concert/body.js';
import { newOwner } from '../src/client/world/concert/owner.js';
import { leaveGrass } from '../src/client/world/bliss/keepsake.js';
import { SPROUT } from '../src/client/world/bliss/office/blade.js';
import { Switches } from '../src/client/world/bliss/office/switches.js';
import { wayFrom, wayIn } from '../src/client/world/bliss/office/way-in.js';
import { cueAt, timeOfBar } from '../src/client/world/bliss/score.js';
import { host } from './helpers/concert.js';

/** Three desks in a row facing +z, the owner's far from them, and the big screen on the wall. */
const screen = (x: number, z: number, desk: number, width = 1.4): Screen => ({ matrix: new THREE.Matrix4(), at: new THREE.Vector3(x, 1.4, z), facing: new THREE.Vector3(0, 0, 1), width, height: width * 0.6, desk });
const SCREENS = [screen(0, 0, 0), screen(5, 0, 1), screen(10, 0, 2), screen(40, 0, 3), screen(5, -10, -1, 6)];
const [OWN, WALL] = [3, 4];
const NOTES = [171, 172, 173];
const [READ, LAST] = [174, 176];

function room() {
  const owner = newOwner(new Body(false));
  owner.at.set(100, 0, 100);
  owner.eye.set(100, 1.4, 100);
  return { owner, switches: new Switches(SCREENS, OWN, SCREENS[WALL].at, NOTES, READ, LAST) };
}

test('BLISS shutdown: every screen goes out by itself, and the words are the last to go', () => {
  const { owner, switches } = room();
  const off = SCREENS.map((_, i) => switches.offAt(i, owner));
  assert.deepEqual(off, [171, 172, 173, LAST, LAST]);
});

test('BLISS shutdown: passing a desk switches it off for good, and the words wait until they have been read', () => {
  const { owner, switches } = room();
  owner.at.set(10, 0, 1.5);
  owner.eye.set(10, 1.4, 1.5);
  switches.play(cueAt(170.5), owner, host);
  assert.equal(switches.offAt(2, owner), 170.5);
  // Running about for the rest of the show does not bring it back.
  for (let i = 0; i < 100; i++) owner.deeds.note('step', 170.6 + i / 100, owner.at);
  assert.equal(switches.offAt(2, owner), 170.5);

  owner.eye.set(5, 1.4, 0);
  owner.ahead.set(0, 0, -1);
  assert.equal(switches.press(cueAt(READ - 1), owner, host), false);
  assert.equal(switches.press(cueAt(READ + 0.5), owner, host), true);
  assert.equal(switches.offAt(WALL, owner), READ + 0.5);
});

test('BLISS shutdown: whoever lets go of the keys is carried on to their own desk from wherever they are, in time for the grass', () => {
  const desk = wayIn.at(Infinity, new THREE.Vector3());
  const places: [number, number, number][] = [
    [-3, 0, 12],
    [-8, 0, 15],
    [-2, 0, 4],
    [8, 0, 7],
    [13, 0, 9],
    [6, 1.5, 12.1],
    [16, 3, 9],
  ];
  for (const place of places) {
    const at = new THREE.Vector3(...place);
    const way = wayFrom(at, 172)!;
    assert.ok(way, `from ${place}`);
    assert.ok(way.curve.getPointAt(0).distanceTo(at) < 1e-6 && way.curve.getPointAt(1).distanceTo(desk) < 1e-6);
    assert.ok(way.from + way.lasts <= 176.7, `${place} takes ${way.lasts.toFixed(1)} s`);
  }
  assert.equal(wayFrom(new THREE.Vector3(-16, 0, -11), 175), undefined);
});

test('BLISS shutdown: whoever comes in backwards is taken to the window of the loft, and to their desk as soon as they turn round', () => {
  const owner = newOwner(new Body(false));
  const home = timeOfBar(93);
  const desk = wayIn.at(Infinity, new THREE.Vector3());
  const from = new THREE.Vector3();
  owner.at.copy(wayIn.at(home, from));
  let fastest = 0;
  const live = (since: number, until: number, yaw: number) => {
    for (let time = since; time < until; time += 1 / 60) {
      owner.trail.note({ time, at: owner.at, yaw, size: 1, grounded: true });
      wayIn.watch(time, owner);
      const drift = wayIn.drift(time, owner);
      if (!drift) continue;
      owner.at.addScaledVector(from.set(drift.x, 0, drift.z), 1 / 60);
      fastest = Math.max(fastest, from.length());
    }
    owner.at.y = desk.y;
  };
  live(home, 176, Math.PI);
  const window = owner.at.clone();
  assert.ok(Math.abs(window.x - 11) < 0.2 && window.z > 11.5, `stands at ${window.toArray()}`);
  live(176, 178, 0);
  assert.ok(owner.at.distanceTo(desk) < 0.1, `${owner.at.distanceTo(desk)} m from the desk`);
  assert.ok(fastest < 9, `${fastest} m/s`);
});

test('BLISS leaves one blade of grass on the owner’s laptop, however big the laptop is drawn', () => {
  const laptop = new THREE.Object3D();
  laptop.position.set(13.75, 3.83, 9.9);
  laptop.scale.setScalar(1.7);
  leaveGrass(laptop);
  leaveGrass(laptop);
  assert.equal(laptop.children.length, 1);
  const [blade] = laptop.children;
  assert.ok(blade.getWorldPosition(new THREE.Vector3()).distanceTo(SPROUT) < 1e-6);
  assert.ok(Math.abs(blade.getWorldScale(new THREE.Vector3()).y - 1) < 1e-6);
});
