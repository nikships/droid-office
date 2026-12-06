import './helpers/neutral-shell.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { BLOCKING_TOOL_MS, detectBlockingTool, resolveWorkerQueue, type ActiveToolCall, type SentPendingMessage } from '../src/server/worker-queue.js';
import { readDroidPending, readDroidQueue } from '../src/shared/droid-queue.js';

function droidBoxRows(above: string[], busy = true): string[] {
  return [
    '  ● Executing command...',
    ...above,
    busy ? '  ⠋ Working… (Press ESC to stop · Enter to steer · Ctrl+Enter to queue)' : '  Ready',
    '╭──────────────────────────────────────────────╮',
    '│ >                                            │',
    '╰──────────────────────────────────────────────╯',
  ];
}

test('readDroidPending parses Steering and Queued groups, review mode, overflow counts, and anti-spoofing', () => {
  const rows = droidBoxRows([
    '   Steering messages:',
    '   Stop editing config.ts…',
    '   +1 more steering item',
    '   Queued messages:',
    '   Run the full test suite after this turn (2 more lines)',
    '   +2 more queued items',
    '   Ctrl+R to modify queue · Ctrl+G to pull top · Ctrl+X to clear queue',
  ]);

  const snap = readDroidPending(rows);
  assert.ok(snap);
  assert.equal(snap.reviewActive, false);
  assert.equal(snap.moreSteering, 1);
  assert.equal(snap.moreQueued, 2);
  assert.deepEqual(snap.items, [
    { group: 'steering', text: 'Stop editing config.ts', cut: true, more: 0 },
    { group: 'queued', text: 'Run the full test suite after this turn', cut: false, more: 2 },
  ]);

  // Existing readDroidQueue ignores "+N more queued items" overflow rows while returning queued rows.
  assert.deepEqual(readDroidQueue(rows), [{ text: 'Run the full test suite after this turn', cut: false, more: 2 }]);

  const reviewRows = droidBoxRows(['   Queued messages:', '   Check coverage', '   ↑↓ scroll · Enter send now · Ctrl+D delete · Esc/Ctrl+R exit']);
  const reviewSnap = readDroidPending(reviewRows);
  assert.ok(reviewSnap);
  assert.equal(reviewSnap.reviewActive, true);
  assert.deepEqual(reviewSnap.items, [{ group: 'queued', text: 'Check coverage', cut: false, more: 0 }]);

  // Real Droid HintSegments renders three spaces ("   ") rather than " · " between segments.
  const realReviewRows = droidBoxRows(['   Queued messages:', '   Check coverage', '   ↑↓ scroll   Enter send now   Ctrl+D delete   Esc/Ctrl+R exit']);
  const realReviewSnap = readDroidPending(realReviewRows);
  assert.ok(realReviewSnap);
  assert.equal(realReviewSnap.reviewActive, true);
  assert.deepEqual(realReviewSnap.items, [{ group: 'queued', text: 'Check coverage', cut: false, more: 0 }]);
  assert.deepEqual(readDroidQueue(realReviewRows), [{ text: 'Check coverage', cut: false, more: 0 }]);

  // Narrow terminal widths wrap hint footers across two rows without turning the upper hint row into a queued item.
  const wrappedReviewRows = droidBoxRows(['   Queued messages:', '   Narrow item', '   ↑↓ scroll   Enter send now   Ctrl+D delete', '   Esc/Ctrl+R exit']);
  const wrappedSnap = readDroidPending(wrappedReviewRows);
  assert.ok(wrappedSnap);
  assert.equal(wrappedSnap.reviewActive, true);
  assert.deepEqual(wrappedSnap.items, [{ group: 'queued', text: 'Narrow item', cut: false, more: 0 }]);
  assert.deepEqual(readDroidQueue(wrappedReviewRows), [{ text: 'Narrow item', cut: false, more: 0 }]);

  // A busy screen with a queue heading but a torn/unrecognized footer returns undefined rather than falsely claiming an empty queue.
  const tornBusyRows = droidBoxRows(['   Queued messages:', '   Still waiting in Droid']);
  assert.equal(readDroidPending(tornBusyRows), undefined);
  assert.equal(readDroidQueue(tornBusyRows), undefined);

  // Quoted labels without a busy turn spinner are ignored.
  const idleQuoted = droidBoxRows(['   Queued messages:', '   Quoted in assistant prose', '   Ctrl+R to modify queue · Ctrl+G to pull top · Ctrl+X to clear queue'], false);
  assert.deepEqual(readDroidPending(idleQuoted), { items: [], moreSteering: 0, moreQueued: 0, reviewActive: false });
  assert.equal(readDroidPending(['plain shell output']), undefined);
});

test('resolveWorkerQueue merges hook outbox, enriched Droid TUI items, and in-flight pastes', () => {
  const sent: SentPendingMessage[] = [{ id: 1, text: 'Run the full test suite after this turn\nand check lint\nand check types', group: 'queued', at: 1_000 }];
  const rows = droidBoxRows([
    '   Steering messages:',
    '   Typed directly in TUI…',
    '   Queued messages:',
    '   Run the full test suite after this turn (2 more lines)',
    '   Ctrl+R to modify queue · Ctrl+G to pull top · Ctrl+X to clear queue',
  ]);
  const state = resolveWorkerQueue({
    outbox: ['First hook notice'],
    sent,
    inFlight: [{ text: 'Still pasting queued prompt', queued: true }],
    rows,
    now: 2_000,
  });

  assert.equal(state.count, 4);
  assert.deepEqual(
    state.items.map((i) => ({ index: i.index, source: i.source, delivery: i.delivery, preview: i.preview, text: i.text })),
    [
      { index: 1, source: 'outbox', delivery: 'next_step', preview: false, text: 'First hook notice' },
      { index: 2, source: 'droid', delivery: 'steering', preview: true, text: 'Typed directly in TUI' },
      {
        index: 3,
        source: 'droid',
        delivery: 'after_turn',
        preview: false,
        text: 'Run the full test suite after this turn\nand check lint\nand check types',
      },
      { index: 4, source: 'droid', delivery: 'after_turn', preview: false, text: 'Still pasting queued prompt' },
    ],
  );
});

test('detectBlockingTool flags watch commands immediately and long-running tools after BLOCKING_TOOL_MS', () => {
  const watchMap = new Map<string, ActiveToolCall>([['s1', { tool: 'Execute', input: { command: 'gh run watch 12345 --exit-status' }, startedAt: 1_000 }]]);
  const watchHit = detectBlockingTool('working', watchMap, 1_200);
  assert.deepEqual(watchHit, {
    tool: 'Execute',
    command: 'gh run watch 12345 --exit-status',
    runningForMs: 200,
    reason: 'watch_command',
  });
  assert.equal(detectBlockingTool('needs_input', watchMap, 50_000), undefined);
  assert.equal(detectBlockingTool('done', watchMap, 50_000), undefined);

  const fastMap = new Map<string, ActiveToolCall>([['s1', { tool: 'Execute', input: { command: 'npm test' }, startedAt: 1_000 }]]);
  assert.equal(detectBlockingTool('working', fastMap, 1_000 + BLOCKING_TOOL_MS - 1), undefined);
  assert.deepEqual(detectBlockingTool('working', fastMap, 1_000 + BLOCKING_TOOL_MS + 500), {
    tool: 'Execute',
    command: 'npm test',
    runningForMs: BLOCKING_TOOL_MS + 500,
    reason: 'long_running',
  });

  // Non-shell tools do not misreport arbitrary `command` properties as shell commands.
  const nonShellMap = new Map<string, ActiveToolCall>([['s1', { tool: 'Read', input: { command: 'gh run watch 1' }, startedAt: 1_000 }]]);
  assert.equal(detectBlockingTool('working', nonShellMap, 1_200), undefined);
  assert.deepEqual(detectBlockingTool('working', nonShellMap, 1_000 + BLOCKING_TOOL_MS + 100), {
    tool: 'Read',
    runningForMs: BLOCKING_TOOL_MS + 100,
    reason: 'long_running',
  });
});

test('resolveWorkerQueue preserves overflowed receipts without double-counting or cross-group theft', () => {
  const rows = droidBoxRows(['   Steering messages:', '   Shared prefix…', '   Queued messages:', '   Visible queued 1', '   +1 more queued item', '   Ctrl+R to modify queue   Ctrl+G to pull top   Ctrl+X to clear queue']);
  const res = resolveWorkerQueue({
    outbox: [],
    sent: [
      { id: 1, text: 'Visible queued 1', group: 'queued', at: 1_000 },
      { id: 2, text: 'Shared prefix with hidden queued details', group: 'queued', at: 1_100 },
    ],
    inFlight: [],
    rows,
    now: 2_000,
  });
  assert.equal(res.count, 3);
  assert.equal(res.items.length, 2);
  // Terminal-origin steering row must NOT steal the hidden queued receipt behind +1 more queued item.
  assert.equal(res.items[0].delivery, 'steering');
  assert.equal(res.items[0].text, 'Shared prefix');
  assert.equal(res.items[0].preview, true);
  // Hidden queued receipt is retained in keptSent without inflating items/count.
  assert.equal(res.keptSent.length, 2);
  assert.equal(res.keptSent[1].group, 'queued');
});
