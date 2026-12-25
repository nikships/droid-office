import assert from 'node:assert/strict';
import { test } from 'node:test';
import { heeded, homeward, SETTLED, type Heeded } from '../src/client/world/bliss/fair/heed';
import { land, START, T } from '../src/client/world/bliss/fair/way';
import { Body } from '../src/client/world/concert/body';
import { newOwner, wrap } from '../src/client/world/concert/owner';

const at: Heeded = { x: 0, z: 0, turn: 0, lag: 0 };

/** Somebody on the meadow from before the first stomp until the hill is planted, who looks and walks as they like. */
function somebody(yaw: (time: number) => number, pace = 0) {
  const owner = newOwner(new Body(false));
  owner.at.copy(START);
  for (let time = T.start; time <= T.plant + 1; time += 1 / 60) {
    owner.yaw = yaw(time);
    owner.at.z -= pace / 60;
    owner.at.y = land(owner.at.x, owner.at.z);
    owner.trail.note({ time, at: owner.at, yaw: owner.yaw, size: 1, grounded: true });
  }
  return owner;
}
/** Radians between the middle of their view and the headliner. */
const aside = (owner: ReturnType<typeof somebody>, time: number, yaw: number) => {
  heeded(owner, time, at);
  return Math.abs(wrap(yaw - homeward(at.x, at.z) - at.turn));
};

test('the BLISS headliner strikes and plants the hill in front of everybody, whichever way they look', () => {
  for (let i = 0; i < 16; i++) {
    const yaw = (i / 16) * Math.PI * 2;
    const owner = somebody(() => yaw);
    for (const time of [...T.stomps.slice(1), T.touch2, T.plant]) assert.ok(aside(owner, time, yaw) < 0.3, `looking ${yaw.toFixed(2)}, it is ${aside(owner, time, yaw).toFixed(2)} off at ${time.toFixed(1)}`);
  }
});

test('whoever keeps turning still has it in view while it lifts the hill out', () => {
  for (const speed of [-1.5, -1, 1, 1.5]) {
    const owner = somebody((time) => time * speed);
    for (let time = T.touch2; time < SETTLED - 0.2; time += 0.1) assert.ok(aside(owner, time, time * speed) < 0.6, `at ${speed} rad/s, ${aside(owner, time, time * speed).toFixed(2)} off at ${time.toFixed(1)}`);
  }
});

test('it comes round without a jump, and never while its hand is on the way down or the hill is on the ground', () => {
  const owner = somebody((time) => Math.sin(time * 1.3) * 4, 3);
  let before = heeded(owner, T.stomps[0], { ...at });
  for (let time = T.stomps[0]; time < T.plant + 1; time += 1 / 60) {
    const now = heeded(owner, time, { ...at });
    assert.ok(Math.abs(now.turn - before.turn) < 0.08, `${(now.turn - before.turn).toFixed(2)} in a frame at ${time.toFixed(2)}`);
    const striking = T.stomps.slice(1).some((blow) => time > blow - 0.3 && time < blow + 0.25);
    if (striking || time > T.plant) assert.deepEqual([now.x, now.z, now.turn], [before.x, before.z, before.turn], `at ${time.toFixed(2)}`);
    before = now;
  }
});
