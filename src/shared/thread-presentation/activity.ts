import { toolLeaf as leaf } from '../thread-diff.js';
import { plural, sentence, threadList, threadToolName } from './format.js';
import { mcpParts } from './tool-entry.js';
import type { ActionKind, ActivityState, ThreadAction, ThreadBlock, ThreadModelAction, ThreadSegment } from './types.js';
const counts: Record<ActionKind, [string, string]> = {
  read: ['Read a file', 'Read %d files'],
  list: ['Listed a folder', 'Listed %d folders'],
  search: ['Searched the code', 'Searched %d times'],
  command: ['Ran a command', 'Ran %d commands'],
  edit: ['Edited a file', 'Edited %d files'],
  create: ['Created a file', 'Created %d files'],
  web: ['Read a web page', 'Read %d web pages'],
  webSearch: ['Searched the web', 'Searched the web %d times'],
  delegate: ['Ran a subagent', 'Ran %d subagents'],
  skill: ['Used a skill', 'Used %d skills'],
  ask: ['Asked you a question', 'Asked you %d questions'],
  memory: ['Checked memory', 'Used memory %d times'],
  script: ['Ran a script', 'Ran %d scripts'],
  plan: ['Updated the plan', 'Updated the plan %d times'],
  taskStop: ['Stopped a background task', 'Stopped %d background tasks'],
  loopCreate: ['Scheduled a loop', 'Scheduled %d loops'],
  loopList: ['Checked scheduled loops', 'Checked scheduled loops %d times'],
  loopPause: ['Paused a loop', 'Paused %d loops'],
  loopResume: ['Resumed a loop', 'Resumed %d loops'],
  loopCancel: ['Cancelled a loop', 'Cancelled %d loops'],
  other: ['Used a tool', 'Used %d tools'],
};
const controls: Partial<Record<ActionKind, [attempt: string, cancelled: string]>> = {
  taskStop: ['stop background tasks', 'Background task stop cancelled'],
  loopCreate: ['schedule loops', 'Loop scheduling cancelled'],
  loopList: ['check scheduled loops', 'Loop check cancelled'],
  loopPause: ['pause loops', 'Loop pause cancelled'],
  loopResume: ['resume loops', 'Loop resume cancelled'],
  loopCancel: ['cancel loops', 'Loop cancellation cancelled'],
};
type LabelItem = { units: readonly string[]; category: ActionKind; state: ActivityState; causedBy?: string; title: string };
/** What has finished, in the order it did: a label in the past tense never claims a call that still runs, and only grows at its end. */
const finished = (actions: readonly ThreadAction[]): ThreadAction[] => {
  const at = (action: ThreadAction) => action.entry.resultSeq ?? action.entry.seq;
  return actions.filter((action) => action.state !== 'working').sort((a, b) => at(a) - at(b));
};
function summaryLabel(items: readonly LabelItem[]): string {
  const counted = items.filter((item) => !item.causedBy && !(item.state === 'failed' && (item.category === 'plan' || item.category === 'skill')));
  if (!counted.length && items.length) return (items.find((item) => !item.causedBy) ?? items[0]).title;
  const kinds = new Map<ActionKind, Set<string>>();
  for (const item of counted) {
    if (!kinds.has(item.category)) kinds.set(item.category, new Set());
    for (const unit of item.units) kinds.get(item.category)?.add(unit);
  }
  const entries = [...kinds.entries()];
  const parts = entries.slice(0, 3).map(([kind, units]) => {
    const control = controls[kind];
    const group = counted.filter((item) => item.category === kind);
    if (control && units.size === 1) {
      const first = group[0];
      return first.state === 'cancelled' ? control[1] : first.title;
    }
    if (control && group.some((item) => item.state === 'failed' || item.state === 'cancelled')) return `${units.size} attempts to ${control[0]}`;
    return units.size === 1 ? counts[kind][0] : counts[kind][1].replace('%d', String(units.size));
  });
  const folded = new Set(entries.slice(3).map(([kind]) => kind));
  const more = counted.filter((item) => folded.has(item.category)).length;
  if (more) parts.push(`${more} more`);
  return parts.join(' · ') || 'Thought';
}
const countsFiles = (category: ActionKind) => category === 'edit' || category === 'create';
export function activityLabel(actions: readonly ThreadAction[]): string {
  const done = finished(actions);
  if (!done.length && actions.length) return actions[0].title;
  return summaryLabel(done.map((action) => ({ ...action, units: countsFiles(action.category) ? (action.paths.length ? action.paths : [action.title]) : [action.entry.id] })));
}
const EXPLORE = new Set(['read', 'grep', 'glob', 'ls', 'websearch']);
const EXECUTE_PERIOD = 8;
const TASK_GROUP_MIN = 5;
const NAMES: Record<string, [action: string, details: string]> = { read: ['Read', 'files'], ls: ['List', 'folders'], websearch: ['Search', 'the web'], skill: ['Load', 'skills'] };
/** One phrase per kind of finished call. Until the first one finishes, a name that claims nothing. */
function exploreLabel(actions: readonly ThreadAction[]): { action: string; details: string; providers?: string[] } {
  const groups = new Map<string, ThreadAction[]>();
  const done = finished(actions);
  for (const action of done.length ? done : actions) {
    const kind = mcpParts(action.entry.name) ? 'app' : leaf(action.entry.name);
    const key = kind === 'glob' ? 'grep' : kind;
    void (groups.get(key)?.push(action) ?? groups.set(key, [action]));
  }
  const providers = [...new Set((groups.get('app') ?? []).map((a) => threadToolName(mcpParts(a.entry.name)?.server ?? '')))];
  const apps = providers.length > 2 ? plural(providers.length, 'app') : threadList(providers);
  const phrases = [...groups].map(([kind, calls]): [string, string] => {
    const n = calls.length;
    if (!done.length) return kind === 'app' ? ['Use', apps] : (NAMES[kind] ?? ['Search', 'files']);
    if (kind === 'app') return ['Performed', `${plural(n, 'action')} in ${apps}`];
    if (kind === 'read') return ['Read', plural(n, 'file')];
    if (kind === 'ls') return ['Listed', plural(n, 'folder')];
    if (kind === 'websearch') return ['Searched the web', plural(n, 'time')];
    return kind === 'skill' ? ['Loaded', plural(n, 'skill')] : ['Searched', plural(n, 'time')];
  });
  const [[action, details], ...rest] = phrases;
  return { action, details: [details, ...rest.map(([verb, what]) => `${verb.charAt(0).toLowerCase()}${verb.slice(1)} ${what}`)].join(', '), ...(providers.length ? { providers } : {}) };
}
function repeatPeriod(summaries: readonly string[], at: number, longest: number): number {
  for (let period = 1; period <= longest && at + period * 2 <= summaries.length; period++) {
    let same = true;
    for (let i = at + period; i < at + period * 2; i++) if (summaries[i] !== summaries[i - period]) same = false;
    if (same) return period;
  }
  return 0;
}
/**
 * A turn's rows, in the order things happened. While the turn runs calls are only ever added, and a command that says
 * the same as the one before it joins its row. `settled` allows the folds that swallow rows that say something else.
 */
export function activitySegments(blocks: readonly ThreadBlock[], actionsOf: ReadonlyMap<string, ThreadAction[]>, settled: boolean): ThreadSegment[] {
  type Item = { block: ThreadBlock; action: ThreadAction; model: ThreadModelAction };
  const segments: ThreadSegment[] = [];
  let run: Item[] = [];
  const flushRun = () => {
    if (!run.length) return;
    const office = run[0].model.officeTool;
    if (office && run.length === 1) {
      segments.push({ kind: 'tool', blockId: run[0].block.id, actionId: run[0].model.id });
      run = [];
      return;
    }
    const labels = office && run.length === 2 ? new Set(run.map(({ action }) => action.office?.label ?? 'call')) : undefined;
    segments.push({
      kind: 'explore',
      id: `explore:${run[0].model.id}`,
      blockIds: [...new Set(run.map((item) => item.block.id))],
      actionIds: run.map((item) => item.model.id),
      ...(office ? { action: 'Droid Office', details: `· ${labels?.size === 2 ? sentence(threadList([...labels])) : plural(run.length, 'call')}` } : exploreLabel(run.map((item) => item.action))),
      live: run.some((item) => item.model.state === 'working'),
      open: !!office,
    });
    run = [];
  };
  for (const block of blocks) {
    if (block.kind === 'thought') {
      void (flushRun(), segments.push({ kind: 'thought', blockId: block.id }));
      continue;
    }
    const raw = actionsOf.get(block.id) ?? [];
    for (const [index, model] of block.actions.entries()) {
      const action = raw[index];
      const name = leaf(action?.entry.name);
      if (!!model.officeTool !== !!run[0]?.model.officeTool) flushRun();
      if (action && (model.officeTool || EXPLORE.has(name) || name === 'skill' || (mcpParts(action.entry.name) && !model.card))) run.push({ block, action, model });
      else void (flushRun(), segments.push({ kind: 'tool', blockId: block.id, actionId: model.id }));
    }
  }
  flushRun();
  const models = new Map(blocks.flatMap((block) => (block.kind === 'tools' ? block.actions.map((model) => [model.id, model] as const) : [])));
  const raws = new Map([...actionsOf.values()].flat().map((action) => [action.entry.id, action] as const));
  return foldTools(segments, models, raws, settled);
}
/** `told` holds the steps earlier rows have named. A step that a message split goes on under its calls' own names. */
export function activityStepSegments(blocks: readonly ThreadBlock[], actionsOf: ReadonlyMap<string, ThreadAction[]>, settled: boolean, told: Set<string>): ThreadSegment[] | undefined {
  const earlier = new Set(told);
  const raws = new Map([...actionsOf.values()].flat().map((action) => [action.entry.id, action] as const));
  const stepOf = (action: ThreadAction | undefined): { id: string; text: string } | undefined => {
    const named = [action, action?.causedBy ? raws.get(action.causedBy) : undefined].find((from) => from?.entry.stepId && from.entry.stepText)?.entry;
    return named?.stepId && named.stepText && !earlier.has(named.stepId) ? { id: named.stepId, text: named.stepText } : undefined;
  };
  if (![...raws.values()].some((action) => stepOf(action))) return undefined;
  const segments: ThreadSegment[] = [];
  const seenStepIds = new Set<string>();
  let plainBlocks: ThreadBlock[] = [];
  let plainActions = new Map<string, ThreadAction[]>();
  let run: { stepId: string; label: string; items: { action: ThreadAction; model: ThreadModelAction }[] }[] = [];
  const flushPlain = () => {
    if (!plainBlocks.length) return;
    void (segments.push(...activitySegments(plainBlocks, plainActions, settled)), (plainBlocks = []), (plainActions = new Map()));
  };
  const flushStep = () => {
    for (const { stepId, label, items } of run) {
      told.add(stepId);
      const baseId = `step:${stepId}`;
      const id = seenStepIds.has(baseId) ? `${baseId}:${items[0].model.id}` : baseId;
      seenStepIds.add(id);
      const real = items.filter((item) => !item.model.causedBy);
      const working = items.some((item) => item.model.state === 'working');
      segments.push({ kind: 'step', id, actionIds: items.map((item) => item.model.id), label, count: real.length || items.length, failed: real.filter((item) => item.model.state === 'failed').length, live: working, open: false });
    }
    run = [];
  };
  for (const block of blocks) {
    if (block.kind === 'thought') {
      void (flushStep(), plainBlocks.push(block));
      continue;
    }
    const raw = actionsOf.get(block.id) ?? [];
    let pendingModels: ThreadModelAction[] = [];
    let pendingRaw: ThreadAction[] = [];
    const flushPendingPlain = () => {
      if (!pendingModels.length) return;
      void (plainBlocks.push({ ...block, actions: pendingModels }), plainActions.set(block.id, pendingRaw), (pendingModels = []), (pendingRaw = []));
    };
    for (const [index, model] of block.actions.entries()) {
      const action = raw[index];
      const step = stepOf(action);
      if (!step || !action) {
        void (flushStep(), pendingModels.push(model));
        if (action) pendingRaw.push(action);
        continue;
      }
      void (flushPendingPlain(), flushPlain());
      let current = run.find((open) => open.stepId === step.id);
      if (!current) void ((current = { stepId: step.id, label: step.text, items: [] }), run.push(current));
      current.items.push({ action, model });
    }
    flushPendingPlain();
  }
  void (flushStep(), flushPlain());
  return segments;
}
function foldTools(segments: ThreadSegment[], models: ReadonlyMap<string, ThreadModelAction>, raws: ReadonlyMap<string, ThreadAction>, settled: boolean): ThreadSegment[] {
  const out: ThreadSegment[] = [];
  const nameOf = (segment: ThreadSegment) => (segment.kind === 'tool' ? leaf(raws.get(segment.actionId)?.entry.name) : '');
  const summaryOf = (segment: ThreadSegment) => (segment.kind === 'tool' ? (models.get(segment.actionId)?.command?.summary ?? '') : '');
  for (let at = 0; at < segments.length; ) {
    const segment = segments[at];
    if (nameOf(segment) === 'execute' && summaryOf(segment)) {
      let end = at;
      while (end < segments.length && nameOf(segments[end]) === 'execute' && summaryOf(segments[end])) end++;
      const run = segments.slice(at, end);
      const summaries = run.map(summaryOf);
      for (let i = 0; i < run.length; ) {
        const period = repeatPeriod(summaries, i, settled ? EXECUTE_PERIOD : 1);
        if (!period) {
          void (out.push(run[i]), i++);
          continue;
        }
        let stop = i + period * 2;
        while (stop < summaries.length && summaries[stop] === summaries[stop - period]) stop++;
        const ids = run.slice(i, stop).map((item) => (item.kind === 'tool' ? item.actionId : ''));
        const states = ids.map((id) => models.get(id)?.state);
        void (out.push({
          kind: 'repeat',
          id: `repeat:${ids[0]}`,
          actionIds: ids,
          summaries: summaries.slice(i, i + period).map(sentence),
          times: Math.ceil(ids.length / period),
          failed: states.filter((state) => state === 'failed').length,
          live: states.includes('working'),
          open: false,
        }),
        (i = stop));
      }
      at = end;
      continue;
    }
    if (settled && nameOf(segment) === 'task') {
      let end = at;
      while (end < segments.length && nameOf(segments[end]) === 'task') end++;
      if (end - at >= TASK_GROUP_MIN) {
        const ids = segments.slice(at, end).map((item) => (item.kind === 'tool' ? item.actionId : ''));
        const tasks = ids.map((id) => models.get(id));
        const types = [...new Set(tasks.map((task) => task?.delegation?.role).filter(Boolean))];
        const done = tasks.filter((task) => task && task.state !== 'working' && task.state !== 'incomplete').length;
        const label = `Ran ${types.length === 1 ? `${plural(ids.length, `${types[0]} subagent`)}` : plural(ids.length, 'subagent')}`;
        void (out.push({ kind: 'tasks', id: `tasks:${ids[0]}`, actionIds: ids, label, settled: done, failed: tasks.filter((task) => task?.state === 'failed').length, live: false, open: true }), (at = end));
        continue;
      }
    }
    void (out.push(segment), at++);
  }
  return out;
}
export function activityState(actions: readonly Pick<ThreadModelAction, 'state' | 'causedBy'>[], live = false): ActivityState {
  const has = (state: ActivityState) => actions.some((action) => action.state === state && !action.causedBy);
  return has('failed') ? 'failed' : live ? 'working' : has('incomplete') ? 'incomplete' : has('cancelled') ? 'cancelled' : 'complete';
}
