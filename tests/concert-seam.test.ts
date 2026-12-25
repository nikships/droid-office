import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { enclosed, newGate, opening } from '../src/client/world/concert/seam.js';

test('a ring covers the entire room only after its furthest corner passes and neither clip plane can cut it open', () => {
  const next = new THREE.PerspectiveCamera(90, 2, 0.1, 60);
  const room = new THREE.Box3(new THREE.Vector3(-2, -2, -2), new THREE.Vector3(2, 2, 2));
  const gate = newGate();
  const to = new THREE.Matrix4().makeScale(2, 2, 2).setPosition(-6, 0, 0);
  const link = { to, back: to.clone().invert(), turn: 0, scale: 2, began: { at: new THREE.Vector3(), yaw: 0, size: 1 } };
  gate.at.x = 3;
  gate.radius = 1.7;
  assert.equal(enclosed(gate, link, next, room), false);
  gate.radius = 1.8;
  assert.ok(enclosed(gate, link, next, room));
  gate.at.x = 3.5;
  assert.equal(enclosed(gate, link, next, room), false);
  gate.at.x = 3;
  next.position.x = 1.8;
  assert.equal(enclosed(gate, link, next, room), false);
  next.position.x = 0;
  next.far = 3;
  assert.equal(enclosed(gate, link, next, room), false);
});

test('a ring left behind cannot show the next place, but a grazing ray can still see the glow', () => {
  const eyes = new THREE.PerspectiveCamera(90, 2);
  const gate = newGate();
  gate.radius = 1;
  gate.at.set(0, 0, 3);
  const bounds = new THREE.Vector4();
  assert.equal(opening('ring', gate, eyes, bounds), 1);
  assert.ok(bounds.x >= bounds.z || bounds.y >= bounds.w);
  gate.at.x = 3;
  assert.equal(opening('ring', gate, eyes, bounds), 1);
  assert.ok(bounds.x < 0.75 && bounds.x > 0.74);
  assert.equal(bounds.z, 1);
  gate.at.set(0, 0, 0.9);
  assert.equal(opening('ring', gate, eyes, bounds), null);
});

test('the door limits the view on the far side whichever way the owner goes through it', () => {
  const eyes = new THREE.PerspectiveCamera(90, 2);
  const gate = newGate();
  gate.normal.set(0, 0, 1);
  gate.half.set(2, 1);
  const bounds = new THREE.Vector4();
  for (const way of [1, -1]) {
    eyes.position.z = way * 4;
    eyes.lookAt(gate.at);
    eyes.updateMatrixWorld();
    assert.equal(opening('door', gate, eyes, bounds), way > 0 ? 1 : 0);
    assert.ok(
      bounds
        .clone()
        .sub(new THREE.Vector4(0.375, 0.375, 0.625, 0.625))
        .length() < 1e-10,
    );
  }
  eyes.position.setScalar(0);
  eyes.updateMatrixWorld();
  assert.equal(opening('door', gate, eyes, bounds), null);
  assert.equal(opening('mix', gate, eyes, bounds), null);
  eyes.position.z = 0.5;
  eyes.rotation.set(0, Math.PI / 4, 0);
  eyes.updateMatrixWorld();
  assert.equal(opening('door', gate, eyes, bounds), null);
  eyes.rotation.set(0, Math.PI, 0);
  eyes.updateMatrixWorld();
  assert.equal(opening('door', gate, eyes, bounds), 1);
  assert.equal(bounds.z - bounds.x, 0);
  eyes.position.set(8, 0, 4);
  eyes.rotation.set(0, 0, 0);
  eyes.updateMatrixWorld();
  assert.equal(opening('door', gate, eyes, bounds), 1);
  assert.ok(Math.abs(bounds.z - bounds.x - 0.125) < 1e-10);
  eyes.position.x = 11;
  eyes.updateMatrixWorld();
  assert.equal(opening('door', gate, eyes, bounds), 1);
  assert.equal(bounds.z - bounds.x, 0);
});

test('a page turning about the eye only needs the opposite half on either side of the beat', () => {
  const eyes = new THREE.PerspectiveCamera(90, 2);
  const gate = newGate();
  const bounds = new THREE.Vector4();
  gate.normal.set(1, 0, 0);
  assert.equal(opening('level', gate, eyes, bounds, 0), 1);
  assert.ok(bounds.x === 0 && bounds.z >= 0.5 && bounds.z < 0.501);
  assert.equal(opening('level', gate, eyes, bounds, 1), 0);
  assert.ok(bounds.x <= 0.5 && bounds.x > 0.499 && bounds.z === 1);
  gate.at.x = 0.00001;
  assert.equal(opening('level', gate, eyes, bounds), null);
});

test('the horizon never cuts off a ray into the other place, even looking down a slope while banking', () => {
  const eyes = new THREE.PerspectiveCamera(68, 1.6);
  const bounds = new THREE.Vector4();
  const gate = newGate();
  gate.normal.set(0.04, 1, -0.02).normalize();
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(gate.normal, gate.at);
  const ray = new THREE.Raycaster();
  for (const height of [-2, 2]) {
    eyes.position.y = height;
    for (const pitch of [-0.8, 0, 0.8]) {
      eyes.rotation.set(pitch, 0.25, 0.18, 'YXZ');
      eyes.updateMatrixWorld();
      assert.equal(opening('level', gate, eyes, bounds), height > 0 ? 1 : 0);
      if (pitch === 0) assert.ok(bounds.w - bounds.y < 0.8);
      for (let u = 0; u <= 20; u++)
        for (let v = 0; v <= 20; v++) {
          ray.setFromCamera(new THREE.Vector2(u / 10 - 1, v / 10 - 1), eyes);
          if (ray.ray.intersectsPlane(plane)) assert.ok(u / 20 >= bounds.x && v / 20 >= bounds.y && u / 20 <= bounds.z && v / 20 <= bounds.w);
        }
    }
  }
});
