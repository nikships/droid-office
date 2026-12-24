import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { Body, STILL, type Input } from '../src/client/world/concert/body.js';
import { air, heard } from '../src/client/world/concert/heard.js';
import { bearing, footprint, newOwner, Trail, watch } from '../src/client/world/concert/owner.js';
import { link } from '../src/client/world/concert/seam.js';
import type { Venue } from '../src/client/world/concert/venue.js';

const DT = 1 / 60;
const FLOOR: Venue = { ground: () => 0 };
const go = (over: Partial<Input> = {}): Input => ({ ...STILL, ...over });
function live(body: Body, venue: Venue | ((time: number) => Venue), seconds: number, input: Input, each?: (time: number) => void) {
  for (let time = 0; time < seconds; time += DT) {
    body.step(DT, input, typeof venue === 'function' ? venue(time) : venue);
    each?.(time);
  }
}

test('the owner walks where they look, jumps, and comes back down onto the same ground', () => {
  const body = new Body();
  body.place(new THREE.Vector3(0, 0, 0), 0);
  live(body, FLOOR, 1, go({ ahead: 1 }));
  assert.ok(body.pos.z < -2 && Math.abs(body.pos.x) < 1e-6, `ended at ${body.pos.toArray()}`);
  let high = 0;
  live(body, FLOOR, 0.1, go({ jump: true }));
  live(body, FLOOR, 1.5, go(), () => (high = Math.max(high, body.pos.y)));
  assert.ok(high > 0.6 && high < 2, `jumped ${high} m`);
  assert.equal(body.pos.y, 0);
  assert.ok(body.grounded);
});

test('a wall stops them at any speed and any size, and they slide along it', () => {
  for (const size of [0.1, 1, 12]) {
    const wall: Venue = { ground: () => 0, size, solids: [{ x: 0, z: -4 * size, half: [50 * size, 0.1 * size], top: 5 * size }] };
    const body = new Body();
    body.place(new THREE.Vector3(0, 0, 0), 0.5, size);
    live(body, wall, 4, go({ ahead: 1, run: true, yaw: 0.5 }));
    assert.ok(body.pos.z > -4 * size, `size ${size} went through to ${body.pos.z}`);
    assert.ok(body.pos.x < -3 * size, `size ${size} stuck to it at ${body.pos.x}`);
  }
});

test('ground that heaves up throws whoever stands on it, and only when it stops', () => {
  const body = new Body();
  body.place(new THREE.Vector3(0, 0, 0));
  let high = 0;
  // A drum skin: up 0.6 m in a tenth of a second, then away again.
  live(
    body,
    (time) => ({ ground: () => (time < 0.1 ? time * 6 : Math.max(0, 0.6 - (time - 0.1) * 6)) }),
    2,
    go(),
    () => (high = Math.max(high, body.pos.y)),
  );
  assert.ok(high > 1.5, `only reached ${high} m`);
  assert.ok(body.grounded && body.pos.y === 0);
});

test('a smooth wave running under the feet throws whoever stands still, and a slow swell only carries them', () => {
  const ride = (seconds: number) => {
    const body = new Body();
    body.place(new THREE.Vector3());
    const swell = (time: number) => {
      const e = (time - 0.5 - seconds) / seconds;
      return 1.8 * Math.max(0, 1 - e * e) ** 2;
    };
    let clear = 0;
    live(
      body,
      (time) => ({ ground: () => swell(time) }),
      0.5 + 2 * seconds + 2,
      go(),
      (time) => (clear = Math.max(clear, body.pos.y - swell(time))),
    );
    assert.ok(body.grounded && Math.abs(body.pos.y) < 1e-6);
    return clear;
  };
  assert.ok(ride(0.24) > 2, 'a kick has to throw them');
  assert.ok(ride(2) < 0.05, 'a swell has to hold them');
});

test('nobody can walk off an edge they were not meant to, and whoever falls out of the world is put back', () => {
  const island: Venue = { ground: (x, z) => (Math.hypot(x, z) < 5 ? 0 : -Infinity) };
  const body = new Body();
  body.place(new THREE.Vector3());
  live(body, island, 5, go({ ahead: 1, run: true }));
  assert.ok(Math.hypot(body.pos.x, body.pos.z) < 5.5 && body.pos.y > -1, `left at ${body.pos.toArray()}`);
  assert.equal(body.rescues, 0);
  live(body, { ...island, edge: 'fall' }, 8, go({ ahead: 1, run: true }));
  live(body, island, 3, go());
  assert.ok(body.rescues > 0);
  assert.ok(Math.hypot(body.pos.x, body.pos.z) < 5.5 && body.pos.y >= 0, `lost at ${body.pos.toArray()}`);
});

test('a ride carries the body, and letting go keeps its speed', () => {
  const body = new Body();
  body.place(new THREE.Vector3());
  const seat = new THREE.Vector3();
  for (let time = 0; time < 2; time += DT) {
    body.hold(seat.set(0, 3, -10 * time));
    body.step(DT, go({ yaw: 1.2 }), FLOOR);
  }
  assert.ok(body.pos.distanceTo(seat) < 0.3);
  assert.equal(body.yaw, 1.2);
  body.step(DT, go(), FLOOR);
  assert.ok(body.velocity.z < -8, `lost its speed: ${body.velocity.z}`);
});

test('a ride hears what the owner asks for while it carries them, and goes where it wants all the same', () => {
  const body = new Body();
  body.place(new THREE.Vector3());
  for (let i = 1; i <= 60; i++) {
    body.hold(new THREE.Vector3(0, 0, -i * 0.5));
    body.step(DT, { ...go(), right: 1, jump: true }, FLOOR);
  }
  assert.ok(body.wish.right === 1 && body.wish.jump && body.wish.way.distanceTo(new THREE.Vector3(1, 0, 0)) < 1e-9);
  assert.ok(Math.abs(body.pos.x) < 1e-6 && Math.abs(body.pos.y) < 1e-6);
});

test('reduced motion throws less hard and never shakes', () => {
  const thrown = (soft: boolean) => {
    const body = new Body(soft);
    body.place(new THREE.Vector3());
    body.launch(0, 12, 0);
    body.shake(1);
    let high = 0;
    live(body, FLOOR, 3, go(), () => (high = Math.max(high, body.pos.y)));
    return high;
  };
  assert.ok(thrown(true) < 0.7 * thrown(false));
});

test('a seam puts the owner on their mark with their eyes on the focus, at the new size, and back again', () => {
  const body = new Body();
  const owner = newOwner(body);
  body.place(new THREE.Vector3(3, 0, 8), 0.7);
  watch(owner, body);
  const at = new THREE.Vector3(-20, 2, 5);
  const focus = new THREE.Vector3(-20, 2, -40);
  const { to, back, turn, scale } = link(owner, { at }, focus, 0.1, 0, 0);
  body.shift(to, turn, scale);
  assert.ok(body.pos.distanceTo(at) < 1e-6);
  assert.ok(Math.abs(Math.sin(body.yaw - bearing(at, focus))) < 1e-6);
  assert.ok(Math.abs(body.size - 0.1) < 1e-9);
  body.shift(back, -turn, 1 / scale);
  assert.ok(body.pos.distanceTo(new THREE.Vector3(3, 0, 8)) < 1e-6 && Math.abs(body.yaw - 0.7) < 1e-6);
});

test('the way they came can be walked back, also from the far side of a seam', () => {
  const trail = new Trail();
  for (let i = 0; i <= 120; i++) trail.note({ time: 10 + i / 60, at: new THREE.Vector3(i / 60, 0, 0), yaw: 0, size: 1, grounded: true });
  const was = trail.when(11.255, footprint())!;
  assert.ok(Math.abs(was.at.x - 1.255) < 1e-6);
  assert.equal(trail.when(9, footprint()), null);
  const there = new Trail();
  there.bring(trail, new THREE.Matrix4().makeTranslation(0, 5, 0), 1, 0.5);
  const seen = there.when(11, footprint())!;
  assert.ok(seen.at.distanceTo(new THREE.Vector3(1, 5, 0)) < 1e-6 && seen.yaw === 1 && seen.size === 0.5);
  trail.rewind(10.5);
  assert.ok(trail.steps.at(-1)!.time <= 10.501);
});

test('a jump, a fall and a run sound the same at every size, on whatever the ground is made of', () => {
  for (const size of [0.02, 1, 50]) {
    const place: Venue = { ground: () => 0, size, footing: 'sand', solids: [{ x: 0, z: 0, radius: 2 * size, top: size, footing: 'metal' }] };
    const body = new Body();
    const listen = (seconds: number, input: Input) => {
      const all: ReturnType<typeof heard> = [];
      live(body, place, seconds, input, () => void all.push(...heard(body)));
      return all;
    };
    body.place(new THREE.Vector3(0, size, 0), 0, size);
    listen(0.1, go());
    assert.equal(body.footing, 'metal');
    const steps = listen(3, go({ ahead: 1, run: true })).filter(({ kind }) => kind === 'step');
    assert.ok(steps.length >= 10 && steps.length <= 16, `${steps.length} steps at size ${size}`);
    assert.equal(body.footing, 'sand');
    assert.equal(air(body).rush, 0);
    body.place(new THREE.Vector3(0, 40 * size, 30 * size), 0, size);
    body.grounded = false;
    let rush = 0;
    const loud: number[] = [];
    live(body, place, 4, go(), () => {
      rush = Math.max(rush, air(body).rush);
      for (const { kind, strength } of heard(body)) if (kind === 'land') loud.push(strength);
    });
    assert.ok(rush > 0.8, `no wind at size ${size}: ${rush}`);
    assert.ok(loud.length === 1 && loud[0] > 1, `landed ${loud} at size ${size}`);
  }
});

test('the wind is louder in the ear that goes first', () => {
  const across = (yaw: number) => air({ velocity: new THREE.Vector3(20, 0, 0), size: 1, yaw }).from;
  assert.ok(across(0) > 0.99 && across(Math.PI) < -0.99 && Math.abs(across(-Math.PI / 2)) < 1e-6);
});
