import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { RADIUS, toRiver } from '../src/client/world/whitepill/colony/survey.js';
import type { Standing } from '../src/client/world/concert/act.js';
import { VALLEY } from '../src/client/world/whitepill/crowd/land.js';
import { sea, seat } from '../src/client/world/concert/crowd/seating.js';
import { buildThrown } from '../src/client/world/whitepill/pyro/throw.js';
import { cueAt, timeOfBeat } from '../src/client/world/whitepill/score.js';
import { buildViewer, burstBeat, ease, EYE, fall, takeOff, toward, within, type Leap } from '../src/client/world/concert/viewer.js';

function jump(gravity: number, fps: number) {
  let leap: Leap = { height: 1e-6, speed: takeOff(), landed: 0 };
  let top = 0;
  let frames = 0;
  while (!leap.landed && frames < 100_000) {
    leap = fall(leap, gravity, 1 / fps);
    top = Math.max(top, leap.height);
    frames++;
  }
  return { top, seconds: frames / fps, landed: leap.landed };
}

test('walking stops at the edge of the act’s circle and slides along it', () => {
  assert.deepEqual(within(1, 2, 5), [1, 2]);
  const [x, z] = within(30, 40, 5);
  assert.ok(Math.abs(Math.hypot(x, z) - 5) < 1e-9);
  assert.ok(Math.abs(x / z - 30 / 40) < 1e-9);
});

test('a jump goes as high at 30 fps as at 240 and floats in low gravity', () => {
  const earth = jump(9.8, 240);
  assert.ok(Math.abs(earth.top - 0.75) < 0.01, `${earth.top}`);
  assert.ok(Math.abs(jump(9.8, 30).top - earth.top) < 0.02);
  assert.ok(Math.abs(jump(9.8, 30).landed - earth.landed) < 0.05);
  const moon = jump(1.6, 120);
  assert.ok(moon.top > 4 && moon.seconds > earth.seconds * 5);
});

test('a pill bursts on a beat, never in the hand', () => {
  for (let beat = 10; beat < 14; beat += 0.013) {
    const at = burstBeat(beat);
    assert.equal(at, Math.round(at));
    assert.ok(at - beat >= 0.59 && at - beat <= 1.61, `${beat} -> ${at}`);
  }
});

test('easing covers the same ground whatever the frame rate', () => {
  const after = (fps: number) => {
    let left = 1;
    for (let i = 0; i < fps; i++) left *= 1 - ease(1 / fps, 4);
    return left;
  };
  assert.ok(Math.abs(after(30) - after(144)) < 1e-9);
});

const stage: Standing = { position: new THREE.Vector3(6, 0, 46), facing: new THREE.Vector3(0, 20, 0), radius: 10, gravity: 9.8 };
const director = () => {
  const camera = new THREE.PerspectiveCamera(40, 1.6);
  camera.position.set(0, 30, 120);
  return camera;
};

test('the owner faces the stage when stepping into the crowd, and the shot comes back when the act has no room', () => {
  const viewer = buildViewer(false, buildThrown(false), timeOfBeat);
  viewer.view = 'crowd';
  let time = 80;
  const shoot = (standing: Standing | null, act = 'chorus1') => {
    const camera = director();
    viewer.apply(camera, cueAt((time += 1 / 60)), standing, 1 / 60, act);
    return camera;
  };
  const inside = shoot(stage);
  assert.ok(inside.position.distanceTo(new THREE.Vector3(6, EYE, 46)) < 0.05);
  const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(inside.quaternion);
  const wanted = stage.facing.clone().sub(inside.position).normalize();
  assert.ok(ahead.dot(wanted) > 0.999);

  const first = shoot(null);
  assert.ok(first.position.distanceTo(inside.position) < 2, 'leaves the spot smoothly');
  for (let i = 0; i < 90; i++) shoot(null);
  assert.ok(shoot(null).position.distanceTo(director().position) < 1e-6);
  assert.ok(shoot(stage).position.distanceTo(director().position) < 1, 'goes back in without a cut');
  for (let i = 0; i < 90; i++) shoot(stage);
  assert.ok(shoot(stage).position.distanceTo(inside.position) < 0.1);
});

test('posing an act that has nowhere to stand leaves its camera alone during a wipe', () => {
  const viewer = buildViewer(false, buildThrown(false), timeOfBeat);
  viewer.view = 'crowd';
  for (let i = 0; i < 5; i++) {
    const cue = cueAt(94 + i / 60);
    viewer.apply(director(), cue, stage, 1 / 60, 'chorus1');
    const incoming = director();
    viewer.apply(incoming, cue, null, 1 / 60, 'pill');
    assert.ok(incoming.position.distanceTo(director().position) < 1e-9);
  }
});

test('looking straight at a point works on either side of the stage', () => {
  const eye = new THREE.Vector3(0, EYE, 0);
  assert.ok(Math.abs(toward(eye, new THREE.Vector3(0, EYE, -5)).yaw) < 1e-9);
  assert.ok(toward(eye, new THREE.Vector3(5, EYE, -5)).yaw < 0);
  assert.ok(toward(eye, new THREE.Vector3(0, 90, -1)).pitch <= 1.45);
  assert.equal(timeOfBeat(burstBeat(152)), timeOfBeat(153));
});

for (const [shape, clear] of [
  ['field', 24],
  ['ring', 92],
] as const)
  test(`the far ${shape} audience surrounds the stage without standing on it, in a river or on the near rows`, () => {
    const near = seat(shape, 3600, clear);
    const edge = Math.hypot(near[near.length - 4], near[near.length - 2]);
    const { seats, knots } = sea(shape, 27_000, near, clear, 270, 3600, VALLEY.barred);
    assert.ok(seats.length / 4 > 25_000 && seats.length / 4 <= 27_000);
    const sides = [0, 0, 0, 0];
    let wet = 0;
    for (let i = 0; i < seats.length; i += 4) {
      const [x, , z] = seats.subarray(i, i + 4);
      const away = Math.hypot(x, z);
      const front = shape === 'ring' || Math.abs(Math.atan2(x, z)) < 0.9;
      assert.ok(away > (front ? edge - 13 : clear * 2) && away < 285, `${x} ${z}`);
      if (Math.abs(x) > 48 && toRiver(RADIUS * Math.atan(x / RADIUS), z) < 0) wet++;
      sides[(x > 0 ? 1 : 0) + (z > 0 ? 2 : 0)]++;
    }
    assert.equal(wet, 0);
    assert.ok(Math.min(...sides) > 3000, `${sides}`);
    // Knots cover every seat once, in order.
    assert.equal(knots[0].from, 3600);
    knots.forEach(({ from, to }, k) => assert.ok(to > from && from === (k ? knots[k - 1].to : 3600)));
    assert.equal(knots.at(-1)!.to, 3600 + seats.length / 4);
  });
