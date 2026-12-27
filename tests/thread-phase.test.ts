import assert from 'node:assert/strict';
import test from 'node:test';
import type { TruePhase } from '../src/server/thread-phase.js';
import { WORDLESS, type ThreadLivePhase } from '../src/shared/thread-live.js';
import { loadCapture, playTurn } from './helpers/thread-capture.js';
import { playFeed, playPhases, type FeedMoment } from './helpers/thread-feed.js';

const is = (kind: ThreadLivePhase['kind'], label: string): ThreadLivePhase => ({ kind, label });
const thinking = is('thinking', 'Thinking');
const reply = is('reply', 'Writing reply');
const reading = is('tool', 'Reading a.ts');
const searching = is('tool', 'Searching for b');
/** What the line says: `·` when it shows only its glyph, `-` when the turn is over. */
const words = (phase?: ThreadLivePhase) => (!phase ? '-' : phase.kind === 'working' && phase.label === WORDLESS.label ? '·' : phase.label);
function changes(moments: readonly { at: number; phase?: ThreadLivePhase }[]) {
  const shown: [number, string][] = [];
  for (const { at, phase } of moments) if (shown.at(-1)?.[1] !== words(phase)) shown.push([at, words(phase)]);
  return shown;
}
const play = (steps: [at: number, phase: ThreadLivePhase | undefined, more?: Omit<TruePhase, 'phase'>][], end: number) =>
  changes(
    playPhases(
      steps.map(([at, phase, more]) => ({ at, now: { phase, ...more }, from: undefined })),
      end,
    ),
  );

test('words come in once they have been true for a while, and leave the moment they are not', () => {
  const turn: Parameters<typeof play>[0] = [
    [0, WORDLESS],
    [100, reading],
    [900, WORDLESS],
    [1000, thinking],
    [2000, WORDLESS],
  ];
  assert.deepEqual(play(turn, 3000), [
    [0, '·'],
    [500, 'Reading a.ts'],
    [900, '·'],
    [1250, 'Thinking'],
    [2000, '·'],
  ]);
});
test('what is true for too short a time to read is never said', () => {
  const turn: Parameters<typeof play>[0] = [
    [0, WORDLESS],
    [100, reading],
    [300, searching],
    [500, is('working', 'Planning next steps')],
    [1600, WORDLESS],
  ];
  assert.deepEqual(play(turn, 3000), [[0, '·']]);
});
test('words that have only just appeared go as soon as they stop being true', () => {
  const turn: Parameters<typeof play>[0] = [
    [0, reading],
    [450, WORDLESS],
  ];
  assert.deepEqual(play(turn, 1000), [
    [0, '·'],
    [400, 'Reading a.ts'],
    [450, '·'],
  ]);
});
test('a call counts from its own start, but one that takes over from another has to last from then on', () => {
  const turn: Parameters<typeof play>[0] = [
    [0, reading, { since: -300 }],
    [500, searching, { since: -300 }],
    [600, is('tool', 'Listing c'), { since: -300 }],
  ];
  assert.deepEqual(play(turn, 1500), [
    [0, '·'],
    [100, 'Reading a.ts'],
    [500, '·'],
    [1000, 'Listing c'],
  ]);
});
test('words the page bears out, what needs the owner and the end of the turn never wait', () => {
  const turn: Parameters<typeof play>[0] = [
    [0, thinking, { evident: true }],
    [10, reply, { evident: true }],
    [20, WORDLESS],
    [30, is('blocked', 'Needs approval')],
    [40, WORDLESS],
    [50, is('operation', 'Retry 2 · Rate limited')],
    [60, undefined],
  ];
  assert.deepEqual(play(turn, 100), [
    [0, 'Thinking'],
    [10, 'Writing reply'],
    [20, '·'],
    [30, 'Needs approval'],
    [40, '·'],
    [50, 'Retry 2 · Rate limited'],
    [60, '-'],
  ]);
});

const FEEDS: Record<string, string[]> = {
  explore: ['·', 'Thinking', '·', 'Reading shared/thread-live.ts', '·', 'Thinking', '·', 'Pausing and listing recent commits', '·', 'Thinking', 'Writing reply', '·', 'Thinking', '·', '-'],
  edit: ['·', 'Thinking', '·', 'Running greet test (stage 1)', '·', 'Thinking', '·', 'Running greet test (stage 2)', '·', 'Thinking', '·', 'Thinking', 'Writing reply', '·', '-'],
  mixed: ['·', 'Thinking', '·', 'Counting src/server entries after a 6 second sleep', '·', 'Thinking', '·', 'Waiting 4 seconds then showing recent commits', '·', 'Thinking', 'Writing reply', '·', 'Thinking', '·', '-'],
  ask: ['·', 'Thinking', '·', 'Thinking', '·', 'Waiting for your answer', '·', 'Thinking', '·', 'Running sleep two seconds then echo ok', '·', 'Thinking', '-'],
};
const OWN_WORK = new Set(['Script', 'TodoWrite', 'AskUser']);
/** What contradicts the words on the line at this moment, by the raw facts alone. */
function untrue({ live, entries, phase }: FeedMoment): string | undefined {
  const label = words(phase);
  if (label === '·' || label === '-') return undefined;
  const calls = live.tools.filter(({ name }) => !OWN_WORK.has(name));
  const open = live.pending?.find((block) => block.until === undefined)?.kind;
  const spinner = live.label ?? '';
  if (phase!.kind === 'reply') return open === 'text' ? undefined : 'no reply is written';
  if (phase!.kind === 'tool') return calls.length ? undefined : 'no call runs';
  if (phase!.kind === 'blocked') return live.waiting ? undefined : 'nothing waits';
  if (phase!.kind === 'working') return /^Planning/.test(spinner) && !live.tools.length ? undefined : spinner;
  const last = entries.filter((entry) => entry.kind === 'text' || (entry.kind === 'tool' && (!OWN_WORK.has(entry.name!) || (entry.name === 'AskUser' && entry.output !== undefined)))).at(-1);
  if (live.tools.length || !/^Thinking/.test(spinner)) return spinner;
  return open === 'thinking' || last?.role !== 'assistant' || last.kind !== 'text' ? undefined : 'a finished reply stands last';
}
for (const [name, expected] of Object.entries(FEEDS))
  test(`the recorded ${name} turn says only what is true, as it is true`, () => {
    const moments = playFeed(name);
    assert.deepEqual(
      changes(moments).map(([, label]) => label),
      expected,
    );
    for (const moment of moments) assert.equal(untrue(moment), undefined, `${moment.at} ms: "${words(moment.phase)}"`);
    const { live, phase } = moments.at(-1)!;
    assert.deepEqual([live.working, phase], ['idle', undefined]);
  });

const phasesOf = async (name: string) => {
  const frames = await playTurn(loadCapture(name));
  return { frames, phases: changes(frames.map(({ at, live }) => ({ at, phase: live.phase }))) };
};
test('a question is waited on from the moment its call is on record, with no other words before it', async () => {
  const { frames, phases } = await phasesOf('ask');
  const asked = frames.find(({ page }) => page.entries.some((entry) => entry.name === 'AskUser'))!;
  assert.deepEqual({ kind: asked.live.phase?.kind, waiting: asked.live.waiting?.kind }, { kind: 'blocked', waiting: 'question' });
  assert.deepEqual(phases.slice(-2), [
    [phases.at(-2)![0], '·'],
    [asked.at, 'Waiting for your answer'],
  ]);
});
test('nothing is thinking or being written under a finished answer', async () => {
  const { frames, phases } = await phasesOf('after');
  const answered = frames.find(({ live }) => live.pending?.some((block) => block.kind === 'text'))!.at;
  assert.deepEqual(
    phases.filter(([at]) => at >= answered).map(([, label]) => label),
    ['Writing reply', '·', '-'],
  );
  assert.ok(
    frames.some(({ at, spinner }) => at > answered && spinner === 'thinking'),
    'though the spinner said so',
  );
});
