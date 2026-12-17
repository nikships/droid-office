import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actsOnlyOnOwner, Trace } from '../tools/voice-eval/checks.js';
import type { CallEvent } from '../tools/voice-eval/live.js';

// The eval logs each response as sent (`{ kind: 'tool-response', ...r }`), so scheduling sits beside `response`.
const silent = { id: 'old', name: 'ask_orchestrator', response: { result: 'The Orchestrator answered this together with the newer request.' }, scheduling: 'SILENT' as const };

test('the voice eval does not count a SILENT response as a reply Gemini got to speak', () => {
  const trace = new Trace([{ at: 1, kind: 'tool-response', ...silent }]);
  assert.equal(trace.replies.length, 0);
});

test('an ask after a SILENT response still counts as acting on the owner', () => {
  const events: CallEvent[] = [
    { at: 1, kind: 'owner-text', text: 'Ship it, and check the deploy.' },
    { at: 2, kind: 'tool-response', ...silent },
    { at: 3, kind: 'tool-call', id: 'c2', name: 'ask_orchestrator', args: { request: 'Check the deploy.' } },
  ];
  assert.equal(actsOnlyOnOwner().run(new Trace(events)), true);
});
