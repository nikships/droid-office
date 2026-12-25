import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { Deeds } from '../src/client/world/concert/owner';
import { FOLD, STOP } from '../src/client/world/bliss/render/course';
import { awayAt, DARK, LAYERS, lightAt, moments, RATIO } from '../src/client/world/bliss/render/recede';

const FPS = 120;
const FOOT_AT = new Vector3(3, 0, 40);
const frames = (from: number, to: number) => Array.from({ length: Math.ceil((to - from) * FPS) }, (_, i) => from + i / FPS);
/** The share of the view the window round a layer takes up. */
const filled = (away: number, layer: number) => RATIO ** layer / Math.exp(away);

test('BLISS render: the world hangs exactly where it was until the word, and then only ever goes away', () => {
  const nobody = { deeds: new Deeds() };
  assert.equal(awayAt(STOP, nobody), 0);
  assert.equal(awayAt(FOLD.close, nobody), 0);
  let last = 0;
  for (const time of frames(FOLD.close, FOLD.end)) {
    const away = awayAt(time, nobody);
    assert.ok(away >= last && away - last < 0.05, `${(away - last).toFixed(3)} at ${time.toFixed(2)}`);
    last = away;
  }
});

test('BLISS render: every window is seen whole, on its way out, before the last one shuts', () => {
  const nobody = { deeds: new Deeds() };
  const whole = LAYERS.map((_, i) => frames(FOLD.close, DARK.shuts).find((time) => filled(awayAt(time, nobody), i) < 0.95));
  whole.forEach((time, i) => {
    assert.ok(time !== undefined, `window ${i} never fits`);
    assert.ok(i === 0 || time - whole[i - 1]! > 0.1, `window ${i} is not to be seen`);
  });
  assert.ok(filled(awayAt(DARK.shuts, nobody), LAYERS.length - 1) > 0.3);
});

test('BLISS render: a shove sends the windows off, and the song has them back before they shut', () => {
  const deeds = new Deeds();
  deeds.note('shut', FOLD.all, FOOT_AT);
  const nobody = { deeds: new Deeds() };
  assert.ok(awayAt(FOLD.all + 0.15, { deeds }) - awayAt(FOLD.all + 0.15, nobody) > 0.3);
  assert.ok(awayAt(DARK.shuts, { deeds }) - awayAt(DARK.shuts, nobody) < 0.05);
});

test('BLISS render: it is dark and silent for half a second and more before the next place', () => {
  assert.ok(FOLD.end - DARK.out > 0.6);
  assert.equal(lightAt(DARK.out, 6), 0);
  assert.equal(moments.length, LAYERS.length);
});
