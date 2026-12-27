import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { ThreadLiveTracker } from '../src/server/thread-live.js';
import { WorkerThreadReader } from '../src/server/worker-thread.js';

/** A real turn that was steered while its Script still ran, then stopped. The outcomes are its last three records. */
const RECORDS = readFileSync(new URL('./fixtures/thread-steer-stop.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n');
const PROMPT = 'd3ba204f-1f04-4250-ad97-ec7cc47abeed:0';
const STEER = 'ac024a29-542c-4112-af81-faae121b8f65:0';
const STARTED = Date.parse('2026-12-26T21:24:54.322Z');
const OUTCOME = RECORDS.findIndex((record) => record.includes('"agent_turn_outcome"'));

/** What a watching client gets after each record, from a worker whose hooks and background work still keep it busy. */
async function* watch(t: TestContext, records: readonly string[]) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'office-steer-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'session.jsonl');
  const reader = new WorkerThreadReader(dir);
  let now = STARTED;
  const tracker = new ThreadLiveTracker(() => now);
  for (let i = 0; i < records.length; i++) {
    now = (Date.parse(JSON.parse(records[i]).timestamp) || now) + 1;
    await writeFile(file, `${records.slice(0, i + 1).join('\n')}\n`);
    const page = await reader.read({ sessionId: 'session', cwd: dir, transcript: file }, undefined, true);
    const { live } = await tracker.compute('worker', { sessionId: 'session', status: 'working', workingSince: STARTED + 40, background: i >= OUTCOME, activeTool: new Map() }, page);
    yield { i, live, page, turns: page.presentation!.rows.filter((row) => row.kind === 'turn'), entries: page.entries };
  }
}

test('a turn that was steered and then stopped is one turn, and ends with its first outcome', async (t) => {
  for await (const { i, live, turns, entries } of watch(t, RECORDS)) {
    if (!i) continue;
    assert.deepEqual(
      turns.map((row) => [row.turnId, row.startedAt, row.label]),
      [[PROMPT, STARTED, i < OUTCOME ? 'Working' : 'Stopped after 9s']],
      `after record ${i}`,
    );
    assert.equal(!!live.phase, i < OUTCOME, `after record ${i}`);
    assert.equal(live.status === 'idle', i >= OUTCOME, `after record ${i}`);
    if (i === RECORDS.length - 1) assert.equal(entries.find((entry) => entry.id === STEER)?.text, 'Skip three, stop after two.');
  }
});

test('a turn that finishes with the prompts it took in has one outcome', async (t) => {
  for await (const { i, turns } of watch(
    t,
    RECORDS.map((record) => record.replace('"cancelled"', '"completed"')),
  ))
    if (i >= OUTCOME)
      assert.deepEqual(
        turns.map((row) => row.label),
        ['Worked for 9s'],
      );
});

test('a session opened again starts a new turn, even when the last one has no outcome', async (t) => {
  const left = RECORDS.slice(0, 5);
  const resumed = JSON.stringify({ type: 'message', id: 'resumed', timestamp: '2026-12-26T21:25:30.000Z', message: { role: 'user', content: [], visibility: 'user_only', hookEventName: 'SessionStart', hookMatcher: 'resume' } });
  const next = JSON.stringify({ type: 'message', id: 'next', timestamp: '2026-12-26T21:25:31.000Z', message: { role: 'user', content: [{ type: 'text', text: 'Start over.' }] } });
  let last: string[] = [];
  for await (const { turns } of watch(t, [...left, resumed, next])) last = turns.map((row) => `${row.turnId} ${row.label}`);
  assert.deepEqual(last, [`${PROMPT} Work details`, 'next:0 Working']);
});

test('a call its turn was still running when the owner stopped it did not fail, though Droid had said more since', async (t) => {
  const records = readFileSync(new URL('./fixtures/thread-stop-running-call.jsonl', import.meta.url), 'utf8')
    .trim()
    .split('\n');
  let last: unknown[] = [];
  for await (const { turns } of watch(t, records)) last = turns.map((row) => [row.label, row.failed]);
  assert.deepEqual(last, [['Stopped after 6s', 0]]);
});

test('a call the Stop cut off did not fail when Droid only says it was interrupted', async (t) => {
  const records = readFileSync(new URL('./fixtures/thread-stop-running-call.jsonl', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((record) => record.replace(/Tool execution (?:was )?\w+ by user/, 'Tool execution was interrupted'));
  assert.ok(records.some((record) => record.includes('Tool execution was interrupted"')));
  const seen = async (list: readonly string[]) => {
    let last: unknown[] = [];
    for await (const { turns } of watch(t, list)) last = turns.map((row) => [row.label, row.failed]);
    return last;
  };
  assert.deepEqual(await seen(records), [['Stopped after 6s', 0]]);
  const ended = records.map((record) => record.replace('"cancelled"', '"completed"'));
  assert.deepEqual(await seen(ended), [['Worked for 6s', 1]], 'only a stopped turn cuts its calls off');
});

test('while Droid waits for a Script that still runs, the live line names the call it waits on and the wait has no row', async (t) => {
  const records = readFileSync(new URL('./fixtures/thread-stop-running-call.jsonl', import.meta.url), 'utf8')
    .trim()
    .split('\n');
  const from = records.findIndex((record) => record.includes('"name": "WaitFor"'));
  const labels = new Set<string | undefined>();
  let steps: string[] = [];
  for await (const { i, live, page } of watch(t, records)) {
    if (i >= from && live.phase) labels.add(live.phase.label);
    steps = page.presentation!.rows.flatMap((row) => (row.kind === 'activity' ? row.blocks.flatMap((block) => (block.kind === 'tools' ? block.actions.map((action) => action.id) : [])) : []));
  }
  assert.ok(labels.has('Waiting four seconds then printing one'), [...labels].join(', '));
  assert.ok(![...labels].some((label) => /wait for/i.test(label ?? '')), [...labels].join(', '));
  assert.deepEqual(steps, ['tool:call_3d3e870b7b2313b0_2_1']);
});
