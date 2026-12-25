import assert from 'node:assert/strict';
import test from 'node:test';
import { ConcertFrames } from '../src/client/runtime/concert-frames.js';
import { ConcertResolution } from '../src/client/world/concert/resolution.js';
import { SongScale, songCeilings } from '../src/client/world/concert/song-scale.js';

const interval = 1000 / 120;

test('native pacing holds despite overlapping queries, cuts once and never probes again in the same passage', () => {
  const frames = new ConcertFrames();
  frames.start([100, 100]);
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
  for (let i = 0; i < 210; i++) assert.equal(draw(), lower);
  draw(true);
  frames.presented(lower, 50);
  assert.equal(draw(), lower);
  assert.equal(frames.finish(false), null);
});

test('planned presentation intervals under a cap are not missed refreshes', () => {
  for (const fps of [40, 60, 120]) {
    const frames = new ConcertFrames();
    frames.start([100]);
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
  frames.start([100]);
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
  assert.equal(frames.percent, lower);
  assert.equal(frames.finish(true), null);
});

test('a planned drop precedes the difficult passage; a clean play earns a small rise on the next play only', () => {
  const plan = new SongScale([100, 60, 80]);
  let previous = 100;
  let changes = 0;
  for (let i = 0; i <= 1200; i++) {
    const at = i * interval;
    const percent = plan.draw(i / 120, 100, at);
    assert.ok(Math.abs(previous - percent) <= 6);
    changes += Number(previous !== percent);
    if (i < 390) assert.equal(percent, 100);
    if (i >= 480 && i < 960) assert.equal(percent, 60);
    if (i >= 1050) assert.equal(percent, 80);
    previous = percent;
  }
  assert.ok(changes < 13);
  assert.deepEqual(plan.finish(true), [100, 62, 82]);
});

test('a miss lowers only the affected passage, which can be carried between sessions', () => {
  const plan = new SongScale([100, 80]);
  for (let i = 0; i < 960; i++) {
    const percent = plan.draw(i / 120, 100, i * interval);
    if (i === 150) {
      plan.measured(percent, 25, interval);
      plan.gap(percent, 16.667, interval);
    }
  }
  assert.deepEqual(plan.finish(true), [98, 82]);
  const pixels = 3456 * 2168 * 120;
  const initial = songCeilings('bliss', pixels, null);
  const saved = [...initial];
  saved[0] = 98;
  assert.deepEqual(songCeilings('bliss', pixels, saved), saved);
  assert.deepEqual(songCeilings('whitepill', pixels, saved), songCeilings('whitepill', pixels, null));
  saved[0] = 59;
  assert.deepEqual(songCeilings('bliss', pixels, saved), initial);
  assert.ok(songCeilings('whitepill', pixels / 4, null).every((p) => p === 100));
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
