import assert from 'node:assert/strict';
import test from 'node:test';
import { ConcertResolution } from '../src/client/world/concert/resolution.js';

const interval = 1000 / 120;

test('a slow frame cuts immediately, but its neighbours still in flight cannot cut twice', () => {
  const scale = new ConcertResolution(85);
  scale.sample(85, 9, interval);
  const lower = scale.frame(85, null, true);
  assert.ok(lower < 85);
  for (let i = 0; i < 6; i++) scale.sample(85, 20, interval);
  assert.equal(scale.frame(85, null, true), lower);
  for (let i = 0; i < 100; i++) scale.sample(scale.frame(85, null, true), 14, interval);
  assert.equal(scale.frame(85, null, true), 60);
});

test('the dead band holds, sustained spare time recovers slowly up to the current preference', () => {
  for (const ceiling of [67, 75, 85, 100]) {
    const scale = new ConcertResolution(ceiling);
    scale.sample(ceiling, 8, interval);
    const lower = scale.frame(ceiling, null, true);
    for (let i = 0; i < 300; i++) {
      scale.sample(lower, i % 2 ? 6 : 4, interval);
      assert.equal(scale.frame(ceiling, null, true), lower);
    }
    for (let i = 0; i < 240; i++) {
      const before = scale.percent;
      scale.sample(before, 3, interval);
      const next = scale.frame(ceiling, null, true);
      assert.ok(next <= ceiling && next >= before && next <= before + 1);
      if (i < 40) assert.equal(next, lower);
    }
    assert.equal(scale.percent, ceiling);
    assert.equal(scale.frame(67, null, true), 67);
  }
});

test('reserve room ahead of depth seams, including back-to-back hulls and a browser without timers', () => {
  for (const timed of [true, false]) {
    const scale = new ConcertResolution(100);
    const approach = (starts: number) => scale.frame(100, { starts, ends: starts + 1, seam: 'hull' }, timed);
    assert.equal(approach(1), 100);
    const before = approach(0.15);
    assert.ok(before < 100);
    const during = approach(0);
    assert.ok(during < before);
    assert.equal(approach(-0.99), during);
    assert.equal(approach(0), during);
    for (let i = 0; i < 500; i++) {
      if (timed) scale.sample(scale.percent, 2, interval);
      scale.frame(100, { starts: 0, ends: 1, seam: 'cut' }, timed);
    }
    assert.equal(scale.percent, 100);
  }
});

test('a slower display has more room, and missing measurements are not spare time', () => {
  const scale = new ConcertResolution(100);
  scale.sample(100, 10, 1000 / 60);
  assert.equal(scale.frame(100, null, true), 100);
  scale.sample(100, 10, interval);
  const lower = scale.percent;
  for (let i = 0; i < 100; i++) {
    scale.sample(lower, i % 2 ? 0 : Number.NaN, interval);
    assert.equal(scale.frame(100, null, true), lower);
  }
});
