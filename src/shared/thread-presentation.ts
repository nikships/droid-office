import { type ThreadFileText, toolLeaf as leaf } from './thread-diff.js';
import { activityLabel, activitySegments, activityState, activityStepSegments } from './thread-presentation/activity.js';
import { clip } from './thread-presentation/format.js';
import { cardKindFor, modelAction, threadAction } from './thread-presentation/tool-actions.js';
import { argumentsOf, bookkeeping } from './thread-presentation/tool-entry.js';
import { lateResults, ownerCancellations, scriptChildren, scriptFailureCause } from './thread-presentation/tool-results.js';
import { finishTurns, notice } from './thread-presentation/turns.js';
import type { ActivePlan, PlanStep, ThreadAction, ThreadBlock, ThreadCardKind, ThreadRow } from './thread-presentation/types.js';
import { todoItems } from './todos.js';
import type { ThreadEntry } from './worker-thread.js';

export type { ThreadDiffLine, ThreadDiffSpan, ThreadFileChange, ThreadFileText } from './thread-diff.js';
export { activityState } from './thread-presentation/activity.js';
export { threadList, threadToolName, threadToolPath } from './thread-presentation/format.js';
export { detailedThreadAction, threadAction } from './thread-presentation/tool-actions.js';
export { IMAGE_PLACEHOLDER, threadArguments, threadArgumentsText, threadOutputText } from './thread-presentation/tool-entry.js';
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
  type ThreadTurnChanges,
  type ThreadTurnFile,
} from './thread-presentation/types.js';

function threadPlan(text: string): PlanStep[] {
  return text.split('\n').flatMap((line) => {
    const match = /^\d+\.\s*\[(completed|in progress|in_progress|pending)]\s*(.*)$/.exec(line.trim());
    return match ? [{ done: match[1] === 'completed', active: match[1].replace('_', ' ') === 'in progress', text: match[2].trim() }] : [];
  });
}

export function latestThreadPlan(entries: readonly ThreadEntry[], busy: boolean): ActivePlan | undefined {
  let steps: PlanStep[] | undefined;
  let planSeq = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.kind === 'todo') {
      const parsed = threadPlan(entry.text ?? '');
      steps = parsed;
      planSeq = entry.seq;
      break;
    }
    if (entry.kind === 'tool' && !entry.error) {
      const name = leaf(entry.name);
      if (name === 'todowrite' || name === 'todo_write' || name === 'update_plan') {
        const args = argumentsOf(entry);
        if (args.todos === undefined) continue;
        steps = todoItems(args).map((item) => ({
          done: item.status === 'completed',
          active: item.status === 'in_progress',
          text: item.content,
        }));
        planSeq = entry.seq;
        break;
      }
    }
  }
  if (!steps?.length) return undefined;
  const total = steps.length;
  const done = steps.filter((step) => step.done).length;
  const current = steps.find((step) => step.active)?.text;
  const allDone = done === total;
  const stale = allDone && !busy && entries.some((entry) => entry.seq > planSeq && entry.kind === 'text' && entry.role === 'user');
  return {
    steps,
    done,
    total,
    ...(current ? { current } : {}),
    allDone,
    stale,
  };
}

export interface PresentOptions {
  /** The worker's files as they are now, so Edit and MultiEdit diffs can carry real line numbers. */
  fileText?: ThreadFileText;
}

/**
 * The model the clients render; session entries, positions, paging and the wire entries stay intact.
 * Messages and notices are rows. Everything between them is one Activity row, collapsed, holding
 * its thoughts and tool runs in order, each with its own disclosure.
 */
export function presentThread(entries: readonly ThreadEntry[], busy: boolean, options: PresentOptions = {}): ThreadRow[] {
  const rows: ThreadRow[] = [];
  let section: ThreadEntry[] = [];
  let blocks: ThreadBlock[] = [];
  let blockActions = new Map<string, ThreadAction[]>();
  let actions: ThreadAction[] = [];
  let run: ThreadEntry[] = [];
  let lastPlan = '';
  let plan: PlanStep[] = [];
  let previousRole: ThreadEntry['role'] | undefined;
  const late = lateResults(entries);
  const flushRun = (live: boolean) => {
    if (!run.length) return;
    const source = run;
    run = [];
    const todo = source.filter((entry) => entry.kind === 'todo').at(-1);
    if (todo) plan = threadPlan(todo.text ?? '');
    const items: ThreadAction[] = [];
    const cancellations = ownerCancellations(source, late);
    for (const [index, entry] of source.entries()) {
      if (entry.kind !== 'tool') continue;
      const name = leaf(entry.name);
      if (!entry.error && bookkeeping.has(name)) continue;
      let causedBy = cancellations.causes.get(entry.id);
      if (name === 'script') {
        const children = scriptChildren(source, index);
        if (!entry.error && children.length) continue;
        if (entry.error) causedBy ??= scriptFailureCause(entry, children);
      }
      const action = threadAction(entry, live, cancellations.ids.has(entry.id));
      if (causedBy) {
        action.causedBy = causedBy;
        action.title = action.state === 'cancelled' ? 'Script stopped after a tool was cancelled' : 'Ran a script';
      }
      items.push(action);
    }
    if (!items.length) return;
    actions.push(...items);

    const groups: { card?: ThreadCardKind; items: ThreadAction[] }[] = [];
    let exploration: { items: ThreadAction[] } | undefined;
    for (const item of items) {
      const card = cardKindFor(item.category);
      if (card) {
        exploration = undefined;
        groups.push({ card, items: [item] });
      } else if (exploration) {
        exploration.items.push(item);
      } else {
        exploration = { items: [item] };
        groups.push(exploration);
      }
    }

    const planKey = JSON.stringify(plan);
    const changedPlan = plan.length && planKey !== lastPlan ? plan : undefined;
    if (changedPlan) lastPlan = planKey;

    for (const [groupIndex, group] of groups.entries()) {
      const wired = group.items.map((item) => modelAction(item, options.fileText));
      const isLast = groupIndex === groups.length - 1;
      const blockLive = live && (isLast || wired.some((a) => a.state === 'working'));
      const includePlan = groupIndex === 0 ? changedPlan : undefined;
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
        ...(includePlan ? { plan: includePlan } : {}),
      });
    }
  };
  const flush = (live: boolean) => {
    flushRun(live);
    const source = section;
    const shown = blocks;
    const all = actions;
    const segments = activitySegments(shown, blockActions, live);
    const stepSegments = activityStepSegments(shown, blockActions, live);
    section = [];
    blocks = [];
    blockActions = new Map();
    actions = [];
    if (!shown.length) return;
    const failed = all.filter((a) => a.state === 'failed' && !a.causedBy);
    const cancelled = all.filter((a) => a.state === 'cancelled' && !a.causedBy).length;
    const noResult = all.filter((a) => a.state === 'incomplete').length;
    const status = [cancelled ? `${cancelled} cancelled` : '', noResult ? `${noResult} no result` : ''].filter(Boolean).join(' · ');
    const running = live ? all.filter((a) => a.state === 'working').at(-1)?.title : undefined;
    rows.push({
      kind: 'activity',
      id: `activity:${source[0].id}`,
      from: source[0].seq,
      to: Math.max(...source.map((e) => e.seq)),
      sourceIds: source.map((e) => e.id),
      label: activityLabel(all),
      state: activityState(
        all.map((a) => modelAction(a)),
        live,
      ),
      live,
      open: false,
      ...(status ? { status } : {}),
      ...(running ? { running } : {}),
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
  const last = entries.at(-1);
  for (const entry of entries) {
    if (entry.kind === 'text' && entry.role !== 'system') {
      flush(false);
      rows.push({ kind: 'message', id: entry.id, from: entry.seq, to: entry.seq, role: entry.role, startsTurn: entry.role === 'assistant' && previousRole !== 'assistant' });
      previousRole = entry.role;
    } else if (entry.kind === 'notice' || (entry.kind === 'text' && entry.role === 'system')) {
      const important = notice(entry);
      if (important) {
        flush(false);
        rows.push(important);
      }
    } else if (entry.kind === 'thinking') {
      flushRun(false);
      section.push(entry);
      const preview = entry.text
        ?.split('\n')
        .find((line) => line.trim())
        ?.trim()
        .replace(/^\*+|\*+$/g, '')
        .trim();
      if (preview) blocks.push({ kind: 'thought', id: entry.id, preview: clip(preview, 120), live: busy && entry === last, open: false });
    } else {
      section.push(entry);
      run.push(entry);
    }
  }
  flush(busy);
  finishTurns(rows, busy);
  return rows;
}

/** The rows a page carries: those standing for any of its entries, before `before` when it is an earlier page. */
export function pageRows(rows: readonly ThreadRow[], entries: readonly ThreadEntry[], before = Infinity): ThreadRow[] {
  const first = entries[0]?.seq;
  if (first === undefined) return [];
  return rows.filter((row) => row.to >= first && row.from < before);
}
