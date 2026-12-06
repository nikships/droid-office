import assert from 'node:assert/strict';
import test from 'node:test';

import {
  contextBreakdownSegments,
  contextUsagePercent,
  contextUsageTone,
  defaultRewindForkTitle,
  filterDaemonMcpServers,
  formatByteSize,
  formatContextPillLabel,
  formatElapsedCompact,
  formatPrettyJson,
  formatTokenCount,
  handoffLabel,
  isDaemonRuntime,
  isHandingOff,
  isLocalAgentWorker,
  mcpSummaryTone,
  safeExternalUrl,
} from '../src/client/daemon-rpc.js';
import { liveFrom } from '../src/client/ui/thread-live-view.js';

test('runtime & local agent predicates distinguish daemon, pty, handoff, cloud, ssh, shell, remote', () => {
  assert.equal(isDaemonRuntime({ runtime: 'daemon' }), true);
  assert.equal(isDaemonRuntime({ runtime: 'pty' }), false);
  assert.equal(isDaemonRuntime({ runtime: 'handing_off_to_pty' }), false);
  assert.equal(isDaemonRuntime(undefined), false);

  assert.equal(isHandingOff({ runtime: 'handing_off_to_pty' }), true);
  assert.equal(isHandingOff({ runtime: 'handing_off_to_daemon' }), true);
  assert.equal(isHandingOff({ runtime: 'daemon' }), false);
  assert.equal(isHandingOff({ runtime: 'pty' }), false);

  assert.equal(handoffLabel('handing_off_to_pty'), 'Handing off to Raw TTY…');
  assert.equal(handoffLabel('handing_off_to_daemon'), 'Returning to Native Thread…');
  assert.equal(handoffLabel('daemon'), '');

  assert.equal(isLocalAgentWorker({ kind: 'agent' }), true);
  assert.equal(isLocalAgentWorker({ kind: 'shell' }), false);
  assert.equal(isLocalAgentWorker({ kind: 'agent', cloud: { sessionId: 's1', computerId: 'c1', computerName: 'Box', url: 'https://app.factory.ai' } }), false);
  assert.equal(isLocalAgentWorker({ kind: 'agent', ssh: { computerId: 'c1', computerName: 'Box' } }), false);
  assert.equal(isLocalAgentWorker({ kind: 'agent', remote: true }), false);
  assert.equal(isLocalAgentWorker(undefined), false);
});

test('context usage formatting, percentages, tones, and breakdown segments', () => {
  assert.equal(formatTokenCount(0), '0');
  assert.equal(formatTokenCount(-5), '0');
  assert.equal(formatTokenCount(850), '850');
  assert.equal(formatTokenCount(1_200), '1.2k');
  assert.equal(formatTokenCount(9_000), '9k');
  assert.equal(formatTokenCount(42_100), '42k');
  assert.equal(formatTokenCount(1_250_000), '1.3M');

  assert.equal(contextUsagePercent(42_000, 200_000), 21);
  assert.equal(contextUsagePercent(250_000, 200_000), 100);
  assert.equal(contextUsagePercent(10, 0), 0);

  assert.equal(contextUsageTone(70), 'healthy');
  assert.equal(contextUsageTone(71), 'warn');
  assert.equal(contextUsageTone(85), 'warn');
  assert.equal(contextUsageTone(86), 'critical');

  assert.equal(formatContextPillLabel({ modelId: 'claude-opus-4-6', usedTokens: 42_000, contextBudget: 200_000, freeTokens: 158_000 }), '42k / 200k · 21%');

  const segments = contextBreakdownSegments({
    modelId: 'claude-opus-4-6',
    usedTokens: 50_000,
    contextBudget: 200_000,
    freeTokens: 150_000,
    categories: [
      { name: 'System', tokens: 10_000, colorKey: 'system' },
      { name: 'Empty', tokens: 0 },
      { name: 'Messages', tokens: 40_000, colorKey: 'messages' },
    ],
  });
  assert.equal(segments.length, 2);
  assert.deepEqual(segments[0], { name: 'System', tokens: 10_000, percent: 5, colorKey: 'system' });
  assert.deepEqual(segments[1], { name: 'Messages', tokens: 40_000, percent: 20, colorKey: 'messages' });
});

test('byte sizes, elapsed timers, rewind titles, JSON pretty-printing, and external URL sanitization', () => {
  assert.equal(formatByteSize(0), '0 B');
  assert.equal(formatByteSize(512), '512 B');
  assert.equal(formatByteSize(4096), '4.0 KB');
  assert.equal(formatByteSize(2 * 1024 * 1024), '2.0 MB');

  assert.equal(formatElapsedCompact(10_000, 15_000), '5s');
  assert.equal(formatElapsedCompact(0, 125_000), '2m 5s');
  assert.equal(formatElapsedCompact(0, 3_600_000), '1h');
  assert.equal(formatElapsedCompact(0, 3_900_000), '1h 5m');

  assert.equal(defaultRewindForkTitle(undefined), 'Rewind fork');
  assert.equal(defaultRewindForkTitle('Fix login bug\nsecond line'), 'Rewind: Fix login bug');
  const longPrompt = 'a'.repeat(80);
  assert.equal(defaultRewindForkTitle(longPrompt).endsWith('…'), true);

  assert.deepEqual(formatPrettyJson('{"a":1,"b":[2,3]}'), {
    formatted: '{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}',
    isJson: true,
  });
  assert.deepEqual(formatPrettyJson('plain text output'), { formatted: 'plain text output', isJson: false });
  assert.deepEqual(formatPrettyJson('{broken json}'), { formatted: '{broken json}', isJson: false });

  assert.equal(safeExternalUrl('https://github.com/nikships/droid-office/pull/1'), 'https://github.com/nikships/droid-office/pull/1');
  assert.equal(safeExternalUrl('http://localhost:4600'), 'http://localhost:4600/');
  assert.equal(safeExternalUrl('javascript:alert(1)'), undefined);
  assert.equal(safeExternalUrl('not-a-url'), undefined);
});

test('filterDaemonMcpServers hides colliding user droid-office when built-in session server exists and pins built-in first', () => {
  const servers = filterDaemonMcpServers([
    { name: 'linear', serverType: 'http', status: 'connected' },
    { name: 'droid-office', serverType: 'http', status: 'disconnected' },
    { name: 'droid-office-session', serverType: 'http', status: 'connected', builtIn: true },
    { name: 'firecrawl', serverType: 'sse', status: 'needs_auth' },
  ]);
  assert.deepEqual(
    servers.map((s) => ({ name: s.name, displayName: s.displayName, builtIn: s.builtIn })),
    [
      { name: 'droid-office-session', displayName: 'Droid Office', builtIn: true },
      { name: 'firecrawl', displayName: undefined, builtIn: undefined },
      { name: 'linear', displayName: undefined, builtIn: undefined },
    ],
  );

  assert.equal(mcpSummaryTone({ total: 3, connected: 3, failing: 0, needsAuth: 0 }), 'ok');
  assert.equal(mcpSummaryTone({ total: 3, connected: 2, failing: 0, needsAuth: 1 }), 'warn');
  assert.equal(mcpSummaryTone({ total: 3, connected: 1, failing: 1, needsAuth: 1 }), 'bad');
  assert.equal(mcpSummaryTone(undefined), 'ok');
});

test('liveFrom parses full daemon thread.live frames including text stream, context, queue, prompts, mcpSummary, setup, and backgroundProcesses', () => {
  const parsed = liveFrom(
    {
      t: 'thread.live',
      workerId: 'w1',
      sessionId: 's1',
      live: {
        rev: 4,
        at: 1_000,
        runtime: 'daemon',
        status: 'working',
        working: 'streaming',
        after: 'entry-3',
        stream: { kind: 'text', text: 'Streaming reply **bold**', since: 900, messageId: 'msg-4' },
        tools: [],
        settings: { model: 'claude-opus-4-6', reasoningEffort: 'high', interactionMode: 'spec' },
        context: { modelId: 'claude-opus-4-6', usedTokens: 64_000, contextBudget: 200_000, freeTokens: 136_000 },
        queue: {
          steering: [{ requestId: 'q-steer', text: 'Check tests first' }],
          queued: [{ requestId: 'q-next', text: 'Open PR after' }],
        },
        prompt: {
          kind: 'ask_user',
          requestId: 'p-1',
          questions: [{ index: 0, topic: 'Auth', question: 'Use OAuth?', options: ['Yes', 'No'], multiSelect: false }],
        },
        mcpSummary: { total: 4, connected: 3, failing: 0, needsAuth: 1 },
        setup: { running: true, lines: ['npm ci', 'done'] },
        backgroundProcesses: [{ id: 'bg-1', command: 'npm run dev', startedAt: 500, pid: 1234 }],
      },
    },
    'w1',
    's1',
    undefined,
    1_050,
  );

  assert.ok(parsed);
  assert.equal(parsed.runtime, 'daemon');
  assert.equal(parsed.skew, 50);
  assert.deepEqual(parsed.stream, { kind: 'text', text: 'Streaming reply **bold**', since: 900, messageId: 'msg-4' });
  assert.equal(parsed.settings?.interactionMode, 'spec');
  assert.equal(parsed.context?.usedTokens, 64_000);
  assert.equal(parsed.queue?.steering[0]?.requestId, 'q-steer');
  assert.equal(parsed.queue?.queued[0]?.requestId, 'q-next');
  assert.equal(parsed.prompt?.kind, 'ask_user');
  assert.equal(parsed.mcpSummary?.needsAuth, 1);
  assert.deepEqual(parsed.setup, { running: true, lines: ['npm ci', 'done'] });
  assert.equal(parsed.backgroundProcesses?.[0]?.pid, 1234);

  // Stale rev is ignored
  const stale = liveFrom({ t: 'thread.live', workerId: 'w1', sessionId: 's1', live: { rev: 4, at: 1_100, status: 'idle' } }, 'w1', 's1', parsed);
  assert.equal(stale, undefined);

  // PTY text stream without messageId is ignored, while thinking stream is accepted
  const ptyText = liveFrom({ t: 'thread.live', workerId: 'w1', sessionId: 's1', live: { rev: 5, at: 1_200, runtime: 'pty', status: 'working', stream: { kind: 'text', text: 'scraped', since: 1_100 } } }, 'w1', 's1', parsed);
  assert.equal(ptyText?.stream, undefined);
});
