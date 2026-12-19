import assert from 'node:assert/strict';
import test from 'node:test';
import { liveFrom } from '../src/client/ui/thread-live-view.js';
import { JsonRpcRequestError } from '@factory/droid-sdk';
import { CloudThreadLive } from '../src/server/factory/cloud-thread-live.js';
import { ThreadLiveTracker } from '../src/server/thread-live.js';
import { ThreadWatchHub, type ThreadLivePushMsg } from '../src/server/thread-watch.js';
import { WorkerThreadReader } from '../src/server/worker-thread.js';
import { compactCount } from '../src/shared/compact-count.js';
import { contextLabel, contextMeter, holdContextFooter, readContextFooter, threadLivePhase } from '../src/shared/thread-live.js';

const stats = { used: 20125, limit: 872000 };
const next = () => new Promise<void>((resolve) => setImmediate(resolve));
const busy = { status: 'working' as const, sessionId: 'session', activeTool: new Map() };

test('relay retry reasons never relay provider text, survive unrelated events and clear on progress or expiry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  let changes = 0;
  const relay = new CloudThreadLive(Date.now, () => changes++);
  t.after(() => relay.close());
  const tracker = new ThreadLiveTracker();
  relay.state('thinking');
  for (const [reason, expected] of [
    ['overloaded', 'Model overloaded'],
    ['network', 'Network error'],
    ['timeout', 'Request timed out'],
    ['empty_response', 'Empty response'],
    ['private provider detail', 'Model request'],
  ]) {
    relay.notify({ type: 'llm_retry', attempt: 2, reason });
    relay.notify({ type: 'create_message', message: { sessionRename: {} } });
    const { live } = await tracker.compute('w', { ...busy, ...relay.read() }, []);
    assert.equal(threadLivePhase(live)?.label, `Retry 2 · ${expected}`);
    assert.equal(JSON.stringify(live).includes('private'), false);
  }
  relay.notify({ type: 'tool_progress_update' });
  assert.equal(relay.read().retry, undefined);
  relay.notify({ type: 'llm_retry', attempt: 'private', reason: {} });
  assert.equal(relay.read().retry, 'Retrying · Model request');
  const before = changes;
  t.mock.timers.tick(120_000);
  assert.equal(changes, before + 1);
  assert.equal(relay.read().retry, undefined);
  relay.notify({ type: 'agent_turn_completed', turnId: 'old' });
  relay.notify({ type: 'llm_retry', turnId: 'old', attempt: 2 });
  assert.equal(relay.read().retry, undefined);
});

test('context samples itself while a turn works: single-flight, event driven, bounded and invalidated before late results can cross prompts or connections', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  let changes = 0;
  let calls = 0;
  let gate: Promise<void> | undefined;
  let open = () => {};
  const hold = () => (gate = new Promise<void>((resolve) => (open = resolve)));
  const relay = new CloudThreadLive(
    Date.now,
    () => changes++,
    async () => {
      calls++;
      await gate;
      return stats;
    },
  );
  relay.notify({ type: 'tool_result' });
  assert.equal(calls, 0, 'nothing is sampled until the turn works');
  relay.state('thinking');
  for (let i = 0; i < 50; i++) relay.notify({ type: 'tool_result' });
  await next();
  assert.deepEqual([relay.read().context, calls, changes], [stats, 1, 1]);
  relay.notify({ type: 'tool_result' });
  assert.equal(calls, 1, 'at most one sample per 15 seconds');
  t.mock.timers.tick(15_000);
  await next();
  assert.deepEqual([calls, changes], [2, 2]);
  t.mock.timers.tick(59_000);
  assert.equal(calls, 2, 'nothing new means no new sample');
  hold();
  t.mock.timers.tick(1000);
  assert.deepEqual([relay.read().context, calls], [stats, 3], 'a minute-old working reading is sampled again and kept until the new one lands');
  open();
  await next();
  t.mock.timers.tick(15_000);
  hold();
  relay.notify({ type: 'tool_result' });
  relay.notify({ type: 'settings_updated' });
  open();
  await next();
  assert.equal(relay.read().context, undefined, 'a sample from before a model change is dropped');
  t.mock.timers.tick(15_000);
  await next();
  assert.deepEqual([relay.read().context, calls], [stats, 5], 'and the next one lands');
  hold();
  relay.notify({ type: 'tool_result' });
  t.mock.timers.tick(15_000);
  relay.notify({ type: 'agent_turn_completed' });
  open();
  await next();
  assert.deepEqual([relay.read().context, calls], [stats, 6], 'a sample in flight as the turn ends is its final reading');
  relay.state('thinking');
  hold();
  relay.notify({ type: 'tool_result' });
  t.mock.timers.tick(15_000);
  const before = changes;
  relay.close();
  open();
  await next();
  assert.equal(changes, before);
  assert.equal(relay.read().context, undefined);
});

test('a daemon without context stats is asked once, a passing failure is retried, a failed refresh drops the reading, and malformed counts are omitted', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  let calls = 0;
  const unsupported = new CloudThreadLive(
    Date.now,
    () => {},
    async () => {
      calls++;
      throw new JsonRpcRequestError('Method not found', { code: -32601, message: 'Method not found: daemon.get_context_stats' }, 'r1');
    },
  );
  t.after(() => unsupported.close());
  unsupported.state('thinking');
  await next();
  assert.deepEqual([unsupported.read().working, unsupported.read().context], ['thinking', undefined], 'the live stream goes on');
  unsupported.notify({ type: 'tool_result' });
  t.mock.timers.tick(15_000);
  await next();
  assert.equal(calls, 1, 'an unsupported method is not asked again');
  let fail = false;
  calls = 0;
  const flaky = new CloudThreadLive(
    Date.now,
    () => {},
    async () => {
      calls++;
      if (fail) throw new Error('connection reset');
      return stats;
    },
  );
  t.after(() => flaky.close());
  flaky.state('thinking');
  await next();
  fail = true;
  t.mock.timers.tick(60_000);
  await next();
  assert.deepEqual([calls, flaky.read().context], [2, undefined], 'a refresh that fails drops the minute-old reading');
  fail = false;
  flaky.notify({ type: 'tool_result' });
  t.mock.timers.tick(15_000);
  await next();
  assert.deepEqual([calls, flaky.read().context], [3, stats], 'a passing failure is retried on the next change');
  for (const context of [
    { used: -1, limit: 12 },
    { used: 12, limit: 0 },
    { used: '2', limit: 5 },
    { used: 0.2, limit: 4 },
  ]) {
    const live = liveFrom({ t: 'thread.live', workerId: 'w', live: { at: 10, rev: 3, status: 'pondering', context } }, 'w', undefined, undefined);
    assert.equal(live?.context, undefined);
  }
  assert.equal(contextLabel(undefined, 101), undefined);
});

test('PTY context comes from the footer and retry labels omit raw detail, even over a prior thought', async () => {
  const tracker = new ThreadLiveTracker();
  const screen = ['   Thinking:', '   earlier', ' ⠰ Retrying the model request (attempt 3/5)... private  (Press ESC to stop)', '', '╭────╮', '│ > │', '╰────╯', '[⏱ 11s, context: 5%] ? for help'];
  const { live } = await tracker.compute('w', { ...busy, screen }, []);
  assert.equal(threadLivePhase(live)?.label, 'Retry 3/5 · Model request');
  assert.equal(live.stream, undefined);
  assert.equal(JSON.stringify(live).includes('private'), false);
  assert.equal(contextLabel(live.context, live.contextPercent), 'Context: 5%');
  const resumed = await tracker.compute('w', { ...busy, screen: [...screen.slice(0, 3), ' ⠰ Streaming...  (Press ESC to stop)', ...screen.slice(3)] }, []);
  assert.equal(resumed.live.label, 'Streaming...');
  const idle = await tracker.compute('w', { ...busy, screen, status: 'done' }, []);
  assert.equal(idle.live.contextPercent, undefined);
  assert.equal(idle.live.label, undefined);
  const transcript = await tracker.compute('w', { ...busy, screen: [screen.at(-1)!, ...screen.slice(4, 7)] }, []);
  assert.equal(transcript.live.contextPercent, undefined);
});

test('a finished cloud turn rests on its final context sample until a model change', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  let late: ((value: unknown) => void) | undefined;
  const relay = new CloudThreadLive(
    Date.now,
    () => {},
    () => (late ? new Promise((resolve) => (late = resolve)) : Promise.resolve(stats)),
  );
  t.after(() => relay.close());
  relay.state('thinking');
  await next();
  late = () => {};
  relay.notify({ type: 'tool_result' });
  t.mock.timers.tick(15_000);
  relay.notify({ type: 'agent_turn_completed', turnId: 'turn' });
  const final = { used: 99_000, limit: 100_000 };
  late(final);
  await next();
  assert.deepEqual(relay.read().context, final, 'the sample in flight as the turn ends lands');
  t.mock.timers.tick(120_000);
  assert.deepEqual(relay.read().context, final, 'a resting reading does not expire');
  const tracker = new ThreadLiveTracker();
  const { live } = await tracker.compute('w', { ...busy, status: 'done', ...relay.read() }, []);
  assert.deepEqual(live.context, final);
  relay.notify({ type: 'settings_updated' });
  assert.equal(relay.read().context, undefined, 'a model change can change the limit');
});

test('a cloud turn waiting on the owner keeps its context sample', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const relay = new CloudThreadLive(
    Date.now,
    () => {},
    async () => stats,
  );
  t.after(() => relay.close());
  relay.state('thinking');
  await next();
  relay.notify({ type: 'droid_working_state_changed', newState: 'waiting_for_tool_confirmation' });
  t.mock.timers.tick(120_000);
  assert.deepEqual(relay.read().context, stats, 'answering a question does not expire the reading');
});

test('counts read compactly for tokens and credits alike', () => {
  const cases: [number, string][] = [
    [0, '0'],
    [850, '850'],
    [950, '950'],
    [999, '999'],
    [1000, '1k'],
    [1500, '1.5k'],
    [12_300, '12.3k'],
    [20_000, '20k'],
    [20_125, '20.1k'],
    [20_500, '20.5k'],
    [99_949, '99.9k'],
    [99_950, '100k'],
    [200_000, '200k'],
    [841_059, '841k'],
    [999_499, '999k'],
    [999_500, '1M'],
    [1_200_000, '1.2M'],
    [4_519_251, '4.5M'],
    [2.5e9, '2.5B'],
    [-12_300, '-12.3k'],
  ];
  for (const [n, text] of cases) assert.equal(compactCount(n), text, String(n));
  assert.equal(contextLabel(stats), 'Context: ~20.1k / 872k tokens');
  assert.equal(readContextFooter('[⏱ 11s, context: 42%] ? for help    MCP ✗'), 42);
  for (const row of ['[⏱ 11s, context: 101%] ? for help', 'context: 42% ? for help', '']) assert.equal(readContextFooter(row), undefined, row);
});

test('a local footer reading holds through a covered footer for a minute, then drops', () => {
  let held = holdContextFooter(undefined, 42, 0);
  held = holdContextFooter(held, undefined, 59_000);
  assert.equal(held.percent, 42, 'a menu covering the footer keeps the reading');
  held = holdContextFooter(held, undefined, 60_000);
  assert.equal(held.percent, undefined, 'a footer gone for a minute leaves no reading');
  assert.equal(holdContextFooter(held, undefined, 61_000).percent, undefined);
  assert.equal(holdContextFooter(held, 43, 62_000).percent, 43);
});

test('the context meter shows tokens, room before the long-context zone and before full or compaction, and tones past each', () => {
  const tokens = (used: number) => contextMeter({ context: { used, limit: 200_000 } }, 50);
  assert.deepEqual(tokens(84_200), {
    unit: 'tokens',
    percent: 42,
    text: '84.2k / 200k',
    brief: '84.2k',
    label: 'Context 84.2k of 200k tokens',
    detail: '84.2k of 200k tokens (42%)',
    room: '15.8k until the long-context zone',
    tone: 'calm',
    past: false,
  });
  assert.deepEqual([tokens(100_000)?.room, tokens(100_000)?.tone], ['Past the long-context zone · 100k until full', 'zone']);
  assert.deepEqual([tokens(188_000)?.room, tokens(188_000)?.tone], ['Past the long-context zone · 12k until full', 'full']);
  assert.deepEqual([tokens(250_000)?.percent, tokens(250_000)?.room], [100, 'Past the long-context zone · 0 until full']);
  const off = contextMeter({ context: { used: 150_000, limit: 200_000 } }, 0);
  assert.deepEqual([off?.tone, off?.past, off?.room], ['calm', false, '50k until full']);
  assert.equal(contextMeter({ context: { used: 180_000, limit: 200_000 } }, 0)?.tone, 'full');
  assert.deepEqual(contextMeter({ contextPercent: 42 }, 50), { unit: 'percent', percent: 42, text: '42%', brief: '42%', label: 'Context 42% used', detail: '42% used', room: '8% until the long-context zone', tone: 'calm', past: false });
  assert.deepEqual([contextMeter({ contextPercent: 80 }, 75)?.room, contextMeter({ contextPercent: 80 }, 75)?.tone], ['Past the long-context zone · 20% until full', 'zone']);
  for (const percent of [undefined, -1, 101, 4.5]) assert.equal(contextMeter({ contextPercent: percent }, 50), undefined);
  const local = (used: number) => contextMeter({ context: { used, limit: 250_000, compacts: true, window: 872_000 } }, 50);
  assert.deepEqual(local(170_000), {
    unit: 'tokens',
    percent: 68,
    text: '170k / 250k',
    brief: '170k',
    label: 'Context 170k of 250k tokens',
    detail: '170k of 250k tokens (68%)',
    room: 'Past the long-context zone · 80k until Droid compacts',
    window: 'Model window 872k',
    tone: 'zone',
    past: true,
  });
  assert.deepEqual([local(111_000)?.room, local(111_000)?.tone], ['14k until the long-context zone', 'calm']);
  assert.equal(contextMeter({ context: { used: 111_000, limit: 250_000, compacts: true } }, 0)?.room, '139k until Droid compacts', 'a local limit is where Droid compacts');
  assert.equal(contextMeter({ context: { used: 111_000, limit: 250_000, compacts: true } }, 0)?.window, undefined, 'no window line unless the model declares a different one');
  const checked = (contextPercent: number) => contextMeter({ context: { used: 111_000, limit: 250_000, compacts: true }, contextPercent }, 50);
  assert.equal(checked(47)?.text, '111k / 250k', 'a share within 3 points of Droid’s footer stands');
  assert.deepEqual(
    [checked(60)?.text, checked(60)?.percent, checked(60)?.label, checked(60)?.room, checked(60)?.tone],
    ['111k · 60%', 60, 'Context 111k tokens, 60% used', 'Past the long-context zone · 40% until full', 'zone'],
    'a share that disagrees with Droid’s own footer yields to it, keeping the tokens',
  );
  assert.deepEqual(
    contextMeter({ context: { used: 111_000 } }, 50),
    { unit: 'tokens', text: '111k', brief: '111k', label: 'Context 111k tokens', detail: '111k tokens', room: 'Droid doesn’t compact this session at a set size, and its model declares no window.', tone: 'calm', past: false },
    'a session with no limit shows its tokens alone, with no share, zone or full tone',
  );
});

test('cloud watches fence stale reads by session and publish overlay changes without page changes', async (t) => {
  // The watch hub's timers do not hold the process open, so the test must.
  const alive = setInterval(() => undefined, 1000);
  t.after(() => clearInterval(alive));
  const tracker = new ThreadLiveTracker();
  const sent: ThreadLivePushMsg[] = [];
  const removed: string[] = [];
  let sessionId = 'old';
  let retry: string | undefined;
  let seen = Promise.withResolvers<void>();
  const hub = new ThreadWatchHub({
    workerThreads: new WorkerThreadReader(),
    resolveWorker: () => ({ kind: 'cloud', floorId: 'f', busy: true, cloudSessionId: sessionId }),
    readCloud: async () => {
      const page = { sessionId, entries: [], hasMore: false };
      sessionId = 'current';
      return page;
    },
    cloudCoalesceMs: 1,
    live: async (id, entries) => (await tracker.compute(id, { ...busy, sessionId, retry, context: stats }, entries)).live,
    unwatch: (id) => removed.push(id),
    send: (_, msg) => {
      if (msg.t === 'thread.live') {
        sent.push(msg);
        seen.resolve();
      }
    },
  });
  t.after(() => hub.close());
  hub.watch('web', 'w', true);
  await seen.promise;
  const first = liveFrom(sent[0], 'w', 'current', undefined);
  assert.ok(first);
  assert.equal(contextLabel(first.context), 'Context: ~20.1k / 872k tokens');
  seen = Promise.withResolvers<void>();
  retry = 'Retry 2 · Rate limited';
  hub.notifyWorker('w');
  await seen.promise;
  assert.equal(sent.length, 2);
  assert.equal(liveFrom(sent[1], 'w', 'current', first)?.label, retry);
  assert.equal(liveFrom(sent[1], 'w', 'old', undefined), undefined);
  assert.equal(liveFrom(sent[0], 'w', 'current', first), undefined);
  hub.watch('phone', 'w', true);
  hub.unwatchClient('web');
  assert.deepEqual(removed, []);
  hub.unwatchClient('phone');
  assert.deepEqual(removed, ['w']);
});
