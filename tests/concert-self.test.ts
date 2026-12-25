import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { cueAt } from '../src/client/world/bliss/score.js';
import { Body, STILL, type Input } from '../src/client/world/concert/body.js';
import { newOwner, watch, type Owner } from '../src/client/world/concert/owner.js';
import { Pose, SHIN, THIGH } from '../src/client/world/concert/self/pose.js';
import type { Venue } from '../src/client/world/concert/venue.js';

const dt = 1 / 60;
/** Somebody out for a while, and what they would see of themselves at every step of it. */
function outing(venue: Venue, seconds: number, keys: (time: number) => Partial<Input>, seen: (at: { time: number; owner: Owner; body: Body; pose: Pose }) => void, at = new THREE.Vector3()) {
  const body = new Body();
  const owner = newOwner(body);
  const pose = new Pose();
  owner.here = true;
  body.place(at, 0, venue.size ?? 1);
  for (let n = 1; n * dt <= seconds; n++) {
    const time = 40 + n * dt;
    body.step(dt, { ...STILL, ...keys(n * dt) }, venue);
    watch(owner, body);
    owner.trail.note({ time, at: owner.at, yaw: owner.yaw, pitch: owner.pitch, size: owner.size, grounded: owner.grounded, flying: body.flying, stride: body.stride, carried: body.carried });
    pose.follow(cueAt(time), owner, venue);
    seen({ time: n * dt, owner, body, pose });
  }
}

test('a foot that is down stays where it is while the owner walks over it, and comes down with the sound of it', () => {
  const was = [new THREE.Vector3(), new THREE.Vector3()];
  let [frames, held, steps, heard] = [0, 0, 0, 0];
  outing(
    { ground: () => 0 },
    6,
    () => ({ ahead: 1 }),
    ({ time, body, pose }) => {
      const moved = pose.legs.map(({ sole }, i) => sole.distanceTo(was[i]));
      pose.legs.forEach(({ sole }, i) => was[i].copy(sole));
      if (time < 1) return;
      frames++;
      if (Math.min(...moved) < 0.25 * body.velocity.length() * dt) held++;
      if (!body.cues.some(({ kind }) => kind === 'step')) return;
      steps++;
      // One of them is out in front, and on the floor.
      if (pose.legs.some(({ sole }) => sole.z < body.pos.z - 0.15 && sole.y < 0.03)) heard++;
    },
  );
  assert.ok(held / frames > 0.35, `${held} of ${frames}`);
  assert.ok(steps > 8 && heard === steps, `${heard} of ${steps}`);
});

test('legs are as long as legs are, whatever the owner does and however big they are', () => {
  for (const size of [0.02, 1, 50]) {
    const venue: Venue = { ground: (_, z) => (z < -9 * size ? -8 * size : 0), size, edge: 'fall' };
    let [low, aloft] = [Infinity, 0];
    outing(
      venue,
      7,
      (time) => ({ ahead: 1, run: time > 1, right: Math.sin(time * 2), jump: time % 1.4 < 0.1, yaw: 0.6 * Math.sin(time) }),
      ({ time, owner, pose }) => {
        if (!owner.grounded) aloft++;
        for (const { hip, knee, ankle, sole } of pose.legs) {
          const say = `${size} at ${time.toFixed(2)}`;
          assert.ok(Math.abs(hip.distanceTo(knee) / size - THIGH) < 1e-3, `${say}: thigh ${hip.distanceTo(knee) / size}`);
          assert.ok(Math.abs(knee.distanceTo(ankle) / size - SHIN) < 1e-3, `${say}: shin ${knee.distanceTo(ankle) / size}`);
          assert.ok(sole.toArray().every(Number.isFinite), say);
          if (owner.grounded) low = Math.min(low, (sole.y - venue.ground(sole.x, sole.z, owner.at.y)) / size);
        }
      },
    );
    assert.ok(aloft > 30);
    assert.ok(low > -0.06, `${size}: ${low} into the ground`);
  }
});

test('they look round without their feet, and the feet follow once they walk off', () => {
  let [turned, followed] = [0, 0];
  outing(
    { ground: () => 0 },
    4,
    (time) => ({ yaw: 0.8 * Math.min(1, time * 2), ahead: time > 1.5 ? 1 : 0 }),
    ({ time, pose }) => {
      if (time < 1.4) turned = pose.yaw;
      followed = pose.yaw;
    },
  );
  assert.ok(Math.abs(turned) < 0.1, `${turned}`);
  assert.ok(Math.abs(followed - 0.8) < 0.1, `${followed}`);
});

test('a place can put them on a seat, or leave them out', () => {
  const { pose, owner, body } = (() => {
    let last!: { pose: Pose; owner: Owner; body: Body };
    outing(
      { ground: () => 0 },
      1,
      () => ({}),
      (now) => (last = now),
    );
    return last;
  })();
  const cue = cueAt(41);
  pose.follow(cue, owner, { ground: () => 0 }, { pose: 'sit' });
  assert.ok(pose.legs.every(({ sole }) => sole.z < body.pos.z - 0.3));
  pose.follow(cue, owner, { ground: () => 0 }, { pose: 'away' });
  assert.equal(pose.shown, false);
});

test('what throws their shadow is as low as they are in a roll, and as high as before once they are out of it', () => {
  const high = 6;
  const venue: Venue = { ground: (_, z) => (z > -1 ? high : 0), edge: 'fall' };
  let [low, after, curled] = [Infinity, 0, 0];
  outing(
    venue,
    5,
    () => ({ ahead: 1, run: true }),
    ({ owner, pose }) => {
      if (!owner.grounded || owner.at.y > 1) return;
      const head = pose.head.y - pose.floor;
      assert.ok(head > pose.chest.y - pose.floor && pose.chest.y > pose.hips.y, `head ${pose.head.y}, chest ${pose.chest.y}, hips ${pose.hips.y}`);
      curled = Math.max(curled, pose.curled);
      low = Math.min(low, head);
      after = head;
    },
    new THREE.Vector3(0, high, 0),
  );
  assert.ok(curled > 0.95, `${curled}`);
  assert.ok(low < 0.75, `${low}`);
  assert.ok(after > 1.3, `${after}`);
});

test('on a seat near the ground their feet are on the ground, and stay there while they lean out of it', () => {
  const venue: Venue = { ground: () => 0 };
  const seat = new THREE.Vector3(0, -0.44, 0);
  let last!: { pose: Pose; owner: Owner; body: Body };
  outing(
    venue,
    1,
    () => ({}),
    (now) => (last = now),
  );
  const { pose, owner, body } = last;
  const feet = (at: THREE.Vector3) => {
    for (let n = 0; n < 60; n++) {
      body.hold(at);
      body.step(dt, STILL, venue);
    }
    watch(owner, body);
    pose.follow(cueAt(41), owner, venue, { pose: 'sit', seat });
    for (const { sole, knee, hip } of pose.legs) {
      assert.ok(Math.abs(sole.y) < 0.02, `sole at ${sole.y}`);
      assert.ok(hip.y > 0.1 && hip.y < 0.35, `hip at ${hip.y}`);
      assert.ok(knee.y > hip.y, `knee at ${knee.y}`);
    }
    return pose.legs.map(({ sole }) => sole.clone());
  };
  const upright = feet(seat.clone());
  const leaning = feet(new THREE.Vector3(0.2, -0.49, -0.66));
  for (const [i, sole] of leaning.entries()) assert.ok(sole.distanceTo(upright[i]) < 0.02, `${sole.distanceTo(upright[i])}`);
  assert.ok(pose.head.z < pose.hips.z - 0.5);
});
