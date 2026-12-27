import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ThreadLiveTracker } from '../src/server/thread-live.js';
import { ThreadWatchHub, type ThreadWatchMsg, type WatchedThreadTarget } from '../src/server/thread-watch.js';
import { WorkerThreadReader } from '../src/server/worker-thread.js';
import { threadPageRev } from '../src/shared/thread-delta.js';
import type { ThreadLive } from '../src/shared/thread-live.js';
import type { ThreadEntry } from '../src/shared/worker-thread.js';
const waitUntil = async (predicate: () => boolean) => {
  const end = Date.now() + 2500;
  while (!predicate()) {
    if (Date.now() > end) throw new Error('Timed out waiting for a thread message');
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
};
const liveState = (rev: number, label?: string): ThreadLive => ({ rev, at: 1000 + rev, status: 'idle', working: 'idle', ...(label ? { label } : {}), tools: [], settings: { model: 'claude-haiku-5-5' } });
const liveOf = (msg: ThreadWatchMsg): ThreadLive | undefined => msg.live;
test('a cached read notices entry times, a late Task child and presentation-only changes', (t) => {
  const hub = new ThreadWatchHub({ workerThreads: new WorkerThreadReader(), resolveWorker: () => undefined, send: () => {} });
  t.after(() => hub.close());
  const base = { sessionId: 's1', entries: [{ id: 'tool:c1', role: 'assistant' as const, kind: 'tool' as const, name: 'Task', seq: 0 }], hasMore: false };
  const have = hub.prepareReadReply('web', 'w', 'read', base).rev;
  assert.ok(have);
  const cached = hub.prepareReadReply('web', 'w', 'read', base, { have });
  assert.ok(cached.t === 'thread.snapshot' && cached.unchanged && cached.entries.length === 0);
  for (const change of [{ at: 100 }, { doneAt: 200 }, { tookMs: 20 }, { child: 'child-session' }]) {
    const next = { ...base, entries: [{ ...base.entries[0], ...change }] };
    assert.notEqual(hub.prepareReadReply('web', 'w', 'read', next, { have }).rev, have);
  }
  assert.notEqual(hub.prepareReadReply('web', 'w', 'read', { ...base, presentation: { version: 1, rows: [] } }, { have }).rev, have);
});
test('watch starts with idle live settings and a repaint pushes a changed live state', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'office-live-watch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = path.join(root, 'project');
  const source = { sessionId: 'session-one', cwd };
  const dir = path.join(root, cwd.replace(/[^a-zA-Z0-9-]/g, '-'));
  void (await mkdir(dir, { recursive: true }), await writeFile(path.join(dir, `${source.sessionId}.jsonl`), `${JSON.stringify({ type: 'session_start', id: source.sessionId, cwd })}\n`));
  const target: WatchedThreadTarget = { kind: 'local', floorId: null, busy: false, local: source };
  const sent: ThreadWatchMsg[] = [];
  let current = liveState(1);
  const hub = new ThreadWatchHub({ workerThreads: new WorkerThreadReader(root), resolveWorker: () => target, live: async () => ({ live: current }), send: (_client, msg) => sent.push(msg), localCoalesceMs: 10 });
  void (t.after(() => hub.close()), hub.watch('client', 'worker', true), await waitUntil(() => sent.some(liveOf)));
  const first = sent.map(liveOf).find(Boolean);
  void (assert.equal(first?.settings?.model, 'claude-haiku-5-5'), assert.equal(first?.status, 'idle'));
  const count = sent.filter(liveOf).length;
  void (hub.notifyWorker('worker'), await new Promise((resolve) => setTimeout(resolve, 60)), assert.equal(sent.filter(liveOf).length, count, 'the same rev is not pushed again'));
  void ((current = liveState(2, 'Streaming...')), hub.screenChanged('worker'), await waitUntil(() => sent.some((msg) => msg.t === 'thread.live' && msg.live.rev === 2)));
});
test('a new record and the live state it belongs to arrive in one message, and live travels alone only when nothing else changed', async (t) => {
  const source = { sessionId: 'session-one', cwd: '/tmp/thread-live-watch' };
  let entries: ThreadEntry[] = [{ id: 'p', role: 'user', kind: 'text', text: 'Explain it', seq: 0 }];
  let state: ThreadLive = { ...liveState(1), pending: [{ id: 'pending:1', kind: 'text', text: 'The answer', since: 1, until: 2 }] };
  const sent: ThreadWatchMsg[] = [];
  const hub = new ThreadWatchHub({
    workerThreads: { read: async () => ({ sessionId: source.sessionId, entries, hasMore: false }), sessionPaths: async () => undefined, sessionPathsSync: () => undefined, childSession: async () => undefined },
    resolveWorker: () => ({ kind: 'local', floorId: null, busy: true, local: source }),
    live: async () => ({ live: state }),
    send: (_, msg) => sent.push(msg),
    localCoalesceMs: 1,
  });
  t.after(() => hub.close());
  hub.watch('web', 'worker', true);
  await waitUntil(() => sent.length === 1);
  assert.ok(sent[0].t === 'thread.snapshot' && sent[0].live?.pending?.length === 1);
  entries = [...entries, { id: 'a', role: 'assistant', kind: 'text', text: 'The answer', seq: 1 }];
  state = { ...liveState(2), landed: { 'pending:1': 'a' } };
  hub.notifyWorker('worker');
  await waitUntil(() => sent.length === 2);
  const landing = sent[1];
  assert.match(JSON.stringify(landing), /"id":"a","role":"assistant"/);
  assert.deepEqual([liveOf(landing)?.pending, liveOf(landing)?.landed], [undefined, { 'pending:1': 'a' }]);
  state = liveState(3, 'Streaming...');
  hub.screenChanged('worker');
  await waitUntil(() => sent.length === 3);
  assert.equal(sent[2].t, 'thread.live');
});
test('a live state that changes by itself is published again when it falls due', async (t) => {
  const sent: ThreadWatchMsg[] = [];
  let computed = 0;
  const hub = new ThreadWatchHub({
    workerThreads: { read: async () => ({ sessionId: 's', entries: [], hasMore: false }), sessionPaths: async () => undefined, sessionPathsSync: () => undefined, childSession: async () => undefined },
    resolveWorker: () => ({ kind: 'local', floorId: null, busy: true, local: { sessionId: 's', cwd: '/tmp/thread-live-watch' } }),
    live: async () => (++computed === 1 ? { live: liveState(1), recheckMs: 5 } : { live: liveState(2) }),
    send: (_, msg) => sent.push(msg),
    localCoalesceMs: 1,
  });
  t.after(() => hub.close());
  hub.watch('web', 'worker', true);
  await waitUntil(() => sent.some((msg) => liveOf(msg)?.rev === 2));
});
test('one repaint followed by silence still updates the watched Edit line number', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'office-anchor-watch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = path.join(root, 'project');
  const local = { sessionId: 'edit', cwd };
  const dir = path.join(root, cwd.replace(/[^a-zA-Z0-9-]/g, '-'));
  const file = path.join(cwd, 'code.ts');
  const input = { file_path: file, old_str: 'value = 1;', new_str: 'value = 2;' };
  const records = [
    { type: 'session_start', id: local.sessionId, cwd },
    { type: 'message', id: 'call', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'e', name: 'Edit', input }] } },
    { type: 'message', id: 'result', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'e', content: 'ok' }] } },
  ];
  await mkdir(cwd);
  await mkdir(dir);
  await writeFile(path.join(dir, 'edit.jsonl'), records.map((r) => JSON.stringify(r)).join('\n') + '\n');
  await writeFile(file, 'value = 2;\n');
  const revs: string[] = [];
  const hub = new ThreadWatchHub({
    workerThreads: new WorkerThreadReader(root),
    resolveWorker: () => ({ kind: 'local', floorId: null, busy: false, local }),
    send: (_, msg) => {
      if (msg.t !== 'thread.live' && msg.rev) revs.push(msg.rev);
    },
  });
  t.after(() => hub.close());
  hub.watch('client', 'worker', true);
  await waitUntil(() => revs.length === 1);
  await writeFile(file, '// header\nvalue = 2;\n');
  hub.screenChanged('worker');
  const expected = threadPageRev(await new WorkerThreadReader(root).read(local));
  assert.notEqual(expected, revs[0]);
  await waitUntil(() => revs[1] === expected);
});
test('watch sends an identical page once after a transient read error', async (t) => {
  const sent: ThreadWatchMsg[] = [];
  let reads = 0;
  const hub = new ThreadWatchHub({
    workerThreads: new WorkerThreadReader(),
    resolveWorker: () => ({ kind: 'cloud', floorId: null, busy: true, cloudSessionId: 's' }),
    readCloud: async () => ({ sessionId: 's', entries: [], hasMore: false, ...(++reads === 2 ? { error: 'Unavailable' } : {}) }),
    send: (_, msg) => sent.push(msg),
    cloudCoalesceMs: 1,
  });
  t.after(() => hub.close());
  hub.watch('web', 'worker', true);
  for (let i = 1; i <= 4; i++) {
    if (i > 1) hub.notifyWorker('worker');
    await waitUntil(() => reads === i);
  }
  assert.deepEqual(
    sent.map((m) => (m.t === 'thread.snapshot' ? m.error : m.t)),
    [undefined, 'Unavailable', undefined],
  );
});
test('a rewind during live computation cannot publish the previous session', async (t) => {
  let sessionId = 'original';
  const sent: ThreadWatchMsg[] = [];
  const hub = new ThreadWatchHub({
    workerThreads: {
      read: async (source) => ({ sessionId: source.sessionId, entries: [], hasMore: false }),
      sessionPaths: async () => undefined,
      sessionPathsSync: () => undefined,
      childSession: async () => undefined,
    },
    resolveWorker: () => ({ kind: 'local', floorId: null, busy: false, local: { sessionId, cwd: '/tmp/thread-live-watch' } }),
    live: async () => {
      if (sessionId === 'original') {
        sessionId = 'rewound';
        hub.notifyWorker('worker');
        return { live: liveState(1) };
      }
      return { live: liveState(2) };
    },
    send: (_, msg) => sent.push(msg),
    localCoalesceMs: 1,
  });
  t.after(() => hub.close());
  hub.watch('web', 'worker', true);
  await waitUntil(() => sent.some((msg) => msg.t === 'thread.snapshot' && msg.sessionId === 'rewound'));
  assert.deepEqual(
    sent.map((msg) => [msg.sessionId, liveOf(msg)?.rev]),
    [['rewound', 2]],
  );
});
test('new and returning clients receive unchanged live settings without duplicating existing clients', async (t) => {
  const page = { sessionId: 'session-one', entries: [], hasMore: false };
  let computations = 0;
  const sent: { clientId: string; msg: ThreadWatchMsg }[] = [];
  const target: WatchedThreadTarget = { kind: 'local', floorId: null, busy: false, local: { sessionId: page.sessionId, cwd: '/tmp/thread-live-watch' } };
  const hub = new ThreadWatchHub({
    workerThreads: { read: async () => page, sessionPaths: async () => undefined, sessionPathsSync: () => undefined, childSession: async () => undefined },
    resolveWorker: () => target,
    live: async () => (computations++, { live: liveState(1) }),
    send: (clientId, msg) => sent.push({ clientId, msg }),
    localCoalesceMs: 1,
  });
  t.after(() => hub.close());
  const deliveries = (clientId: string) => sent.filter((event) => event.clientId === clientId && liveOf(event.msg));
  void (hub.watch('android', 'worker', true), await waitUntil(() => deliveries('android').length === 1), hub.watch('web', 'worker', true), await waitUntil(() => deliveries('web').length === 1));
  assert.equal(deliveries('android').length, 1);
  assert.equal(liveOf(deliveries('web')[0].msg)?.settings?.model, 'claude-haiku-5-5');
  const before = computations;
  void (hub.notifyWorker('worker'), await waitUntil(() => computations > before), assert.equal(deliveries('android').length, 1), assert.equal(deliveries('web').length, 1), hub.watch('web', 'worker', false));
  void (hub.watch('web', 'worker', true), await waitUntil(() => deliveries('web').length === 2), assert.equal(deliveries('android').length, 1));
});
test('a read brings the live state along again, for a client that missed it', async (t) => {
  const page = { sessionId: 'session-one', entries: [], hasMore: false };
  const sent: { clientId: string; msg: ThreadWatchMsg }[] = [];
  let state = liveState(1);
  const hub = new ThreadWatchHub({
    workerThreads: { read: async () => page, sessionPaths: async () => undefined, sessionPathsSync: () => undefined, childSession: async () => undefined },
    resolveWorker: () => ({ kind: 'local', floorId: null, busy: false, local: { sessionId: page.sessionId, cwd: '/tmp/thread-live-watch' } }),
    live: async () => ({ live: state }),
    send: (clientId, msg) => sent.push({ clientId, msg }),
    localCoalesceMs: 1,
  });
  t.after(() => hub.close());
  const revs = (clientId: string) => sent.filter((event) => event.clientId === clientId).flatMap((event) => liveOf(event.msg)?.rev ?? []);
  void (hub.watch('web', 'worker', true), hub.watch('android', 'worker', true));
  await waitUntil(() => revs('web').length === 1 && revs('android').length === 1);
  state = liveState(2);
  hub.notifyWorker('worker');
  await waitUntil(() => revs('web').length === 2);
  const { rev } = hub.prepareReadReply('web', 'worker', 'read', page);
  hub.prepareReadReply('web', 'worker', 'read', page, { have: rev });
  await waitUntil(() => revs('web').length === 3);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(
    [revs('web'), revs('android')],
    [
      [1, 2, 2],
      [1, 2],
    ],
  );
});
test('a worker with no session yet says what it was asked and what it is doing, and its session takes over from there', async (t) => {
  const tracker = new ThreadLiveTracker();
  const sent: ThreadWatchMsg[] = [];
  let sessionId: string | undefined;
  let activity = 'Setting up its worktree: npm ci';
  const opening = { text: 'Tidy the notes', at: Date.now() };
  const hub = new ThreadWatchHub({
    workerThreads: { read: async () => ({ sessionId, entries: [], hasMore: false }), sessionPaths: async () => undefined, sessionPathsSync: () => undefined, childSession: async () => undefined },
    resolveWorker: () => ({ kind: 'local', floorId: null, busy: true, ...(sessionId ? { local: { sessionId, cwd: '/tmp/thread-live-watch' } } : {}) }),
    live: (workerId, page) => tracker.compute(workerId, { ...(sessionId ? { sessionId } : {}), status: 'starting', activity, opening, activeTool: new Map() }, page),
    send: (_, msg) => sent.push(msg),
    localCoalesceMs: 1,
  });
  t.after(() => hub.close());
  hub.watch('web', 'worker', true);
  await waitUntil(() => sent.length > 0);
  const [first] = sent;
  assert.ok(first.t === 'thread.live' && first.sessionId === undefined);
  assert.deepEqual([first.live.prompt?.text, first.live.phase?.label], ['Tidy the notes', 'Setting up its worktree']);
  sessionId = 'session-one';
  activity = 'Tidy the notes';
  hub.notifyWorker('worker');
  await waitUntil(() => sent.some((msg) => msg.sessionId === 'session-one'));
  const next = sent.find((msg) => msg.sessionId === 'session-one')!;
  assert.deepEqual(liveOf(next)?.prompt, first.live.prompt);
  assert.ok(liveOf(next)!.rev > first.live.rev);
});
test('main and child watches push separate snapshots, with child echoed', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'office-child-watch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = path.join(root, 'project');
  const source = { sessionId: 'session-one', cwd };
  const child = '0b3a5f1e-7c1d-4d55-9a9e-2f8c7a6b5c4d';
  const dir = path.join(root, cwd.replace(/[^a-zA-Z0-9-]/g, '-'));
  await mkdir(dir, { recursive: true });
  const row = (id: string, text: string) => ({ type: 'message', id, timestamp: '2026-11-15T03:58:31.089Z', message: { role: 'assistant', content: [{ type: 'text', text }] } });
  await writeFile(path.join(dir, `${source.sessionId}.jsonl`), `${JSON.stringify({ type: 'session_start', id: source.sessionId, cwd })}\n${JSON.stringify(row('parent', 'Parent'))}\n`);
  await writeFile(path.join(dir, `${child}.jsonl`), `${JSON.stringify({ type: 'session_start', id: child, callingSessionId: source.sessionId, callingToolUseId: 'call-task' })}\n${JSON.stringify(row('child', 'Child'))}\n`);
  const target: WatchedThreadTarget = { kind: 'local', floorId: null, busy: false, local: source };
  const sent: ThreadWatchMsg[] = [];
  const hub = new ThreadWatchHub({ workerThreads: new WorkerThreadReader(root), resolveWorker: () => target, send: (_client, msg) => sent.push(msg), localCoalesceMs: 10 });
  void (t.after(() => hub.close()), hub.watch('client', 'worker', true), hub.watch('client', 'worker', true, child), await waitUntil(() => sent.filter((msg) => msg.t === 'thread.snapshot').length >= 2));
  const snapshots = sent.filter((msg) => msg.t === 'thread.snapshot');
  assert.ok(snapshots.some((msg) => msg.t === 'thread.snapshot' && !msg.child && msg.entries[0]?.text === 'Parent'));
  void (assert.ok(snapshots.some((msg) => msg.t === 'thread.snapshot' && msg.child === child && msg.sessionId === child && msg.entries[0]?.text === 'Child')), hub.watch('client', 'worker', false, child));
  assert.equal(hub.watchedCount('client'), 1, 'turning off the child leaves the main watch');
});
test('one client seeding after a session change never suppresses the push to other watchers', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'office-multi-seed-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = path.join(root, 'project');
  const dir = path.join(root, cwd.replace(/[^a-zA-Z0-9-]/g, '-'));
  await mkdir(dir, { recursive: true });
  const write = async (sid: string, text: string) => {
    await writeFile(path.join(dir, `${sid}.jsonl`), `${JSON.stringify({ type: 'session_start', id: sid, cwd })}\n${JSON.stringify({ type: 'message', id: `m-${sid}`, message: { role: 'assistant', content: [{ type: 'text', text }] } })}\n`);
  };
  await write('s1', 'Before rewind');
  let sessionId = 's1';
  const reader = new WorkerThreadReader(root);
  const sent: { client: string; msg: ThreadWatchMsg }[] = [];
  const hub = new ThreadWatchHub({ workerThreads: reader, resolveWorker: () => ({ kind: 'local', floorId: null, busy: false, local: { sessionId, cwd } }), send: (client, msg) => sent.push({ client, msg }), localCoalesceMs: 30 });
  void (t.after(() => hub.close()), hub.watch('web', 'worker', true), hub.watch('android', 'worker', true));
  void (await waitUntil(() => sent.filter((s) => s.client === 'android' && s.msg.t === 'thread.snapshot').length === 1), await write('s2', 'After rewind'), (sessionId = 's2'), hub.notifyWorker('worker'));
  const page = await reader.read({ sessionId: 's2', cwd }, undefined, false);
  void (hub.prepareReadReply('web', 'worker', 'read', page), await waitUntil(() => sent.some((s) => s.client === 'android' && s.msg.t === 'thread.snapshot' && s.msg.sessionId === 's2')));
});
