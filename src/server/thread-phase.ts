import { BACKGROUND_LABEL, threadLivePhase, WORDLESS, type ThreadLivePhase, type ThreadLivePhaseInput } from '../shared/thread-live.js';
import { runningLabel } from '../shared/thread-presentation.js';
import { officeCall } from '../shared/thread-presentation/office.js';
import { awaitsAnswer, isBookkeeping } from '../shared/thread-presentation/tool-entry.js';
import type { ThreadEntry } from '../shared/worker-thread.js';

/** `since`: when its call started. `evident`: the page shows what they say. */
export type TruePhase = { phase?: ThreadLivePhase; since?: number; evident?: boolean };
/** `next`: words that are true but have not lasted yet. */
export type SteadyPhase = { shown?: ThreadLivePhase; next?: { phase: ThreadLivePhase; since: number } };
/** How long words must have been true before they show. The ones that need the owner, or that the page bears out, don't wait. */
const WAIT_MS: Record<ThreadLivePhase['kind'], number> = { blocked: 0, operation: 0, reply: 0, tool: 400, thinking: 250, working: 2500 };
const same = (a: ThreadLivePhase, b: ThreadLivePhase) => a.kind === b.kind && a.label === b.label;

/**
 * Keeps the one line that says what a worker is doing true and calm. Words come in late, once they have lasted, and
 * leave at once: with nothing to take their place the line is wordless. `dueMs`: when it changes by itself.
 */
export function steadyPhase(state: SteadyPhase, { phase, since, evident }: TruePhase, now: number): SteadyPhase & { dueMs?: number } {
  if (!phase) return {};
  if (state.shown && same(state.shown, phase)) return { shown: phase };
  if (same(phase, WORDLESS)) return { shown: phase };
  // Calls that ran side by side end in quick succession, so the one that takes over has to last from here on.
  const takesOver = phase.kind === 'tool' && (state.next?.phase ?? state.shown)?.kind === 'tool';
  const next = state.next && same(state.next.phase, phase) ? state.next : { phase, since: takesOver ? now : (since ?? now) };
  const due = evident ? now : next.since + WAIT_MS[phase.kind];
  return now >= due ? { shown: phase } : { shown: WORDLESS, next, dueMs: due - now };
}
const leaf = (name = '') => name.split(/[.:/]/).at(-1)?.toLowerCase() ?? '';
const isOpen = (entry: ThreadEntry) => entry.kind === 'tool' && entry.output === undefined && entry.resultSeq === undefined;
/** A call with a name of its own to show: not a Script around others, nor Droid's own bookkeeping. */
const isNamed = (entry: ThreadEntry) => entry.kind === 'tool' && leaf(entry.name) !== 'script' && !isBookkeeping(entry) && !awaitsAnswer(entry);
/** What the turn is doing this very moment, read from its record from `from` on and from what the terminal says. */
export function truePhase(live: Omit<ThreadLivePhaseInput, 'replied' | 'script'>, entries: readonly ThreadEntry[], from: number): TruePhase {
  const turn = entries.filter((entry) => entry.seq >= from);
  const calls = turn.filter((entry) => isOpen(entry) && isNamed(entry));
  // The one that has run longest keeps the line still while others come and go beside it.
  const running = calls.length ? runningLabel(calls[0], calls) : awaited(turn);
  const script = turn.filter((entry) => isOpen(entry) && leaf(entry.name) === 'script').at(-1);
  const phase = threadLivePhase({ ...live, replied: replied(turn, live.pending), script: !!script && !plansOnly(turn, script) }, running);
  if (phase?.kind === 'tool' && calls[0] && officeCall(calls[0].name, {}, false)) {
    phase.startedAt = live.tools.find((tool) => tool.id === calls[0].id)?.startedAt ?? calls[0].at;
  }
  const open = live.pending?.at(-1);
  return {
    phase,
    ...(phase?.kind === 'tool' && calls[0]?.at !== undefined ? { since: calls[0].at } : {}),
    ...(open && open.until === undefined && phase?.kind === (open.kind === 'text' ? 'reply' : 'thinking') ? { evident: true } : {}),
  };
}
/** What Droid waits on while its newest open call is a `WaitFor` and no call it could name runs. */
function awaited(turn: readonly ThreadEntry[]): string | undefined {
  const wait = turn.filter(isOpen).at(-1);
  return wait && leaf(wait.name) === 'waitfor' && isBookkeeping(wait) ? BACKGROUND_LABEL : undefined;
}
/** Whether a Script does nothing but update the worker's own plan, which has no row. */
function plansOnly(turn: readonly ThreadEntry[], script: ThreadEntry): boolean {
  const calls = turn.filter((call) => call.scriptId === script.id);
  return calls.length > 0 && calls.every((call) => leaf(call.name) === 'todowrite');
}
/** Whether a reply is the newest thing the turn has to show: thoughts and plans after it are not. */
function replied(turn: readonly ThreadEntry[], pending: ThreadLivePhaseInput['pending']): boolean {
  if (pending?.some((block) => block.kind === 'text')) return true;
  const newest = turn.filter((entry) => entry.kind === 'text' || isNamed(entry)).at(-1);
  return newest?.kind === 'text' && newest.role === 'assistant';
}
