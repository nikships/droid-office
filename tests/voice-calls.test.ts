import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { VoiceCallLedger } from '../src/server/voice-calls.js';
import { emptyTokens, voiceCost } from '../src/shared/voice-cost.js';
import { GEMINI_LIVE_MODEL } from '../src/shared/voice-relay.js';

const startedAt = Date.parse('2026-12-17T12:00:00Z');
const tokens = { ...emptyTokens(), inText: 2149, outAudio: 73, thoughts: 53 };
function fixture(t: TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), 'voice-calls-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let now = startedAt + 1000;
  const file = path.join(dir, 'voice-calls.json');
  const ledger = new VoiceCallLedger(file, GEMINI_LIVE_MODEL, () => now);
  return { file, ledger, tick: (ms: number) => (now += ms) };
}

test('cumulative reports price and persist one call without rolling back on a stale report', (t) => {
  const { file, ledger, tick } = fixture(t);
  const first = ledger.report('client-a', 'web', { call: 'call-first-123', startedAt, turns: 1, tokens });
  assert.equal(first?.cost, voiceCost(GEMINI_LIVE_MODEL, tokens));
  assert.equal(first?.via, 'web');
  tick(2000);
  const more = { ...tokens, inText: 4339, outAudio: 176, thoughts: 96 };
  ledger.report('client-a', 'web', { call: 'call-first-123', startedAt, turns: 2, tokens: more });
  ledger.save();
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(saved.v, 1);
  assert.equal(saved.calls.length, 1);
  assert.equal(saved.calls[0].turns, 2);
  const stale = ledger.report('client-a', 'web', { call: 'call-first-123', startedAt, turns: 1, tokens });
  assert.equal(stale?.turns, 2);
  assert.deepEqual(stale?.tokens, more);
  const ended = ledger.report('client-a', 'web', { call: 'call-first-123', startedAt, turns: 2, tokens: more, endedAt: startedAt + 8000 });
  assert.equal(ended?.endedAt, startedAt + 8000);
  const reloaded = new VoiceCallLedger(file, GEMINI_LIVE_MODEL, () => startedAt + 9000);
  assert.equal(reloaded.state().calls[0].cost, voiceCost(GEMINI_LIVE_MODEL, more));
  assert.equal(reloaded.state().today.calls, 1);
});

test('disconnect closes an open call at its last report, and a reconnect can resume it', (t) => {
  const { ledger, tick } = fixture(t);
  ledger.report('client-a', 'android', { call: 'call-resume-123', startedAt, turns: 0, tokens: emptyTokens() });
  tick(5000);
  ledger.disconnected('client-a');
  assert.equal(ledger.state().calls[0].endedAt, startedAt + 1000);
  assert.equal(ledger.state().calls[0].via, 'android');
  tick(1000);
  ledger.report('client-a', 'android', { call: 'call-resume-123', startedAt, turns: 1, tokens });
  assert.equal(ledger.state().calls[0].endedAt, undefined);
  ledger.disconnected('someone-else');
  assert.equal(ledger.state().calls[0].endedAt, undefined);
  ledger.report('client-a', 'android', { call: 'call-resume-123', startedAt, turns: 1, tokens, endedAt: startedAt + 20_000 });
  assert.equal(ledger.state().calls[0].endedAt, startedAt + 20_000);
});

test('malformed reports never create records, and a call open at shutdown closes on reload', (t) => {
  const { file, ledger } = fixture(t);
  for (const bad of [
    { call: 'short', startedAt, turns: 0, tokens: emptyTokens() },
    { call: 'call-valid-123', startedAt: startedAt + 120_000, turns: 0, tokens: emptyTokens() },
    { call: 'call-valid-123', startedAt, turns: -1, tokens: emptyTokens() },
    { call: 'call-valid-123', startedAt, turns: 0, tokens: { inText: -1 } },
    { call: 'call-valid-123', startedAt, turns: 0, tokens: emptyTokens(), endedAt: startedAt - 1 },
  ])
    assert.equal(ledger.report('client-a', 'quick-send', bad), undefined);
  assert.equal(ledger.state().calls.length, 0);
  ledger.report('client-a', 'quick-send', { call: 'call-open-123', startedAt, turns: 1, tokens });
  ledger.save();
  const reloaded = new VoiceCallLedger(file, GEMINI_LIVE_MODEL, () => startedAt + 5000);
  assert.equal(reloaded.state().calls[0].endedAt, startedAt + 1000);
  assert.equal(reloaded.state().calls[0].via, 'quick-send');
});
