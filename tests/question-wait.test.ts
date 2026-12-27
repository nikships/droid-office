import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CARD_WAIT_MS, QuestionWait } from '../src/client/question-wait.js';

test('the message box stays until the card of a question shows, and is back when the card leaves', () => {
  const wait = new QuestionWait();
  assert.equal(wait.step(false, false, 0), false);
  assert.equal(wait.step(true, false, 100), false, 'asked, but there is nothing to show yet');
  assert.equal(wait.coming, true);
  assert.equal(wait.step(true, true, 500), true);
  assert.equal(wait.step(true, false, 60_000), false, 'answered, while the worker still says that it asks');
  assert.equal(wait.step(false, false, 60_100), false);
  assert.equal(wait.step(true, false, 60_200), false, 'the next question starts over');
  assert.equal(wait.step(true, false, 60_200 + CARD_WAIT_MS), true, 'a question without a card');
});
