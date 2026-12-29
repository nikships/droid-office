import assert from 'node:assert/strict';
import { test } from 'node:test';
import { threadLivePhase, type ThreadLivePhaseInput } from '../src/shared/thread-live.js';
import { presentThread, runningLabel, type ThreadRow, turnHeadAfter } from '../src/shared/thread-presentation.js';
import { thinkingSeconds, thoughtLabel, turnDuration } from '../src/shared/thread-status.js';
import type { ThreadEntry } from '../src/shared/worker-thread.js';
import { loadCapture, playTurn } from './helpers/thread-capture.js';
const T0 = Date.parse('2026-12-07T20:42:19.729Z');
let seq = 0;
const at = (ms: number) => ({ at: T0 + ms });
const prompt = (record: string, ms = 0, text = 'Read a.txt and reply with its first letter only.'): ThreadEntry => ({ id: `${record}:0`, seq: seq++, role: 'user', kind: 'text', text, ...at(ms) });
const reply = (id: string, ms: number, text = 'a'): ThreadEntry => ({ id, seq: seq++, role: 'assistant', kind: 'text', text, ...at(ms) });
const thought = (id: string, ms: number, text = 'Read it first.'): ThreadEntry => ({ id, seq: seq++, role: 'assistant', kind: 'thinking', text, ...at(ms) });
const tool = (id: string, name: string, input: Record<string, unknown>, extra: Partial<ThreadEntry> = {}): ThreadEntry => ({
  id: `tool:${id}`,
  seq: seq++,
  role: 'assistant',
  kind: 'tool',
  name,
  input: JSON.stringify(input),
  output: 'Done',
  ...extra,
});
const outcome = (record: string, reason: string, ms?: number): ThreadEntry => ({
  id: `turn:${record}:${reason}`,
  seq: seq++,
  role: 'system',
  kind: 'notice',
  text: reason === 'cancelled' ? 'Turn cancelled' : `Turn ended · ${reason}`,
  ...(ms !== undefined ? at(ms) : {}),
});
type Activity = Extract<ThreadRow, { kind: 'activity' }>;
type Turn = Extract<ThreadRow, { kind: 'turn' }>;
const activities = (rows: ThreadRow[]) => rows.filter((row): row is Activity => row.kind === 'activity');
const turns = (rows: ThreadRow[]) => rows.filter((row): row is Turn => row.kind === 'turn');
const kinds = (rows: ThreadRow[]) => rows.map((row) => row.kind).join(' ');

test('a turn has one row, right under its prompt, from its first moment until forever', () => {
  const entries = [
    prompt('8af3'),
    thought('t1', 500),
    tool('r1', 'Read', { file_path: '/repo/a.txt' }, at(2_000)),
    reply('m1:0', 3_000, 'Found it. Fixing now.'),
    tool('e1', 'Edit', { file_path: '/repo/src/c.ts', old_str: 'a', new_str: 'b' }, { error: true, output: 'old_str not found', ...at(7_000) }),
    prompt('steer', 8_000, 'Also update the tests'),
    tool('w1', 'Create', { file_path: '/repo/notes/report.md', content: '# Report' }, at(9_000)),
    reply('m2:0', 23_400, 'Done.'),
  ];
  const [first] = turns(presentThread(entries.slice(0, 1), true));
  assert.deepEqual(first, { kind: 'turn', id: 'turn:8af3:0', from: entries[0].seq, to: entries[0].seq, turnId: '8af3:0', current: true, startedAt: T0, label: 'Working', steps: 0, failed: 0 });
  const live = presentThread(entries, true);
  assert.equal(kinds(live), 'message turn activity message activity message activity message', 'a steer starts no turn of its own');
  const settled = presentThread([...entries, outcome('8af3', 'completed', 23_400)], false);
  assert.equal(kinds(settled), kinds(live));
  assert.deepEqual(turns(settled)[0], { ...first, current: false, outcome: 'completed', durationMs: 23_400, label: 'Worked for 23s', steps: 3, failed: 1 }, 'the file it delivered stays out of the fold');
  assert.deepEqual(
    activities(settled).map((row) => row.turn),
    [[], [], ['tool:w1']].map((pinned) => ({ id: '8af3:0', current: false, pinned })),
  );
});
test('stopped and failed turns say so, and a turn whose outcome names another prompt has no time', () => {
  const label = (entries: ThreadEntry[]) => turns(presentThread(entries, false))[0]?.label;
  assert.equal(label([prompt('s1'), tool('x1', 'Execute', { command: 'sleep 9' }, { output: 'Tool execution cancelled by user', error: true, ...at(1_000) }), outcome('s1', 'cancelled', 4_200)]), 'Stopped after 4s');
  assert.equal(label([prompt('f1'), tool('x1', 'Read', { file_path: '/repo/a' }, at(1_000)), outcome('f1', 'model_rate_limited', 1_500)]), 'Turn failed after 1s');
  assert.equal(label([prompt('u1'), tool('x1', 'Read', { file_path: '/repo/a' }, at(1_000)), reply('m:0', 2_000), outcome('other', 'completed', 2_000)]), 'Work details');
  assert.equal(label([prompt('n1'), tool('x1', 'Read', { file_path: '/repo/a' }), reply('m:0', 2_000), outcome('n1', 'completed')]), 'Work details');
  assert.equal(label([prompt('n2'), reply('m:0', 2_000), outcome('n2', 'completed')]), undefined, 'nothing to say and nothing to open');
});
test('a stopped turn says so once, on its turn row, not again as a notice', () => {
  const rows = presentThread([prompt('s1'), outcome('s1', 'cancelled', 10_000)], false);
  assert.equal(kinds(rows), 'message turn');
  assert.equal(turns(rows)[0].label, 'Stopped after 10s');
});
test('what the worker still does after its answer belongs to the turn', () => {
  const rows = presentThread([prompt('q1'), reply('q1m:0', 2_000), thought('q1t:0', 2_500, 'That answers it.'), tool('td', 'Read', { file_path: '/repo/plan.md' }), outcome('q1', 'completed', 3_000)], false);
  assert.equal(kinds(rows), 'message turn message activity');
  void (assert.equal(activities(rows)[0].turn?.id, 'q1:0'), assert.equal(turns(rows)[0].steps, 2));
});
test('a turn is over once its outcome is on record, even while hooks keep the worker busy', () => {
  const rows = presentThread([prompt('h1'), tool('r1', 'Read', { file_path: '/repo/a' }, at(1_000)), reply('m:0', 2_000), outcome('h1', 'completed', 2_000)], true);
  void (assert.equal(turns(rows)[0].current, false), assert.equal(turns(rows)[0].label, 'Worked for 2s'), assert.equal(activities(rows)[0].live, false));
});
test('a turn whose prompt left the window keeps its name and its start', () => {
  const entries = [prompt('long'), tool('r1', 'Read', { file_path: '/repo/a' }, at(1_000)), tool('r2', 'Read', { file_path: '/repo/b' }, at(2_000)), reply('m:0', 9_000), outcome('long', 'completed', 9_000)];
  const head = turnHeadAfter(turnHeadAfter(undefined, entries[0]), entries[1]);
  const [turn] = turns(presentThread(entries.slice(2), false, { turn: head }));
  void (assert.equal(turn.turnId, 'long:0'), assert.equal(turn.label, 'Worked for 9s'));
  assert.equal(turnHeadAfter(head, entries[4]), undefined, 'the next turn is another one');
});
test('parallel reads of files sharing a name stay distinguishable while they run', () => {
  const read = (id: string, dir: string) => tool(id, 'Read', { file_path: `/repo/src/${dir}/index.ts` }, { ...at(1_000), output: undefined });
  const both = [read('r1', 'a'), read('r2', 'b')];
  assert.equal(runningLabel(both[1], both), 'Reading b/index.ts');
  assert.equal(runningLabel(both[1]), 'Reading index.ts');
});

/** What a reader can point at: rows, blocks, groups and lines, in the order they stand. */
const standing = (rows: readonly ThreadRow[]) =>
  rows.flatMap((row) => {
    if (row.kind !== 'activity') return [row.id];
    const segments = (row.stepSegments ?? row.segments ?? []).flatMap((segment) =>
      segment.kind === 'thought'
        ? [segment.blockId]
        : segment.kind === 'tool'
          ? [`line:${segment.actionId}`]
          : segment.kind === 'repeat'
            ? segment.actionIds.map((id) => `line:${id}`)
            : [segment.id, ...segment.actionIds.map((id) => `${segment.id}/${id}`)],
    );
    return [row.id, ...row.blocks.map((block) => block.id), ...segments];
  });
function assertOnlyAdded(before: readonly string[], after: readonly string[], when: string) {
  let next = 0;
  for (const id of before) {
    const found = after.indexOf(id, next);
    assert.ok(found >= 0, `${when}: ${id} is gone or moved`);
    next = found + 1;
  }
}
const says = (rows: readonly ThreadRow[]) =>
  rows.flatMap((row) => (row.kind === 'activity' ? (row.stepSegments ?? row.segments ?? []).map((segment) => (segment.kind === 'explore' ? segment.action : 'label' in segment ? segment.label : '')) : []));

test('while a turn runs its steps are only ever added to, whatever it does', () => {
  const failed = (id: string) => ({ error: true, output: `[Script failed · 1s · after call 1 (Read) · log: /tmp/x]\n{"error":"boom","status":"failed","toolCallId":"${id}"}` });
  const steps: ThreadEntry[] = [
    prompt('run'),
    thought('th1', 100),
    tool('s1', 'Script', {}),
    tool('s1a', 'Read', { file_path: '/repo/a.ts' }, { scriptId: 'tool:s1', stepId: 's1:0', stepText: 'Read both files' }),
    tool('s1b', 'Read', { file_path: '/repo/b.ts' }, { scriptId: 'tool:s1', stepId: 's1:0', stepText: 'Read both files' }),
    thought('th2', 200),
    tool('r1', 'Read', { file_path: '/repo/c.ts' }),
    tool('g1', 'Grep', { pattern: 'x' }),
    thought('th3', 300),
    tool('e1', 'Execute', { command: 'npm test', summary: 'Run the tests' }),
    tool('e2', 'Execute', { command: 'npm test', summary: 'Run the tests' }),
    tool('e3', 'Execute', { command: 'npm test', summary: 'Run the tests' }),
    tool('s2', 'Script', {}, failed('s2')),
    tool('s2a', 'Read', { file_path: '/repo/missing.ts' }, { scriptId: 'tool:s2', error: true, output: 'boom' }),
    ...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => tool(`k${id}`, 'Task', { description: id, subagent_type: 'explorer' })),
    tool('s3', 'Script', {}),
    reply('m1:0', 5_000),
  ];
  let before: string[] = [];
  for (let n = 1; n <= steps.length; n++) {
    const entry = steps[n - 1];
    // A Script ends after the last call it makes, and each call is seen running first.
    const scripts = steps.slice(0, n).filter((script) => steps.slice(n).some((call) => call.scriptId === script.id) || script.id === entry.scriptId);
    const ended = scripts.filter((script) => steps.slice(n).some((call) => call.scriptId === script.id));
    for (const running of [new Set([entry, ...scripts]), new Set(scripts), new Set(ended)]) {
      const entries = steps.slice(0, n).map((e) => (e.kind === 'tool' && running.has(e) ? { ...e, output: undefined, error: undefined } : e));
      const rows = presentThread(entries, true);
      const now = standing(rows);
      void (assertOnlyAdded(before, now, `${entry.id}, ${running.size} running`), (before = now));
      for (const row of activities(rows)) for (const segment of row.segments ?? []) if ('open' in segment) assert.equal(segment.open, false, 'nothing opens itself');
      assert.doesNotMatch([...says(rows), ...activities(rows).map((row) => row.label)].join('\n'), /\b(?:Exploring|Reading|Running|Searching|Loading|Performing)\b/);
    }
  }
  assert.ok(before.includes('line:tool:s3'), 'a Script that settles without a call has a row in the end');
  const settled = activities(presentThread([...steps, outcome('run', 'completed', 5_000)], false))[0];
  assert.deepEqual(
    settled.stepSegments?.map((segment) => segment.kind),
    ['thought', 'step', 'thought', 'explore', 'thought', 'repeat', 'explore', 'tool', 'tasks', 'tool'],
    'repeats and tasks are folded once their turn is over',
  );
});
test('commands in a row that say the same are one line while the turn runs, and stay it once it settles', () => {
  const run = (id: string, summary: string, extra: Partial<ThreadEntry> = {}) => tool(id, 'Execute', { command: `cat ${id}`, summary }, extra);
  const start = prompt('p');
  const calls = [
    run('1', 'Read tests'),
    run('2', 'Read tests', { error: true, output: 'boom' }),
    run('3', 'Read tests', { output: undefined }),
    run('4', 'Build'),
    run('5', 'Test'),
    run('6', 'Build'),
    run('7', 'Test'),
    thought('t', 1_000),
    run('8', 'Test'),
  ];
  const lines = (entries: ThreadEntry[], busy: boolean) =>
    activities(presentThread([start, ...entries], busy))[0].segments!.map((segment) =>
      segment.kind === 'repeat' ? `${segment.id} ${segment.summaries.join(' → ')} × ${segment.times}, ${segment.failed} failed${segment.live ? ', live' : ''}` : segment.kind === 'tool' ? segment.actionId : segment.kind,
    );
  assert.deepEqual(lines(calls.slice(0, 1), true), ['tool:1']);
  assert.deepEqual(lines(calls.slice(0, 2), true), ['repeat:tool:1 Read tests × 2, 1 failed']);
  assert.deepEqual(lines(calls.slice(0, 3), true), ['repeat:tool:1 Read tests × 3, 1 failed, live']);
  assert.deepEqual(lines(calls, true), ['repeat:tool:1 Read tests × 3, 1 failed', 'tool:4', 'tool:5', 'tool:6', 'tool:7', 'thought', 'tool:8'], 'only the same line folds, and a thought keeps two apart');
  const done = calls.map((call) => (call.id === 'tool:3' ? { ...call, output: 'Done' } : call));
  assert.deepEqual(lines([...done, outcome('p', 'completed', 5_000)], false), ['repeat:tool:1 Read tests × 3, 1 failed', 'repeat:tool:4 Build → Test × 2, 0 failed', 'thought', 'tool:8']);
});
test('a step that a message splits says its title once', () => {
  const step = { scriptId: 'tool:s1', stepId: 's1:0', stepText: 'Count to three' };
  const count = (id: string) => tool(id, 'Execute', { command: `echo ${id}`, summary: `Count ${id}` }, step);
  const rows = activities(presentThread([prompt('run'), tool('s1', 'Script', {}), count('one'), prompt('skip three'), count('two'), count('three'), reply('m1:0', 5_000)], true));
  assert.deepEqual(
    rows.map((row) => (row.stepSegments ?? row.segments ?? []).map((segment) => (segment.kind === 'step' ? segment.label : segment.kind))),
    [['Count to three'], ['tool', 'tool']],
  );
});
test('a Script has no row until it calls something', () => {
  const script = tool('s', 'Script', {}, { output: undefined });
  assert.equal(activities(presentThread([prompt('p'), script], true)).length, 0);
  const child = tool('c', 'Read', { file_path: '/repo/a.ts' }, { scriptId: 'tool:s', output: undefined });
  assert.equal(activities(presentThread([prompt('p'), script, child], true))[0].blocks[0].id, 'tools:tool:c');
});
test('a group says one phrase per kind of call and only gains words', () => {
  const calls = [tool('1', 'Read', { file_path: 'a' }), tool('2', 'Read', { file_path: 'b' }), tool('3', 'Grep', { pattern: 'x' }), tool('4', 'LS', {}), tool('5', 'Glob', { patterns: ['*'] }), tool('6', 'linear__get_issue', { id: '1' })];
  const said = calls.map((_, i) => {
    const [segment] = activities(presentThread([prompt('p'), ...calls.slice(0, i + 1)], true))[0].segments!;
    return segment.kind === 'explore' ? `${segment.action} ${segment.details}` : '';
  });
  assert.deepEqual(said.slice(0, 3), ['Read 1 file', 'Read 2 files', 'Read 2 files, searched 1 time']);
  assert.equal(said.at(-1), 'Read 2 files, searched 2 times, listed 1 folder, performed 1 action in Linear');
});
test('a group counts a call once it has finished, in the order they did', () => {
  const running = { output: undefined };
  const label = (...calls: ThreadEntry[]) => {
    const [segment] = activities(presentThread([prompt('p'), ...calls], true))[0].segments!;
    assert.ok(segment.kind === 'explore');
    return `${segment.action} ${segment.details}`;
  };
  const [read, other, grep] = [tool('1', 'Read', { file_path: 'a' }), tool('2', 'Read', { file_path: 'b' }), tool('3', 'Grep', { pattern: 'x' })];
  const open = [read, other, grep].map((call) => ({ ...call, ...running, resultSeq: undefined }));
  assert.equal(label(...open), 'Read files, search files', 'a name until there is something to count');
  assert.equal(label(open[0], open[1], { ...grep, resultSeq: 1_000 }), 'Searched 1 time');
  assert.equal(label(open[0], { ...other, resultSeq: 1_001 }, { ...grep, resultSeq: 1_000 }), 'Searched 1 time, read 1 file');
  assert.equal(label({ ...read, resultSeq: 1_002 }, { ...other, resultSeq: 1_001 }, { ...grep, resultSeq: 1_000 }), 'Searched 1 time, read 2 files');
});
test('a file written over one that was there is an edit, with the lines that differ', () => {
  // As Droid answered two Creates of one path in a real turn.
  const input = { file_path: '/repo/greet.ts', content: 'a\nb' };
  const made = tool('c1', 'Create', input, { output: '{"success":true,"file_path":"/repo/greet.ts"}' });
  const over = tool('c2', 'Create', input, {
    output:
      '{"success":true,"file_path":"/repo/greet.ts","diffLines":[{"type":"unchanged","content":"a","lineNumber":{"old":1,"new":1}},{"type":"removed","content":"old","lineNumber":{"old":2}},{"type":"added","content":"b","lineNumber":{"new":2}}],"linesAdded":1,"linesRemoved":1}',
  });
  const actions = activities(presentThread([prompt('p'), made, over, tool('c3', 'Create', input, { output: undefined })], true))[0].blocks.flatMap((block) => (block.kind === 'tools' ? block.actions : []));
  assert.deepEqual(
    actions.map((action) => action.title),
    ['Created greet.ts', 'Edited greet.ts', 'Write greet.ts'],
  );
  assert.deepEqual(
    actions.map((action) => `${action.icon} ${action.verb} ${action.subject}`),
    Array(3).fill('create Write 2 lines greet.ts'),
    'its row keeps its words when the result comes',
  );
  assert.deepEqual(
    actions.map((action) => action.changes?.map(({ kind, additions, deletions }) => [kind, additions, deletions])),
    [[['added', 2, 0]], [['modified', 1, 1]], [['added', 2, 0]]],
  );
});
test('a clock ticks once a second from its first, and a settled thought takes at least one', () => {
  assert.deepEqual([0, 999, 1_000, 1_999, 2_000, 59_999, 60_000, 3_660_000].map(turnDuration), ['0s', '0s', '1s', '1s', '2s', '59s', '1m 0s', '1h 1m']);
  void (assert.equal(thinkingSeconds(400), '0s'), assert.equal(thoughtLabel(400), 'Thought for 1s'), assert.equal(thoughtLabel(2_400), 'Thought for 2s'));
});
test('a captured turn keeps every step it has shown', async () => {
  let before: string[] = [];
  for (const { at, page } of await playTurn(loadCapture('commentary'))) {
    const now = standing(page.presentation!.rows);
    void (assertOnlyAdded(before, now, `${at} ms`), (before = now));
  }
  assert.ok(before.length > 10);
});

test('the live line names the action in progress, and a command or a file write is never a reply', () => {
  const live = (patch: Partial<ThreadLivePhaseInput>): ThreadLivePhaseInput => ({ working: 'working', tools: [], ...patch });
  const doing = (name: string, input: Record<string, unknown>) => threadLivePhase(live({ working: 'executing_tool' }), runningLabel(tool('x', name, input, { output: undefined })))?.label;
  const pending = (kind: 'thinking' | 'text', until?: number) => [{ id: 'p', kind, text: 'The release', since: 1, ...(until ? { until } : {}) }];
  assert.deepEqual(threadLivePhase(live({})), { kind: 'working', label: 'Working' });
  assert.deepEqual(threadLivePhase(live({ working: 'thinking' })), { kind: 'thinking', label: 'Thinking' });
  assert.deepEqual(threadLivePhase(live({ pending: pending('thinking', 5) })), { kind: 'working', label: 'Working' }, 'a finished thought is not thinking');
  assert.equal(threadLivePhase(live({ label: 'Planning 2 actions' }))?.label, 'Planning next steps');
  assert.equal(doing('Read', { file_path: '/repo/src/shared/thread-status.ts' }), 'Reading thread-status.ts');
  assert.equal(doing('Create', { file_path: '/repo/notes/hello.md', content: 'hello' }), 'Writing hello.md');
  assert.equal(doing('Execute', { command: 'npm test', summary: 'Run thread label tests' }), 'Running thread label tests');
  assert.equal(doing('Execute', { command: 'wc -l a', summary: 'Line counts of thread files' }), 'Running line counts of thread files');
  assert.equal(doing('Execute', { command: 'sleep 2; git log', summary: 'Pause and list recent commits' }), 'Pausing and listing recent commits');
  assert.equal(doing('Execute', { command: 'rm -r a; git status', summary: 'Delete scratch folder and check git' }), 'Deleting scratch folder and checking git');
  assert.equal(threadLivePhase(live({ working: 'streaming_assistant_message' }))?.label, 'Working', 'nothing is written yet');
  assert.equal(threadLivePhase(live({ working: 'streaming_assistant_message', pending: pending('text') }))?.label, 'Writing reply');
  assert.equal(threadLivePhase(live({ working: 'streaming_assistant_message', pending: pending('text', 5) }))?.label, 'Working');
  assert.equal(threadLivePhase(live({ working: 'idle' })), undefined);
});
test('a blocking request, setup and retries own the live state over tools, text and thoughts', () => {
  const tools = [{ id: 'tool:x', name: 'Execute' }];
  const busy = 'Running npm test';
  assert.deepEqual(threadLivePhase({ working: 'executing_tool', tools, waiting: { kind: 'permission' } }, busy), { kind: 'blocked', label: 'Needs approval' });
  assert.equal(threadLivePhase({ working: 'waiting_for_tool_confirmation', tools, waiting: { kind: 'question' } })?.label, 'Waiting for your answer');
  assert.equal(threadLivePhase({ working: 'thinking', tools, waiting: { kind: 'spec' } })?.label, 'Awaiting review');
  assert.equal(threadLivePhase({ working: 'compacting_conversation', tools: [] }, busy)?.label, 'Compacting conversation');
  assert.equal(threadLivePhase({ working: 'thinking', label: 'Retrying in 4s…', tools: [] })?.label, 'Retrying in 4s…');
  assert.equal(threadLivePhase({ working: 'executing_tool', tools: [{ name: 'Read', session: 'child' }] })?.label, 'Working');
  assert.deepEqual(threadLivePhase({ working: 'executing_tool', tools: [{ name: 'Grep' }] }, 'Reading a.ts'), { kind: 'tool', label: 'Reading a.ts' });
});
