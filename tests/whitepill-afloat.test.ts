import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeAfloat } from '../src/client/world/whitepill/endings/afloat.js';
import { DECK } from '../src/client/world/whitepill/endings/ship.js';
import { B } from '../src/client/world/whitepill/endings/when.js';

const { points, update } = makeAfloat();
const spots = points.geometry.getAttribute('position');
const when = points.geometry.getAttribute('when');
const each = <T>(read: (i: number) => T) => Array.from({ length: spots.count }, (_, i) => read(i));
const far = (i: number) => Math.hypot(spots.getX(i), spots.getZ(i));

test('the endings come down beside the ship and on every side of it', () => {
  assert.ok(each(far).every((r) => r > Math.hypot(DECK.width, DECK.depth) / 2));
  const sides = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const i of each((i) => i)) sides[Math.floor((Math.atan2(spots.getX(i), spots.getZ(i)) / (Math.PI * 2) + 0.5) * 8) % 8]++;
  assert.ok(Math.min(...sides) > spots.count / 12, sides.join());
});

test('each is on the water before it goes out, the far ones first, and all are out before the light comes down', () => {
  for (const i of each((i) => i)) {
    const [born, falls, gone] = [when.getX(i), when.getY(i), when.getZ(i)];
    assert.ok(falls > 1 && born + falls < gone && gone < B.burn, `${born} ${falls} ${gone}`);
  }
  const mean = (some: number[]) => some.reduce((sum, i) => sum + when.getZ(i), 0) / some.length;
  const by = each((i) => i).sort((a, b) => far(a) - far(b));
  assert.ok(mean(by.slice(0, 500)) > mean(by.slice(-500)) + 0.8);
});

test('they are only drawn while there is one to see', () => {
  const seen = (time: number, back = 0) => {
    update(time, back);
    return points.visible;
  };
  assert.deepEqual([seen(B.start), seen(B.free), seen(B.press), seen(B.hatch + 0.5, 100)], [false, true, false, true]);
});
