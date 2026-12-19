import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DroidSessionReader, lastCallContext } from '../src/server/droid-session.js';
import { clearFooter, sampleContext, sampleFooter } from '../src/server/worker-runtime/context-sample.js';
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
test('reads context beside the hooks’ conversation file, against the limit Droid compacts the session’s model at', async (t) => {
  const s = sessions();
  t.after(() => rmSync(s.root, { recursive: true, force: true }));
  const transcript = path.join(s.root, '-app', `${ID}.jsonl`);
  const asked: [string | undefined, boolean][] = [];
  const reader = new DroidSessionReader(
    s.root,
    (model, compacting) => (asked.push([model, compacting]), !compacting ? {} : model === 'custom:droidproxy:fable-5-2' ? { limit: 250_000, compacts: true, window: 872_000 } : { limit: 250_000, compacts: true }),
  );
  s.put('-app', ID, { model: 'custom:droidproxy:opus-5-5', lastCallTokenUsage: { inputTokens: 1506, outputTokens: 1830, cacheReadTokens: 105_692 } });
  assert.deepEqual(await reader.context(ID, transcript, '/app'), { used: 109_028, limit: 250_000, compacts: true });
  s.put('-app', ID, { model: 'custom:droidproxy:fable-5-2', lastCallTokenUsage: { inputTokens: 20_125 } });
  assert.deepEqual(await reader.context(ID, transcript, '/app'), { used: 20_125, limit: 250_000, compacts: true, window: 872_000 });
  s.put('-app', ID, { model: 'custom:droidproxy:fable-5-2', compactionThresholdCheckEnabled: false, lastCallTokenUsage: { inputTokens: 20_125 } });
  assert.deepEqual(await reader.context(ID, transcript, '/app'), { used: 20_125 }, 'with its threshold check off the session has no compaction limit');
  assert.deepEqual(
    asked,
    [
      ['custom:droidproxy:opus-5-5', true],
      ['custom:droidproxy:fable-5-2', true],
      ['custom:droidproxy:fable-5-2', false],
    ],
    'the limit is looked up for the session’s own model',
  );
  s.put('-app', ID, { model: 'custom:droidproxy:fable-5-2' });
  assert.equal(await reader.context(ID, transcript, '/app'), undefined, 'no last call, no reading');
});
test('without a hook path, context searches the sessions folder for a session, retries a miss after 30 seconds, and keeps what it found', async (t) => {
  const s = sessions();
  t.after(() => rmSync(s.root, { recursive: true, force: true }));
  let now = 0;
  const reader = new DroidSessionReader(
    s.root,
    () => ({ limit: 250_000, compacts: true }),
    () => now,
  );
  const OTHER = '99999999-2222-3333-4444-555555555555';
  assert.equal(await reader.context(OTHER, undefined, '/app'), undefined);
  s.put('-elsewhere', OTHER, { lastCallTokenUsage: { inputTokens: 5 } });
  now = 29_000;
  assert.equal(await reader.context(OTHER, undefined, '/app'), undefined, 'a miss is not searched for again at once');
  now = 30_000;
  assert.deepEqual(await reader.context(OTHER, undefined, '/app'), { used: 5, limit: 250_000, compacts: true }, 'a file Droid writes after the first look is found later');
  s.put('-filed-elsewhere', ID, { lastCallTokenUsage: { inputTokens: 7 } });
  assert.deepEqual(await reader.context(ID, undefined, '/app'), { used: 7, limit: 250_000, compacts: true });
  s.put('-filed-elsewhere', ID, { lastCallTokenUsage: { inputTokens: 8 } });
  assert.equal((await reader.context(ID, undefined, '/app'))?.used, 8, 'the found file is remembered');
});
test('context sampling reads while a turn runs and briefly after it ends, keeps its reading through failed reads, and starts over for a new session', async () => {
  const info = { id: 'w', sessionId: 'one', status: 'working' } as WorkerInfo;
  const w: Parameters<typeof sampleContext>[0] = { info, transcript: '/t/one.jsonl' };
  const reads: string[] = [];
  let next: ContextUsage | undefined = { used: 1000, limit: 250_000 };
  let changes = 0;
  const tick = async (now: number) => {
    sampleContext(w, now, { read: async (id) => (reads.push(id), next), current: () => true, changed: () => void changes++ });
    await new Promise((resolve) => setImmediate(resolve));
  };
  await tick(0);
  assert.deepEqual([info.context, changes], [{ used: 1000, limit: 250_000 }, 1]);
  await tick(1000);
  assert.equal(reads.length, 1, 'no tight poll');
  next = undefined;
  await tick(2000);
  assert.deepEqual(info.context, { used: 1000, limit: 250_000 }, 'a missing or half-written file keeps the last reading');
  info.status = 'done';
  await tick(4000);
  next = { used: 2500, limit: 250_000 };
  await tick(6000);
  assert.equal(info.context?.used, 2500, 'a last call flushed after the turn ends still lands');
  await tick(8000);
  await tick(60_000);
  assert.equal(reads.length, 4, 'once the turn’s last reading lands, nothing more is read at rest');
  info.status = 'working';
  await tick(62_000);
  info.status = 'done';
  await tick(64_000);
  await tick(66_000);
  await tick(68_000);
  await tick(70_000);
  await tick(90_000);
  assert.equal(reads.length, 8, 'with nothing new after a turn, reading stops after a few seconds');
  info.sessionId = 'two';
  next = undefined;
  await tick(90_500);
  assert.deepEqual([info.context, reads.at(-1)], [undefined, 'two'], 'a new session drops the old reading at once');
});
test('the footer share is held while the footer is covered, reset by a new session, and cleared when the terminal stops', () => {
  const info = { id: 'w', sessionId: 'one', status: 'working' } as WorkerInfo;
  const w: Parameters<typeof sampleFooter>[0] = { info };
  assert.deepEqual([sampleFooter(w, 93, 0), info.contextPercent], [true, 93]);
  assert.equal(sampleFooter(w, 93, 1000), false, 'an unchanged share does not emit');
  assert.deepEqual([sampleFooter(w, undefined, 30_000), info.contextPercent], [false, 93], 'a covered footer keeps its share for a while');
  assert.deepEqual([sampleFooter(w, undefined, 61_000), info.contextPercent], [true, undefined], 'and then lets it go');
  sampleFooter(w, 40, 62_000);
  info.sessionId = 'two';
  assert.deepEqual([sampleFooter(w, undefined, 62_500), info.contextPercent], [true, undefined], 'a new session never shows the old one’s share');
  sampleFooter(w, 12, 63_000);
  assert.deepEqual([clearFooter(w), info.contextPercent, clearFooter(w)], [true, undefined, false]);
});
