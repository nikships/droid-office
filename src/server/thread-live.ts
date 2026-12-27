import { stat, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { WorkerAsk, WorkerStatus } from '../shared/protocol.js';
import {
  effortId,
  effortName,
  liveStatus,
  modelOnScreen,
  readLiveScreen,
  readScreenToolOutput,
  sameCommand,
  workingLabel,
  type ThreadLive,
  type ThreadLiveTool,
  type ThreadLiveWorking,
  type ThreadSessionSettings,
} from '../shared/thread-live.js';
import type { ThreadRow } from '../shared/thread-presentation.js';
import type { ThreadEntry } from '../shared/worker-thread.js';
import type { ServerTerminal } from './screen.js';
import { steadyPhase, truePhase, type SteadyPhase, type TruePhase } from './thread-phase.js';
import { PendingReader } from './thread-screen/pending.js';
import type { ThreadLiveFrame } from './thread-watch.js';
import type { ActiveToolCall } from './worker-queue.js';
import type { ThreadPage } from './worker-thread.js';
import { inspectTerminalRetry } from './worker-status/terminal-retry.js';
export type ThreadLiveInputs = {
  sessionId?: string;
  status: WorkerStatus;
  workingSince?: number;
  background?: boolean;
  activity?: string;
  working?: ThreadLiveWorking;
  retry?: string;
  context?: ThreadLive['context'];
  cloud?: boolean;
  ask?: WorkerAsk;
  asking?: { session: string; tool?: string };
  /** What this launch began with, until its first turn ends. */
  opening?: { text: string; at: number };
  activeTool: ReadonlyMap<string, ActiveToolCall>;
  screen?: readonly string[];
  term?: ServerTerminal;
  modelName?(id: string): string | undefined;
  modelId?(name: string): string | undefined;
  rewind?: { entryId: string; since: number };
};
const SETTINGS_RECHECK_MS = 500;
const OUTPUT_LINES = 40;
const COMPACTING = /compacting/i;
const WAITS = new Map<string, NonNullable<ThreadLive['waiting']>['kind']>([
  ['AskUser', 'question'],
  ['ExitSpecMode', 'spec'],
]);
const SETTING_UP = 'Setting up its worktree';
const str = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
const object = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const leaf = (name = '') => name.split(/[.:/]/).at(-1)?.toLowerCase() ?? '';
export function readSessionSettings(raw: unknown): ThreadSessionSettings {
  const s = object(raw);
  const out: ThreadSessionSettings = {};
  for (const key of ['model', 'reasoningEffort', 'interactionMode', 'autonomyLevel', 'autonomyMode'] as const) {
    const value = str(s[key]);
    if (value) out[key] = value;
  }
  return out;
}
type SettingsCache = { file: string; checkedAt: number; mtimeMs: number; value?: ThreadSessionSettings };
type WorkerLive = { sessionId?: string; rev: number; digest?: string; pending: PendingReader; phase: SteadyPhase; turn?: Turn; settings?: SettingsCache; opening?: Opening };
type Turn = { id: string; from: number; over: boolean; stopped?: boolean; startedAt?: number; endedAt?: number };
type Opening = { id: string; entryId?: string };
export type ThreadLiveResult = ThreadLiveFrame & { changed: boolean };
export class ThreadLiveTracker {
  private workers = new Map<string, WorkerLive>();
  constructor(private now: () => number = Date.now) {}
  forget(workerId: string): void {
    this.workers.delete(workerId);
  }
  /** Nobody looks at the worker: lets go of its terminal, and keeps what a client that returns must find unchanged. */
  rest(workerId: string): void {
    this.workers.get(workerId)?.pending.rest();
  }
  async compute(workerId: string, inputs: ThreadLiveInputs, page: Pick<ThreadPage, 'entries' | 'presentation'>, file?: string): Promise<ThreadLiveResult> {
    const { entries } = page;
    const now = this.now();
    let state = this.workers.get(workerId);
    if (!state || state.sessionId !== inputs.sessionId)
      void ((state = { sessionId: inputs.sessionId, rev: state?.rev ?? 0, pending: new PendingReader(), phase: {}, ...(state?.opening ? { opening: state.opening } : {}) }), this.workers.set(workerId, state));
    const screen = inputs.screen ? readLiveScreen(inputs.screen) : undefined;
    const rows = page.presentation?.rows ?? [];
    const turn = (state.turn = newestTurn(rows, state.turn, entries));
    const opening = inputs.rewind ? undefined : this.opening(state, workerId, inputs.opening, entries, turn);
    const waitingForPrompt = !!opening && !opening.entryId;
    // Until its prompt is recorded, all a fork has on record is the conversation it copied.
    const work = waitingForPrompt ? [] : entries;
    // Hooks keep the process busy for a while after the turn's outcome is recorded. Work that began later is a turn
    // whose prompt isn't recorded yet.
    const over = !waitingForPrompt && !!turn?.over && (turn.stopped || !inputs.background) && inputs.status !== 'needs_input' && !(inputs.workingSince && turn.endedAt !== undefined && inputs.workingSince > turn.endedAt);
    const busy = !inputs.rewind && !over && (inputs.status === 'working' || inputs.status === 'starting' || inputs.status === 'needs_input');
    const waitingFor = busy ? this.waiting(inputs, work, turn) : undefined;
    let working: ThreadLiveWorking = 'idle';
    if (inputs.rewind) working = 'idle';
    else if (waitingFor) working = 'waiting_for_tool_confirmation';
    else if (busy && inputs.activity && COMPACTING.test(inputs.activity)) working = 'compacting_conversation';
    else if (busy && inputs.working) working = inputs.working;
    else if (busy && inputs.background && !screen?.working) working = 'awaiting_background_work';
    else if (busy && screen?.working) working = screen.working;
    else if (busy && inputs.activeTool.size) working = 'executing_tool';
    else if (busy) working = 'working';
    const retry = inputs.retry ?? (screen && !screen.side && !inputs.rewind ? terminalRetry(inputs, screen.label) : undefined);
    if (inputs.rewind) state.pending = new PendingReader();
    const { pending, landed, took } = state.pending.read({
      term: inputs.term,
      rows: inputs.sessionId && screen && !screen.side && !inputs.rewind ? screen.transcript.length : 0,
      entries,
      turn,
      busy,
      ...(screen?.working ? { working: screen.working } : {}),
      now,
    });
    const tools = busy && !inputs.cloud ? this.tools(inputs, work, screen?.transcript) : [];
    let waiting: ThreadLive['waiting'];
    if (waitingFor) {
      const tool = [...work].reverse().find((e) => e.kind === 'tool' && e.resultSeq === undefined && (!waitingFor.tool || e.name === waitingFor.tool));
      waiting = { kind: waitingFor.kind, ...(tool ? { toolId: tool.id } : {}) };
      for (const t of tools) if (tool && t.id === tool.id) t.phase = 'waiting_permission';
    }
    const settings = await this.settings(state, file, now);
    const shown = screen?.model ? modelOnScreen(screen.model) : undefined;
    const merged: ThreadSessionSettings | undefined = settings || shown ? { ...settings } : undefined;
    if (merged && shown) {
      const filed = merged.model ? inputs.modelName?.(merged.model) : undefined;
      if (!merged.model || (filed !== undefined && filed !== shown.name)) {
        const id = inputs.modelId?.(shown.name);
        if (id) merged.model = id;
      }
      const effort = shown.effort ? effortId(shown.effort) : undefined;
      if (effort && effortName(merged.reasoningEffort ?? '') !== shown.effort) merged.reasoningEffort = effort;
    }
    if (merged) {
      const name = merged.model ? inputs.modelName?.(merged.model) : undefined;
      if (name ?? shown?.name) merged.modelName = name ?? shown?.name;
    }
    const fallbackLabel = busy ? workingLabel(working, tools[0]?.name) : undefined;
    const display = waitingFor || working === 'compacting_conversation' ? fallbackLabel : (retry ?? screen?.label);
    const label = busy ? (display ?? fallbackLabel) : undefined;
    const starting = inputs.status === 'starting';
    const next: TruePhase =
      starting && inputs.activity?.startsWith(SETTING_UP) ? { phase: { kind: 'operation', label: SETTING_UP } } : busy && (!starting || opening) ? truePhase({ working, label, waiting, pending, tools }, work, turn?.from ?? 0) : {};
    const { dueMs, ...phase } = steadyPhase(state.phase, next, now);
    state.phase = phase;
    if (opening?.entryId) landed[opening.id] = opening.entryId;
    const body: Omit<ThreadLive, 'rev' | 'at'> = {
      status: inputs.rewind ? 'idle' : liveStatus(working, !!waitingFor),
      ...(busy && inputs.context ? { context: inputs.context } : {}),
      ...(busy && screen?.contextPercent !== undefined ? { contextPercent: screen.contextPercent } : {}),
      ...(entries.length ? { after: entries[entries.length - 1].id } : {}),
      ...(waitingForPrompt && inputs.opening ? { prompt: { id: opening.id, text: inputs.opening.text, since: inputs.opening.at } } : {}),
      ...(pending.length ? { pending } : {}),
      ...(Object.keys(landed).length ? { landed } : {}),
      ...(phase.shown ? { phase: phase.shown } : {}),
      tools,
      ...(waiting ? { waiting } : {}),
      ...(merged ? { settings: merged } : {}),
      ...(screen?.side ? { side: screen.side } : {}),
    };
    const digest = JSON.stringify(body);
    const changed = digest !== state.digest;
    if (changed) void ((state.digest = digest), state.rev++);
    return { live: { rev: state.rev, at: now, ...body }, changed, took, ...(dueMs !== undefined ? { recheckMs: dueMs } : {}) };
  }
  private opening(state: WorkerLive, workerId: string, opening: ThreadLiveInputs['opening'], entries: readonly ThreadEntry[], turn: Turn | undefined): Opening | undefined {
    if (!opening) return undefined;
    const id = `prompt:${workerId}:${opening.at}`;
    if (state.opening?.id !== id) state.opening = { id };
    // Its entry can leave the newest page while the turn runs, so it is looked for only once.
    state.opening.entryId ??= entries.find((entry) => entry.role === 'user' && (entry.kind === 'text' || entry.kind === 'notice') && (entry.at ?? Infinity) >= opening.at)?.id;
    if (turn?.startedAt !== undefined && turn.startedAt >= opening.at) state.opening.entryId ??= turn.id;
    return state.opening;
  }
  private waiting(inputs: ThreadLiveInputs, entries: readonly ThreadEntry[], turn: Turn | undefined): { kind: NonNullable<ThreadLive['waiting']>['kind']; tool?: string } | undefined {
    // The call is on record a moment before its hook says the worker waits.
    const asked = last(entries, (entry) => entry.kind === 'tool' && entry.resultSeq === undefined && entry.output === undefined && entry.seq >= (turn?.from ?? 0) && WAITS.has(entry.name ?? ''));
    if (inputs.status !== 'needs_input') return asked && { kind: WAITS.get(asked.name!)!, tool: asked.name };
    const ask = inputs.ask;
    if (ask?.kind === 'question') return { kind: 'question', tool: 'AskUser' };
    const tool = ask?.tool ?? inputs.asking?.tool ?? asked?.name;
    const known = tool ? WAITS.get(tool) : undefined;
    return known ? { kind: known, tool } : ask?.kind === 'permission' ? { kind: 'permission', tool } : { kind: 'other', ...(tool ? { tool } : {}) };
  }
  private tools(inputs: ThreadLiveInputs, entries: readonly ThreadEntry[], transcript?: readonly string[]): ThreadLiveTool[] {
    let start = entries.length;
    while (start > 0 && !(entries[start - 1].role === 'user' && entries[start - 1].kind === 'text')) start--;
    const open = entries.slice(start).filter((e) => e.kind === 'tool' && e.resultSeq === undefined);
    const out: ThreadLiveTool[] = [];
    const claimed = new Set<ActiveToolCall>();
    const own = inputs.sessionId;
    for (const entry of open) {
      const call = own ? inputs.activeTool.get(own) : undefined;
      const mine = call && !claimed.has(call) && call.tool === entry.name;
      if (mine) claimed.add(call);
      out.push({ id: entry.id, name: entry.name ?? 'Tool', startedAt: mine ? call.startedAt : (entry.at ?? this.now()), phase: 'running' });
    }
    for (const [session, call] of inputs.activeTool) {
      if (claimed.has(call) || session === own) continue;
      out.push({ name: call.tool, startedAt: call.startedAt, phase: 'running', session });
    }
    if (transcript)
      for (const tool of out) {
        if (tool.session || (leaf(tool.name) !== 'execute' && leaf(tool.name) !== 'bash')) continue;
        const entry = open.find((e) => e.id === tool.id);
        const command = str(object(safeJson(entry?.input)).command);
        const shown = readScreenToolOutput(transcript, tool.name, command ? (args) => sameCommand(args, command) : undefined);
        if (!shown) continue;
        tool.output = shown.output.split('\n').slice(-OUTPUT_LINES).join('\n');
        if (shown.more !== undefined) tool.more = shown.more;
      }
    return out;
  }
  private async settings(state: WorkerLive, file: string | undefined, now: number): Promise<ThreadSessionSettings | undefined> {
    if (!file || !state.sessionId) return undefined;
    const target = path.join(path.dirname(file), `${state.sessionId}.settings.json`);
    const cache = state.settings?.file === target ? state.settings : (state.settings = { file: target, checkedAt: 0, mtimeMs: -1 });
    if (now - cache.checkedAt < SETTINGS_RECHECK_MS) return cache.value;
    cache.checkedAt = now;
    const info = await stat(target).catch(() => undefined);
    if (!info) return cache.value;
    if (info.mtimeMs === cache.mtimeMs) return cache.value;
    try {
      void ((cache.value = readSessionSettings(JSON.parse(await readFile(target, 'utf8')))), (cache.mtimeMs = info.mtimeMs));
    } catch {
      // Droid rewrites the file in place: a half-written one is read again next time.
    }
    return cache.value;
  }
}
const RETRY_REASONS = new Map([
  ['rate_limited', 'Rate limited'],
  ['overloaded', 'Model overloaded'],
  ['timeout', 'Request timed out'],
  ['network', 'Network error'],
  ['empty_response', 'Empty response'],
]);
function terminalRetry(inputs: ThreadLiveInputs, spinner?: string): string | undefined {
  const retrying = spinner && /retry/i.test(spinner);
  const rows = inputs.screen;
  if (!rows || inputs.status !== 'working' || inputs.activeTool.size) return retrying ? 'Retrying model request' : undefined;
  let start = 0;
  if (spinner) {
    start = rows.length - 1;
    while (start > 0 && !(rows[start].includes(spinner) && rows[start].includes('Press ESC to stop'))) start--;
  }
  const retry = inspectTerminalRetry(rows.slice(start), inputs.status);
  if (!retry?.retrying) return retrying ? 'Retrying model request' : undefined;
  return retryLabel(retry.attempt, undefined, retry.maxAttempts);
}
export function retryLabel(attempt: unknown, reason?: unknown, max?: number): string {
  const why = typeof reason === 'string' ? RETRY_REASONS.get(reason) : undefined;
  const n = typeof attempt === 'number' && Number.isSafeInteger(attempt) && attempt >= 0 ? attempt : undefined;
  const count = n === undefined ? 'Retrying' : `Retry ${n}${max !== undefined && max >= n ? `/${max}` : ''}`;
  return why ? `${count} · ${why}` : `${count} · Model request`;
}
function safeJson(text: string | undefined): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
function last<T>(items: readonly T[], matches: (item: T) => boolean): T | undefined {
  for (let i = items.length - 1; i >= 0; i--) if (matches(items[i])) return items[i];
  return undefined;
}
/**
 * The newest turn on record. One that settles with nothing to show for it loses its row, and stays the newest for as long
 * as its prompt is there: a conversation taken back has lost that too.
 */
function newestTurn(rows: readonly ThreadRow[], known: Turn | undefined, entries: readonly ThreadEntry[]): Turn | undefined {
  const row = last(rows, (row) => row.kind === 'turn');
  const rowless = known && (row?.kind !== 'turn' || row.from < known.from) && entries.some((entry) => entry.id === known.id);
  if (rowless) return { ...known, over: true };
  if (row?.kind !== 'turn') return undefined;
  const endedAt = row.startedAt !== undefined && row.durationMs !== undefined ? row.startedAt + row.durationMs : undefined;
  return {
    id: row.turnId,
    from: row.from,
    over: !!row.outcome,
    ...(row.outcome === 'cancelled' ? { stopped: true } : {}),
    ...(row.startedAt !== undefined ? { startedAt: row.startedAt } : {}),
    ...(endedAt !== undefined ? { endedAt } : {}),
  };
}
