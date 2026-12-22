import test from 'node:test';
import assert from 'node:assert/strict';
import { FactoryError } from '../src/server/factory/api.js';
import { NEW_SESSION_BACKOFF_MS, NEW_SESSION_MS, alreadyGone, isMissing, isNew, whileNew } from '../src/server/factory/new-session.js';
const T0 = 5_000_000;
const missing = () => new FactoryError('Session not found (404)', 404);
function flaky(misses: number, ok = 'done') {
  const c = {
    calls: 0,
    run: async () => {
      c.calls++;
      if (c.calls <= misses) throw missing();
      return ok;
    },
  };
  return c;
}
function clock(start = T0) {
  const c = { now: start, slept: [] as number[], opts: () => ({ now: () => c.now, sleep: async (ms: number) => void (c.slept.push(ms), (c.now += ms)) }) };
  return c;
}
test('whileNew: a just-made session that 404s is tried again with the backoff until Factory finds it', async () => {
  const c = clock();
  const f = flaky(2);
  void (assert.equal(await whileNew(T0 - 1000, f.run, c.opts()), 'done'), assert.equal(f.calls, 3), assert.deepEqual(c.slept, NEW_SESSION_BACKOFF_MS.slice(0, 2)));
});
test('whileNew: one that never turns up gives the last 404 after every try', async () => {
  const c = clock();
  const f = flaky(99);
  void (await assert.rejects(whileNew(T0, f.run, c.opts()), (err) => isMissing(err)), assert.equal(f.calls, NEW_SESSION_BACKOFF_MS.length + 1), assert.deepEqual(c.slept, [...NEW_SESSION_BACKOFF_MS]));
  assert.ok(NEW_SESSION_BACKOFF_MS.reduce((a, b) => a + b, 0) <= 15_000, 'the tries are short: someone is waiting on the answer');
});
test('whileNew: its age counts at the first 404, so one made 29 s ago still gets every try', async () => {
  const c = clock();
  const f = flaky(99);
  void (await assert.rejects(whileNew(T0 - (NEW_SESSION_MS - 1000), f.run, c.opts())), assert.equal(f.calls, NEW_SESSION_BACKOFF_MS.length + 1));
});
test('whileNew: an older or unknown session, and every other failure, go through at once', async () => {
  for (const madeAt of [T0 - NEW_SESSION_MS, T0 - 3_600_000, undefined, 0]) {
    const c = clock();
    const f = flaky(1);
    void (await assert.rejects(whileNew(madeAt, f.run, c.opts()), (err) => isMissing(err)), assert.equal(f.calls, 1, `made at ${madeAt}`), assert.deepEqual(c.slept, []));
  }
  for (const err of [new FactoryError('boom', 500), new FactoryError('nope', 401), new Error('plain')]) {
    const c = clock();
    let calls = 0;
    void (await assert.rejects(
      whileNew(
        T0,
        async () => {
          calls++;
          throw err;
        },
        c.opts(),
      ),
      (e) => e === err,
    ),
    assert.equal(calls, 1));
  }
  const c = clock();
  const f = flaky(5);
  void (await assert.rejects(whileNew(T0, f.run, { ...c.opts(), backoff: [] })), assert.equal(f.calls, 1));
});
test('whileNew: without a sleep of its own it waits for real', async () => {
  const f = flaky(1);
  const started = Date.now();
  void (assert.equal(await whileNew(Date.now(), f.run, { backoff: [20] }), 'done'), assert.ok(Date.now() - started >= 15));
});
test('isNew and alreadyGone: a 404 counts as gone only for a session past its first moments when asked', () => {
  void (assert.equal(isNew(T0, T0 + NEW_SESSION_MS - 1), true), assert.equal(isNew(T0, T0 + NEW_SESSION_MS), false), assert.equal(isNew(undefined, T0), false), assert.equal(isNew(0, T0), false));
  void (assert.equal(alreadyGone(missing(), T0 - 3_600_000, T0), true), assert.equal(alreadyGone(missing(), undefined, T0), true, 'nothing says it was just made'));
  void (assert.equal(alreadyGone(missing(), T0 - 1000, T0), false), assert.equal(alreadyGone(new FactoryError('boom', 500), T0 - 3_600_000, T0), false));
  assert.equal(isMissing(Object.assign(new Error('x'), { status: 404 })), false, 'only Factory’s own 404');
});
