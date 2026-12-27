import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { type DroidQueued, droidBox, readDroidPending, readDroidQueue, showsAs } from '../src/shared/droid-queue.js';
import { accountFor } from '../src/server/worker-runtime/undelivered.js';
import { QUEUE_GRACE_MS, ThreadQueue } from '../src/shared/thread-queue.js';
const fixture = JSON.parse(readFileSync(new URL('../android/core/src/androidHostTest/resources/droid-queue-golden.json', import.meta.url), 'utf8')) as {
  cases: { name: string; rows: string[]; expected: DroidQueued[] | null; moreQueued?: number }[];
  matches: { row: DroidQueued; text: string; shows: boolean }[];
};
for (const example of fixture.cases) test(`reads Droid's queue as the Android app does: ${example.name}`, () => void assert.deepEqual(readDroidQueue(example.rows), example.expected ?? undefined));
test('counts what a narrow terminal breaks over two rows, during a turn and after a stop', () => {
  for (const example of fixture.cases) {
    if (example.moreQueued === undefined) continue;
    const pending = readDroidPending(example.rows, true);
    assert.deepEqual([pending?.items.length, pending?.moreQueued, pending?.reviewActive], [3, example.moreQueued, false], example.name);
    assert.equal(droidBox(example.rows)?.text, '', example.name);
  }
});
test('a stop can answer for every queued message at any width', () => {
  const texts = ['bravo queued, which says: also list the files in the docs folder afterwards', 'charlie queued\nwith a second line', 'delta queued', 'echo queued', 'foxtrot queued'];
  const given = texts.map((text, i) => ({ id: i + 1, group: 'queued' as const, typed: text, said: [{ text }] }));
  for (const example of fixture.cases) if (example.moreQueued !== undefined) assert.deepEqual(accountFor(example.rows, given), { queue: given, box: 'empty' }, example.name);
});
test('matches whole messages to the rows Droid shows for them, as the Android app does', () => {
  for (const match of fixture.matches) assert.equal(showsAs(match.row, match.text), match.shows, JSON.stringify(match));
});
test("the queue shows Droid's rows with the whole text sent from here", () => {
  const queue = new ThreadQueue();
  void (queue.sent('Line one of a multi-line queued message\nline two of it', false, 1, 1_000), queue.sent('not drawn yet', false, 1, 2_000));
  const droid = [
    { text: 'From the desktop', cut: false, more: 0 },
    { text: 'Line one of a multi-line queued message', cut: false, more: 1 },
  ];
  const shown = queue.shown(droid, 2_500);
  assert.deepEqual(
    shown.map((item) => item.text),
    ['From the desktop', 'Line one of a multi-line queued message\nline two of it', 'not drawn yet'],
  );
  void (assert.deepEqual(
    shown.map((item) => item.preview),
    [false, false, false],
  ),
  assert.equal(queue.shown([], 5_000).length, 2));
  void (assert.deepEqual(
    queue.shown([], 6_100).map((item) => item.text),
    ['Line one of a multi-line queued message\nline two of it'],
  ),
  assert.deepEqual(queue.shown([], 6_600), []));
  assert.deepEqual(queue.pending, []);
});
test('without the screen, everything sent shows', () => {
  const queue = new ThreadQueue();
  void (queue.sent('a', false, 1, 0),
  assert.deepEqual(
    queue.shown(undefined, 60_000).map((item) => item.text),
    ['a'],
  ),
  assert.equal(queue.pending.length, 1));
});
test('a cut row says it is a preview, and when it was seen does not survive a reload', () => {
  const shown = new ThreadQueue().shown(
    [
      { text: 'Long', cut: true, more: 0 },
      { text: 'Two', cut: false, more: 2 },
    ],
    0,
  );
  assert.deepEqual(
    shown.map((item) => [item.preview, item.more]),
    [
      [true, 0],
      [true, 2],
    ],
  );
  const queue = new ThreadQueue();
  void (queue.sync('session', []), queue.sent('kept', false, 0, 10), queue.shown([{ text: 'kept', cut: false, more: 0 }], 20));
  const saved = JSON.parse(JSON.stringify(queue));
  void (assert.deepEqual(saved.items, [{ id: 1, text: 'kept', hasImage: false, after: 0, at: 10 }]), assert.equal(new ThreadQueue(saved).pending[0].at, 10));
});
test('panel separates steering and queued, avoids cross-group theft, overflow double-counting, and unrelated key mutations', () => {
  const queue = new ThreadQueue();
  void (queue.sync('session', []), queue.sent('Steer on line one\nwith details on line two', false, 0, 1_000, 'steering'), queue.sent('Queue for after turn\nmore context', false, 0, 1_100, 'queued'));
  queue.sent('Second queued item', false, 0, 1_200, 'queued');
  const restored = new ThreadQueue(JSON.parse(JSON.stringify(queue)));
  const snap = {
    items: [
      { group: 'steering' as const, text: 'Steer on line one', cut: false, more: 1 },
      { group: 'steering' as const, text: 'Queue for after turn', cut: true, more: 0 },
      { group: 'queued' as const, text: 'Queue for after turn', cut: false, more: 1 },
      { group: 'queued' as const, text: 'From terminal only', cut: true, more: 0 },
    ],
    moreSteering: 0,
    moreQueued: 1,
    reviewActive: false,
  };
  const panel = restored.panel(snap, 2_000);
  void (assert.equal(panel.moreSteering, 0), assert.equal(panel.moreQueued, 1));
  assert.deepEqual(
    panel.steering.map((it) => [it.index, it.text, it.preview]),
    [
      [1, 'Steer on line one\nwith details on line two', false],
      [2, 'Queue for after turn', true],
    ],
  );
  assert.deepEqual(
    panel.queued.map((it) => [it.index, it.text, it.preview]),
    [
      [1, 'Queue for after turn\nmore context', false],
      [2, 'From terminal only', true],
    ],
  );
  void (restored.removeKey('queued:3:From terminal only'), restored.promoteKey('queued:3:From terminal only', 2_050), assert.equal(restored.pending.length, 3));
  const queuedKey = panel.queued[0].key;
  restored.promoteKey(queuedKey, 2_100);
  const afterPromote = restored.panel(undefined, 2_100);
  assert.deepEqual(
    afterPromote.steering.map((it) => it.text),
    ['Steer on line one\nwith details on line two', 'Queue for after turn\nmore context'],
  );
  void (assert.deepEqual(
    afterPromote.queued.map((it) => it.text),
    ['Second queued item'],
  ),
  restored.removeKey(panel.steering[0].key));
  const afterRemove = restored.panel(undefined, 2_200);
  void (assert.deepEqual(
    afterRemove.steering.map((it) => it.text),
    ['Queue for after turn\nmore context'],
  ),
  assert.deepEqual(
    afterRemove.queued.map((it) => it.text),
    ['Second queued item'],
  ));
});
test('ThreadQueue matches image-only receipts with spaces in drop paths without matching prose', () => {
  const q = new ThreadQueue();
  q.sent('', true, -1, 100, 'queued');
  const withSpaces = { items: [{ text: 'Image 1: /tmp/My Project/.droid-office/drops/w1/a.png', cut: false, group: 'queued' as const }], moreSteering: 0, moreQueued: 0 };
  const p1 = q.panel(withSpaces, 150);
  void (assert.equal(p1.queued.length, 1), assert.equal(p1.queued[0].hasImage, true), assert.equal(p1.queued[0].text, ''));
  const q2 = new ThreadQueue();
  q2.sent('', true, -1, 100, 'queued');
  const prose = { items: [{ text: 'Image 1: Compare the two screenshots', cut: false, group: 'queued' as const }], moreSteering: 0, moreQueued: 0 };
  const p2 = q2.panel(prose, 150);
  void (assert.equal(p2.queued.length, 2), assert.equal(p2.queued[0].text, 'Image 1: Compare the two screenshots'));
});

test('a message that is in the transcript has left the panel, whatever the terminal still shows', () => {
  const said = (seq: number, text: string) => ({ id: `e${seq}`, seq, role: 'user' as const, kind: 'text' as const, text });
  const steers = (...texts: string[]) => ({ items: texts.map((text) => ({ text, cut: false, more: 0, group: 'steering' as const })), moreSteering: 0, moreQueued: 0, reviewActive: false });
  const shown = (queue: ThreadQueue, droid: ReturnType<typeof steers>, now: number) => queue.panel(droid, now).steering.map((item) => item.text);
  const queue = new ThreadQueue();
  void (queue.sync('session', [said(1, 'Begin')], 0), queue.sent('go on', false, 1, 10, 'steering'), queue.sent('go on', false, 1, 20, 'steering'));
  assert.deepEqual(shown(queue, steers('go on', 'go on'), 30), ['go on', 'go on']);
  queue.sync('session', [said(1, 'Begin'), said(2, 'go on')], 40);
  assert.deepEqual(shown(queue, steers('go on', 'go on'), 50), ['go on'], 'only one of the two has arrived');
  queue.sync('session', [said(1, 'Begin'), said(2, 'go on'), said(3, 'go on'), said(4, 'from the phone')], 60);
  assert.deepEqual(shown(queue, steers('go on', 'from the phone', 'later'), 70), ['later'], 'also what another companion sent');
  assert.deepEqual(shown(queue, steers('go on'), 60 + QUEUE_GRACE_MS), ['go on'], 'the same words sent again later are a new message');
  const opened = new ThreadQueue();
  opened.sync('session', [said(1, 'go on')], 0);
  assert.deepEqual(shown(opened, steers('go on'), 10), ['go on'], 'an old message with the same words says nothing');
});
