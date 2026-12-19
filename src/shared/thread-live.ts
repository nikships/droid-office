import { compactCount } from './compact-count.js';
import type { WorkerInfo } from './protocol.js';
import { isAsleep } from './status.js';
import { threadToolName } from './thread-presentation/format.js';
export type ThreadLiveStatus = 'idle' | 'pondering' | 'responding' | 'waiting' | 'compacting';
export type ThreadLiveWorking = 'idle' | 'working' | 'thinking' | 'streaming_assistant_message' | 'waiting_for_tool_confirmation' | 'executing_tool' | 'compacting_conversation' | 'awaiting_background_work';
export type ThreadLiveTool = { id?: string; name: string; startedAt: number; phase: 'running' | 'waiting_permission'; session?: string; output?: string; more?: number };
export type ThreadSessionSettings = { model?: string; modelName?: string; reasoningEffort?: string; interactionMode?: string; autonomyLevel?: string; autonomyMode?: string };
export type ThreadLiveStream = { kind: 'thinking' | 'text'; text: string; since: number };
export type ThreadLiveSide = { text: string };
export type ThreadLive = {
  rev: number;
  at: number;
  status: ThreadLiveStatus;
  working: ThreadLiveWorking;
  label?: string;
  context?: ThreadContextUsage;
  contextPercent?: number;
  turnStartedAt?: number;
  phaseSince?: number;
  after?: string;
  stream?: ThreadLiveStream;
  tools: ThreadLiveTool[];
  waiting?: { kind: 'permission' | 'question' | 'spec' | 'other'; toolId?: string };
  settings?: ThreadSessionSettings;
  rewind?: { entryId: string; since: number };
  side?: ThreadLiveSide;
};
export type ThreadContextUsage = { used: number; limit: number };
/** Tokens in a session's context and the limit they are measured against: where Droid compacts (`compacts`) for a local session, with the model's own window beside it when that differs; the model window for a cloud one. A local session that doesn't compact at a threshold and declares no window has no limit. */
export type ContextUsage = { used: number; limit?: number; compacts?: true; window?: number };
export function threadContextUsage(used: unknown, limit: unknown): ThreadContextUsage | undefined {
  if (typeof used !== 'number' || !Number.isSafeInteger(used) || used < 0 || typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit <= 0) return undefined;
  return { used, limit };
}
const FOOTER = /^\s*\[[^\]]*\bcontext: (\d{1,3})%\]\s+\? for help\b/;
const validPercent = (n: number | undefined): n is number => n !== undefined && Number.isInteger(n) && n >= 0 && n <= 100;
/** The context percentage in Droid's footer row, the one under its input box. */
export function readContextFooter(row: string): number | undefined {
  const m = FOOTER.exec(row);
  return m && validPercent(Number(m[1])) ? Number(m[1]) : undefined;
}
const FOOTER_HOLD_MS = 60_000;
export type HeldFooter = { percent?: number; seenAt: number };
/** The footer reading for a new screen frame: the footer's share when it shows, else the last one seen within a minute. Menus and side chats cover the footer for a while; a footer that stays gone must not leave a stale reading behind. */
export function holdContextFooter(held: HeldFooter | undefined, percent: number | undefined, now: number): HeldFooter {
  if (percent !== undefined) return { percent, seenAt: now };
  return held && now - held.seenAt < FOOTER_HOLD_MS ? held : { seenAt: held?.seenAt ?? now };
}
export function contextLabel(context?: ContextUsage, percent?: number): string | undefined {
  if (context) return `Context: ~${compactCount(context.used)}${context.limit ? ` / ${compactCount(context.limit)}` : ''} tokens`;
  return validPercent(percent) ? `Context: ${percent}%` : undefined;
}
/** What a meter is drawn from: a token count and its limit, and the terminal footer's share, which is Droid's own number. */
export type ContextReading = { context?: ContextUsage; contextPercent?: number };
const CONTEXT_FULL_AT = 90;
/** How far, in points, a computed share may stray from Droid's footer before the footer's share is shown instead. */
const FOOTER_TOLERANCE = 3;
/** Long-context zone choices as a share of the limit; 0 turns the zone off. */
export const CONTEXT_ZONES = [0, 40, 50, 60, 75] as const;
export type ContextZone = (typeof CONTEXT_ZONES)[number];
export type ContextMeter = {
  unit: 'tokens' | 'percent';
  /** Share of the limit used, 0–100, for the ring, bars and aria-valuenow; absent when only a token count is known. */
  percent?: number;
  /** Header text: `84.2k / 200k`, `107k · 42%` with the footer's share, `107k` alone, or `42%`. */
  text: string;
  /** Narrow header text: the token count, else the percentage. */
  brief: string;
  /** Accessible name: `Context 84.2k of 200k tokens`, `Context 107k tokens, 42% used`, `Context 107k tokens` or `Context 42% used`. */
  label: string;
  /** Card line: `84.2k of 200k tokens (42%)`, `107k tokens (42% used)`, `107k tokens` or `42% used`. */
  detail: string;
  /** Room left: before the long-context zone, else before the limit (full, or where Droid compacts); or why there is no share. */
  room: string;
  /** Card line for a model window that differs from the limit: `Model window 872k`. */
  window?: string;
  tone: 'calm' | 'zone' | 'full';
  /** Whether the reading is past the long-context zone. */
  past: boolean;
};
/** The meter for a reading: tokens over their limit; else, or when that share disagrees with Droid's footer, tokens with the footer's share; tokens alone; or the footer's share alone. */
export function contextMeter({ context, contextPercent }: ContextReading, zone: ContextZone): ContextMeter | undefined {
  const footer = validPercent(contextPercent) ? contextPercent : undefined;
  const own = context?.limit ? Math.min(100, (context.used / context.limit) * 100) : undefined;
  const limit = own !== undefined && (footer === undefined || Math.abs(own - footer) <= FOOTER_TOLERANCE) ? context?.limit : undefined;
  const share = limit ? own : footer;
  if (share === undefined && !context) return undefined;
  const percent = share === undefined ? undefined : Math.round(share);
  const past = share !== undefined && zone > 0 && share >= zone;
  const left = (at: number) => (context && limit ? compactCount(Math.max(0, Math.ceil((limit * at) / 100 - context.used))) : `${Math.max(0, at - (percent ?? 0))}%`);
  const end = limit && context?.compacts ? 'until Droid compacts' : 'until full';
  const room =
    percent === undefined
      ? 'Droid doesn’t compact this session at a set size, and its model declares no window.'
      : zone > 0 && !past
        ? `${left(zone)} until the long-context zone`
        : `${past ? 'Past the long-context zone · ' : ''}${left(100)} ${end}`;
  const used = context ? compactCount(context.used) : undefined;
  const cap = limit ? compactCount(limit) : undefined;
  const amount = !used ? `${percent}% used` : cap ? `${used} of ${cap} tokens` : `${used} tokens`;
  // Tokens without a trusted limit can still carry the footer's share beside them.
  const withShare = !!used && !cap && percent !== undefined;
  return {
    unit: used ? 'tokens' : 'percent',
    ...(percent !== undefined ? { percent } : {}),
    text: !used ? `${percent}%` : cap ? `${used} / ${cap}` : withShare ? `${used} · ${percent}%` : used,
    brief: used ?? `${percent}%`,
    label: `Context ${amount}${withShare ? `, ${percent}% used` : ''}`,
    detail: cap ? `${amount} (${percent}%)` : withShare ? `${amount} (${percent}% used)` : amount,
    room,
    ...(context?.window ? { window: `Model window ${compactCount(context.window)}` } : {}),
    tone: share !== undefined && share >= CONTEXT_FULL_AT ? 'full' : past ? 'zone' : 'calm',
    past,
  };
}
type ContextWorker = Pick<WorkerInfo, 'kind' | 'status' | 'context' | 'contextPercent'>;
/** The meter a pane header shows, or undefined: with **Show context usage** on, while the pane shows the worker's Thread or terminal (`shown`, which includes being connected), a Droid worker's session context against its limit, cross-checked with Droid's footer share. Asleep workers and shells have none. The pane paints it; a Thread beneath leaves context out of its live line while it is set. */
export function headerContextMeter(w: ContextWorker | undefined, prefs: { contextMeter: boolean; contextZone: ContextZone }, shown: boolean): ContextMeter | undefined {
  return prefs.contextMeter && shown && w && w.kind !== 'shell' && !isAsleep(w.status) ? contextMeter({ context: w.context, contextPercent: w.contextPercent }, prefs.contextZone) : undefined;
}
/** The live line's context: the worker's own reading when it has one, else the live payload's. */
export const liveContextLabel = (w: Pick<WorkerInfo, 'context' | 'contextPercent'>, live: { context?: ThreadContextUsage; contextPercent?: number }): string | undefined =>
  w.context || w.contextPercent !== undefined ? contextLabel(w.context, w.contextPercent) : contextLabel(live.context, live.contextPercent);
export function liveStatus(working: ThreadLiveWorking, waiting = false): ThreadLiveStatus {
  if (waiting || working === 'waiting_for_tool_confirmation') return 'waiting';
  if (working === 'streaming_assistant_message') return 'responding';
  return working === 'compacting_conversation' ? 'compacting' : working === 'idle' ? 'idle' : 'pondering';
}
export const BACKGROUND_LABEL = 'Waiting for background work';
export function workingLabel(working: ThreadLiveWorking, toolName?: string): string | undefined {
  switch (working) {
    case 'working':
      return 'Working…';
    case 'thinking':
      return 'Thinking…';
    case 'streaming_assistant_message':
      return 'Responding…';
    case 'executing_tool':
      return toolName ? `Executing ${toolName}…` : 'Executing…';
    case 'waiting_for_tool_confirmation':
      return 'Waiting for input';
    case 'compacting_conversation':
      return 'Compacting conversation…';
    case 'awaiting_background_work':
      return BACKGROUND_LABEL;
    case 'idle':
      return undefined;
  }
}
const SPINNER = /^\s*[\u2800-\u28ff]\s+(.+?)\s*\(Press ESC to stop\)\s*$/;
const BOX_TOP = /^\s*╭─+(?: [^─]+ ─+)?╮\s*$/;
const SPEC_BOX = /^\s*╭─+ Spec ─+╮\s*$/;
const SIDE_TOP = /^\s*── Side chat ─+.*Esc close ──\s*$/;
const SIDE_INPUT = /^\s*› /;
const INPUT_ROW = /^\s*│\s?[>›]/;
const MODEL_NAME = /^[\w.\-[\]: ]+(?: \([A-Za-z ]+\))?$/;
const PLAN = /^Plan · \d+\/\d+/;
const QUEUE_HEADING = /^\s*(?:Queued|Steering) messages:\s*$/;
const MESSAGE = /^⛬\s*/;
const THOUGHT = /^ {0,3}Thinking:\s*$/;
const STEP_HEADER = /^ {0,3}╭ /;
const RESULT = /^ {4}↳ ?/;
const MORE = /^ {4}\.\.\. (\d+) more, Ctrl\+O to view/;
const CONTINUED_ARGS = /^ {5,}&& /;
const RAIL_RESULT = /^ {0,3}│ {2}↳ ?/;
const RAIL_MORE = /^ {0,3}│ {2}\.\.\. (\d+) more, Ctrl\+O to view/;
const RAIL_CONTINUED_ARGS = /^ {0,3}│ {4,}/;
const CHROME_REACH = 60;
export type LiveScreen = { label?: string; working?: ThreadLiveWorking; contextPercent?: number; model?: string; spec?: boolean; side?: ThreadLiveSide; transcript: string[] };
export function spinnerWorking(label: string): ThreadLiveWorking {
  if (/compact/i.test(label)) return 'compacting_conversation';
  return /^Streaming/i.test(label) ? 'streaming_assistant_message' : /^(Executing|Invoking tools|Running)/i.test(label) ? 'executing_tool' : /^Thinking/i.test(label) ? 'thinking' : 'working';
}
export type ThreadLivePhaseInput = { working: string; label?: string; waiting?: { kind: string }; stream?: { kind: string; text: string }; tools: readonly { id?: string; name: string; session?: string }[] };
export type ThreadLivePhaseKind = 'blocked' | 'operation' | 'reply' | 'tool' | 'thinking' | 'working';
export type ThreadLivePhase = { kind: ThreadLivePhaseKind; label: string; more: number; line: boolean };
const BLOCKED: Record<string, string> = { permission: 'Needs approval', question: 'Waiting for your answer', spec: 'Awaiting review' };
export function threadLivePhase(live: ThreadLivePhaseInput, running?: { label: string; more: number }): ThreadLivePhase | undefined {
  const blocked = live.waiting?.kind ?? (live.working === 'waiting_for_tool_confirmation' ? 'permission' : undefined);
  if (blocked) return { kind: 'blocked', label: BLOCKED[blocked] ?? 'Needs your input', more: 0, line: false };
  if (live.working === 'idle') return undefined;
  const operation = (label: string, line = true): ThreadLivePhase => ({ kind: 'operation', label, more: 0, line });
  if (live.working === 'compacting_conversation') return operation('Compacting conversation');
  if (live.label && /retry|error|fail/i.test(live.label)) return operation(live.label);
  if (live.working === 'awaiting_background_work') return operation(BACKGROUND_LABEL);
  if (live.stream?.kind === 'text' && live.stream.text.trim()) return { kind: 'reply', label: 'Writing reply', more: 0, line: false };
  const unfiled = live.tools.filter((tool) => !tool.id && !tool.session);
  if (running) return { kind: 'tool', label: running.label, more: running.more + unfiled.length, line: true };
  const newest = unfiled.at(-1);
  if (newest) return { kind: 'tool', label: `Running ${threadToolName(newest.name)}`, more: unfiled.length - 1, line: true };
  const thought = live.stream?.kind === 'thinking' && !!live.stream.text.trim();
  return thought || live.working === 'thinking' ? { kind: 'thinking', label: 'Thinking', more: 0, line: !thought } : { kind: 'working', label: 'Working', more: 0, line: true };
}
export function readSideChat(lines: readonly string[]): ThreadLiveSide | undefined {
  let top = -1;
  for (let i = lines.length - 1; i >= 0; i--)
    if (SIDE_TOP.test(lines[i])) {
      top = i;
      break;
    }
  if (top < 0) return undefined;
  const input = lines.findIndex((line, at) => at > top && SIDE_INPUT.test(line));
  if (input < 0) return undefined;
  const indent = new RegExp(`^ {0,${(/^ */.exec(lines[top])?.[0].length ?? 0) + 2}}`);
  const body = lines.slice(top + 1, input).map((line) => line.replace(indent, '').trimEnd());
  return {
    text: body
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  };
}
export function readLiveScreen(lines: readonly string[]): LiveScreen {
  const side = readSideChat(lines);
  let box = -1;
  for (let i = lines.length - 1; i >= 0; i--)
    if (BOX_TOP.test(lines[i])) {
      box = i;
      break;
    }
  if (box < 0) return { transcript: [...lines], ...(side ? { side } : {}) };
  let label: string | undefined;
  let chrome = box;
  const input = INPUT_ROW.test(lines[box + 1] ?? '');
  const bottom = input ? lines.findIndex((line, i) => i > box && /^\s*╰─+╯\s*$/.test(line)) : -1;
  const contextPercent = bottom < 0 ? undefined : readContextFooter(lines[bottom + 1] ?? '');
  let model: string | undefined;
  for (let i = box - 1; i >= Math.max(0, box - 2); i--) {
    const line = lines[i];
    if (!line.trim()) break;
    const parts = line.trim().split(/\s{2,}/);
    const last = parts.at(-1) ?? '';
    if (parts.length > 1 && MODEL_NAME.test(last)) model ??= last;
    else if (i === box - 1 && /\([A-Za-z ]+\)$/.test(line.trim()) && !/·/.test(line)) model ??= line.trim();
    else if (!/·/.test(line)) break;
    chrome = i;
  }
  for (let i = chrome - 1; i >= Math.max(0, box - CHROME_REACH); i--) {
    const line = lines[i];
    const spin = SPINNER.exec(line);
    if (spin && label === undefined) void ((label = spin[1].trim()), (chrome = i));
    else if (PLAN.test(line) || QUEUE_HEADING.test(line)) chrome = i;
  }
  while (chrome > 0 && !lines[chrome - 1].trim()) chrome--;
  return {
    transcript: lines.slice(0, chrome),
    ...(contextPercent !== undefined ? { contextPercent } : {}),
    ...(label !== undefined ? { label, working: spinnerWorking(label) } : {}),
    ...(input && model ? { model } : {}),
    ...(input ? { spec: SPEC_BOX.test(lines[box]) } : {}),
    ...(side ? { side } : {}),
  };
}
export function modelOnScreen(shown: string): { name: string; effort?: string } {
  const m = /^(.*?)\s*\(([^()]+)\)$/.exec(shown.trim());
  return m ? { name: m[1], effort: m[2] } : { name: shown.trim() };
}
const EFFORT_LABEL: Record<string, string> = { off: 'Off', none: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
export const effortName = (effort: string): string => EFFORT_LABEL[effort.toLowerCase()] ?? effort;
export function effortId(label: string): string | undefined {
  const wanted = label.trim().toLowerCase();
  return Object.keys(EFFORT_LABEL).find((id) => id !== 'off' && id !== 'none' && EFFORT_LABEL[id].toLowerCase() === wanted);
}
const TOOL_HEADER_VARIANTS = [
  { head: /^ {3}[A-Z][\w.:-]*(?: |$)/, result: RESULT, continued: CONTINUED_ARGS, lookahead: 8 },
  { head: /^ {0,3}│ [A-Z][\w.:-]*(?: |$)/, result: RAIL_RESULT, continued: RAIL_CONTINUED_ARGS, lookahead: 16 },
] as const;
function toolHeader(lines: readonly string[], i: number): boolean {
  for (const variant of TOOL_HEADER_VARIANTS) {
    if (!variant.head.test(lines[i])) continue;
    for (let j = i + 1; j < lines.length && j <= i + variant.lookahead; j++) {
      if (variant.result.test(lines[j])) return true;
      if (!variant.continued.test(lines[j])) return false;
    }
    return false;
  }
  return false;
}
const dedent = (line: string) => line.replace(/^ {1,3}/, '');
const paragraphs = (lines: readonly string[]): string =>
  lines
    .map((line) => dedent(line).trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
function screenBlock(transcript: readonly string[], row: number, thought: boolean, isolate = false) {
  const body = thought ? [] : [transcript[row].replace(isolate ? /^⛬ {0,2}/ : MESSAGE, '')];
  let end = row + 1;
  for (; end < transcript.length; end++) {
    const line = transcript[end];
    if (STEP_HEADER.test(line) || toolHeader(transcript, end) || MESSAGE.test(line) || THOUGHT.test(line)) break;
    if (isolate && /^ {0,3}(?:[>›] |Hooks (?:PreToolUse|PostToolUse|UserPromptSubmit|Stop)\b)/.test(line)) break;
    body.push(isolate ? dedent(line) : line);
  }
  if (isolate && !body.at(-1)) body.pop();
  return { text: isolate ? body.join('\n') : paragraphs(body), end };
}
export function screenMessages(transcript: readonly string[]) {
  const blocks: { row: number; kind: 'thinking' | 'text'; text: string; closed: boolean }[] = [];
  for (let i = 0; i < transcript.length; i++) {
    const thought = THOUGHT.test(transcript[i]);
    if (!thought && !MESSAGE.test(transcript[i])) continue;
    const { text, end } = screenBlock(transcript, i, thought, true);
    blocks.push({ row: i, kind: thought ? 'thinking' : 'text', text, closed: end < transcript.length });
    i = end - 1;
  }
  return blocks;
}
export function readScreenStream(transcript: readonly string[]): { kind: 'thinking' | 'text'; text: string } | undefined {
  let message = -1;
  let thought = -1;
  for (let i = transcript.length - 1; i >= 0 && (message < 0 || thought < 0); i--) {
    if (message < 0 && MESSAGE.test(transcript[i])) message = i;
    if (thought < 0 && THOUGHT.test(transcript[i])) thought = i;
  }
  const start = Math.max(message, thought);
  if (start < 0) return undefined;
  const { text } = screenBlock(transcript, start, start === thought);
  return !text ? undefined : { kind: start === thought ? 'thinking' : 'text', text };
}
export function readScreenToolOutput(transcript: readonly string[], name: string, matches: (args: string) => boolean = () => true): { output: string; more?: number } | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const head = new RegExp(`^( {3}| {0,3}│ )${escaped}(?: (.*))?$`);
  for (let i = transcript.length - 1; i >= 0; i--) {
    const m = head.exec(transcript[i]);
    if (!m) continue;
    const railed = m[1].includes('│');
    let j = i + 1;
    const args = [m[2] ?? ''];
    const argCont = railed ? RAIL_CONTINUED_ARGS : CONTINUED_ARGS;
    const resPat = railed ? RAIL_RESULT : RESULT;
    const morePat = railed ? RAIL_MORE : MORE;
    const outCont = railed ? /^ {0,3}│ {4}/ : /^ {6}/;
    for (; j < transcript.length && argCont.test(transcript[j]); j++) args.push(transcript[j].replace(/^ {0,3}│/, '').trim());
    if (!matches(args.join(' '))) continue;
    const out: string[] = [];
    let more: number | undefined;
    for (; j < transcript.length; j++) {
      const line = transcript[j];
      const hidden = morePat.exec(line);
      if (hidden) {
        more = Number(hidden[1]);
        break;
      }
      if (resPat.test(line)) out.push(line.replace(resPat, ''));
      else if (out.length && outCont.test(line)) out.push(line.replace(outCont, ''));
      else break;
    }
    return !out.length ? undefined : { output: out.join('\n'), ...(more !== undefined ? { more } : {}) };
  }
  return undefined;
}
export const textSignature = (text: string): string =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
export function sameCommand(shown: string, command: string): boolean {
  const a = shown.replace(/\.\.\.$/, '').replace(/\s+/g, '');
  const b = command.replace(/\s+/g, '');
  return !a ? false : b.startsWith(a.slice(0, 60)) || a.startsWith(b.slice(0, 60));
}
