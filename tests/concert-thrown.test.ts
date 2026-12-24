import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { beatAt, cueAt, timeOfBar, timeOfBeat } from '../src/client/world/bliss/score.js';
import { Body, STILL } from '../src/client/world/concert/body.js';
import { newOwner, watch } from '../src/client/world/concert/owner.js';
import { inFlight, toss, whereabouts, type Thrown } from '../src/client/world/concert/thrown.js';
import { distance, FLAT, type Solid, type Venue } from '../src/client/world/concert/venue.js';

const SIZES = [0.02, 1, 50];
const START = timeOfBar(29) + 0.1;

/** Somebody looking some way in a place, given in their own sizes, who throws something. */
function thrower(size: number, { solids = [], ...rest }: Partial<Venue> & { solids?: Solid[] }, pitch = 0, time = START) {
  const venue: Venue = {
    ground: FLAT,
    ...rest,
    size,
    solids: solids.map((solid) => ({
      ...solid,
      x: solid.x * size,
      z: solid.z * size,
      top: solid.top * size,
      bottom: solid.bottom === undefined ? undefined : solid.bottom * size,
      half: solid.half && [solid.half[0] * size, solid.half[1] * size],
      radius: solid.radius && solid.radius * size,
    })),
  };
  const body = new Body(false);
  const owner = newOwner(body);
  owner.here = true;
  body.place(new THREE.Vector3(), 0, size);
  body.step(1 / 60, { ...STILL, yaw: 0, pitch }, venue);
  watch(owner, body);
  const cue = cueAt(time, false);
  const thrown = toss(owner, cue, venue, { beatAt, timeOfBeat });
  return { owner, venue, thrown, eye: owner.eye.clone().divideScalar(size), ahead: owner.ahead.clone() };
}
/** Every place it is on the way, 500 times a second, in sizes. */
function* way(thrown: Thrown) {
  for (let after = 0; after <= thrown.burst - thrown.at; after += 1 / 500) yield { after, at: whereabouts(thrown, after, new THREE.Vector3()) };
}
const wall = (z: number, thick = 0.5): Solid => ({ x: 0, z, half: [20, thick], top: 20 });

test('a throw hits what is in the middle of the view, near and far, at any size', () => {
  for (const size of SIZES)
    for (const z of [-2, -9, -30])
      for (const pitch of [-0.25, 0, 0.3]) {
        const { thrown, eye, ahead } = thrower(size, { solids: [wall(z)] }, pitch);
        const [hit] = thrown.hits;
        assert.ok(hit, `size ${size}, wall at ${z}, pitch ${pitch}: hits something`);
        const off = hit.at.clone().sub(eye);
        const miss = off.sub(ahead.clone().multiplyScalar(off.dot(ahead))).length();
        assert.ok(miss < 0.12, `size ${size}, wall at ${z}, pitch ${pitch}: ${miss} off`);
        const { beat } = cueAt(thrown.burst, false);
        assert.ok(Math.abs(beat - Math.round(beat)) < 1e-6 && thrown.burst - thrown.at < 1.6, `size ${size}, wall at ${z}: bursts on beat ${beat}`);
      }
});

test('with nothing in the way it is in the middle of the view when it bursts, on a beat', () => {
  for (const size of SIZES) {
    const { thrown, eye, ahead } = thrower(size, {}, 0.5);
    assert.equal(thrown.hits.length, 0);
    const { beat } = cueAt(thrown.burst, false);
    assert.ok(Math.abs(beat - Math.round(beat)) < 1e-6, `beat ${beat}`);
    assert.ok(
      whereabouts(thrown, thrown.burst - thrown.at, new THREE.Vector3())
        .sub(eye)
        .normalize()
        .dot(ahead) > 0.9999,
    );
  }
});

test('a throw never goes through anything, and never jumps', () => {
  const place: Solid[] = [wall(-3, 0.03), { x: 0, z: 1.2, half: [20, 0.03], top: 20 }, { x: 0, z: -1.5, radius: 0.2, top: 1.2 }, { x: 0, z: 0, half: [20, 20], top: 3.2, bottom: 3 }];
  for (const size of SIZES)
    for (const pitch of [-1.4, -0.7, -0.2, 0, 0.4, 1.2]) {
      const { thrown, venue } = thrower(size, { solids: place }, pitch);
      const last = thrown.from.clone();
      for (const { after, at } of way(thrown)) {
        assert.ok(at.distanceTo(last) < 0.16, `size ${size}, pitch ${pitch}: jumped ${at.distanceTo(last)} at ${after}`);
        last.copy(at);
        assert.ok(at.y > 0, `size ${size}, pitch ${pitch}: under the floor at ${after}`);
        for (const { x, z, top, bottom, ...solid } of venue.solids!)
          assert.ok(at.y * size > top || at.y * size < (bottom ?? -Infinity) || distance({ x, z, top, ...solid }, at.x * size, at.z * size) > 0, `size ${size}, pitch ${pitch}: inside something at ${after}`);
      }
    }
});

test('it comes back off a wall, and further off something springy', () => {
  const back = (bounce?: number) => {
    const { thrown } = thrower(1, { solids: [{ ...wall(-4), bounce }] });
    const [hit] = thrown.hits;
    assert.ok(thrown.velocity.z < 0 && hit.velocity.z > 0, 'towards them again');
    return hit.velocity.z;
  };
  assert.ok(back(0.95) > back() * 1.4);
});

test('someone with their nose against a wall throws at their own side of it', () => {
  const { thrown } = thrower(1, { solids: [wall(-0.85)] });
  for (const { at } of way(thrown)) assert.ok(at.z > -0.35, `${at.z}`);
});

test('throws are kept with what the owner did: the same asked twice, gone after a rewind and once they are over', () => {
  const { owner, thrown } = thrower(1, { solids: [wall(-4)] });
  assert.deepEqual(inFlight(owner.deeds, { time: thrown.burst }), [thrown]);
  assert.deepEqual(inFlight(owner.deeds, { time: thrown.burst + 60 }), []);
  owner.deeds.rewind(thrown.at - 1);
  assert.deepEqual(inFlight(owner.deeds, { time: thrown.at }), []);
});
