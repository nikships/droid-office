import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { BALL, HITS, JACKPOT, LAUNCH, rolled, ringing, TOWERS } from '../src/client/world/bliss/pinball/path.js';

const at = (beat: number) => rolled(beat, new THREE.Vector3());
const STEP = 1 / 128;

test('the BLISS pinball hits what it is meant to on the beat', () => {
  for (const { beat, at: where } of HITS) assert.ok(at(beat).distanceTo(where) < 0.01, `beat ${beat}: ${at(beat).toArray()}`);
  const jackpot = at(JACKPOT);
  assert.ok(Math.hypot(jackpot.x, jackpot.z) < TOWERS[0].r, 'the ball comes down into the library');
  assert.ok(jackpot.y > TOWERS[0].h / 2);
});

test('the BLISS pinball rolls without a jump, on top of the table and round its towers', () => {
  let last = at(LAUNCH);
  for (let beat = LAUNCH; beat <= JACKPOT; beat += STEP) {
    const now = at(beat);
    assert.ok(now.distanceTo(last) < 2.5, `beat ${beat}: jumps ${now.distanceTo(last)}`);
    if (beat >= HITS[0].beat) assert.ok(now.y >= BALL - 0.01, `beat ${beat}: sinks to ${now.y}`);
    for (const [i, { x, z, r, h }] of TOWERS.entries()) {
      // It leaves out of the library's roof and lands back in it.
      if (!i || now.y > h) continue;
      assert.ok(Math.hypot(now.x - x, now.z - z) > r, `beat ${beat}: inside tower ${i}`);
    }
    last = now;
  }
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
