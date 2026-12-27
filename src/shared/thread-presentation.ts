import { type ThreadFileText, toolLeaf as leaf } from './thread-diff.js';
import { activityLabel, activitySegments, activityState, activityStepSegments } from './thread-presentation/activity.js';
import { baseName, clip, distinctNames } from './thread-presentation/format.js';
import { cardKindFor, doingLabel, modelAction, threadAction } from './thread-presentation/tool-actions.js';
import { argumentsOf, awaitsAnswer, isBookkeeping } from './thread-presentation/tool-entry.js';
import { lateResults, ownerCancellations, scriptChildren, scriptFailureCause, stoppedCalls } from './thread-presentation/tool-results.js';
import { closeChangeFiles, notice, placeTurns, type ThreadTurnHead, turnsOf } from './thread-presentation/turns.js';
import type { ActivePlan, PlanStep, ThreadAction, ThreadBlock, ThreadCardKind, ThreadRow } from './thread-presentation/types.js';
import { todoItems } from './todos.js';
import type { ThreadEntry } from './worker-thread.js';
export type { ThreadDiffLine, ThreadDiffSpan, ThreadFileChange, ThreadFileText } from './thread-diff.js';
export { activityState } from './thread-presentation/activity.js';
export { threadList, threadToolName, threadToolPath } from './thread-presentation/format.js';
export { detailedThreadAction, threadAction } from './thread-presentation/tool-actions.js';
export { type ThreadTurnHead, turnHeadAfter } from './thread-presentation/turns.js';
export { awaitsAnswer, IMAGE_PLACEHOLDER, threadArguments, threadArgumentsText, threadOutputText } from './thread-presentation/tool-entry.js';
export {
  type ActionKind,
  type ActivePlan,
  type ActivityState,
  type PlanStep,
  type ThreadAction,
  type ThreadArgumentsRef,
  type ThreadBlock,
  type ThreadCardKind,
  type ThreadCommandMeta,
  type ThreadDelegationMeta,
  type ThreadFailure,
  type ThreadModelAction,
  THREAD_MODEL_VERSION,
  type ThreadPresentation,
  type ThreadRow,
  type ThreadSegment,
  type ThreadToolGroup,
  type ThreadToolIcon,
  type ThreadTurnRef,
  type ThreadTurnRow,
} from './thread-presentation/types.js';
const threadPlan = (text: string): PlanStep[] =>
  text.split('\n').flatMap((line) => {
    const match = /^\d+\.\s*\[(completed|in progress|in_progress|pending)]\s*(.*)$/.exec(line.trim());
    return match ? [{ done: match[1] === 'completed', active: match[1].replace('_', ' ') === 'in progress', text: match[2].trim() }] : [];
  });
export function latestThreadPlan(entries: readonly ThreadEntry[]): ActivePlan | undefined {
  let steps: PlanStep[] | undefined;
  let planSeq = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.kind === 'todo') {
      const parsed = threadPlan(entry.text ?? '');
      void ((steps = parsed), (planSeq = entry.seq));
      break;
    }
    if (entry.kind === 'tool' && !entry.error) {
      const name = leaf(entry.name);
      if (name === 'todowrite' || name === 'todo_write' || name === 'update_plan') {
        const args = argumentsOf(entry);
        if (args.todos === undefined) continue;
        void ((steps = todoItems(args).map((item) => ({ done: item.status === 'completed', active: item.status === 'in_progress', text: item.content }))), (planSeq = entry.seq));
        break;
      }
    }
  }
  if (!steps?.length) return undefined;
  const total = steps.length;
  const done = steps.filter((step) => step.done).length;
  const current = steps.find((step) => step.active)?.text;
  const allDone = done === total;
  const stale = allDone && entries.some((entry) => entry.seq > planSeq && entry.kind === 'text' && entry.role === 'user');
  return { steps, done, total, ...(current ? { current } : {}), allDone, stale };
}
/** What the live line says while `call` runs, told apart from the others that run beside it. */
export function runningLabel(call: ThreadEntry, beside: readonly ThreadEntry[] = [call]): string {
  const actions = beside.map((entry) => threadAction(entry, true));
  const index = beside.indexOf(call);
  const paths = actions.map((action) => action.paths[0] ?? '');
  const name = distinctNames(paths.map((path, i) => path || `${i}`))[index];
  return doingLabel(actions[index], paths[index] && name !== baseName(paths[index]) ? name : undefined);
}
export type PresentOptions = { fileText?: ThreadFileText; turn?: ThreadTurnHead };
export function presentThread(entries: readonly ThreadEntry[], busy: boolean, options: PresentOptions = {}): ThreadRow[] {
  const rows: ThreadRow[] = [];
  let section: ThreadEntry[] = [];
  let blocks: ThreadBlock[] = [];
  let blockActions = new Map<string, ThreadAction[]>();
  let actions: ThreadAction[] = [];
  let run: ThreadEntry[] = [];
  let previousRole: ThreadEntry['role'] | undefined;
  const toldSteps = new Set<string>();
  const turns = turnsOf(entries, busy, options.turn);
  const late = lateResults(entries, turns);
  const stopped = stoppedCalls(entries, turns);
  const isSettled = (seq: number) => !turns.current || seq < turns.current.at;
  const flushRun = (live: boolean) => {
    if (!run.length) return;
    const source = run;
    run = [];
    const cancellations = ownerCancellations(source, late, stopped);
    const told: { at: number; action: ThreadAction }[] = [];
    for (const [index, entry] of source.entries()) {
      if (entry.kind !== 'tool') continue;
      const name = leaf(entry.name);
      if ((!entry.error && isBookkeeping(entry)) || (live && awaitsAnswer(entry))) continue;
      let causedBy = cancellations.causes.get(entry.id);
      let at = index;
      if (name === 'script') {
        const children = scriptChildren(source, index);
        if (!entry.error && (children.length || (live && entry.output === undefined && entry.resultSeq === undefined))) continue;
        if (entry.error) causedBy ??= scriptFailureCause(entry, children);
        // Its calls are on screen by the time a Script fails, so it is told after them.
        for (const child of children) at = Math.max(at, source.indexOf(child) + 0.5);
      }
      const action = threadAction(entry, live, cancellations.ids.has(entry.id));
      if (causedBy) void ((action.causedBy = causedBy), (action.title = action.state === 'cancelled' ? 'Script stopped after a tool was cancelled' : 'Ran a script'));
      told.push({ at, action });
    }
    const items = told.sort((a, b) => a.at - b.at).map((step) => step.action);
    if (!items.length) return;
    actions.push(...items);
    const groups: { card?: ThreadCardKind; items: ThreadAction[] }[] = [];
    let exploration: { items: ThreadAction[] } | undefined;
    for (const item of items) {
      const card = cardKindFor(item.category);
      if (card) void ((exploration = undefined), groups.push({ card, items: [item] }));
      else if (exploration) exploration.items.push(item);
      else void ((exploration = { items: [item] }), groups.push(exploration));
    }
    for (const [groupIndex, group] of groups.entries()) {
      const wired = group.items.map((item) => modelAction(item, options.fileText));
      const isLast = groupIndex === groups.length - 1;
      const blockLive = live && (isLast || wired.some((a) => a.state === 'working'));
      blockActions.set(`tools:${group.items[0].entry.id}`, group.items);
      blocks.push({
        kind: 'tools',
        id: `tools:${group.items[0].entry.id}`,
        label: activityLabel(group.items),
        state: activityState(wired, blockLive),
        live: blockLive,
        open: false,
        ...(group.card ? { card: group.card } : {}),
        actions: wired,
      });
    }
  };
  const flush = (live: boolean) => {
    flushRun(live);
    const source = section;
    const shown = blocks;
    const all = actions;
    const segments = activitySegments(shown, blockActions, isSettled(source[0]?.seq ?? 0));
    const stepSegments = activityStepSegments(shown, blockActions, isSettled(source[0]?.seq ?? 0), toldSteps);
    void ((section = []), (blocks = []), (blockActions = new Map()), (actions = []));
    if (!shown.length) return;
    const failed = all.filter((a) => a.state === 'failed' && !a.causedBy);
    const cancelled = all.filter((a) => a.state === 'cancelled' && !a.causedBy).length;
    const noResult = all.filter((a) => a.state === 'incomplete').length;
    const status = [cancelled ? `${cancelled} cancelled` : '', noResult ? `${noResult} no result` : ''].filter(Boolean).join(' · ');
    rows.push({
      kind: 'activity',
      id: `activity:${source[0].id}`,
      from: source[0].seq,
      to: Math.max(...source.map((e) => e.seq)),
      sourceIds: source.map((e) => e.id),
      label: activityLabel(all),
      state: activityState(all, live),
      live,
      open: false,
      ...(status ? { status } : {}),
      failed: failed.map((a) => ({
        id: a.entry.id,
        title: a.title,
        preview: clip(
          a.entry.output
            ?.split('\n')
            .find((line) => line.trim())
            ?.trim() ?? 'No error details were recorded.',
          240,
        ),
      })),
      blocks: shown,
      segments,
      ...(stepSegments ? { stepSegments } : {}),
    });
  };
  for (const entry of entries)
    if (entry.kind === 'text' && entry.role !== 'system')
      void (flush(false), rows.push({ kind: 'message', id: entry.id, from: entry.seq, to: entry.seq, role: entry.role, startsTurn: entry.role === 'assistant' && previousRole !== 'assistant' }), (previousRole = entry.role));
    else if (entry.kind === 'notice' || (entry.kind === 'text' && entry.role === 'system')) {
      const important = notice(entry);
      if (important) void (flush(false), rows.push(important));
    } else if (entry.kind === 'thinking') {
      void (flushRun(false), section.push(entry));
      const preview = entry.text
        ?.split('\n')
        .find((line) => line.trim())
        ?.trim()
        .replace(/^\*+|\*+$/g, '')
        .trim();
      if (preview) blocks.push({ kind: 'thought', id: entry.id, preview: clip(preview, 120), live: false, open: false });
    } else void (section.push(entry), run.push(entry));
  return flush(!!turns.current), closeChangeFiles(rows), placeTurns(rows, turns);
}
export function pageRows(rows: readonly ThreadRow[], entries: readonly ThreadEntry[], before = Infinity): ThreadRow[] {
  const first = entries[0]?.seq;
  if (first === undefined) return [];
  const page = rows.filter((row) => row.to >= first && row.from < before);
  // A page that opens inside a turn brings that turn's row along: its own place is on an earlier page.
  const next = page.findIndex((row) => row.kind === 'turn');
  const opening = page.slice(0, next < 0 ? undefined : next).find((row) => row.kind === 'activity');
  const turn = opening?.kind === 'activity' && rows.find((row) => row.kind === 'turn' && row.turnId === opening.turn?.id && row.from < first);
  const from = Math.min(first, page[0]?.from ?? first);
  return turn ? [{ ...turn, from, to: from }, ...page] : page;
}
