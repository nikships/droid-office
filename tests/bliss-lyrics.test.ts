import assert from 'node:assert/strict';
import test from 'node:test';
import { gone, onScreen, presence, styleOf } from '../src/client/ui/bliss-lyrics.js';
import { sayStep } from '../src/client/ui/concert.js';
import { LYRICS } from '../src/client/world/bliss/lyrics.js';
import { DURATION } from '../src/client/world/bliss/score.js';

test('each BLISS line shows as it is sung and is gone before the next one', () => {
  LYRICS.forEach((line, i) => {
    assert.equal(onScreen(line.start), i);
    assert.equal(presence(i, line.words.at(-1)![1]), 1, `"${line.text}" fades before its last word`);
    assert.notEqual(onScreen(gone(i)), i);
    assert.equal(presence(i, gone(i)), 0);
  });
  assert.equal(onScreen(60), -1);
  assert.equal(onScreen(DURATION), -1);
});

test('only the helper speaks from a balloon, and each line of the hook has its own style', () => {
  const styled = (style: string) => LYRICS.filter((line) => styleOf(line) === style).map((line) => line.text);
  assert.deepEqual([...new Set(styled('ask'))], ["It looks like you're trying to go outside.", 'Would you like help?', "It looks like you're trying to be happy."]);
  assert.deepEqual([...new Set(styled('close'))], ['Close all your windows']);
  assert.deepEqual([...new Set(styled('touch'))], ['Go touch the grass']);
  assert.deepEqual([...new Set(styled('place'))], ['Bliss is a real place']);
});

test('the loading screen names each act as it is built, then rehearses to the last step', () => {
  const say = sayStep(['one', 'two', 'three'], ['a', 'b']);
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 7].map((done) => say(done, 7)),
    ['one', 'two', 'three', 'a', 'a', 'b', 'b'],
  );
});
