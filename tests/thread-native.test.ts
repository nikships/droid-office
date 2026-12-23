import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/server/rust-engine.js';
import { applyThreadDelta, sameSnapshotState, threadPageRev, type ThreadSnapshotState } from '../src/shared/thread-delta.js';
import { presentThread } from '../src/shared/thread-presentation.js';
import type { ThreadEntry } from '../src/shared/worker-thread.js';
import type { ThreadDeltaMsg, ThreadPushMsg } from '../src/server/thread-watch.js';

const sample = (start: number, length: number): ThreadSnapshotState => {
  const entries: ThreadEntry[] = Array.from({ length }, (_, i) => ({ id: `e${start + i}`, seq: start + i, role: 'user', kind: 'text', text: '🌅 café 🏢 '.repeat(50) + (start + i) }));
  return { entries, hasMore: start > 1, sessionId: 'session', presentation: { version: 1, rows: presentThread(entries, { busy: false }) } };
};
const reply = { t: 'thread.snapshot', workerId: 'w', request: 'read' };
test('native page revisions use the dashboard UTF-16, key ordering and number format', () => {
  const hub = new Engine('watch');
  const nested = { sessionId: 'S', entries: [{ seq: 1, id: '🍕', 𐀀: [2.4e-8, -0, 0.000001, 1e21], '': { array: [null, false, true] } }], hasMore: true };
  for (const state of [sample(1, 20), { entries: [], hasMore: false }, nested as unknown as ThreadSnapshotState]) assert.equal(hub.call('rev', state), threadPageRev(state));
});
test('dashboard applies Rust sliding-window patches, then reconnects against the latest revision', () => {
  const hub = new Engine('watch');
  const old = sample(1, 12);
  const args = { id: 'client', key: 'w', reply };
  const first = hub.call<ThreadPushMsg>('read', { ...args, page: old });
  assert.equal(first.rev, threadPageRev(old));
  const page = sample(2, 12);
  const patch = hub.call<ThreadDeltaMsg>('read', { ...args, page, have: first.rev });
  assert.equal(patch.t, 'thread.delta');
  const next = applyThreadDelta({ ...old, rev: first.rev! }, patch);
  assert.ok(next && sameSnapshotState(page, next));
  assert.equal(next.rev, threadPageRev(page));
  assert.equal(hub.call<ThreadPushMsg>('read', { ...args, page, have: next.rev }).unchanged, true);
  assert.equal(hub.call<ThreadPushMsg>('read', { ...args, page: { ...page, sessionId: 'other' }, have: next.rev }).t, 'thread.snapshot');
});
test('subscriptions evict the oldest key even at a capacity of one and discard old session state', () => {
  const hub = new Engine('watch', { max: 1 });
  const watch = { id: 'client', key: 'w' };
  hub.call('subscribe', watch);
  assert.deepEqual(hub.call('subscribe', { ...watch, key: 'child' }), ['w']);
  assert.equal(hub.call('count', { id: watch.id }), 1);
  assert.deepEqual(hub.call('subscribe', watch), ['child']);
  const page = sample(1, 5);
  const push = { ...watch, page, reply: { ...reply, push: true, request: 'push' } };
  assert.equal(hub.call<unknown[]>('push', push).length, 1);
  assert.deepEqual(hub.call('push', push), []);
  hub.call('reset', watch);
  assert.equal(hub.call<unknown[]>('push', push).length, 1);
  assert.deepEqual(hub.call('client', watch), ['w']);
  assert.equal(hub.call('count'), 0);
});
