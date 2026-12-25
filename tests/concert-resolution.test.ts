import assert from 'node:assert/strict';
import test from 'node:test';
import { ConcertFrames } from '../src/client/runtime/concert-frames.js';
import { ConcertResolution } from '../src/client/world/concert/resolution.js';

const interval = 1000 / 120;

test('native pacing holds a sharp picture despite overlapping 25 ms GPU queries, cuts on shown misses and recovers', () => {
  const frames = new ConcertFrames();
  frames.reset(true);
  let at = 0;
  const draw = (paused = false) => {
    at += interval;
    const f = frames.begin({ cue: { time: at / 1000 }, ahead: null }, 100, paused, interval, true, at);
    f.measured?.(25);
    return f.percent;
  };
  for (let i = 0; i < 240; i++) assert.equal(draw(), 100);
  at += interval;
  assert.equal(draw(), 100);
  frames.presented(100, 16.667);
  const lower = draw();
  assert.ok(lower < 100 && lower >= 94);
  frames.presented(100, 16.667);
  assert.equal(draw(), lower);
  for (let i = 0; i < 30; i++) assert.equal(draw(), lower);
  frames.presented(lower, 16.667);
  let percent = draw();
  assert.ok(percent < lower);
  for (let i = 0; i < 20; i++) {
    frames.presented(percent, 16.667);
    percent = draw();
  }
  assert.equal(percent, 60);
  for (let i = 0; i < 500; i++) {
    const next = draw();
    assert.ok(next >= percent && next <= percent + 1);
    percent = next;
  }
  assert.equal(percent, 100);
  draw(true);
  frames.presented(100, 50);
  assert.equal(draw(), 100);
});

test('planned presentation intervals under a cap are not missed refreshes', () => {
  for (const fps of [40, 60, 120]) {
    const frames = new ConcertFrames();
    frames.reset(true);
    const draw = (at: number) => frames.begin({ cue: { time: at / 1000 }, ahead: null }, 85, false, 1000 / fps, false, at).percent;
    assert.equal(draw(0), 85);
    frames.presented(85, 1000 / fps + 0.01);
    assert.equal(draw(25), 85);
    frames.presented(85, 2000 / fps);
    assert.ok(draw(50) < 85);
  }
});

test('browser and fallback use drawn pacing even without GPU queries and ignore gaps across a seek', () => {
  const frames = new ConcertFrames();
  const draw = (at: number) => frames.begin({ cue: { time: at / 1000 }, ahead: null }, 75, false, interval, false, at).percent;
  frames.reset(true);
  assert.equal(draw(0), 75);
  frames.reset(false);
  assert.equal(draw(200), 75);
  frames.presented(75, 33);
  assert.equal(draw(208), 75);
  assert.equal(draw(1500), 75);
  const lower = draw(1517);
  assert.ok(lower < 75);
  for (let i = 1; i <= 100; i++) draw(1517 + i * interval);
  assert.equal(frames.percent, 75);
});

test('a pause, seek, resize or changed display pace discards old queries', () => {
  const frames = new ConcertFrames();
  const begin = (time: number, paused = false, ms = interval) => frames.begin({ cue: { time }, ahead: null }, 100, paused, ms, true);
  const first = begin(0);
  first.measured?.(8);
  const next = begin(0.01);
  assert.ok(next.percent < 100);
  assert.equal(begin(0.02, true).measured, undefined);
  next.measured?.(14);
  const resumed = begin(0.02);
  assert.equal(resumed.percent, next.percent);
  const jumped = begin(12);
  resumed.measured?.(14);
  assert.equal(begin(12).percent, resumed.percent);
  begin(12.01, false, 16);
  jumped.measured?.(14);
  assert.equal(begin(12.02, false, 16).percent, resumed.percent);
  frames.reset();
  assert.equal(begin(12.03).percent, 100);
});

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
