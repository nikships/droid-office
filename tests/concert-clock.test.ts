import assert from 'node:assert/strict';
import test from 'node:test';
import { pictureTime } from '../src/client/runtime/concert-clock.js';

test('the count-in waits for sound and follows the first uneven ticks without drifting a beat', () => {
  const dt = 1 / 60;
  let picture = 0;
  for (let n = 0; n < 6; n++) picture = pictureTime(picture, 0, dt, 1);
  assert.equal(picture, 0);
  for (const heard of [0.007461, 0.007461, 0.019546, 0.019546, 0.036795, 0.055258, 0.074406, 0.090344, 0.109001, 0.11587]) {
    const next = pictureTime(picture, heard, dt, 1);
    assert.ok(next > picture && Math.abs(next - heard) < 0.02);
    picture = next;
  }
});

test('a recording 100 ms behind the picture slows the show without replaying a cue', () => {
  for (const fps of [30, 60, 120]) {
    let picture = 0.2;
    let heard = 0.1;
    for (let n = 0; n < fps; n++) {
      const next = pictureTime(picture, heard, 1 / fps, 1);
      assert.ok(next >= picture + 0.25 / fps);
      if (n > fps / 5) assert.ok(Math.abs(next - heard) < 0.02);
      picture = next;
      heard += 1 / fps;
    }
  }
});
