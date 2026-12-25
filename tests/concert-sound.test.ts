import assert from 'node:assert/strict';
import test from 'node:test';
import { make, parts, SONG } from '../src/client/sound/concert/bake.js';
import { KINDS } from '../src/client/sound/concert/kinds.js';
import { loudness } from '../src/client/sound/concert/take.js';

const RATE = 48000;

for (const show of ['bliss', 'whitepill'] as const)
  test(`everything heard in ${show} is as loud as it says, ends in silence and never clips`, () => {
    for (const part of parts(show)) {
      const { l, r } = make(part, show, RATE);
      const name = Object.values(part).join(' ');
      const loud = Math.max(...loudness(l, r, RATE)) - SONG;
      assert.ok(Math.abs(loud - KINDS[part.kind].loud) < 0.2, `${name} is at ${loud.toFixed(1)}`);
      let most = 0;
      for (const x of [l, r]) for (const v of x) most = Math.max(most, Math.abs(v));
      assert.ok(most < 1, `${name} peaks at ${most.toFixed(2)}`);
      assert.ok(Math.abs(l[l.length - 1]) + Math.abs(r[r.length - 1]) < 1e-4, `${name} is cut off`);
    }
  });

test('no two of a kind are the same, and the same one is the same every time', () => {
  const [first, second] = parts('bliss').filter(({ kind, footing }) => kind === 'step' && footing === 'grass');
  assert.notDeepEqual(make(first, 'bliss', RATE).l, make(second, 'bliss', RATE).l);
  assert.deepEqual(make(first, 'bliss', RATE).l, make(first, 'bliss', RATE).l);
});
