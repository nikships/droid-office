import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readSessionSettings, ThreadLiveTracker, type ThreadLiveInputs } from '../src/server/thread-live.js';
import { ServerTerminal } from '../src/server/screen.js';
import { cloudEntries } from '../src/shared/cloud-thread.js';
import type { FactoryMessage } from '../src/shared/factory-sessions.js';
import { presentThread, THREAD_MODEL_VERSION } from '../src/shared/thread-presentation.js';
import type { ThreadEntry } from '../src/shared/worker-thread.js';
const entry = (id: string, extra: Partial<ThreadEntry> = {}): ThreadEntry => ({ id, role: 'assistant', kind: 'text', text: 'Earlier', seq: 0, ...extra });
const base = (): ThreadLiveInputs => ({ sessionId: 'session', status: 'idle', activeTool: new Map() });
test('session settings keep model, effort, interaction mode and autonomy without non-TUI context meters', () => {
  assert.deepEqual(
    readSessionSettings({
      model: 'claude-haiku-5-5',
      reasoningEffort: 'low',
      interactionMode: 'auto',
      autonomyLevel: 'high',
      autonomyMode: 'auto-high',
      tokenUsage: { inputTokens: 10, outputTokens: 20, cacheCreationTokens: 30, cacheReadTokens: 40, thinkingTokens: 5, factoryCredits: 0.25 },
      inclusiveTokenUsage: { inputTokens: 100, outputTokens: 200, cacheCreationTokens: 0, cacheReadTokens: 0, thinkingTokens: 0 },
      lastCallTokenUsage: { inputTokens: 1000, outputTokens: 50, cacheCreationTokens: 100, cacheReadTokens: 2000, thinkingTokens: 20 },
      assistantActiveTimeMs: 12345,
    }),
    { model: 'claude-haiku-5-5', reasoningEffort: 'low', interactionMode: 'auto', autonomyLevel: 'high', autonomyMode: 'auto-high' },
  );
  assert.deepEqual(readSessionSettings({ tokenUsage: { unknown: 99 }, inclusiveTokenUsage: {}, lastCallTokenUsage: { futureField: 1 }, assistantActiveTimeMs: Infinity }), {});
});
test('a busy terminal with no telling spinner is plain work', async () => {
  let now = 5000;
  const tracker = new ThreadLiveTracker(() => now);
  const prompt = entry('p', { role: 'user', text: 'Tidy the notes' });
  const quiet = await tracker.compute('w', { ...base(), status: 'working', screen: ['   Tidy the notes', '', '╭────╮', '│ > │', '╰────╯'] }, { entries: [prompt] });
  void (assert.equal(quiet.live.phase?.label, 'Working'), assert.equal(quiet.live.status, 'pondering'));
  const planning = () => tracker.compute('w', { ...base(), status: 'working', screen: ['   Tidy the notes', '', ' ⠰ Planning 2 actions  (Press ESC to stop)', '', '╭────╮', '│ > │', '╰────╯'] }, { entries: [prompt] });
  void (await planning(), (now += 2500));
  const { live } = await planning();
  assert.deepEqual([live.phase?.label, live.status], ['Planning next steps', 'pondering']);
});
test('a hired worker shows its prompt from the start until the transcript has it, and works the whole time', async () => {
  let now = 1_000;
  const tracker = new ThreadLiveTracker(() => now);
  const opening = { text: 'Tidy the notes', at: 900 };
  const inputs = (patch: Partial<ThreadLiveInputs>): ThreadLiveInputs => ({ ...base(), opening, ...patch });
  const setup = (await tracker.compute('w', inputs({ sessionId: undefined, status: 'starting', activity: 'Setting up its worktree: npm ci' }), { entries: [] })).live;
  void (assert.equal(setup.prompt?.text, 'Tidy the notes'), assert.deepEqual(setup.phase, { kind: 'operation', label: 'Setting up its worktree' }));
  now = 2_000;
  const booting = (await tracker.compute('w', inputs({ status: 'starting', activity: 'Tidy the notes' }), { entries: [] })).live;
  void (assert.deepEqual(booting.prompt, setup.prompt, 'one prompt, whatever the session is called by then'), assert.equal(booting.landed, undefined));
  now = 3_000;
  const typed = (await tracker.compute('w', inputs({ status: 'working', workingSince: 2_900 }), { entries: [entry('old', { role: 'user', at: 100 })] })).live;
  void (assert.deepEqual(typed.prompt, setup.prompt, 'an earlier prompt of the session is another one'), assert.equal(typed.phase?.label, 'Working'));
  const saved = entry('p', { role: 'user', text: 'Tidy the notes', at: 2_950 });
  const landed = (await tracker.compute('w', inputs({ status: 'working', workingSince: 2_900 }), { entries: [saved] })).live;
  void (assert.equal(landed.prompt, undefined), assert.deepEqual(landed.landed, { [setup.prompt!.id]: 'p' }));
  const long = (await tracker.compute('w', inputs({ status: 'working', workingSince: 2_900 }), { entries: [entry('later')] })).live;
  void (assert.equal(long.prompt, undefined, 'a prompt that left the newest page is not offered again'), assert.deepEqual(long.landed, landed.landed));
  const rest = (await tracker.compute('w', { ...base(), status: 'done' }, { entries: [entry('later')] })).live;
  void (assert.equal(rest.prompt, undefined), assert.equal(rest.landed, undefined), assert.equal(rest.phase, undefined));
  const idleHire = (await new ThreadLiveTracker(() => now).compute('w', { ...base(), status: 'starting' }, { entries: [] })).live;
  assert.equal(idleHire.phase, undefined, 'nobody asked it for anything');
});
test('idle live state still carries settings, and an unchanged computation keeps its rev', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'office-live-settings-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'session.jsonl');
  await writeFile(path.join(root, 'session.settings.json'), JSON.stringify({ model: 'claude-haiku-5-5', lastCallTokenUsage: { inputTokens: 400, cacheReadTokens: 600, cacheCreationTokens: 0, outputTokens: 0 } }));
  let now = 1000;
  const tracker = new ThreadLiveTracker(() => now);
  const inputs = { ...base(), screen: [' Auto (High) · allow all commands                       Haiku 5.5 (Low)', '╭────╮', '│ > │', '╰────╯', '[⏱ 11s, context: 5%] ? for help'] };
  const first = await tracker.compute('w', inputs, { entries: [entry('last')] }, file);
  void (assert.equal(first.changed, true), assert.equal(first.live.status, 'idle'), assert.equal(first.live.settings?.model, 'claude-haiku-5-5'), assert.equal(first.live.settings?.modelName, 'Haiku 5.5'));
  void (assert.equal(first.live.settings?.reasoningEffort, 'low'), assert.equal('context' in (first.live.settings ?? {}), false), assert.equal(first.live.after, 'last'), (now += 1000));
  const second = await tracker.compute('w', inputs, { entries: [entry('last')] }, file);
  void (assert.equal(second.changed, false), assert.equal(second.live.rev, first.live.rev));
});
test('the mode line wins over a settings file Droid has not rewritten yet after /model or Tab', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'office-live-stale-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'session.jsonl');
  await writeFile(path.join(root, 'session.settings.json'), JSON.stringify({ model: 'claude-sonnet-4-5', reasoningEffort: 'high', interactionMode: 'auto' }));
  const names: Record<string, string> = { 'claude-sonnet-4-5': 'Sonnet 4.5', 'claude-haiku-5-5': 'Haiku 5.5' };
  const tracker = new ThreadLiveTracker(() => 1000);
  const inputs: ThreadLiveInputs = {
    ...base(),
    screen: [' Auto (High) · allow all commands                       Haiku 5.5 (Extra high)', '╭────╮', '│ > │', '╰────╯'],
    modelName: (id) => names[id],
    modelId: (name) => Object.keys(names).find((id) => names[id] === name),
  };
  const { live } = await tracker.compute('w', inputs, { entries: [entry('last')] }, file);
  assert.deepEqual(live.settings, { model: 'claude-haiku-5-5', modelName: 'Haiku 5.5', reasoningEffort: 'xhigh', interactionMode: 'auto' });
  const unknown = await new ThreadLiveTracker(() => 1000).compute('w', { ...inputs, screen: [' Auto (High)                       Custom Thing (Low)', '╭────╮', '│ > │', '╰────╯'] }, { entries: [entry('last')] }, file);
  void (assert.equal(unknown.live.settings?.model, 'claude-sonnet-4-5'), assert.equal(unknown.live.settings?.reasoningEffort, 'low'));
});
test('a running Execute gets its canonical id, hook start and live output', async () => {
  const tracker = new ThreadLiveTracker(() => 5000);
  const tool = entry('tool:call', { kind: 'tool', name: 'Execute', input: '{"command":"printf ticks"}', at: 4000 });
  const inputs: ThreadLiveInputs = {
    ...base(),
    status: 'working',
    workingSince: 3000,
    activeTool: new Map([['session', { tool: 'Execute', input: { command: 'printf ticks' }, startedAt: 4100 }]]),
    screen: ['   Execute printf ticks', '    ↳ tick 1', '      tick 2', '', ' ⠙ Executing...  (Press ESC to stop)', '', '╭────╮', '│ > │', '╰────╯'],
  };
  const { live } = await tracker.compute('w', inputs, { entries: [tool] });
  assert.equal(live.status, 'pondering');
  assert.deepEqual(live.tools, [{ id: 'tool:call', name: 'Execute', startedAt: 4100, phase: 'running', output: 'tick 1\ntick 2' }]);
});
test('an ExitSpecMode wait attaches to its tool row, and a rewind ends it', async () => {
  const tracker = new ThreadLiveTracker(() => 5000);
  const waiting = entry('tool:spec', { kind: 'tool', name: 'ExitSpecMode' });
  const inputs: ThreadLiveInputs = { ...base(), status: 'needs_input', ask: { kind: 'permission', tool: 'ExitSpecMode' }, activeTool: new Map() };
  const { live } = await tracker.compute('w', inputs, { entries: [waiting] });
  void (assert.equal(live.status, 'waiting'), assert.deepEqual(live.waiting, { kind: 'spec', toolId: 'tool:spec' }), assert.equal(live.tools[0].phase, 'waiting_permission'));
  const rewinding = await tracker.compute('w', { ...inputs, rewind: { entryId: 'abc:text', since: 4000 } }, { entries: [waiting] });
  void (assert.equal(rewinding.live.status, 'idle'), assert.equal(rewinding.live.phase, undefined), assert.equal(rewinding.changed, true), assert.deepEqual(rewinding.live.tools, []), assert.equal(rewinding.live.waiting, undefined));
});

const asked = (id: string, seq: number, text: string) => entry(`${id}:0`, { role: 'user', text, seq, at: 1000 + seq });
const reading = (id: string, seq: number, file: string) => entry(`tool:${id}`, { kind: 'tool', name: 'Read', input: JSON.stringify({ file_path: file }), seq, at: 1000 + seq });
const pageOf = (entries: ThreadEntry[]) => ({ entries, presentation: { version: THREAD_MODEL_VERSION, rows: presentThread(entries, true) } });

test('a conversation taken back within its session says what its next turn does', async () => {
  let now = 5000;
  const tracker = new ThreadLiveTracker(() => now);
  const inputs: ThreadLiveInputs = { ...base(), status: 'working' };
  const before = pageOf([asked('p1', 0, 'Look at the project'), entry('a', { seq: 1 }), asked('p2', 40, 'And the notes'), reading('r1', 41, 'notes.md')]);
  void (await tracker.compute('w', inputs, before), (now += 300));
  assert.equal((await tracker.compute('w', inputs, before)).live.phase?.label, 'Reading notes.md');
  await tracker.compute('w', { ...inputs, status: 'idle', rewind: { entryId: 'p1:0', since: now } }, before);
  // The page can lag behind the end of the rewind.
  await tracker.compute('w', inputs, before);
  const after = pageOf([asked('p3', 0, 'Look at the plan'), reading('r2', 1, 'plan.md')]);
  void ((now += 100), await tracker.compute('w', inputs, after), (now += 400));
  assert.equal((await tracker.compute('w', inputs, after)).live.phase?.label, 'Reading plan.md');
});

test('a call an earlier cloud turn never got a result for is not what the next one does', async () => {
  let now = 5000;
  const tracker = new ThreadLiveTracker(() => now);
  const message = (id: string, role: FactoryMessage['role'], seq: number, block: FactoryMessage['blocks'][number]): FactoryMessage => ({ id, role, seq, at: 1000 + seq, blocks: [block] });
  const read = message('a1', 'assistant', 2, { type: 'tool_use', id: 'call_1', name: 'Read', input: { file_path: 'foo.txt' } });
  const messages = [message('u1', 'user', 1, { type: 'text', text: 'Look at foo' }), read, message('u2', 'user', 3, { type: 'text', text: 'Never mind, say hello' }), message('a2', 'assistant', 4, { type: 'text', text: 'Hello' })];
  const inputs: ThreadLiveInputs = { ...base(), cloud: true, status: 'working', working: 'streaming_assistant_message' };
  const labels = new Set<string | undefined>();
  for (const upTo of [3, 4])
    for (let i = 0; i < 4; i++) {
      now += 300;
      labels.add((await tracker.compute('w', inputs, pageOf(cloudEntries(messages.slice(0, upTo))))).live.phase?.label);
    }
  assert.deepEqual([...labels], ['Working']);
  const turns = (list: readonly FactoryMessage[]) => presentThread(cloudEntries(list), true).flatMap((row) => (row.kind === 'turn' ? row.turnId : []));
  assert.deepEqual(turns(messages), ['u1:0', 'u2:0']);
  assert.deepEqual(turns([...messages, message('t1', 'tool', 5, { type: 'tool_result', toolUseId: 'call_1', text: 'foo', isError: false })]), ['u1:0'], 'its result came after the prompt, so the prompt steered it');
});

test('a fork is at work on its prompt while the conversation it copied stands there finished', async (t) => {
  const term = new ServerTerminal({ cols: 80, rows: 30 });
  t.after(() => term.dispose());
  term.write('\x1b[48;2;10;20;30m \x1b[48;2;40;40;40m Say ready\x1b[0m\r\n\r\n⛬  ready\r\n\r\n');
  let now = 5_000;
  const tracker = new ThreadLiveTracker(() => (now += 300));
  const outcome = entry('turn:p1:completed', { kind: 'notice', text: 'Turn ended · completed', seq: 3, at: 1_600 });
  const copied = [asked('p1', 0, 'Say ready'), entry('t1', { kind: 'tool', name: 'AskUser', input: '{}', seq: 1, at: 1_100 }), entry('a1', { text: 'ready', seq: 2, at: 1_500 })];
  const compute = async (entries: ThreadEntry[], patch: Partial<ThreadLiveInputs> = {}) => {
    const screen = [...Array.from({ length: term.core.getCursor().row }, () => 'x'), '╭────╮', '│ > │', '╰────╯'];
    return (await tracker.compute('w', { ...base(), status: 'working', opening: { text: 'Now say forked', at: 4_000 }, term, screen, ...patch }, pageOf(entries))).live;
  };
  const booting = await compute([], { sessionId: undefined, status: 'starting' });
  assert.deepEqual([booting.pending, booting.phase?.label, booting.prompt?.text], [undefined, 'Working', 'Now say forked'], 'what the terminal shows before there is a session was copied');
  for (const history of [copied, [...copied, outcome]]) {
    const { status, phase, waiting, tools, pending, prompt } = await compute(history);
    assert.deepEqual([status, phase?.label, waiting, tools, pending, prompt?.text], ['pondering', 'Working', undefined, [], undefined, 'Now say forked']);
  }
  const landed = await compute([...copied, outcome, entry('p2:0', { role: 'user', text: 'Now say forked', seq: 4, at: 4_500 })]);
  assert.deepEqual([landed.prompt, landed.landed, landed.phase?.label], [undefined, { [booting.prompt!.id]: 'p2:0' }, 'Working']);
});

test('a prompt that left the newest page before anyone looked is not on its way', async () => {
  const page = pageOf([asked('p', 0, 'Read it all'), reading('r', 300, 'last.md')]);
  const { live } = await new ThreadLiveTracker(() => 5_000).compute('w', { ...base(), status: 'working', opening: { text: 'Read it all', at: 900 } }, { ...page, entries: page.entries.slice(1) });
  assert.deepEqual([live.prompt, Object.values(live.landed ?? {}), live.tools.length], [undefined, ['p:0'], 1]);
});
test('a worker nobody watches keeps no terminal, and goes on where it was when someone looks again', async (t) => {
  const term = new ServerTerminal({ cols: 80, rows: 30 });
  t.after(() => term.dispose());
  const prompt = '\x1b[48;2;10;20;30m \x1b[48;2;40;40;40m Tell me\x1b[0m\r\n\r\n';
  term.write(`${prompt}⛬  The first part\r\n\r\n\x1b7⛬  The second\r\n\r\n`);
  let now = 5000;
  const tracker = new ThreadLiveTracker(() => (now += 100));
  const entries = [asked('p', 0, 'Tell me')];
  const compute = async (more: ThreadEntry[] = []) => {
    const screen = [...Array.from({ length: term.core.getCursor().row }, () => 'x'), ' ⠙ Streaming...  (Press ESC to stop)', '', '╭────╮', '│ > │', '╰────╯'];
    return (await tracker.compute('w', { ...base(), status: 'working', term, screen }, pageOf([...entries, ...more]))).live;
  };
  const before = await compute();
  assert.deepEqual(
    before.pending?.map(({ text }) => text),
    ['The first part', 'The second'],
  );
  tracker.rest('w');
  term.write('\x1b8\x1b[J⛬  The second part\r\n\r\n');
  const after = await compute([entry('a', { text: 'The first part', seq: 1 })]);
  assert.ok(after.rev > before.rev);
  assert.deepEqual(after.landed, { [before.pending![0].id]: 'a' });
  assert.deepEqual(
    after.pending?.map(({ id, text }) => [id, text]),
    [[before.pending![1].id, 'The second part']],
  );
});
