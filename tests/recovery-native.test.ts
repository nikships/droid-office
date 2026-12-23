import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/server/rust-engine.js';
import { buildWakeRequest, siblingAddressed, type WakePacket } from '../src/server/wake-filter.js';
import { parseUsageLimitScreen } from '../src/shared/limit-auto-continue.js';
test('the recovery parser agrees with the shared screen reader and excludes quoted or tool output', () => {
  const recovery = new Engine('recovery', { kind: 'limits' });
  const text = "You've reached your monthly Standard usage limit (resets in 1 hr 23 mins 4 secs).";
  for (const rows of [
    [text],
    ['⛬ quoted', '', '', text],
    ['   ↳ tool', `      ${text}`],
    ['402 subscription exhausted'],
    ['Switched to Droid Core (GLM). You can retry your message.'],
    ['Your standard credit limits are exhausted. Choose how to continue:', '', '1. Switch to Droid Core', '', '↑↓ navigate, Enter select'],
    ['Error: usage_limit_reached'],
    ['Using Extra Usage for this session. Retry your message to continue.'],
  ]) {
    const { hit } = recovery.call<{ hit: unknown }>('screen', { rows });
    assert.deepEqual(hit ?? undefined, parseUsageLimitScreen(rows));
  }
  const active = recovery.call<{ hit?: unknown }>('screen', { rows: [text], activeTool: true });
  assert.equal(active.hit, undefined);
});
test('wake questions redact before truncation and preserve sibling boundaries', () => {
  const key = 'test-secret-value-that-spans-a-field-boundary';
  const sibling = { id: 'x', name: 'Byte 🐚', status: 'working', areas: ['path/ui.ts'], task: 'x'.repeat(205) + key };
  const packet: WakePacket = { channel: 'team_note', lead: { id: 'l', name: 'lead', tail: key + 'y'.repeat(1380) }, sender: { id: 'w', name: 'worker' }, teammates: [sibling], siblings: [sibling], message: { text: 'z'.repeat(2980) + key } };
  const { input, questions } = buildWakeRequest(packet, { routine: 0, total: 0 }, [key]);
  const request = JSON.stringify({ input, questions });
  assert.doesNotMatch(request, /test-secret|field-boundary/);
  assert.match(request, /redacted/);
  for (const [text, expected] of [
    ['megabyte', false],
    ['path/ui.tsx', false],
    ['file/path/ui.ts', false],
    ['path/ui.ts:7', true],
    ['Byte, check', true],
  ] as const) {
    assert.equal(siblingAddressed({ ...packet, message: { text } }, sibling), expected, text);
  }
});
test('an intervening approval cancels the pending continuation and a stopped timer cannot fire', () => {
  const service = new Engine('recovery', { kind: 'limits' });
  const observed = { key: 'floor', id: 'worker', factory: {}, settings: { on: true, resumeOn: 'either', droidCoreFallback: 'allow' }, status: 'done', model: { id: 'standard' }, now: 1000 };
  const { pause } = service.call<{ pause: { ticket: number } }>('inspect', { ...observed, hit: { tier: 'standard', kind: 'limit_hit', resetDelayMs: 1000 } });
  const plan = service.call<{ fireAt: number }>('timer', observed);
  assert.ok(plan.fireAt > observed.now);
  assert.deepEqual(service.call('timer', observed), { keep: true });
  const request = { ...observed, ticket: pause.ticket, now: plan.fireAt };
  assert.deepEqual(service.call('evaluate', request), { tier: 'standard', target: observed.model });
  assert.equal(service.call('confirm', { ...request, tier: 'standard', asking: true }), null);
  assert.equal(service.call('valid', request), false);
  service.call('stop');
  assert.equal(service.call('timerFired', plan.fireAt), null);
});
