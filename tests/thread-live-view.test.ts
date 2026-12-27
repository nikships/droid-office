import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openingPrompt } from '../src/client/thread-startup.js';
import { LiveStep, liveFrom, OUT_OF_STEP_MS } from '../src/client/ui/thread-live-view.js';
import type { WorkerInfo } from '../src/shared/protocol.js';

const SESSION = 'e6b68fa3-5d2c-4037-80a2-9600d27b72df';
const PROMPT = 'prompt:85b5fe1a6bc3:1798317735851';
const ENTRY = '01ef0f0d-c853-424a-98ef-047f5c602b9a:0';
const frame = (live: Record<string, unknown>, sessionId = SESSION) => ({ t: 'thread.live', workerId: '85b5fe1a6bc3', sessionId, live: { at: 1798317736328, status: 'pondering', working: 'working', tools: [], ...live } });
const read = (msg: unknown, previous?: ReturnType<typeof liveFrom>) => liveFrom(msg, '85b5fe1a6bc3', SESSION, previous, 1798317736400);

test('a turn goes from its prompt, through text that is still growing, to being over', () => {
  const opening = read(frame({ rev: 1, prompt: { id: PROMPT, text: 'Explain a hash map', since: 1798317735851 }, phase: { kind: 'working', label: 'Working' } }));
  assert.deepEqual([opening?.prompt, opening?.pending, opening?.landed, opening?.phase?.kind], [{ id: PROMPT, text: 'Explain a hash map' }, [], {}, 'working']);
  const pending = [{ id: 'pending:1798317740637:1', kind: 'text', text: '## What a hash map is', since: 1798317740637 }];
  const writing = read(frame({ rev: 7, after: ENTRY, pending, landed: { [PROMPT]: ENTRY }, phase: { kind: 'reply', label: 'Writing reply' } }), opening);
  assert.deepEqual([writing?.prompt, writing?.pending, writing?.landed, writing?.after, writing?.phase?.kind], [undefined, pending, { [PROMPT]: ENTRY }, ENTRY, 'reply']);
  const over = read(frame({ rev: 9 }), writing);
  assert.deepEqual([over?.phase, over?.pending], [undefined, []]);
});
test('live state that is late or of another session changes nothing', () => {
  const shown = read(frame({ rev: 7 }));
  for (const late of [frame({ rev: 7 }), frame({ rev: 6 }), frame({ rev: 8 }, 'another-session'), { ...frame({ rev: 8 }), workerId: 'other' }]) assert.equal(read(late, shown), undefined);
});
test('a new worker opens with the prompt it was hired with, and only while it is new', () => {
  const hired = { kind: 'agent', status: 'starting', createdAt: 1000, prompt: ' Fix the build ' } as WorkerInfo;
  assert.equal(openingPrompt(hired, 2000), 'Fix the build');
  assert.equal(openingPrompt({ ...hired, prompt: '  ' }, 2000), undefined);
  assert.equal(openingPrompt({ ...hired, status: 'exited' }, 2000), undefined);
  assert.equal(openingPrompt(hired, 1000 + 60 * 60 * 1000), undefined);
});

test('live state that stays behind the transcript is given up, one that catches up is not', () => {
  const step = new LiveStep();
  assert.deepEqual([step.lost(true, 0), step.lost(false, 100), step.lost(false, 400), step.lost(true, 500)], [false, false, false, false]);
  assert.deepEqual([step.lost(false, 1000), step.lost(false, 999 + OUT_OF_STEP_MS), step.lost(false, 1000 + OUT_OF_STEP_MS), step.lost(true, 9000)], [false, false, true, false]);
});
