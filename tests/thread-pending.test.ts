import assert from 'node:assert/strict';
import test from 'node:test';
import { marked } from 'marked';
import { ServerTerminal } from '../src/server/screen.js';
import { screenBlocks } from '../src/server/thread-screen/blocks.js';
import { boldText, isCode } from '../src/server/thread-screen/markdown.js';
import { grownText, PendingReader, type PendingInputs } from '../src/server/thread-screen/pending.js';
import { QuotedWords } from '../src/server/thread-screen/quoted.js';
import { TerminalRows } from '../src/server/thread-screen/rows.js';
import { readLiveScreen } from '../src/shared/thread-live.js';
import type { ThreadEntry } from '../src/shared/worker-thread.js';
import { loadCapture, playTerminal, playTurn, savedWriting, screenOf } from './helpers/thread-capture.js';

const finishedLines = (text: string) => text.slice(0, text.lastIndexOf('\n') + 1);
/** Bold and inline code look the same in a terminal, heading levels and tabs don't show, and a link shows its address. */
const rendered = (markdown: string, exact = false) => {
  const html = marked.parse(markdown.replace(/(?<!!)\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1 ($2)'), { async: false, gfm: true, breaks: true });
  const seen = html
    .replace(/<(\/?)h[1-6]/g, '<$1h')
    .replace(/<\/?a[^>]*>/g, '')
    .replace(/\t/g, '        ');
  return exact ? seen : seen.replace(/<\/?(?:strong|code)>/g, '');
};

for (const name of ['shapes', 'code', 'resize', 'commentary', 'todos'])
  test(`the terminal reads back as the Markdown it was painted from: ${name}`, () => {
    const capture = loadCapture(name);
    const reader = new TerminalRows();
    let blocks: ReturnType<typeof screenBlocks> = [];
    const term = playTerminal(capture, (term) => {
      const document = reader.read(term, readLiveScreen(screenOf(term)).transcript.length);
      if (document) blocks = screenBlocks(document.rows, term.core.getCols(), 0, () => false);
    });
    term.dispose();
    const saved = savedWriting(capture);
    assert.deepEqual(
      blocks.map(({ kind }) => kind),
      saved.map(({ kind }) => kind),
    );
    blocks.forEach((block, i) => {
      if (block.kind === 'text') assert.equal(rendered(block.text), rendered(saved[i].text));
      else assert.equal(rendered(block.text).replace(/\s+/g, ' '), rendered(saved[i].text).replace(/\s+/g, ' '));
    });
  });

for (const name of ['shapes', 'code', 'resize', 'commentary', 'todos'])
  test(`what a turn writes only grows, and is always either pending or saved: ${name}`, async () => {
    const capture = loadCapture(name);
    const frames = await playTurn(capture);
    const shown = new Map<string, { kind: string; text: string; since: number; until?: number }>();
    const landed = new Map<string, string>();
    for (const { at, page, live } of frames) {
      const pending = new Map((live.pending ?? []).map((block) => [block.id, block]));
      for (const [id, before] of shown) {
        if (landed.has(id)) {
          assert.equal(live.landed?.[id], landed.get(id), `${at}: a landed block names its entry for the rest of the turn`);
          continue;
        }
        const now = pending.get(id);
        const entry = live.landed?.[id];
        assert.ok(!now !== !entry, `${at}: ${id} is in exactly one place`);
        if (entry) {
          const saved = page.entries.find((e) => e.id === entry);
          assert.ok(saved, `${at}: the entry is in the same message`);
          if (before.kind === 'thinking' && before.until !== undefined) assert.equal(saved.tookMs, before.until - before.since, `${at}: a thought keeps the time it showed`);
          landed.set(id, entry);
          continue;
        }
        assert.ok(now!.text.startsWith(finishedLines(before.text)), `${at}: finished lines are never rewritten`);
        assert.ok(before.until === undefined || now!.until !== undefined, `${at}: a finished block stays finished`);
      }
      for (const [id, block] of pending) shown.set(id, block);
    }
    assert.ok(shown.size > 0);
    assert.equal(landed.size, shown.size, 'every block reached the transcript');
    const settled = frames.at(-1)!.live;
    void (assert.equal(settled.phase, undefined), assert.equal(settled.pending, undefined));
  });

/** Read one by one at the moment they are saved. `**bold**` in a prompt's own words is the one that reads as code. */
const MISREAD: Record<string, number> = { shapes: 1 };
for (const name of ['shapes', 'code', 'resize', 'commentary', 'todos'])
  test(`a reply has the structure it is saved with, emphasis included: ${name}`, async () => {
    const last = new Map<string, string>();
    let replies = 0;
    let misread = 0;
    for (const { at, page, live } of await playTurn(loadCapture(name))) {
      for (const [id, entry] of Object.entries(live.landed ?? {})) {
        const written = last.get(id);
        last.delete(id);
        const saved = page.entries.find((e) => e.id === entry);
        if (!written || saved?.kind !== 'text') continue;
        replies++;
        // Its last words can arrive with the save. Everything before them stands as it will stay.
        const lines = rendered(finishedLines(written) || written, true)
          .trimEnd()
          .split('\n');
        const kept = rendered(saved.text!, true).split('\n');
        lines.forEach((line, i) => {
          if (line === kept[i] || /^(?:<\/(?:table|tbody|ul|ol|li)>)+$/.test(line)) return;
          misread++;
          assert.equal(line.replace(/<\/?(?:strong|code)>/g, ''), kept[i]?.replace(/<\/?(?:strong|code)>/g, ''), `${at}: line ${i}`);
        });
      }
      for (const block of live.pending ?? []) last.set(block.id, block.text);
    }
    assert.ok(replies > 0);
    assert.equal(misread, MISREAD[name] ?? 0);
  });

test('a wider terminal does not stop the reply from growing', async () => {
  const capture = loadCapture('resize');
  const wider = Math.max(...capture.steps.filter((step) => step.cols).map((step) => step.at));
  const lengths = new Set((await playTurn(capture)).filter(({ at }) => at > wider).map(({ live }) => live.pending?.find((block) => block.kind === 'text')?.text.length));
  assert.ok(lengths.size > 20, `${lengths.size} steps`);
});

test('words the conversation has quoted, and what follows code in a list, are code', () => {
  const words = new QuotedWords();
  words.take([entry('t', 1, { kind: 'tool', input: '{ "command": "npm test" }' })]);
  assert.equal(words.has('Stopped'), false);
  words.take([entry('t', 1, { kind: 'tool', input: '{ "command": "npm test" }', output: "labels: 'Stopped', Worked\n  Turn failed\n" })]);
  assert.deepEqual(['Stopped', 'Turn failed', 'Worked'].map(words.has), [true, true, false]);
  void (assert.equal(isCode('Stopped'), false), assert.equal(isCode('Stopped', '', words.has), true));
  void (assert.equal(isCode('Running', 'the verbs `Reading`, '), true), assert.equal(isCode('Running', '**Reading**, '), false));
});
test('inline code and bold are told apart by their words', () => {
  for (const code of ['4ab2a94', '"alice"', 'hash % capacity', 'greet(name)', 'line: true', "working: 'thinking'", 'package.json', 'npm test', 'map']) assert.equal(isCode(code), true, code);
  for (const bold of ['Key point:', 'Two sum', 'Working', 'Turn 1', 'O(1)', 'O(n log n)']) assert.equal(isCode(bold), false, bold);
  for (const code of ['GET /health', '57350572', '[data-theme]', 'ethos://session', ':8444', 'aws sts get-caller-identity']) assert.equal(isCode(code), true, code);
  for (const [before, term] of [
    ['This is a ', 'collision'],
    ['A ', 'bucket'],
    ['which is called ', 'Chaining'],
  ])
    assert.equal(isCode(term, before), false, term);
  for (const [before, name] of [
    ['the field ', 'collision'],
    ['takes an optional ', 'Date'],
    ['shows ', 'HEAD'],
    ['the ', 'turn:'],
    ['track a ', 'ready'],
  ])
    assert.equal(isCode(name, before), true, name);
});

test('code named in brackets inside a bold phrase stays code', () => {
  assert.equal(boldText('Priority (shared/thread-live.ts, readPhase):'), 'Priority (`shared/thread-live.ts`, `readPhase`):');
  for (const words of ['Chaining (the usual way)', 'Runtime (Node.js)', 'Checks (CI/CD, e.g. lint)', 'Cost (O(1))']) assert.equal(boldText(words), words);
});

test('a reply is on screen while it is written, not only once it is saved', async () => {
  const capture = loadCapture('code');
  const [reply] = savedWriting(capture);
  const lengths = new Set((await playTurn(capture)).map(({ live }) => live.pending?.[0]?.text.length ?? 0));
  // Droid repaints about four times a second, and folds the middle of this reply for more than two of them.
  assert.ok(lengths.size > 30, `${lengths.size} steps`);
  assert.ok(Math.max(...lengths) > reply.text.length * 0.9);
});

test('a stopped reply, which Droid never saves, stays until the next prompt', async () => {
  const frames = await playTurn(loadCapture('stop'));
  const at = frames.findIndex(({ page }) => page.presentation?.rows.some((row) => row.kind === 'turn' && row.outcome === 'cancelled'));
  const next = frames.findIndex(({ page }) => page.presentation!.rows.filter((row) => row.kind === 'turn').length > 1);
  assert.ok(at > 0 && next > at);
  for (const { live } of frames.slice(at, next)) void (assert.equal(live.pending?.length, 1), assert.ok(live.pending![0].until));
  void (assert.equal(frames[at].live.phase, undefined), assert.ok(!frames[next].live.pending?.length));
});

const ACCENT = '\x1b[48;2;10;20;30m';
const FILL = '\x1b[48;2;40;40;40m';
const prompt = (text: string) => `${ACCENT} ${FILL} ${text.padEnd(77)}\x1b[0m\r\n\r\n`;
const thought = (text: string) => `   \x1b[3mThinking:\x1b[0m\r\n   \x1b[3m${text}\x1b[0m\r\n\r\n`;
const entry = (id: string, seq: number, extra: Partial<ThreadEntry>): ThreadEntry => ({ id, seq, role: 'assistant', kind: 'text', ...extra });
function terminal() {
  const term = new ServerTerminal({ cols: 80, rows: 30 });
  const reader = new PendingReader();
  let now = 1000;
  const read = (inputs: Partial<PendingInputs>) => reader.read({ term, rows: term.core.getCursor().row, entries: [], busy: true, now: (now += 100), ...inputs });
  return { term, read };
}

test('a thought keeps its id from its first word, however it grows', (t) => {
  const { term, read } = terminal();
  t.after(() => term.dispose());
  void (term.write(prompt('Which file?')), read({ working: 'thinking' }), term.write('\x1b7'));
  const ids = new Set<string>();
  for (const text of ['I', 'I should', 'I should look at the notes first, then at the plan']) {
    term.write(`\x1b8\x1b[J${thought(text)}`);
    const { pending } = read({ working: 'thinking' });
    void (assert.equal(pending[0].text, text), assert.equal(pending[0].until, undefined), ids.add(pending[0].id));
  }
  assert.equal(ids.size, 1);
  assert.ok(read({ working: 'executing_tool' }).pending[0].until, 'finished, and waiting to be saved');
});

test('an earlier turn is never pending, even when it said the same words', (t) => {
  const { term, read } = terminal();
  t.after(() => term.dispose());
  const old = [entry('p1', 1, { role: 'user', text: 'Reply with OK' }), entry('old', 2, { text: 'OK' })];
  const next = entry('p2', 3, { role: 'user', text: 'Again, and mention ⛬ and Thinking:' });
  term.write(`${prompt('Reply with OK')}⛬  OK\r\n\r\n`);
  assert.deepEqual(read({ entries: [...old, next], turn: { id: 'p2', from: 3, over: false }, working: 'thinking' }).pending, [], 'the new prompt is recorded before it is painted');
  term.write(prompt(next.text!));
  assert.deepEqual(read({ entries: [...old, next], turn: { id: 'p2', from: 3, over: false }, working: 'thinking' }).pending, []);
  term.write('⛬  OK\r\n\r\n');
  const [again] = read({ entries: [...old, next], turn: { id: 'p2', from: 3, over: false }, working: 'streaming_assistant_message' }).pending;
  assert.equal(again.text, 'OK');
  const saved = read({ entries: [...old, next, entry('new', 4, { text: 'OK' })], turn: { id: 'p2', from: 3, over: false }, working: 'streaming_assistant_message' });
  void (assert.deepEqual(saved.pending, []), assert.deepEqual(saved.landed, { [again.id]: 'new' }));
});

test('a reply that starts like an earlier one is shown from its first words', (t) => {
  const { term, read } = terminal();
  t.after(() => term.dispose());
  const old = [entry('p1', 1, { role: 'user', text: 'Look at the project' }), entry('old', 2, { text: 'I will inspect the original project.' })];
  const inputs = { entries: [...old, entry('p2', 3, { role: 'user', text: 'Now the new one' })], turn: { id: 'p2', from: 3, over: false }, working: 'streaming_assistant_message' as const };
  term.write(`${prompt('Look at the project')}⛬  I will inspect the original project.\r\n\r\n${prompt('Now the new one')}\x1b7⛬  I will inspect\r\n\r\n`);
  const [first] = read(inputs).pending;
  assert.equal(first.text, 'I will inspect');
  term.write('\x1b8\x1b[J⛬  I will inspect the original project.\r\n\r\n');
  assert.equal(read(inputs).pending[0]?.text, 'I will inspect the original project.', 'for a moment the very same words');
  term.write('\x1b8\x1b[J⛬  I will inspect the original project. And the new one.\r\n\r\n');
  const [grown] = read(inputs).pending;
  assert.deepEqual([grown.id, grown.text], [first.id, 'I will inspect the original project. And the new one.']);
});

test('a reader that comes in while the words match an earlier reply still follows them', (t) => {
  const { term, read } = terminal();
  t.after(() => term.dispose());
  const old = [entry('p1', 1, { role: 'user', text: 'Look at the project' }), entry('old', 2, { text: 'I will inspect it' })];
  const inputs = { entries: [...old, entry('p2', 3, { role: 'user', text: 'Now the new one' })], turn: { id: 'p2', from: 3, over: false } };
  term.write(`${prompt('Now the new one')}\x1b7⛬  I will inspect it\r\n\r\n`);
  read({ ...inputs, working: 'thinking' });
  term.write('\x1b8\x1b[J⛬  I will inspect it once more\r\n\r\n');
  assert.equal(read({ ...inputs, working: 'streaming_assistant_message' }).pending[0]?.text, 'I will inspect it once more');
});

test('a reply after a steer is not taken for one the turn saved before it', (t) => {
  const { term, read } = terminal();
  t.after(() => term.dispose());
  const entries = [entry('p', 1, { role: 'user', text: 'Look at the project' }), entry('a', 2, { text: 'I will inspect the original project.' }), entry('s', 3, { role: 'user', text: 'The new one please' })];
  const turn = { id: 'p', from: 1, over: false };
  term.write(`${prompt('Look at the project')}⛬  I will inspect the original project.\r\n\r\n${prompt('The new one please')}\x1b7⛬  I will\r\n\r\n`);
  const [first] = read({ entries, turn, working: 'streaming_assistant_message' }).pending;
  assert.equal(first?.text, 'I will');
  term.write('\x1b8\x1b[J⛬  I will inspect the new project instead.\r\n\r\n');
  assert.equal(read({ entries, turn, working: 'streaming_assistant_message' }).pending[0]?.id, first.id);
  const saved = read({ entries: [...entries, entry('b', 4, { text: 'I will inspect the new project instead.' })], turn, working: 'streaming_assistant_message' });
  void (assert.deepEqual(saved.pending, []), assert.deepEqual(saved.landed, { [first.id]: 'b' }));
});

test('an earlier reply stays hidden when the terminal was covered at first', (t) => {
  const { term, read } = terminal();
  t.after(() => term.dispose());
  const entries = [entry('p1', 1, { role: 'user', text: 'Reply with OK' }), entry('old', 2, { text: 'OK' }), entry('p2', 3, { role: 'user', text: 'Again' })];
  const turn = { id: 'p2', from: 3, over: false };
  term.write(`${prompt('Reply with OK')}⛬  OK\r\n\r\n`);
  void (assert.deepEqual(read({ entries, turn, rows: 0, working: 'thinking' }).pending, []), assert.deepEqual(read({ entries, turn, working: 'thinking' }).pending, []));
});
test('a covered or cleared screen takes nothing back', (t) => {
  const { term, read } = terminal();
  t.after(() => term.dispose());
  void (term.write(prompt('Tell me')), read({ working: 'thinking' }), term.write('⛬  The first line of the answer\r\n\r\n'));
  const [reply] = read({ working: 'streaming_assistant_message' }).pending;
  const same = { id: reply.id, text: reply.text };
  const [covered] = read({ rows: 0, working: 'streaming_assistant_message' }).pending;
  assert.deepEqual({ id: covered.id, text: covered.text }, same);
  term.write('\x1b[2J\x1b[H');
  const [cleared] = read({ rows: 5, working: 'streaming_assistant_message' }).pending;
  assert.deepEqual({ id: cleared.id, text: cleared.text }, same);
});

test('a finished line stays as it was read first, and new lines still follow it', () => {
  assert.equal(grownText('One **two**\nthree', 'One `two`\nthree four', true), 'One **two**\nthree four');
  assert.equal(grownText('One\n\nTwo three', 'One\n\nTwo', true), 'One\n\nTwo three', 'a reading that lags behind changes nothing');
  assert.equal(grownText('One\nTwo', 'Something else entirely', true), 'One\nTwo');
});
