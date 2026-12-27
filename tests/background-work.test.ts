import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ThreadLiveTracker } from '../src/server/thread-live.js';
import { pendingExecutes } from '../src/server/worker-runtime/background.js';

const awaitingExecute = (session: string, now: number, file: string) => pendingExecutes(session, now, file).length > 0;
import { threadLivePhase, WORDLESS } from '../src/shared/thread-live.js';

test('only a live, current Execute with an owed wake holds the worker', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'worker-background-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'background-processes.json');
  const now = Date.now();
  const row = { pid: process.pid, parentPid: process.ppid, sessionId: 'session', toolUseId: 'execute-id', startTime: now - 500, updateStop: 'owes_completion' };
  const check = (patch: Record<string, unknown>) => {
    writeFileSync(file, JSON.stringify({ processes: [{ ...row, ...patch }] }));
    return awaitingExecute('session', now, file);
  };
  assert.equal(awaitingExecute('session', now, file), false);
  assert.equal(check({}), true);
  assert.deepEqual(pendingExecutes('session', now, file), [{ pid: process.pid, toolUseId: 'execute-id', startTime: now - 500 }]);
  for (const patch of [{ sessionId: 'another' }, { updateStop: undefined }, { updateStop: 'underway' }, { pid: -1 }, { parentPid: 0 }, { startTime: now - 7200000 }, { toolUseId: undefined }]) assert.equal(check(patch), false);
  writeFileSync(file, '{"processes":');
  assert.equal(awaitingExecute('session', now, file), false);
});

test('background phase stays active without asking for input and clears on the wake', async () => {
  const tracker = new ThreadLiveTracker();
  const inputs = { status: 'working' as const, background: true, sessionId: 'session', activeTool: new Map() };
  const { live } = await tracker.compute('id', inputs, { entries: [] });
  assert.equal(live.status, 'pondering');
  assert.deepEqual(live.phase, { kind: 'operation', label: 'Waiting for background work' });
  const waits = { working: 'awaiting_background_work', tools: [] };
  assert.equal(threadLivePhase(waits, 'Running sleep')?.label, live.phase?.label);
  assert.equal(threadLivePhase({ ...waits, label: 'Retry 2' })?.label, 'Retry 2');
  assert.equal(threadLivePhase({ ...waits, waiting: { kind: 'question' } })?.kind, 'blocked');
  assert.deepEqual((await tracker.compute('id', { ...inputs, background: false }, { entries: [] })).live.phase, WORDLESS);
  assert.equal((await tracker.compute('id', { ...inputs, status: 'done' }, { entries: [] })).live.phase, undefined);
});
