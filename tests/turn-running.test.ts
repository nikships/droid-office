import assert from 'node:assert/strict';
import test from 'node:test';
import { TurnRunning } from '../src/client/turn-running.js';

const signs = (busy: boolean, shown = false, coming = false) => ({ busy, shown, coming });

test('controls stay those of a running turn from the prompt until the Thread settles it', () => {
  const turn = new TurnRunning(false);
  turn.expect(0);
  const seen = [
    turn.step(signs(false), 16),
    turn.step(signs(true), 200),
    turn.step(signs(true, true), 400),
    // The office says the worker is done before the rows that settle the turn arrive.
    turn.step(signs(false, true), 9000),
    turn.step(signs(false), 9100),
  ];
  assert.deepEqual(seen, [true, true, true, true, false]);
});

test('a worker its hooks keep busy after the turn settled is ready for the next message', () => {
  const turn = new TurnRunning(true);
  turn.step(signs(true, true), 0);
  assert.equal(turn.step(signs(true), 100), false);
  assert.equal(turn.step(signs(true), 1000), false);
  assert.equal(turn.step(signs(false), 2000), false);
  assert.equal(turn.step(signs(true), 3000), true, 'the next turn counts from its first busy moment');
});

test('a queued prompt that starts at once runs again although the worker was never idle', () => {
  const turn = new TurnRunning(true);
  turn.step(signs(true, true), 0);
  turn.step(signs(true), 100);
  assert.equal(turn.step(signs(true, true), 200), true);
});

test('a prompt that never starts a turn gives the controls back', () => {
  const turn = new TurnRunning(false);
  turn.expect(0);
  assert.equal(turn.step(signs(false), 1000), true);
  assert.equal(turn.step(signs(false), 5000), false);
});

test('a hired worker keeps running controls between starting up and taking its prompt', () => {
  const turn = new TurnRunning(true);
  assert.deepEqual([turn.step(signs(true, false, true), 0), turn.step(signs(false, false, true), 8000), turn.step(signs(true, true), 9000), turn.step(signs(false), 20000)], [true, true, true, false]);
});
