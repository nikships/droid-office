#!/usr/bin/env node
// Measures what a viewer would call a glitch in a thread.mjs --record run.
//
//   node .agents/skills/verify-droid-office/scripts/thread-motion.mjs <out-dir> [--json]
//
// Reads trace.jsonl (one record per animation frame that changed) and ws.jsonl, and reports:
//   flicker    a row or label that was on screen, went away and came back within 3 s
//   blink      a label that stayed on screen for less than 400 ms and did not scroll off
//   remount    a row whose DOM node was replaced while it stayed on screen
//   collapse   the transcript got shorter by more than 4 px, apart from the fold when a turn settles
//   jump       a row that moved more than 24 px between two frames without being newly added, apart from
//              that fold and from the page following its end
//   reversal   what is being read went one way and then back within 500 ms; while a turn settles that is
//              its answer, since the steps above it close towards it
//   dim        a row already on screen that faded out and back in
//   blank      a frame without any transcript text once there was some
//   controls   Stop went away and came back within the recording: one turn should show it once
//   card       a question card or notice that said one thing for less than 300 ms
//   bare       neither the message box nor a question card to be seen for more than 50 ms
//   cut        a line of text that something ended across for more than a frame
//   sideways   a table column that moved more than 12 px sideways between two frames
//   long       animation frames that took longer than 34 ms
//   truth      the live line said something for more than 200 ms that the office's own facts contradict
//   mute       the live line said nothing for more than a second while a call ran

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
if (!dir || !existsSync(path.join(dir, 'trace.jsonl'))) {
  console.error('usage: thread-motion.mjs <thread.mjs --record output folder> [--json]');
  process.exit(1);
}
const lines = (file) =>
  existsSync(path.join(dir, file))
    ? readFileSync(path.join(dir, file), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];
const frames = lines('trace.jsonl');
const start = frames[0]?.t ?? 0;
const at = (t) => Number(((t - start) / 1000).toFixed(2));
// Clocks and counters tick; they are the same label.
const calm = (label) =>
  label
    .replace(/\b(\d+h )?(\d+m )?\d+s\b/g, '#s')
    .replace(/ ?\d+ failed$/, '')
    .replace(/~?\d[\d,]* \/ \d[\d,]* tokens|\d+%/g, '#')
    .trim();
const STEADY = /^(wt-turn-head|summary|wt-sg-trigger|wt-tr-head|wt-live-line|wt-live-tool|wt-entry|wt-thinking-text|wt-cmd-out)\|/;
/** The one motion a settling turn may make, with a little slack for the frames around it. */
// The answer's last words and the page come to rest (up to 500 ms), then the steps fold (up to 480 ms).
const SETTLE_MS = 1050;

const events = [];
const push = (kind, t, what, more = {}) => events.push({ kind, at: at(t), what: what.slice(0, 140), ...more });
const alive = new Map();
const gone = new Map();
const labels = new Map();
const goneLabels = new Map();
const faded = new Map();
let previous;
let lastMove;
let settling = -Infinity;
let hadText = false;
let stopLeft;
const controls = [];
let askedAt = -Infinity;
let card;
let hadBox = false;
let bareSince;
const cut = new Map();
for (const frame of frames) {
  if (previous && frame.dt > 34) push('long', frame.t, `${frame.dt} ms`, { ms: frame.dt });
  const now = new Map(frame.u.map((unit) => [unit[0], unit]));
  if (previous?.on && !frame.on) settling = frame.t;
  const settles = frame.t - settling < SETTLE_MS;
  const nodes = new Map([...alive].filter(([key]) => !now.has(key)).map(([key, { node }]) => [node, key]));
  const text = frame.u.some(([key, , label]) => label && key.startsWith('wt-entry') === false && !/^wt-(live|empty|msg)/.test(key));
  if (hadText && !text) push('blank', frame.t, 'no transcript text on screen');
  hadText ||= text;
  // A question hides the message box, and its card stands in for the live line.
  if (frame.c === '') askedAt = frame.t;
  if (frame.c !== undefined && controls.at(-1)?.controls !== frame.c) {
    controls.push({ at: at(frame.t), controls: frame.c });
    if (/Stop/.test(frame.c) && stopLeft) push('controls', frame.t, `Stop came back after "${stopLeft.controls}"`, { ms: frame.t - stopLeft.t });
    stopLeft = /Stop/.test(previous?.c ?? '') && /Send/.test(frame.c) ? { t: frame.t, controls: frame.c } : /Stop/.test(frame.c) ? undefined : stopLeft;
  }
  for (const [text, px] of frame.cut ?? []) {
    const was = cut.get(text) ?? { t: frame.t };
    if (!was.told && frame.t - was.t > 17) void ((was.told = true), push('cut', frame.t, `"${text}"`, { px }));
    cut.set(text, was);
  }
  for (const text of cut.keys()) if (!frame.cut?.some(([other]) => other === text)) cut.delete(text);
  (previous?.x?.length === frame.x?.length ? (frame.x ?? []) : []).forEach(([text, left], i) => {
    const [other, was] = previous?.x?.[i] ?? [];
    if (other === text && Math.abs(left - was) > 12) push('sideways', frame.t, `column "${text}"`, { px: left - was });
  });
  const says = frame.u.find(([key]) => key.startsWith('dash-question-card|'))?.[2] ?? '';
  if (says !== (card?.says ?? '')) {
    if (card && frame.t - card.t < 300) push('card', frame.t, `"${card.says}"`, { ms: frame.t - card.t });
    card = says ? { says, t: frame.t } : undefined;
  }
  // Mid-swap the two add up to one; an empty bottom has neither.
  if (frame.b !== undefined) {
    const holds = frame.b + (frame.u.find(([key]) => key.startsWith('dash-question-card|'))?.[5] ?? 0);
    hadBox ||= frame.b > 0.9;
    if (!hadBox || holds > 0.5) bareSince = undefined;
    else {
      bareSince ??= frame.t;
      if (bareSince > 0 && frame.t - bareSince > 50) void (push('bare', frame.t, 'neither the message box nor a card at the bottom', { ms: frame.t - bareSince }), (bareSince = -1));
    }
  }
  const followed = previous ? frame.st - previous.st : 0;
  for (const [key, unit] of now) {
    const [, node, label, top, , opacity] = unit;
    // A pending row that landed goes by its saved name from now on; it is the same element.
    const was = alive.has(key) ? undefined : nodes.get(node);
    if (was) {
      alive.set(key, alive.get(was));
      alive.delete(was);
      faded.set(key, faded.get(was));
    }
    const before = alive.get(key);
    if (!before) {
      const left = gone.get(key);
      const asked = key.startsWith('wt-live-line') && frame.t - askedAt < 1000;
      if (left && !asked && frame.t - left.t < 3000 && STEADY.test(key)) push('flicker', frame.t, `${key} "${label}"`, { ms: frame.t - left.t });
      gone.delete(key);
      alive.set(key, { node, since: frame.t });
    } else if (before.node !== node) {
      push('remount', frame.t, `${key} "${label}"`);
      before.node = node;
    }
    if (opacity > 0.95) {
      if (faded.get(key) === 'dim') push('dim', frame.t, `${key} "${label}"`);
      faded.set(key, 'full');
    } else if (opacity < 0.6 && faded.get(key) === 'full') faded.set(key, 'dim');
    const old = previous?.map.get(key);
    // Growth above a row moves it in the page; the reader sees only its place in the viewport.
    const follows = old && followed > 0 && Math.abs(old[3] - top - followed) < 2;
    if (old && Math.abs(top - old[3]) > 24 && !follows && !settles && STEADY.test(key)) push('jump', frame.t, `${key} "${label}"`, { px: Math.round(top - old[3]) });
  }
  for (const key of alive.keys())
    if (!now.has(key)) {
      const [, , , top = 0, height = 0] = previous?.map.get(key) ?? [];
      if (top + height > 40) gone.set(key, { t: frame.t });
      faded.delete(key);
      alive.delete(key);
    }
  const shown = new Map();
  for (const [key, , label] of frame.u) if (label && /^(wt-turn-head|summary|wt-sg-trigger|wt-tr-head|wt-live-label|wt-live-tool)\|/.test(key)) shown.set(calm(label), key);
  for (const [label, key] of shown)
    if (!labels.has(label)) {
      const left = goneLabels.get(label);
      // The live line may say Thinking again after a tool ran; a phase too short to read is a blink.
      if (left && frame.t - left < 3000 && !key.startsWith('wt-live-label')) push('flicker', frame.t, `label "${label}" (${key})`, { ms: frame.t - left });
      labels.set(label, frame.t);
    }
  for (const [label, since] of labels)
    if (!shown.has(label)) {
      const [, , , top, height] = previous?.u.find((unit) => calm(unit[2]) === label) ?? [];
      const left = top - Math.max(0, followed) + height < 4;
      if (frame.t - since < 400 && !left && !settles) push('blink', frame.t, `label "${label}"`, { ms: frame.t - since });
      if (!left) goneLabels.set(label, frame.t);
      labels.delete(label);
    }
  if (previous) {
    // A page shorter than its pane reports the pane's height, which the composer changes.
    if (frame.sh < previous.sh - 4 && previous.sh > previous.ch && !settles) push('collapse', frame.t, `${previous.sh} to ${frame.sh} px`, { px: previous.sh - frame.sh });
    // The scroll offset also changes when something above the pane folds, which nobody sees.
    const answer = settles && frame.u.findLast(([key, , , , height]) => key.startsWith('wt-entry|') && height > 0)?.[0];
    const read = answer ? frame.u.filter(([key]) => key === answer) : frame.u;
    const shifts = read.flatMap(([key, , , top]) => (previous.map.has(key) && !/^wt-(live|message|msg)/.test(key) ? [previous.map.get(key)[3] - top] : [])).sort((a, b) => a - b);
    const moved = shifts[shifts.length >> 1] ?? 0;
    if (Math.abs(moved) > 2) {
      if (lastMove && Math.sign(moved) !== Math.sign(lastMove.by) && frame.t - lastMove.t < 500) push('reversal', frame.t, `moved ${Math.round(lastMove.by)} then ${Math.round(moved)} px`);
      lastMove = { by: moved, t: frame.t };
    }
  }
  previous = { ...frame, map: now };
}

// What the live line claims, held against what the office knew at that moment: the raw facts in the messages
// (`tools`, `pending`, `waiting`, the entries), never the phase it chose from them. Recordings that also hold Droid's
// spinner (`working`, `label`) are held against that too.
const DESK_WORK = /^(script|todowrite|todoread|toolsearch|skill|waitfor|waitforscript|taskoutput|askuser)$/i;
const leaf = (name = '') => name.split(/[.:/]/).at(-1);
const wordsOf = (text) => text.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [];
const SMALL = new Set(['a', 'an', 'the', 'and', 'then', 'for', 'to', 'of', 'in', 'on', 'after', 'with']);
/** Whether a label names this call: at least half of its words after the verb come from what the call was given. */
const names = (label, call) => {
  const said = wordsOf(label)
    .slice(1)
    .filter((word) => !SMALL.has(word));
  const given = wordsOf(`${(call.input ?? '').replace(/\\[nt]/g, ' ')} ${call.name}`);
  const isGiven = (word) => {
    const stem = word.replace(/ing$/, '');
    return given.some((other) => other === word || (stem !== word && other.length > 2 && (other.startsWith(stem) || stem.startsWith(other))));
  };
  return said.length > 0 && said.filter(isGiven).length >= said.length / 2;
};
/** What is untrue about `label`, or nothing. */
function untrue(label, { live, entries }) {
  const { working, label: spinner = '', pending = [], waiting } = live;
  if (working === 'idle') return 'the turn is over';
  const own = live.tools.filter(({ session }) => !session);
  const running = own.filter(({ name }) => !DESK_WORK.test(leaf(name)));
  const open = pending.at(-1)?.until === undefined ? pending.at(-1)?.kind : undefined;
  const planning = /^Planning/i.test(spinner);
  const facts = `${spinner || working || 'no word from Droid'}${own.length ? `, running ${own.map(({ name }) => name).join(', ')}` : ', nothing runs'}`;
  if (/^(Waiting for your answer|Needs approval|Awaiting review|Needs your input)$/.test(label)) return waiting ? undefined : `nothing waits (${facts})`;
  if (/^(Waiting for background work|Compacting|Retry|Setting up|Rewinding)/.test(label)) return undefined;
  if (label === 'Writing reply') return open === 'text' ? undefined : `no reply is being written (${facts})`;
  if (label === 'Planning next steps') return (planning || !working) && !own.length ? undefined : facts;
  if (label === 'Running a script') return own.some(({ name }) => leaf(name) === 'Script') && !running.length ? undefined : facts;
  if (label === 'Thinking') {
    if (own.length || planning || working === 'executing_tool') return facts;
    if (open === 'thinking') return undefined;
    const answered = ({ name, output }) => leaf(name) === 'AskUser' && output !== undefined;
    const newest = entries.filter((entry) => entry.kind === 'text' || (entry.kind === 'tool' && (answered(entry) || !DESK_WORK.test(leaf(entry.name))))).at(-1);
    if (newest?.kind === 'text' && newest.role === 'assistant') return `a finished reply stands last (${facts})`;
    return !working || working === 'thinking' ? undefined : facts;
  }
  if (!running.length) return `no call runs (${facts})`;
  const named = entries.filter((entry) => entry.kind === 'tool' && !DESK_WORK.test(leaf(entry.name)) && names(label, entry));
  return !named.length || named.some(({ id }) => running.some((tool) => tool.id === id)) ? undefined : `that call has ended (${facts})`;
}
const LIE_MS = 200;
const MUTE_MS = 1000;
const WORDS_SHOWN = 0.3;
const truth = { changes: 0, wrongMs: 0 };
{
  const page = new Map();
  let facts;
  let said = '';
  let stretch;
  let mute;
  const moments = [...frames.map((frame) => ({ t: frame.t, frame })), ...lines('ws.jsonl').map(({ t, msg }) => ({ t, msg }))].sort((a, b) => a.t - b.t);
  for (const [i, { t, frame, msg }] of moments.entries()) {
    if (msg) {
      if (msg.t === 'thread.snapshot' && !msg.unchanged) page.clear();
      for (const id of msg.removedIds ?? []) page.delete(id);
      for (const entry of [...(msg.t === 'thread.snapshot' ? (msg.entries ?? []) : []), ...(msg.addedEntries ?? [])]) page.set(entry.id, entry);
      if (msg.live || msg.t !== 'thread.live') facts = { live: msg.live ?? facts?.live, entries: [...page.values()].sort((a, b) => a.seq - b.seq) };
    } else {
      const unit = (cls) => frame.u.find(([key, , , , , opacity]) => key.startsWith(`${cls}|`) && opacity > WORDS_SHOWN)?.[2] ?? '';
      const label = unit('wt-live-label');
      if (label !== said) truth.changes++;
      said = label;
    }
    if (!facts?.live) continue;
    const { live } = facts;
    const wrong = said ? untrue(said, facts) : undefined;
    const lasts = (moments[i + 1]?.t ?? t) - t;
    if (wrong) truth.wrongMs += lasts;
    if (stretch && (!wrong || stretch.label !== said)) {
      if (t - stretch.t > LIE_MS) push('truth', stretch.t, `"${stretch.label}": ${stretch.wrong}`, { ms: t - stretch.t });
      stretch = undefined;
    }
    if (wrong) stretch ??= { t, label: said, wrong };
    // Saying nothing is always true, but not when a call has been running for long.
    const silent = !said && live.tools.find(({ session, name }) => !session && !DESK_WORK.test(leaf(name)));
    if (!silent || (mute && mute.id !== silent.id)) {
      if (mute && t - mute.t > MUTE_MS) push('mute', mute.t, `says nothing while ${mute.name} runs`, { ms: t - mute.t });
      mute = undefined;
    }
    if (silent) mute ??= { t, id: silent.id, name: silent.name };
  }
}

const phases = [];
for (const { t, msg } of lines('ws.jsonl')) {
  if (!msg.live) continue;
  const { phase: now, pending = [] } = msg.live;
  const phase = `${now ? `${now.kind} "${now.label}"` : 'over'}${pending.length ? ` pending ${pending.map(({ kind, until }) => (until === undefined ? kind : `${kind} done`)).join(', ')}` : ''}`;
  if (phases.at(-1)?.phase !== phase) phases.push({ at: at(t), phase });
}
const seconds = frames.length ? (frames.at(-1).t - start) / 1000 : 0;
const totals = {};
// How far the last words end below the pane's bottom edge; negative means they are fully in view.
const last = frames.at(-1);
const bottom = Math.max(...(last?.u ?? []).filter(([key]) => /^(p|ul|ol|pre|h\d|div|table|wt-md-code|wt-md-table)\|/.test(key)).map(([, , , top, height]) => top + height));
const gap = Number.isFinite(bottom) ? Math.round(bottom - last.ch) : undefined;
for (const event of events) totals[event.kind] = (totals[event.kind] ?? 0) + 1;
const report = { seconds: Number(seconds.toFixed(1)), frames: frames.length, totals, truth, events, phases, controls, gap };
writeFileSync(path.join(dir, 'motion.json'), `${JSON.stringify(report, null, 1)}\n`);
if (process.argv.includes('--json')) console.log(JSON.stringify(report));
else {
  console.log(`${report.seconds} s, ${JSON.stringify(totals)}`);
  for (const kind of ['truth', 'mute', 'blank', 'controls', 'card', 'bare', 'cut', 'sideways', 'flicker', 'blink', 'collapse', 'jump', 'reversal', 'dim', 'remount', 'long']) {
    const found = events.filter((event) => event.kind === kind);
    if (!found.length) continue;
    console.log(`\n${kind} (${found.length})`);
    for (const { at: time, what, ms, px } of found.slice(0, 25)) console.log(`  ${time}s  ${what}${ms !== undefined ? `  ${ms} ms` : ''}${px !== undefined ? `  ${px} px` : ''}`);
  }
  console.log(`\nlast words end ${gap} px from the pane's bottom edge\ncontrols: ${controls.map(({ at: time, controls: shown }) => `${time}s [${shown}]`).join(' ')}`);
  console.log(`\nlive line: ${truth.changes} label changes, ${truth.wrongMs} ms untrue in all`);
  console.log(`\nlive phases (${phases.length})`);
  for (const { at: time, phase } of phases.slice(0, 80)) console.log(`  ${time}s  ${phase}`);
}
