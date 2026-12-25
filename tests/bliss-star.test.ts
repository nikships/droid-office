import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { inHand, STAR, starAt } from '../src/client/world/bliss/city/star.js';
import { flies, MONITOR, SHELL, stirs, T, thrown } from '../src/client/world/bliss/yellow/way.js';
import { Deeds, type Owner, Trail } from '../src/client/world/concert/owner.js';

const EVERY = 1 / 60;
const { lerp } = THREE.MathUtils;

function somebody(x = 0, z = 0) {
  const at = new THREE.Vector3(x, 0, z);
  return { at, eye: at.clone().setY(1.4), ahead: new THREE.Vector3(0, 0, -1), yaw: 0, pitch: 0, size: 1, velocity: new THREE.Vector3(), deeds: new Deeds(), trail: new Trail() } as unknown as Owner;
}
/** Strolls about and looks round for as long as the star is out. */
function lives(owner: Owner, time: number) {
  owner.at.x = Math.sin(time * 1.3) * 1.5;
  owner.yaw = Math.sin(time * 1.9) * 1.2;
  owner.pitch = 0.3 * Math.sin(time * 2.3);
  owner.trail.note({ time, at: owner.at, yaw: owner.yaw, pitch: owner.pitch, size: 1, grounded: true });
}

for (const [who, when] of [
  ['reached for', STAR.near],
  ['left to come by itself', STAR.comes],
] as const)
  test(`the last star comes down without a jump, ${who}, and is in the hand before the lawn goes`, () => {
    const owner = somebody();
    const [now, was, palm] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let time = STAR.falls - 1; time < STAR.falls; time += EVERY) lives(owner, time);
    let begun = false;
    for (let time = STAR.falls; time < STAR.leaves; time += EVERY) {
      lives(owner, time);
      if (time >= when && !owner.deeds.last('caught')) owner.deeds.note('caught', time, starAt(time, owner, now));
      starAt(time, owner, now);
      if (begun && time > STAR.floats) assert.ok(now.distanceTo(was) < 0.25, `${now.distanceTo(was).toFixed(2)} m in a frame at ${time.toFixed(2)}`);
      if (time > when + 0.2) assert.ok(now.distanceTo(inHand(owner, time, palm)) < 1e-6);
      was.copy(now);
      begun = true;
    }
    assert.ok(when + 0.2 < T.in);
  });

test('a place that has not been entered yet has the star where they are, not where they rehearsed it', () => {
  const owner = somebody(1, 2);
  owner.trail.note({ time: T.in + 0.03, at: new THREE.Vector3(-3, 0, -3), yaw: 2, size: 1, grounded: true });
  const early = inHand(owner, T.in - 0.1, new THREE.Vector3());
  assert.ok(early.distanceTo(owner.eye) < 0.7, `${early.distanceTo(owner.eye).toFixed(2)} m from their eyes`);
});

test('it goes from the hand into the glass in one sweep, and that is what lights it', () => {
  const owner = somebody(0.15, 3.2);
  const [now, was] = [new THREE.Vector3(), flies(STAR.leaves, owner, new THREE.Vector3())];
  for (let time = STAR.leaves; time < T.lit; time += EVERY) {
    flies(time, owner, now);
    assert.ok(now.distanceTo(was) < 0.3, `${now.distanceTo(was).toFixed(2)} m in a frame`);
    was.copy(now);
  }
  flies(T.lit, owner, now);
  assert.ok(Math.abs(now.x) < MONITOR.wide / 2 && Math.abs(now.z - MONITOR.z) < 0.1);
});

test('no light before the star is in the glass, and then what stays of it only ever gets further', () => {
  const [wave, tint] = [new THREE.Vector4(), new THREE.Color()];
  assert.deepEqual(thrown(T.lit - 0.01, wave, tint).toArray(), [0, 0, 0, 0]);
  let [far, strong] = [0, 0];
  for (let time = T.lit; time < T.grows; time += EVERY) {
    thrown(time, wave, tint);
    assert.ok(wave.z >= far - 1e-6 && wave.w >= strong - 1e-6, `at ${time.toFixed(2)}`);
    [far, strong] = [wave.z, wave.w];
  }
  assert.ok(far > Math.hypot(SHELL.back - MONITOR.z, SHELL.right), 'as far as the corners by its name');
});

test('a click goes into the light on whatever they look at, and never outside the room', () => {
  const owner = somebody(0.2, 1);
  const spot = new THREE.Vector3();
  for (let i = 0; i < 200; i++) {
    const [yaw, pitch] = [i * 2.4, lerp(-1.5, 1.5, i / 199)];
    owner.ahead.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    stirs(owner, spot);
    const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
    assert.ok(near(spot.x, SHELL.left) || near(spot.x, SHELL.right) || near(spot.z, SHELL.front) || near(spot.z, SHELL.back) || near(spot.y, 0) || near(spot.y, SHELL.top));
    assert.ok(spot.x >= SHELL.left - 1e-6 && spot.x <= SHELL.right + 1e-6 && spot.z >= SHELL.front - 1e-6 && spot.z <= SHELL.back + 1e-6 && spot.y >= -1e-6 && spot.y <= SHELL.top + 1e-6);
    assert.ok(spot.clone().sub(owner.eye).normalize().dot(owner.ahead) > 0.9999);
  }
});
