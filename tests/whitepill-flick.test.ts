import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { Body, STILL } from '../src/client/world/concert/body.js';
import { newOwner } from '../src/client/world/concert/owner.js';
import { flung, steadied } from '../src/client/world/whitepill/paper/flick.js';
import { Page, THROWN } from '../src/client/world/whitepill/paper/page.js';
import { W } from '../src/client/world/whitepill/paper/when.js';

const DT = 1 / 60;

test('whoever is standing on the sheet when it is flicked goes over its folds and comes down on the rotor in time', () => {
  const making = Page.make();
  let made = making.next();
  while (!made.done) made = making.next();
  const page = made.value;
  const owner = newOwner([]);
  for (const x of [-12, -4, 0, 7, 13])
    for (const z of [-15, -8, -3, 0, 4, 9, 14, 18]) {
      const body = new Body();
      page.pose(W.flick, owner);
      const from = new THREE.Vector3(x, page.height(x, z), z);
      body.place(from, 0);
      const to = new THREE.Vector3(0, 0.8, -THROWN);
      const throws = flung(from, to, W.rotor + 0.05 - W.flick, page.height);
      body.launch(throws.x, throws.y, throws.z);
      let [time, speed] = [W.flick, Math.hypot(throws.x, throws.z)];
      while (!body.grounded && time < W.rotor + 1) {
        time += DT;
        page.pose(time, owner);
        body.step(DT, STILL, { ground: (u, v) => (Math.hypot(u - to.x, v - to.z) < 14 ? to.y : page.height(u, v)), gravity: throws.gravity });
        if (body.grounded) break;
        const now = Math.hypot(body.velocity.x, body.velocity.z);
        assert.ok(speed - now < 3, `from ${x}, ${z}: stopped from ${speed.toFixed()} to ${now.toFixed()} m/s, ${(time - W.flick).toFixed(2)} s into it`);
        speed = now;
      }
      assert.ok(body.pos.distanceTo(to) < 3, `from ${x}, ${z} they came down at ${body.pos.toArray().map((n) => n.toFixed(1))}`);
      assert.ok(Math.abs(time - W.rotor - 0.05) < 0.1, `from ${x}, ${z} it took ${(time - W.flick).toFixed(2)} s`);
      assert.ok(throws.gravity < 6, `from ${x}, ${z} it pulls ${throws.gravity.toFixed(1)} times as hard as usual`);
    }
});

test('they can steer on the way, but only as far as the rim of the rotor', () => {
  const to = new THREE.Vector3(0, 0.8, -THROWN);
  const takes = W.rotor + 0.05 - W.flick;
  for (const [ahead, right] of [
    [-1, 0],
    [1, 0],
    [0, 1],
    [0, -1],
    [-1, 1],
  ]) {
    const body = new Body();
    body.place(new THREE.Vector3(2, 5, 6), 0);
    const throws = flung(body.pos, to, takes, () => 0);
    body.launch(throws.x, throws.y, throws.z);
    let time = 0;
    while (!body.grounded && time < takes + 1) {
      time += DT;
      const was = body.velocity.clone();
      body.step(DT, { ...STILL, ahead, right, run: true }, { ground: () => (body.pos.z < -10 ? to.y : 0), gravity: throws.gravity });
      if (time > 2 * DT) assert.ok(Math.hypot(body.velocity.x - was.x, body.velocity.z - was.z) < 2.5, `the way there jerks by ${was.sub(body.velocity).length().toFixed(1)} m/s`);
      if (time < takes - 0.15) {
        const back = steadied(body.pos, body.velocity, to, takes - time, 9);
        body.shove(back.x, back.z);
      }
    }
    const off = Math.hypot(body.pos.x - to.x, body.pos.z - to.z);
    // Leaning into it makes nobody faster than the throw already is.
    assert.ok(off < 11 && (ahead > 0 || off > 4), `${ahead}, ${right} came down ${off.toFixed(1)} m from the middle`);
  }
});
