import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { BALL, DRAIN, FLIP, FORK, HITS, JACKPOT, LAUNCH, ringing, rolled, room, TOWERS, type Branch } from '../src/client/world/bliss/pinball/path.js';
import { LANDS, piled, standing } from '../src/client/world/bliss/pinball/piles.js';
import { ride } from '../src/client/world/bliss/pinball/ride.js';
import { barAt, timeOfBeat } from '../src/client/world/bliss/score.js';
import { Body } from '../src/client/world/concert/body.js';
import { newOwner, watch } from '../src/client/world/concert/owner.js';
import { bot } from '../tools/concert/bots.js';

const at = (beat: number, branch?: Branch) => rolled(beat, new THREE.Vector3(), branch);
const STEP = 1 / 128;
const SECONDS = (timeOfBeat(1) - timeOfBeat(0)) * STEP;

test('the BLISS pinball hits what it is meant to on the beat, wherever the owner leans', () => {
  for (const { beat, at: where, tower } of HITS) {
    assert.ok(at(beat).distanceTo(where) < 0.01, `beat ${beat}: ${at(beat).toArray()}`);
    assert.ok(room(beat) < 0.5, `beat ${beat}: the owner can lean ${room(beat)} m off it`);
    if (tower === undefined) continue;
    const { x, z, r } = TOWERS[tower];
    assert.ok(Math.abs(Math.hypot(where.x - x, where.z - z) - r * 1.16 - BALL) < 0.05, `tower ${tower} is not where the ball is`);
  }
});

for (const branch of ['loop', 'leap'] as const)
  test(`the BLISS pinball rolls the ${branch} without a jump, on top of the table and round its towers`, () => {
    let last = at(LAUNCH, branch);
    let way: THREE.Vector3 | null = null;
    for (let beat = LAUNCH + STEP; beat <= DRAIN; beat += STEP) {
      const now = at(beat, branch);
      const speed = now.distanceTo(last) / SECONDS;
      assert.ok(speed < 86, `beat ${beat}: ${speed.toFixed(0)} m/s`);
      assert.ok(now.y >= BALL - 0.01, `beat ${beat}: sinks to ${now.y}`);
      for (const [i, { x, z, r, h }] of TOWERS.entries()) if (i && now.y < h + BALL) assert.ok(Math.hypot(now.x - x, now.z - z) > r, `beat ${beat}: inside tower ${i}`);
      const next = now.clone().sub(last).normalize();
      if (way) assert.ok(next.angleTo(way) < 0.6, `beat ${beat}: turns ${next.angleTo(way).toFixed(2)} at once`);
      way = next;
      last = now;
    }
  });

test('the BLISS pinball eases whoever leans all the way out back in, and never snatches them', () => {
  const frame = STEP / (60 * SECONDS);
  assert.ok(room(FLIP - frame) - 2 * room(FLIP) + room(FLIP + frame) < 0.3);
  for (let beat = LAUNCH; beat < DRAIN; beat += STEP) {
    const speed = (room(beat) - room(beat + STEP)) / SECONDS;
    assert.ok(speed < 25, `beat ${beat}: the edge comes in at ${speed.toFixed(0)} m/s`);
  }
});

test('the two ways of the BLISS pinball part and meet in the same places', () => {
  for (const beat of [FORK.from - 1e-3, FORK.until]) assert.ok(at(beat, 'loop').distanceTo(at(beat, 'leap')) < 0.05);
  assert.ok(at(11, 'loop').distanceTo(at(11, 'leap')) > 6);
});

test('a BLISS pinball tower rings when it is hit, and the jackpot rings them all', () => {
  const rings = new Float32Array(TOWERS.length);
  for (const { beat, tower } of HITS) {
    if (tower === undefined) continue;
    assert.equal(ringing(beat - STEP, rings)[tower], 0);
    assert.equal(ringing(beat, rings)[tower], 1);
    assert.ok(ringing(beat + 1, rings)[tower] < 0.2);
  }
  assert.ok(ringing(JACKPOT, rings).every((ring) => ring > 0.7));
});

test('the pages the friends throw land on the beat, never less often, and are as solid as they look', () => {
  for (const [side, lands] of LANDS.entries()) {
    for (const [i, land] of lands.entries()) {
      assert.ok(Number.isInteger(land * 16), `${land} is on no beat`);
      if (i > 1) assert.ok(land - lands[i - 1] <= lands[i - 1] - lands[i - 2], `the pile on side ${side} slows down at beat ${land}`);
      assert.ok(piled(side, land + 0.08) > piled(side, land - 0.02));
    }
    const [low, high] = [piled(side, 3.2), piled(side, 5.59)];
    assert.ok(low < 0.4 && high > 1.4, `from ${low} m to ${high} m`);
  }
  assert.equal(standing(1).length, 0);
  assert.deepEqual(
    standing(4.7).map(({ top }) => top),
    [piled(0, 4.7), piled(1, 4.7)],
  );
  // Stamped, they are in the air, and nobody walks into where they were.
  assert.equal(standing(5.6).length, 0);
});

test('nobody who rides the BLISS pinball is thrown, whichever keys they hold and however fast their screen is', () => {
  const startOf = (beat: number) => timeOfBeat(36 * 4 + beat);
  const beatOf = (time: number) => (barAt(time) - 37) * 4;
  const held = [
    [0, -1],
    [0, 1],
    [1, 1],
    [1, -1],
    [-1, 1],
  ].map(([ahead, right]) => ({ ahead, right, run: true, jump: ahead < 0, down: false, yaw: Math.PI, pitch: 0 }));
  for (const dt of [1 / 60, 1 / 120])
    for (let who = 0; who < held.length + 80; who++) {
      const roams = who < held.length ? null : bot('roam', who);
      const way = ride(startOf);
      const body = new Body(false);
      const owner = newOwner(body);
      owner.here = true;
      let time = startOf(0) + 0.02 + (who % 10) * 0.13;
      body.place(way.spawn(beatOf(time), new THREE.Vector3()), Math.PI, 1);
      watch(owner, body);
      let looking = { yaw: Math.PI, pitch: 0 };
      for (; beatOf(time) < DRAIN; time += dt) {
        const input = roams ? roams({} as never, dt, looking).input : held[who];
        looking = { yaw: input.yaw, pitch: input.pitch };
        body.step(dt, input, way.venue(beatOf(time), owner));
        watch(owner, body);
        owner.trail.note({ time, at: owner.at, yaw: body.yaw, size: 1, grounded: body.grounded, carried: body.carried });
        const speed = body.velocity.length();
        assert.ok(speed < 90, `rider ${who} at 1/${Math.round(1 / dt)} s, beat ${beatOf(time).toFixed(2)}: ${speed.toFixed(0)} m/s`);
      }
    }
});
