import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATCH_UP_MS, DRAIN_MS, openTail, SENTENCE_MS, SentenceReader, tableAhead, TextReveal } from '../src/client/ui/thread-reveal.js';
import { maskFor, movedEdge, openEdge } from '../src/client/ui/thread-lines.js';
import { approach, hastyPace, ROOM_PX } from '../src/client/ui/thread-scroll.js';

const FRAME = 1000 / 60;
const reply =
  'I will read both files first.\n\n## Findings\n\n- The **clock** lives in `turn-row.ts`\n- See [the docs](https://example.com/a) for *more*\n\n| File | Lines |\n| --- | --- |\n| a.ts | 12 |\n| b.ts | 7 |\n\n```ts\nconst a = 1;\n```\n\nDone.';

test('a reply only ever grows, breaks between words and catches up in a fixed time', () => {
  const reveal = new TextReveal();
  let shown = '';
  let spent = 0;
  for (let end = 40; end < reply.length + 40; end += 40) {
    reveal.set(reply.slice(0, end), { complete: end >= reply.length });
    for (let ms = 0; ms < CATCH_UP_MS; ms += FRAME) {
      reveal.advance(FRAME);
      const next = reveal.text;
      assert.ok(next.startsWith(shown), 'words never leave');
      if (next.length < reply.length) assert.ok(!next || /\s$/.test(next) || /^\s/.test(reply.slice(next.length)), `cut inside a word: ${JSON.stringify(next.slice(-20))}`);
      shown = next;
      spent += FRAME;
    }
  }
  assert.equal(shown, reply);
  assert.ok(reveal.settled && spent < 5000);
});

test('what is left when a reply lands drains at once, and a correction never shows text the reply lost', () => {
  const reveal = new TextReveal();
  reveal.set(reply);
  reveal.advance(FRAME);
  reveal.set(reply, { complete: true, within: DRAIN_MS });
  for (let ms = 0; ms <= DRAIN_MS; ms += FRAME) reveal.advance(FRAME);
  assert.equal(reveal.text, reply);
  reveal.set('Shorter.', { complete: true });
  assert.equal(reveal.text, 'Shorter.');
});

test('a reply that lands in other Markdown than it was written with goes on from the same word', () => {
  const reveal = new TextReveal();
  const written = '| Case | Cost |\n|---|---|\n| Best | O(1) |\n\nUse **hash** and read\n\n```ts\nconst ages = 1;\n```';
  const saved = '| Case   | Cost   |\n|--------|--------|\n| Best   | O(1)   |\n\nUse `hash` and read\n\n```ts\nconst ages = 1;\nconst more = 2;\n```\n';
  reveal.set(written);
  reveal.skip();
  const last = 'const ages';
  assert.ok(reveal.text.includes(last));
  reveal.set(saved, { complete: true, within: DRAIN_MS });
  assert.ok(reveal.text.includes(last), 'nothing on screen leaves');
  assert.ok(!reveal.text.includes('const more'), 'and nothing new is there yet');
  for (let ms = 0; ms <= DRAIN_MS; ms += FRAME) reveal.advance(FRAME);
  assert.equal(reveal.text, saved);
});

test('a reply cut off anywhere never shows the punctuation of something unfinished', () => {
  for (let end = 1; end <= reply.length; end++) {
    const open = openTail(reply.slice(0, end));
    const prose = open
      .split(/```/)
      .filter((_, i) => i % 2 === 0)
      .join('');
    const line = prose.split('\n').at(-1) ?? '';
    assert.equal((line.match(/`/g) ?? []).length % 2, 0, `loose backtick at ${end}: ${line}`);
    assert.equal((line.match(/\*\*/g) ?? []).length % 2, 0, `loose emphasis at ${end}: ${line}`);
    assert.ok(!/``|\*\*\*\*|\[[^\]]*$|\]\([^)]*$/.test(line), `half a link or an empty span at ${end}: ${line}`);
    assert.ok(!/^\s*(?:[-*+]|#+|>)\s*$/.test(line), `a marker with nothing after it at ${end}`);
    if (/^\s*\|/.test(line)) assert.match(open, /\n\| --- \| -/, `half a table at ${end}`);
  }
  assert.equal(openTail(reply), reply);
  assert.equal(openTail('```sh\nls **/*.ts'), '```sh\nls **/*.ts', 'code is shown as it is');
  assert.equal(openTail('Run `'), 'Run ');
  const table = '| Check | Result |\n|---|---|\n| a | b |';
  assert.equal(openTail(`${table}\n| \`ls \\| wc\` |`), table, 'a pipe inside a cell does not finish its row');
});

test('the live line reads the sentence a thought has reached', () => {
  const latestSentence = (text: string) => new SentenceReader().read('a', text, 0).sentence;
  assert.equal(latestSentence('**Plan**\n\nRead both files. Then compare'), 'Read both files.');
  assert.equal(latestSentence('Read both files. Then compare the two clocks line by li'), 'Then compare the two clocks line by');
  assert.equal(latestSentence(''), '');
  assert.equal(latestSentence("I'm "), '');
  assert.equal(latestSentence('Read both.'), 'Read both.');
});
test('a sentence of a thought stays long enough to read, and then the newest takes over', () => {
  const reader = new SentenceReader();
  const text = 'Read both files. Then compare the two clocks line by line. Last, run the tests again.';
  const at = (now: number, length: number, thought = 'a') => reader.read(thought, text.slice(0, length), now);
  assert.deepEqual(at(0, 17), { sentence: 'Read both files.' });
  assert.deepEqual(at(500, 50), { sentence: 'Read both files.', dueMs: SENTENCE_MS - 500 });
  assert.deepEqual(at(SENTENCE_MS, 45), { sentence: 'Then compare the two clocks' });
  assert.deepEqual(at(SENTENCE_MS + 100, text.length), { sentence: 'Then compare the two clocks line by line.', dueMs: SENTENCE_MS - 100 });
  assert.deepEqual(at(SENTENCE_MS + 200, 17, 'b'), { sentence: 'Read both files.' }, 'another thought starts at once');
});

test('following closes in on an end that keeps moving without passing it or turning back', () => {
  let state = { x: 0, v: 0 };
  let end = 300;
  let fastest = 0;
  for (let i = 0; i < 180; i++) {
    if (i % 12 === 0 && i < 90) end += 60;
    const next = approach(state.x, state.v, end, FRAME / 1000);
    assert.ok(next.x >= state.x && next.x <= end);
    fastest = Math.max(fastest, next.x - state.x);
    state = next;
  }
  assert.deepEqual(state, { x: end, v: 0 });
  assert.ok(fastest < 60, `moved ${fastest} px in one frame`);
  const once = approach(0, 0, 500, 0.1);
  let split = { x: 0, v: 0 };
  for (let i = 0; i < 10; i++) split = approach(split.x, split.v, 500, 0.01);
  assert.ok(Math.abs(once.x - split.x) < 0.01, 'a dropped frame ends up in the same place');
});

test('the edge new rows appear at never runs through a line of text, whatever stands beside it', () => {
  const lines = [
    { top: 0, bottom: 20 },
    { top: 24, bottom: 44 },
    // A table row whose cells wrap differently is one thing.
    { top: 60, bottom: 78 },
    { top: 70, bottom: 88 },
    { top: 84, bottom: 100 },
  ];
  assert.deepEqual(
    [22, 24, 30, 43, 44, 50, 61, 87, 99, 100, 130].map((limit) => openEdge(limit, lines)),
    [22, 24, 24, 24, 44, 50, 60, 60, 60, 100, 130],
  );
});

test('a row shows up to the first strip that still fades in and nothing below the edge', () => {
  assert.equal(maskFor(100, [], 140), 'linear-gradient(#000 40px, transparent 40px)');
  assert.equal(maskFor(100, [{ from: 120, to: 142.4, alpha: 0.5 }], 142.4), 'linear-gradient(#000 20px, rgb(0 0 0 / 0.500) 20px 42.4px, transparent 42.4px)');
  assert.equal(maskFor(200, [{ from: 120, to: 140, alpha: 0.25 }], 140), 'linear-gradient(#000 -80px, rgb(0 0 0 / 0.250) -80px -60px, transparent -60px)');
});

test('a line that comes right under the last one is not taken for one already shown', () => {
  const lines = [
    { top: 0, bottom: 20 },
    { top: 22, bottom: 43 },
    { top: 24, bottom: 42 },
  ];
  assert.equal(movedEdge(29, lines), 22, 'the space under the first line held no text');
  assert.equal(movedEdge(38, lines), 43, 'a line that moved down a little stays');
  assert.equal(movedEdge(21, lines), 21);
});

test('a table is laid out for every row that is already known, and only for its own', () => {
  const start = 'Two ways:\n\n| Way | Cost |\n| --- | --- |\n';
  const whole = `${start}| Chaining | Low |\n| Open addressing | A longer cell |\n\nBoth work.\n\n| Other |\n| --- |\n| x |`;
  assert.deepEqual(tableAhead(openTail(`${start}| Chaining | Low |\n`), whole), { src: `${start}| Chaining | Low |\n| Open addressing | A longer cell |`, ahead: 1 });
  assert.equal(tableAhead(openTail(`${start}| Chaining | Low |\n| Open addressing | A longer cell |\n`), whole).ahead, 0);
  assert.deepEqual(tableAhead('Two ways:', whole), { src: 'Two ways:', ahead: 0 });
});

test('a table shows once its columns can be sized: when it ends, or when enough of its rows are known', () => {
  const head = 'Two ways:\n\n| Way | Cost |\n| --- | --- |\n';
  const row = (n: number) => `| Way ${n} | Cost ${n} |\n`;
  const known = (count: number) => head + Array.from({ length: count }, (_, n) => row(n)).join('');
  assert.equal(tableAhead(openTail(known(1)), known(3)).src.trimEnd(), 'Two ways:', 'three rows can still be followed by a wider one');
  assert.equal(tableAhead(openTail(known(1)), known(4)).ahead, 3);
  assert.equal(tableAhead(openTail(known(1)), known(2), true).ahead, 1, 'no more will come');
  assert.equal(tableAhead(openTail(known(1)), `${known(2)}\nBoth work.`).ahead, 1);
});

test('the last words of a reply get their place within 100 ms, and never faster than the eye can follow', () => {
  for (const gap of [24, 48, 120, 600]) {
    const pace = hastyPace(gap);
    let state = { x: 0, v: 0 };
    let fastest = 0;
    let ms = 0;
    for (; gap - state.x > ROOM_PX; ms += FRAME) {
      const next = approach(state.x, state.v, gap, FRAME / 1000, pace);
      void ((fastest = Math.max(fastest, next.x - state.x)), (state = next));
    }
    if (gap <= 48) assert.ok(ms <= 75, `${gap} px took ${ms} ms`);
    assert.ok(gap === 600 || fastest <= 27, `${gap} px moved ${fastest} px in a frame`);
  }
});
