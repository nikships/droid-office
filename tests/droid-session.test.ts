import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DroidSessionReader, lastCallContext } from '../src/server/droid-session.js';
import { sampleContext } from '../src/server/worker-runtime/context-sample.js';
import type { WorkerInfo } from '../src/shared/protocol.js';
import type { ContextUsage } from '../src/shared/thread-live.js';
const ID = '11111111-2222-3333-4444-555555555555';
function sessions(): { root: string; put(dir: string, id: string, body: unknown): void } {
  const root = mkdtempSync(path.join(tmpdir(), 'droid-sessions-'));
  return {
    root,
    put(dir, id, body) {
      void (mkdirSync(path.join(root, dir), { recursive: true }), writeFileSync(path.join(root, dir, `${id}.settings.json`), typeof body === 'string' ? body : JSON.stringify(body)));
    },
  };
}
test('reads the model and effort droid recorded for the session in the working directory', async (t) => {
  const s = sessions();
  void (t.after(() => rmSync(s.root, { recursive: true, force: true })), s.put('-Users-nik-repos-app', ID, { model: 'claude-sonnet-5-5', reasoningEffort: 'high' }));
  const seen = await new DroidSessionReader(s.root).read(ID, '/Users/nik/repos/app');
  assert.deepEqual(seen, { model: 'claude-sonnet-5-5', effort: 'high' });
});
test('finds the session in whichever directory droid filed it under', async (t) => {
  const s = sessions();
  void (t.after(() => rmSync(s.root, { recursive: true, force: true })), s.put('some-other-spelling', ID, { model: 'custom:droidproxy:opus-5' }));
  const seen = await new DroidSessionReader(s.root).read(ID, '/Users/nik/repos/app/.droid-office/worktrees/pixel');
  assert.deepEqual(seen, { model: 'custom:droidproxy:opus-5' });
});
test('sees a model change on the next read', async (t) => {
  const s = sessions();
  t.after(() => rmSync(s.root, { recursive: true, force: true }));
  const reader = new DroidSessionReader(s.root);
  void (s.put('-app', ID, { model: 'glm-5', reasoningEffort: 'low' }), assert.equal((await reader.read(ID, '/app'))?.model, 'glm-5'), s.put('-app', ID, { model: 'kimi-k2.6' }));
  assert.deepEqual(await reader.read(ID, '/app'), { model: 'kimi-k2.6' });
});
test('says nothing for a missing, unreadable or model-less session, or an unsafe id', async (t) => {
  const s = sessions();
  t.after(() => rmSync(s.root, { recursive: true, force: true }));
  const reader = new DroidSessionReader(s.root);
  void (assert.equal(await reader.read(ID, '/app'), undefined), s.put('-app', ID, '{ not json'), assert.equal(await reader.read(ID, '/app'), undefined), s.put('-app', ID, { reasoningEffort: 'high' }));
  void (assert.equal(await reader.read(ID, '/app'), undefined), assert.equal(await reader.read('../../etc/passwd', '/app'), undefined));
});
test('ignores an effort the office does not know', async (t) => {
  const s = sessions();
  void (t.after(() => rmSync(s.root, { recursive: true, force: true })), s.put('-app', ID, { model: 'glm-5', reasoningEffort: 'off' }));
  assert.deepEqual(await new DroidSessionReader(s.root).read(ID, '/app'), { model: 'glm-5' });
});
test('reads the settings next to the conversation file its hooks named, and only inside the sessions folder', async (t) => {
  const s = sessions();
  const outside = mkdtempSync(path.join(tmpdir(), 'droid-outside-'));
  void (t.after(() => void (rmSync(s.root, { recursive: true, force: true }), rmSync(outside, { recursive: true, force: true }))), s.put('-where-hooks-said', ID, { model: 'glm-5' }));
  s.put('-app', ID, { model: 'kimi-k2.6' });
  const reader = new DroidSessionReader(s.root);
  assert.deepEqual(await reader.read(ID, '/app', path.join(s.root, '-where-hooks-said', `${ID}.jsonl`)), { model: 'glm-5' });
  writeFileSync(path.join(outside, `${ID}.settings.json`), JSON.stringify({ model: 'claude-sonnet-5-5' }));
  assert.deepEqual(await new DroidSessionReader(s.root).read(ID, '/app', path.join(outside, `${ID}.jsonl`)), { model: 'kimi-k2.6' }, 'a file outside the sessions folder is never read');
  assert.deepEqual(await new DroidSessionReader(s.root).read(ID, '/app', path.join(s.root, '-where-hooks-said', 'other.jsonl')), { model: 'kimi-k2.6' }, "another session's file is not this one's");
});
test('context is the last call’s input, cached and newly cached tokens plus its output, missing fields counting as none', () => {
  const cases: [unknown, number | undefined][] = [
    [{ lastCallTokenUsage: { inputTokens: 1506, outputTokens: 1830, cacheReadTokens: 105_692 } }, 109_028],
    [{ lastCallTokenUsage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 100, cacheCreationTokens: 50 } }, 165],
    [{ lastCallTokenUsage: { cacheReadTokens: 42_000 } }, 42_000],
    [{ lastCallTokenUsage: { inputTokens: -5, outputTokens: 'many', cacheReadTokens: 2.5 } }, undefined],
    [{ lastCallTokenUsage: {} }, undefined],
    [{ tokenUsage: { inputTokens: 9_000_000 } }, undefined],
    [{ lastCallTokenUsage: [1, 2] }, undefined],
    [null, undefined],
  ];
  for (const [raw, used] of cases) assert.equal(lastCallContext(raw), used, JSON.stringify(raw));
});
test('reads context beside the hooks’ conversation file, with the window only when the model declares one', async (t) => {
  const s = sessions();
  t.after(() => rmSync(s.root, { recursive: true, force: true }));
  const transcript = path.join(s.root, '-app', `${ID}.jsonl`);
  const limits: Record<string, number> = { 'custom:droidproxy:fable-5-2': 872_000 };
  const reader = new DroidSessionReader(s.root, (model) => limits[model]);
  s.put('-app', ID, { model: 'custom:droidproxy:opus-5-5', lastCallTokenUsage: { inputTokens: 1506, outputTokens: 1830, cacheReadTokens: 105_692 } });
  assert.deepEqual(await reader.context(ID, transcript), { used: 109_028 }, 'an unknown window is left out, never guessed');
  s.put('-app', ID, { model: 'custom:droidproxy:fable-5-2', lastCallTokenUsage: { inputTokens: 20_125 } });
  assert.deepEqual(await reader.context(ID, transcript), { used: 20_125, limit: 872_000 });
  s.put('-app', ID, { model: 'custom:droidproxy:fable-5-2' });
  assert.equal(await reader.context(ID, transcript), undefined, 'no last call, no reading');
  assert.equal(await reader.context(ID, undefined), undefined, 'without the hooks’ path it does not search the sessions folder');
});
test('context sampling reads while a turn runs, once after it ends, and starts over for a new session', async () => {
  const info = { id: 'w', sessionId: 'one', status: 'working' } as WorkerInfo;
  const w: Parameters<typeof sampleContext>[0] = { info, transcript: '/t/one.jsonl' };
  const reads: string[] = [];
  let next: ContextUsage | undefined = { used: 1000 };
  let changes = 0;
  const tick = async (now: number) => {
    sampleContext(w, now, { read: async (id) => (reads.push(id), next), current: () => true, changed: () => void changes++ });
    await new Promise((resolve) => setImmediate(resolve));
  };
  await tick(0);
  assert.deepEqual([info.context, changes], [{ used: 1000 }, 1]);
  await tick(1000);
  assert.equal(reads.length, 1, 'no tight poll');
  next = { used: 2000, limit: 200_000 };
  await tick(2000);
  assert.deepEqual(info.context, { used: 2000, limit: 200_000 });
  info.status = 'done';
  next = { used: 2500, limit: 200_000 };
  await tick(4000);
  await tick(6000);
  await tick(60_000);
  assert.deepEqual([reads.length, info.context?.used], [3, 2500], 'one read after the turn, then none while idle');
  info.sessionId = 'two';
  next = undefined;
  await tick(60_500);
  assert.deepEqual([info.context, reads.at(-1)], [undefined, 'two'], 'a new session (a compaction starts one) drops the old reading at once');
});
