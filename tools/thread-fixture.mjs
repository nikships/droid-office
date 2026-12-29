import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageRows, presentThread, THREAD_MODEL_VERSION } from '../src/shared/thread-presentation.ts';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FIXTURE = path.join(root, 'android/core/src/androidHostTest/resources/thread-presentation-golden.json');
const ABOUT =
  "The Thread's presentation contract. Each case is the wire ThreadEntry list the office reads from a captured session (src/shared/worker-thread.ts) and the presentation rows the office sends for it (ThreadRow in src/shared/thread-presentation.ts, `presentation.rows` of thread.snapshot). The office builds the rows; the web companion and the Android app only decode and render them. `paging` replays captured cases as the pages a client receives, with the rows it must hold after each one. Regenerate with `node --import tsx tools/thread-fixture.mjs`; never edit `expected` by hand.";
const SCHEMA = {
  case: '{ name: string (unique), busy: boolean (the worker is in a turn), entries: ThreadEntry[] (wire shape, oldest first), expected: ThreadRow[] }',
  presentation: `{ version: ${THREAD_MODEL_VERSION}, rows: ThreadRow[] } on thread.snapshot. A client that gets a version it doesn't know, or none, says so and offers Raw TTY instead of guessing.`,
  message: "{ kind: 'message', id: entry id, from, to: its seq, role: 'user' | 'assistant', startsTurn: boolean (first assistant message after the owner's, or the first one: the only one that carries the worker's name) }",
  notice: "{ kind: 'notice', id: entry id, from, to: its seq, role, text: string (the copy shown), tone: 'quiet' | 'danger' | 'attachment' }",
  turn: "{ kind: 'turn', id: 'turn:' + turnId, from, to: the seq of the prompt that starts the turn (the first row's own `from` on a page that starts inside the turn), turnId, current: the turn runs, startedAt?: when its prompt was sent, outcome?: 'completed' | 'cancelled' | 'failed', durationMs?, label: 'Working' | 'Worked for 26s' | 'Stopped after 12s' | 'Turn failed after 3s' | 'Work details', steps: what opening it reveals, failed: failed calls in it }",
  activity:
    "{ kind: 'activity', id: 'activity:' + first entry id, from, to: seqs of its first and last entry (hidden ones included), sourceIds: every entry it stands for, label: what it did, state, live: the newest stretch of the running turn, open: false, turn: { id, current, pinned: action ids that stay out of the fold (files it delivered, workers it hired) }, status?: cancellation and missing-result counts only, failed: { id, title, preview }[] (diagnostic metadata, never a callout), blocks: Block[], segments: Segment[], stepSegments?: Segment[] }",
  segment:
    "The lines of an Activity, in order: { kind: 'explore', id, blockIds, actionIds, action, details, providers?, live, open: false } for consecutive reads, searches, listings, skills and MCP calls, one phrase per kind of finished call; { kind: 'thought', blockId }; { kind: 'tool', blockId, actionId }; in stepSegments only, { kind: 'step', id, actionIds, label, count, failed, live, open: false } for the calls of one top-level statement of a Script; { kind: 'repeat', id, actionIds, summaries, times, failed, live, open: false } for repeating Execute summaries; and, once the turn is over, { kind: 'tasks', id, actionIds, label, settled, failed, live, open: true } for five or more consecutive Task calls. live: one of its calls is working.",
  thought: "{ kind: 'thought', id: entry id, preview: first non-blank line, asterisks stripped, clipped to 120, live: false, open: false }",
  tools:
    "{ kind: 'tools', id: 'tools:' + first visible entry id of the block, label, state, live, open: false, card?: 'change' | 'command' | 'delegate' (single-action V3 card block; absent on grouped exploration blocks), actions: Action[] }",
  action:
    "{ id: tool entry id, title: human, never a raw command, JSON or home path, detail?: short path, pattern or subagent type, category, state: 'complete' | 'working' | 'failed' | 'incomplete' | 'cancelled', status: the state in words or '', causedBy?: the child entry whose failure this wrapper repeats, arguments?: { label, field? } (field: key of the input JSON, '.' for a JSON string, absent for the whole input), result: 'Result' | 'Error' | 'Cancelled', open: false, card?: 'change' | 'command' | 'delegate', changes?: (ThreadFileChange & { open?: boolean })[] (open is always false: Factory file rows start collapsed), command?: { command, summary? }, delegation?: { agent, role?, summary, workerId?, workerName?, branch? }, icon?: ThreadToolIcon, verb: Factory row action words ('' for Execute), subject?: row detail, failedLabel?: right-aligned failure copy }",
  paging:
    '{ name, busy, steps: { snapshot: thread.snapshot fields (before?, entries, hasMore, presentation), expected: { entries: ids loaded, rows: ThreadRow[] held } }[] }. A latest page replaces the rows from its first row on; an earlier page adds only rows that end before the first row already held. A page that starts inside a turn opens with the row of that turn; a client keeps one row per turn id, with the newest facts at the earliest place.',
  rules: [
    'A turn starts with an owner message and holds everything until the next one, work after its answer included. A message sent while the turn runs steers it and starts no turn. A turn with an outcome is over even while the worker is busy. A settled turn with neither a duration nor steps has no row.',
    'While a turn runs its rows, blocks and segments are only ever added to: none leaves, moves or changes id, except that an Execute repeating the summary right before it turns that line into a repeat segment, or joins the one there. Labels are in the past tense, count finished calls only, in the order they finished, and only gain words or counts; the live phase says what is happening now. A group whose calls all still run has a name that claims nothing (Read files).',
    'A Script has no line while it runs without a call. Its calls stand for it when it succeeds; one that fails is told after them.',
    'Messages and shown notices are top-level rows. Everything between them is one Activity row holding, in order, its thoughts, exploration tool runs, and single-action card blocks (change, command, delegate); thoughts and card actions split exploration runs. An Activity with nothing to show leaves no row.',
    'A Create that replaced a file is an edit, with the lines that differ. Until its result says which it was, it is Write greet.ts.',
    'Hidden when they succeed: TodoWrite, TodoRead, ToolSearch, Skill, WaitForScript, WaitFor unless it stops a job, TaskOutput, and a Script followed by any tool call before the next Script or the end of the run. A failed one stays available in its ordinary disclosure.',
    'Tool failures have no summary count, preview callout or Failed status badge. Error output remains available inside the action; turn-level error notices stay visible.',
    "A failed Script with the CLI's exact error envelope repeating an enclosed child's full failure stays available (causedBy) but is excluded from labels and failed counts. Independent, unmatched, truncated or incomplete wrapper failures remain counted.",
    "Turn ended · completed is hidden; Turn cancelled is a quiet notice. Only an exact CLI by-user result proves owner cancellation, and an exact 'Tool execution was interrupted' that came before its own turn ended as cancelled; anywhere else that one stays failed.",
    "A call with no output is 'working' only in the live run; otherwise 'incomplete'. Never 'complete' without output.",
    "Labels: verb phrases per kind of finished call, in the order they finished, then 'N more' past three kinds; edited and created files are unique; failed bookkeeping isn't counted. An Activity with only thoughts is 'Thought'.",
    "Every row, group and file diff starts closed and none opens or closes itself. Clients keep the owner's choices by id across polls, result updates and earlier pages, and drop them for a new session.",
    'Consecutive Execute calls with the same summary fold into a repeat segment as they come. Once their turn is over, summaries repeating with period 2..8 for at least two cycles fold into one too, and five or more consecutive Task calls into a tasks segment. File changes never fold into groups.',
  ],
};
function paging(name, example, size) {
  const all = example.entries;
  const full = presentThread(all, example.busy);
  const steps = [];
  let first = all.length;
  while (first > 0) {
    const latest = first === all.length;
    const end = first;
    first = Math.max(0, first - size);
    const entries = all.slice(first, end);
    const before = latest ? undefined : all[end].seq;
    steps.push({
      snapshot: { ...(before !== undefined ? { before } : {}), sessionId: 'captured', entries, hasMore: first > 0, presentation: { version: THREAD_MODEL_VERSION, rows: pageRows(full, entries, before) } },
      expected: { entries: all.slice(first).map((e) => e.id), rows: pageRows(full, all.slice(first)) },
    });
  }
  return { name, busy: example.busy, steps };
}
export function threadFixture(current) {
  const cases = current.cases.map(({ name, busy, entries }) => ({ name, busy, entries, expected: presentThread(entries, busy) }));
  const byName = (name) => cases.find((c) => c.name === name);
  return {
    version: 2,
    about: ABOUT,
    schema: SCHEMA,
    cases,
    paging: [
      paging('release_turn_in_pages_of_four', byName('reported_release_turn'), 4),
      paging('thinking_turn_in_pages_of_two', byName('chronology_with_thinking'), 2),
      paging('crash_and_stop_in_pages_of_three', byName('unit_real_crash_wrapper_flushed_by_a_later_stop'), 3),
    ],
  };
}
export const render = (fixture) =>
  `{\n  "version": ${JSON.stringify(fixture.version)},\n  "about": ${JSON.stringify(fixture.about)},\n  "schema": ${JSON.stringify(fixture.schema)},\n  "cases": [\n${fixture.cases.map((c) => `    ${JSON.stringify(c)}`).join(',\n')}\n  ],\n  "paging": [\n${fixture.paging.map((p) => `    ${JSON.stringify(p)}`).join(',\n')}\n  ]\n}\n`;
if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(FIXTURE, render(threadFixture(JSON.parse(readFileSync(FIXTURE, 'utf8')))));
