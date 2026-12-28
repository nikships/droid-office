import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { WorkerDelivery } from '../src/server/worker-runtime/delivery.js';
import { HOOK_VERSION } from '../src/server/worker-runtime/hook-transport.js';
import { ReturnedMessages } from '../src/server/server-runtime/returned-messages.js';
import type { ReturnedMessage } from '../src/shared/protocol.js';
import { advance, DroidTerminal, settled, workingWorker } from './helpers/droid-terminal.js';

function stopRig(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 10_000 });
  const worker = workingWorker();
  const droid = new DroidTerminal(t, worker);
  const directions: string[] = [];
  const delivery = new WorkerDelivery({
    direction: (_, text) => directions.push(text),
    get: (id) => (id === 'worker' ? worker : undefined),
    closing: () => false,
    changing: () => false,
    persist() {},
    update() {},
    notePrompt() {},
    resume: () => undefined,
    drops: { adopt: (_id, ids) => ids.map((id) => `/office/.droid-office/drops/worker/ab12cd34-${id}.png`) },
  });
  return {
    worker,
    droid,
    directions,
    delivery,
    send(text: string, queue = false, images?: string[], hint?: string) {
      assert.equal(delivery.prompt('worker', text, images, queue, { hint }), undefined);
      advance(t, 200);
    },
    stop: () => delivery.stopTurn('worker'),
    waiting: () => worker.returned.map(({ text, files }) => (files ? { text, files } : text)),
    keys: (key: string) => droid.writes.filter((data) => data === key).length,
  };
}

test('Stop returns every message, also those Droid only counts, and leaves its box and queue empty', async (t) => {
  const r = stopRig(t);
  r.send('Stop after two');
  for (const text of ['one', 'two\nand a half', 'two\nand a half', 'three', 'four']) r.send(text, true);
  const { kept, returned } = await settled(t, r.stop());
  assert.deepEqual([kept, returned.map((item) => item.text)], [0, ['Stop after two', 'one', 'two\nand a half', 'two\nand a half', 'three', 'four']]);
  assert.deepEqual(r.waiting(), ['Stop after two', 'one', 'two\nand a half', 'two\nand a half', 'three', 'four']);
  assert.deepEqual([r.droid.box, r.droid.waiting, r.keys('\x1b')], ['', [], 1]);
});

test('a queue the office cannot fully account for stays with Droid', async (t) => {
  const r = stopRig(t);
  r.send('Steer it');
  for (const text of ['one', 'two', 'three', 'four']) r.send(text, true);
  // Someone removed a hidden row in the terminal, so the count no longer adds up.
  r.droid.waiting = r.droid.waiting.filter((item) => item.text !== 'four');
  r.droid.waiting.push({ text: 'typed in the terminal', group: 'queued' }, { text: 'and another', group: 'queued' });
  r.droid.type('');
  const { kept } = await settled(t, r.stop());
  assert.deepEqual([kept, r.droid.waiting.length, r.keys('\x18')], [5, 5, 0]);
  assert.deepEqual([r.waiting(), r.droid.box], [['Steer it'], '']);
});

test('messages stay with Droid, and out of the draft, when it does not let go of its queue', async (t) => {
  const r = stopRig(t);
  r.send('one', true);
  r.droid.deaf.add('\x18');
  const { kept } = await settled(t, r.stop());
  assert.deepEqual([kept, r.waiting(), r.droid.waiting.length], [1, [], 1]);
});

test('Stop pressed twice at once is one stop, and returns each message once', async (t) => {
  const r = stopRig(t);
  void (r.send('focus'), r.send('deploy', true));
  const [first, second] = await settled(t, Promise.all([r.stop(), r.stop()]));
  assert.equal(first, second);
  assert.deepEqual([r.waiting(), r.keys('\x1b'), r.keys('\x18')], [['focus', 'deploy'], 1, 1]);
});

test('a long steer that wraps or scrolls in the box is cleared whole', async (t) => {
  const r = stopRig(t);
  const long = Array.from({ length: 40 }, (_, i) => `line ${i + 1} of the steer`).join('\n');
  void (r.send('Inspect first\n\nthen report'), r.send(`naïve café ☕ 日本語 ${'words that wrap '.repeat(12)}`), r.send(long));
  await settled(t, r.stop());
  assert.equal(r.droid.box, '');
  assert.deepEqual(r.waiting(), ['Inspect first\n\nthen report', `naïve café ☕ 日本語 ${'words that wrap '.repeat(12)}`.trim(), long]);
});

test('a draft in the terminal is never taken for a returned message', async (t) => {
  const r = stopRig(t);
  r.send('please run the release');
  r.delivery.submitted(r.worker, r.droid.takeSteers()[0]);
  void ((r.droid.busy = false), (r.worker.info.status = 'done'), r.droid.type('release'));
  assert.equal(r.delivery.prompt('worker', 'next'), undefined);
  advance(t, 200);
  assert.deepEqual([r.droid.submitted.at(-1), r.waiting()], ['releasenext', []]);
  assert.equal(
    r.droid.writes.some((data) => data.includes('\x15')),
    false,
  );
});

test('Stop leaves a terminal draft alone and says a steer joined to it was not returned', async (t) => {
  const r = stopRig(t);
  r.send('focus');
  r.droid.waiting[0].text = 'my own draftfocus';
  const { kept } = await settled(t, r.stop());
  assert.deepEqual([r.droid.box, r.waiting(), kept], ['my own draftfocus', [], 1]);
});

test('what goes back is what was written: no floor note, and pictures by name', async (t) => {
  const r = stopRig(t);
  void (r.send('Look at this', false, ['dot', 'bar']), r.send('Then deploy', true, undefined, 'The owner sent this from the api floor (/Users/me/api).'));
  assert.match(r.droid.waiting[0].text, /Image 1: \/office/);
  assert.match(r.droid.waiting[1].text, /api floor/);
  await settled(t, r.stop());
  assert.deepEqual(r.waiting(), [{ text: 'Look at this', files: ['ab12cd34-dot.png', 'ab12cd34-bar.png'] }, 'Then deploy']);
});

test('a steer the turn took is not returned, and the ones behind it are', async (t) => {
  const r = stopRig(t);
  void (r.send('first'), r.send('second'));
  for (const prompt of r.droid.takeSteers()) r.delivery.submitted(r.worker, prompt);
  void (r.send('third'), r.send('last', true), await settled(t, r.stop()));
  assert.deepEqual(r.waiting(), ['third', 'last']);
});

test('one submission can carry several messages, each counted once', (t) => {
  const r = stopRig(t);
  void (r.send('ok'), r.send('look\n\nok'), r.send('ok'));
  r.delivery.submitted(r.worker, 'ok\n\nlook\n\nok');
  assert.deepEqual(
    r.worker.given.map((message) => message.typed),
    ['ok'],
  );
});

test('a waiting message Droid dropped without submitting it is returned', async (t) => {
  const r = stopRig(t);
  r.worker.hookVersion = HOOK_VERSION;
  r.send('do not lose me');
  const stop = r.stop();
  r.droid.box = '';
  await settled(t, stop);
  assert.deepEqual(r.waiting(), ['do not lose me']);
});

test('messages sent at once are typed one at a time', (t) => {
  const r = stopRig(t);
  for (const [text, queue] of [
    ['Steer A', false],
    ['Steer B', false],
    ['Queued C', true],
  ] as const)
    r.delivery.prompt('worker', text, undefined, queue);
  advance(t, 1000);
  assert.deepEqual(
    r.droid.waiting.map((item) => item.text),
    ['Steer A', 'Steer B', 'Queued C'],
  );
});

test('Stop takes back what was not typed yet, and a prompt sent during it waits for a clean box', async (t) => {
  const r = stopRig(t);
  void (r.delivery.prompt('worker', 'being typed'), r.delivery.prompt('worker', 'not typed yet'));
  const stop = r.stop();
  r.delivery.prompt('worker', 'after the stop');
  await settled(t, stop);
  advance(t, 400);
  assert.deepEqual([r.waiting(), r.droid.submitted, r.droid.box], [['being typed', 'not typed yet'], ['after the stop'], '']);
});

test('an urgent prompt carries the waiting messages with it instead of returning them', async (t) => {
  const r = stopRig(t);
  r.send('focus');
  r.delivery.prompt('worker', 'deploy', undefined, true, { direction: true });
  advance(t, 200);
  assert.deepEqual(r.directions, []);
  assert.deepEqual(await settled(t, r.delivery.urgentPrompt('worker', 'now', undefined, true)), { interrupted: true });
  advance(t, 400);
  assert.deepEqual(r.directions, ['deploy', 'now']);
  assert.deepEqual([r.droid.submitted, r.waiting()], [['focus\n\ndeploy\n\nnow'], []]);
});

test('a steer left in the box by Escape in the terminal is returned, not joined to the next prompt', (t) => {
  const r = stopRig(t);
  r.send('Stop after two\nthen wait');
  r.worker.pty!.write('\x1b');
  assert.equal(r.droid.box, 'Stop after two\nthen wait');
  r.send('Say plum');
  assert.deepEqual([r.droid.submitted, r.waiting()], [['Say plum'], ['Stop after two\nthen wait']]);
});

test('notes the office itself sent are cleared but never returned', async (t) => {
  const r = stopRig(t);
  void (r.delivery.prompt('worker', 'Memory is low', undefined, false, { internal: true }), advance(t, 200));
  await settled(t, r.stop());
  assert.deepEqual([r.droid.box, r.waiting()], ['', []]);
});

function returnsRig() {
  const watching: string[] = [];
  let messages: ReturnedMessage[] = [];
  const sent: string[] = [];
  const returned = new ReturnedMessages({
    watchers: () => watching,
    mayMessage: (id) => id !== 'viewer',
    messages: () => messages,
    forget: (_id, ids) => void (messages = messages.filter((message) => !ids.includes(message.id))),
    send: (id, msg) => sent.push(`${id}: ${msg.messages.map((message) => message.id).join()}`),
  });
  return {
    returned,
    sent,
    arrive: (...ids: string[]) => void (messages.push(...ids.map((id) => ({ id, text: id }))), returned.arrived('w')),
    open: (id: string) => void (watching.includes(id) || watching.push(id), returned.watching(id, 'w')),
    leave: (id: string) => void (watching.splice(watching.indexOf(id), 1), returned.left(id, 'w')),
  };
}

test('returned messages go to who pressed Stop, once', () => {
  const r = returnsRig();
  void (r.open('phone'), r.open('laptop'), r.returned.stopping('laptop', 'w'), r.returned.stopping('phone', 'w'), r.arrive('a', 'b'), r.returned.settled('w'));
  void (r.open('phone'), r.returned.taken('laptop', 'w', ['a', 'b']), r.open('phone'));
  assert.deepEqual(r.sent, ['laptop: a,b']);
});

test('returned messages wait for whoever may message the worker and opens it next', () => {
  const r = returnsRig();
  void (r.returned.stopping('laptop', 'w'), r.arrive('a'), assert.equal(r.returned.offered('w'), false), r.returned.settled('w'));
  void (r.open('viewer'), assert.deepEqual(r.sent, []), r.open('phone'), r.open('laptop'), assert.deepEqual(r.sent, ['phone: a']));
  void (r.leave('phone'), assert.deepEqual(r.sent, ['phone: a', 'laptop: a']), r.returned.taken('viewer', 'w', ['a']), r.open('laptop'));
  assert.deepEqual(r.sent, ['phone: a', 'laptop: a', 'laptop: a'], 'offered again until it says it has them');
  void (r.returned.taken('laptop', 'w', ['a']), r.leave('laptop'), r.open('phone'), assert.equal(r.sent.length, 3));
});

test('a prompt to a resting worker shows at once, until Droid starts on it or does not', (t) => {
  const r = stopRig(t);
  const shown = () => r.worker.opening?.text;
  r.send('a steer');
  assert.equal(shown(), undefined);
  r.worker.info.status = 'done';
  for (const text of ['/compact', '!ls']) void (r.send(text), assert.equal(shown(), undefined, text));
  r.send('next task', false, ['picture']);
  assert.equal(shown(), undefined, 'its picture is not on record yet');
  r.send('next task', false, undefined, 'a note for Droid');
  assert.equal(shown(), 'next task');
  advance(t, 6000);
  assert.equal(shown(), undefined);
  r.send('another task');
  r.worker.info.status = 'working';
  advance(t, 6000);
  assert.equal(shown(), 'another task');
});
