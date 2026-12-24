import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Heave, heaveAt, lifted, liftedMost, setHeave } from '../src/client/world/whitepill/colony/heave.js';

const heave: Heave = {
  x: 0,
  z: 0,
  width: 12,
  rings: [
    { radius: 40, height: 1.8 },
    { radius: 70, height: 0.7 },
  ],
  blocks: { x: 0, z: 47, width: 6, depth: 40, heights: [4, 24, 4] },
};

test('land that heaves is level away from its rings and blocks, and never higher than it says', () => {
  setHeave(heave);
  let most = 0;
  for (let x = -120; x <= 120; x += 0.5) for (let z = -120; z <= 120; z += 0.5) most = Math.max(most, lifted(x, z));
  assert.ok(most <= liftedMost(), `${most} m under a bound of ${liftedMost()} m`);
  assert.equal(heaveAt(heave, 0, -55), 0);
  assert.ok(Math.abs(heaveAt(heave, 0, -40) - 1.8) < 1e-9, 'a crest is as high as its ring');
  assert.equal(heaveAt(heave, 0, 55), 24, 'the middle block carries whoever is on it');
  assert.equal(heaveAt(heave, 6, 55), 4);
  setHeave(null);
  assert.equal(lifted(0, 47), 0);
  assert.equal(liftedMost(), 0);
});

test('a ring has no step for a body to trip on', () => {
  for (let z = -90; z < 0; z += 0.05) assert.ok(Math.abs(heaveAt(heave, 0, z + 0.05) - heaveAt(heave, 0, z)) < 0.02);
});
