import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { Body } from '../src/client/world/concert/body';
import { newOwner, type Owner } from '../src/client/world/concert/owner';
import { FENCE, local, STOPS, survey } from '../src/client/world/whitepill/street/plan';
import { COMES, HOME, LAST, leans, rises, ROW, rowAt, SLAB, STRUCK, TALLIES, tips } from '../src/client/world/whitepill/street/row';
import { read, waits } from '../src/client/world/whitepill/street/shape';
import { ON } from '../src/client/world/whitepill/street/times';

const { sin, cos, hypot, abs, PI } = Math;
const STEP = 1 / 30;

/** Somebody who sets off from here before the row goes up, and is followed until the last of it is down. */
function walk(from: { x: number; z: number; yaw: number }, pace: number, turning: number, each?: (owner: Owner, time: number) => void) {
  const owner = newOwner(new Body(false));
  owner.at.set(from.x, 0, from.z);
  owner.yaw = from.yaw;
  for (let time = STOPS[0].call; time < ON.fallen + 0.2; time += STEP) {
    if (time > ON.math) {
      owner.yaw += turning * STEP;
      owner.velocity.set(-sin(owner.yaw), 0, -cos(owner.yaw)).multiplyScalar(pace);
      owner.at.addScaledVector(owner.velocity, STEP);
      owner.at.x = THREE.MathUtils.clamp(owner.at.x, -FENCE.x, FENCE.x);
    }
    owner.ahead.set(-sin(owner.yaw), 0, -cos(owner.yaw));
    owner.eye.copy(owner.at).setY(1.4);
    owner.trail.note({ time, at: owner.at, yaw: owner.yaw, size: 1, grounded: true });
    survey(owner, time);
    if (time >= ON.fallen && !owner.deeds.last('spared')) owner.deeds.note('spared', time, owner.at, owner.ahead);
    each?.(owner, time);
  }
  return owner;
}
const walkers = [-24, 0, 18].flatMap((x) =>
  [0, 1, 2, 3, 4, 5].flatMap((turn) =>
    [
      [0, 0],
      [0, 0.9],
      [4.6, 0],
      [4.6, -0.7],
      [7.5, 0.5],
      [7.5, 0],
    ].map(([pace, turning]) => ({ from: { x, z: -60, yaw: (turn * PI) / 3 }, pace, turning })),
  ),
);
const dominoes = (owner: Owner, time: number) => {
  const street = read(owner, time);
  return { street, site: street.find('dominoes')!, ...street.dominoes()! };
};

test('the last domino comes down with a ring of its 8 round the owner, wherever they went', () => {
  for (const { from, pace, turning } of walkers) {
    const time = ON.fallen + 0.1;
    const owner = walk(from, pace, turning);
    const { site, last } = dominoes(owner, time);
    const at = local(last, local(site, owner.deeds.last('spared')!.at.clone()));
    const free = LAST.rings.some((y) => ((at.x - LAST.ring.x) / (LAST.ring.half - 0.32)) ** 2 + ((at.z - LAST.depth / 2 - y) / (LAST.ring.long - 0.32)) ** 2 <= 1);
    assert.ok(free, `it lands on somebody from ${from.x} looking ${from.yaw.toFixed(1)} at ${pace}, ${at.x.toFixed(2)}, ${at.z.toFixed(2)} on it`);
  }
});

test('the last domino stands up before the eyes of whoever is there, also when they have turned their back on the rest', () => {
  let seen = 0;
  for (const { from, pace, turning } of walkers) {
    let ahead = false;
    walk(from, pace, turning, (owner, time) => {
      if (abs(time - STRUCK) > STEP / 2) return;
      const { site, last } = dominoes(owner, time);
      const middle = new THREE.Vector3(last.x, 0, last.z);
      const { x, z, yaw } = site;
      const [dx, dz] = [x + middle.x * cos(yaw) + middle.z * sin(yaw) - owner.at.x, z - middle.x * sin(yaw) + middle.z * cos(yaw) - owner.at.z];
      ahead = (dx * owner.ahead.x + dz * owner.ahead.z) / hypot(dx, dz) > cos(1.15);
    });
    if (ahead) seen++;
  }
  // The rest look up the side of the valley, or have spun round since.
  assert.ok(seen / walkers.length > 0.8, `only ${seen} of ${walkers.length} see it`);
});

test('the fall never catches up with the dominoes still going up, and is over in time for the last one', () => {
  for (const time of [ON.eighty + 0.31, 57, ON.last])
    for (const from of [0, 9, 30]) {
      if (rises(from) > time) continue;
      for (let i = from; i < TALLIES - 1; i++) {
        assert.ok(tips({ from, time }, i) > rises(i) + 0.3, `number ${i + 1} falls before it stands`);
        if (i > from) assert.ok(tips({ from, time }, i) >= tips({ from, time }, i - 1), `number ${i + 1} falls before the one behind it`);
      }
      assert.ok(tips({ from, time }, TALLIES - 2) < STRUCK, 'the last one is not struck in time');
    }
});

test('no domino leans through the one it lies on', () => {
  const owner = walk({ x: 0, z: -60, yaw: 0 }, 0, 0);
  const topple = { from: 0, time: ON.last };
  for (let time = ON.last; time < ON.fallen + 0.1; time += STEP) {
    const { tallies, last } = dominoes(owner, time);
    const over = leans(tallies, last, topple, time);
    for (let i = 0; i < tallies.length - 1; i++) {
      const [one, next] = [tallies[i], tallies[i + 1]];
      const gap = hypot(next.x - one.x, next.z - one.z) + ((next.height - one.height) * SLAB.depth) / 2;
      // From its top edge to the back of the next one.
      const clear = gap * cos(over[i + 1]) - one.height * sin(over[i] - over[i + 1]) - next.height * SLAB.depth;
      assert.ok(over[i] === 0 || clear > -0.02, `number ${i + 1} is ${(-clear).toFixed(2)} m inside the next one at ${time.toFixed(2)}`);
    }
  }
});

test('the first domino waits within reach of a hand, and the row stays put once it stands', () => {
  let still: { x: number; z: number }[] = [];
  walk({ x: 0, z: -60, yaw: 0.4 }, 4.6, 0.6, (owner, time) => {
    if (time < COMES) return;
    const { site } = dominoes(owner, time);
    const row = rowAt({ site, owner, time, spared: undefined }, { x: 0, z: 0, yaw: 0 });
    for (const [i, { x, z }] of still.entries()) assert.ok(hypot(row[i].x - x, row[i].z - z) < 1e-6, `number ${i + 1} slides at ${time.toFixed(2)}`);
    still = row.map(({ x, z }) => ({ x, z }));
  });
  assert.equal(still.length, TALLIES - 1);
  const owner = walk({ x: 0, z: -60, yaw: 0 }, 0, 0);
  const { street, site } = dominoes(owner, 57);
  assert.ok(waits(street, 57) && !waits(street, ON.last + 0.01) && !waits(street, ON.eighty));
  assert.ok(abs(hypot(site.x - owner.at.x, site.z - owner.at.z) - HOME.z) < 0.6, 'the first one is not where their hand is');
  assert.ok(ROW[0].height > 0.6 && ROW.at(-1)!.height > 5.5);
});
