import assert from 'node:assert/strict';
import test from 'node:test';
import type { FactoryMessage } from '../src/shared/factory-sessions.js';
import { SYNTHETIC_SCREEN_COLS, SYNTHETIC_SCREEN_ROWS, cloudScreen, syntheticScreen } from '../src/shared/synthetic-screen.js';

function screenText(frame: NonNullable<ReturnType<typeof syntheticScreen>>): string[] {
  const out: string[] = [];
  for (let y = 0; y < frame.rows; y++) {
    out.push((frame.lines[y] ?? []).map((r) => r[0]).join(''));
  }
  return out;
}

test('syntheticScreen returns undefined when empty with no header metadata', () => {
  assert.equal(syntheticScreen([]), undefined);
  assert.equal(cloudScreen([]), undefined);
});

test('syntheticScreen renders header badges (model, SPEC MODE, statusLabel) and strips ANSI/Markdown noise', () => {
  const msgs: FactoryMessage[] = [
    {
      id: 'm1',
      createdAt: 1,
      role: 'user',
      blocks: [{ type: 'text', text: 'Inspect the build' }],
    },
    {
      id: 'm2',
      createdAt: 2,
      role: 'assistant',
      blocks: [{ type: 'text', text: '## Result\n**All green** in `npm test`.' }],
    },
  ];
  const frame = syntheticScreen(msgs, {
    model: 'Claude Opus 4.7',
    interactionMode: 'spec',
    statusLabel: 'Thinking…',
  });
  assert.ok(frame);
  assert.equal(frame.cols, SYNTHETIC_SCREEN_COLS);
  assert.equal(frame.rows, SYNTHETIC_SCREEN_ROWS);
  const lines = screenText(frame);
  assert.match(lines[0], /Claude Opus 4\.7/);
  assert.match(lines[0], /SPEC MODE/);
  assert.match(lines[0], /Thinking…/);
  const body = lines.join('\n');
  assert.match(body, /> Inspect the build/);
  assert.match(body, /Result/);
  assert.match(body, /All green in npm test\./);
  assert.equal(body.includes('**All green**'), false, 'Markdown bold markers stripped');
});

test('syntheticScreen renders live tools with 3-line output preview, waiting state, and streaming text/thinking', () => {
  const frame = syntheticScreen([], {
    cols: 80,
    rows: 20,
    liveTools: [
      {
        name: 'Execute',
        detail: 'npm test',
        phase: 'running',
        output: '\x1b[32mline1\x1b[0m\nline2\nline3\nline4\nline5',
      },
      {
        name: 'Edit',
        detail: 'src/app.ts',
        phase: 'waiting_permission',
      },
    ],
    stream: { kind: 'thinking', text: 'Checking edge cases carefully' },
  });
  assert.ok(frame);
  assert.equal(frame.cols, 80);
  assert.equal(frame.rows, 20);
  const body = screenText(frame).join('\n');
  assert.match(body, /Execute npm test/);
  assert.match(body, /line3/);
  assert.match(body, /line4/);
  assert.match(body, /line5/);
  assert.equal(body.includes('\x1b['), false, 'ANSI escape codes stripped');
  assert.match(body, /Edit src\/app\.ts/);
  assert.match(body, /Waiting for input…/);
  assert.match(body, /✻ Checking edge cases carefully/);
});

test('syntheticScreen renders worktree setup running and error states when transcript is empty', () => {
  const running = syntheticScreen([], {
    setup: { running: true, lines: ['Copying .env', 'Running npm ci'] },
  });
  assert.ok(running);
  const runningText = screenText(running).join('\n');
  assert.match(runningText, /Setting up worktree…/);
  assert.match(runningText, /Running npm ci/);

  const errored = syntheticScreen([], {
    setup: { running: false, lines: ['npm ERR! EACCES'], error: 'npm ci exited with code 1' },
  });
  assert.ok(errored);
  const errorText = screenText(errored).join('\n');
  assert.match(errorText, /Worktree setup failed/);
  assert.match(errorText, /npm ci exited with code 1/);
});
