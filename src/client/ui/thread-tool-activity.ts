import { compactDiffRows, threadDeliverable, type ThreadFileChange } from '../../shared/thread-diff';
import { threadArgumentsText, threadOutputText, type ThreadBlock, type ThreadModelAction, type ThreadRow, type ThreadSegment } from '../../shared/thread-presentation';
import type { ThreadEntry } from '../../shared/worker-thread';
import { copy } from './clipboard';
import { highlightLine } from './code-highlight';
import { h } from './dom';
import { icon } from './icons';
import { enter, place, setAttr, setShown, setText } from './retained';
import { type ThreadToolGlyph as ToolGlyph, toolGlyph } from './svg/dom';
import { firstDiffTargetLine, pairIntralineSpans, renderDiffLineCode, renderToolCodeSection, resolveDelegatedWorkerId, toWorkspaceRelPath, type ThreadCardRenderContext } from './thread-diff-view';
import { createToolGroup, createToolRow, type ToolGroup, type ToolRow, type ToolRowOptions, type ToolRowState, type ToolSection } from './thread-tool-row';
type ActivityRow = Extract<ThreadRow, { kind: 'activity' }>;
type ThoughtBlock = Extract<ThreadBlock, { kind: 'thought' }>;
export type ThreadLiveToolView = { phase?: string; startedAt?: number; output?: string; more?: number };
/** Everything one stretch of work shows. Rows are kept by id: a new state, count or line of output changes only itself. */
export type ThreadActivityContext = ThreadCardRenderContext & {
  thought: (block: ThoughtBlock, entry: ThreadEntry | undefined) => HTMLElement | null;
  toolsOpen?: boolean;
  clusterSteps?: boolean;
  flatTools?: boolean;
  live?: (id: string) => ThreadLiveToolView | undefined;
};
type ActionInput = { action: ThreadModelAction; entry: ThreadEntry | undefined; ctx: ThreadActivityContext; rowLive: boolean; asking: boolean; nested: boolean };
const COMMAND_CLAMP_LINES = 11;
const PROGRESS_HINT_MS = 15_000;
const EXIT_OK = /\n?\[Process exited with code 0\]\s*$/;
const COPY_RESET_MS = 2000;
const basename = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '').split('/').at(-1) || path;
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
function rowState(action: ThreadModelAction, rowLive: boolean, live: ThreadLiveToolView | undefined): ToolRowState {
  if (live?.phase === 'waiting_permission') return 'pending';
  switch (action.state) {
    case 'working':
      return 'working';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'interrupted';
    case 'incomplete':
      return rowLive ? 'working' : 'complete';
    default:
      return 'complete';
  }
}
function argumentsOf(entry: ThreadEntry | undefined): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(entry?.input ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
const missing = (what: string) => h('p.wt-detail-missing', {}, `Load earlier messages to see ${what}.`);
function headerButton(glyph: ToolGlyph, label: string, onclick: (button: HTMLButtonElement) => void, cls = ''): HTMLButtonElement {
  const button = h('button.wt-tr-button', { type: 'button', class: cls, title: label, 'aria-label': label }, toolGlyph(glyph, 12));
  return button.addEventListener('click', () => onclick(button)), button;
}
function copyButton(text: () => string): HTMLButtonElement {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return headerButton('copy', 'Copy contents', (button) => {
    void copy(text()).then((ok) => {
      const label = ok ? 'Copied' : 'Failed to copy contents';
      void (button.replaceChildren(toolGlyph(ok ? 'check' : 'alert', 12)), (button.title = label), button.setAttribute('aria-label', label));
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void (button.replaceChildren(toolGlyph('copy', 12)), (button.title = 'Copy contents'), button.setAttribute('aria-label', 'Copy contents')), COPY_RESET_MS);
    });
  });
}
const commandOf = (action: ThreadModelAction) => action.command?.command || action.detail || action.title;
function commandOutput({ action, entry, ctx }: ActionInput): string {
  const live = ctx.live?.(action.id);
  const raw = action.state === 'working' && live?.output !== undefined ? live.output : entry ? ((entry.images?.length ? threadOutputText(entry) : entry.output) ?? '') : '';
  return raw.replace(EXIT_OK, '').replace(/\s+$/, '');
}
/** A command and its output, line by line: new output adds lines below the ones already there. */
function commandSection(input: () => ActionInput): ToolSection {
  const paint = (node: HTMLElement) => {
    const now = input();
    const live = now.ctx.live?.(now.action.id);
    const working = now.action.state === 'working';
    const output = commandOutput(now);
    const text = output ? output.split('\n') : [];
    const more = working ? (live?.more ?? 0) : 0;
    const lines = node.querySelector<HTMLElement>('.wt-cmd-lines');
    const note = node.querySelector<HTMLElement>('.wt-cmd-more');
    const clamp = node.querySelector<HTMLElement>('.wt-cmd-clamp');
    if (!lines || !note || !clamp) return;
    void (setText(note, `... ${more} more`), (note.hidden = !more));
    const wanted = text.length
      ? text.map((line) => ({ text: line || '\u200b', cls: !line.trim() || line.startsWith('$') ? 'is-muted' : /^Tool execution cancelled/.test(line) ? 'is-cancelled' : '' }))
      : working
        ? [{ text: 'Waiting for command output...', cls: 'wt-cmd-wait' }]
        : [];
    while (lines.childElementCount > wanted.length) lines.lastElementChild?.remove();
    wanted.forEach((line, i) => {
      const el = lines.children[i] ?? lines.appendChild(h('span.wt-cmd-row'));
      void (setText(el, line.text), setAttr(el, 'class', `wt-cmd-row${line.cls ? ` ${line.cls}` : ''}`));
    });
    clamp.classList.toggle('is-clamped', !clamp.dataset.expanded && 1 + text.length + (more ? 1 : 0) > COMMAND_CLAMP_LINES);
  };
  return {
    key: 'command',
    build: () => {
      const { action, entry, ctx } = input();
      if (!entry && !ctx.live?.(action.id)) return h('div.wt-cmd-body', {}, missing('what this command returned'));
      const pre = h(
        'pre.wt-cmd-out',
        {},
        h('span.wt-cmd-row', {}, h('span.wt-cmd-dollar', { 'aria-hidden': 'true' }, '$ '), h('span.wt-cmd-text', {}, highlightLine(commandOf(action), 'sh'))),
        h('span.wt-cmd-row.is-muted.wt-cmd-more', { hidden: true }),
        h('span.wt-cmd-lines'),
      );
      const expand = h('button.wt-cmd-expand', { type: 'button', 'aria-label': 'Expand command output' }, toolGlyph('chevronDown', 12));
      const clamp = h('div.wt-cmd-clamp', {}, pre, expand);
      expand.addEventListener('click', () => void ((clamp.dataset.expanded = 'true'), clamp.classList.remove('is-clamped')));
      const node = h('div.wt-cmd-body', {}, clamp);
      return paint(node), node;
    },
    update: paint,
  };
}
const pictureSection = ({ action, entry, ctx }: ActionInput, about?: string): ToolSection[] =>
  entry?.images?.length ? [{ key: `pictures:${entry.images.map((image) => image.id).join()}`, build: () => ctx.pictures(entry, action.title, about, ctx.owner) }] : [];
function changeVerb(change: ThreadFileChange): string {
  const count = change.additions + change.deletions;
  const verb = change.kind === 'added' ? 'Write' : change.kind === 'deleted' ? 'Delete' : 'Edit';
  return count ? `${verb} ${plural(count, 'line')}` : `${verb} file`;
}
const changeIcon = (change: ThreadFileChange): ToolGlyph => (change.kind === 'added' ? 'create' : change.kind === 'deleted' ? 'delete' : 'edit');
const diffStats = (additions: number, deletions: number): HTMLElement =>
  h(
    'span.wt-tr-stats',
    { 'aria-label': [additions && plural(additions, 'addition'), deletions && plural(deletions, 'deletion')].filter(Boolean).join(', ') },
    additions ? h('span.wt-diff-add', {}, `+${additions}`) : null,
    deletions ? h('span.wt-diff-del', {}, `-${deletions}`) : null,
  );
function renderCompactDiff(change: ThreadFileChange): HTMLElement {
  const paired = pairIntralineSpans(change.lines);
  const numbered = change.lines.some((line) => line.oldLine !== undefined || line.newLine !== undefined);
  const rows = compactDiffRows(change.lines).map((row) => {
    if (row.kind === 'hidden') return h('tr.wt-diff-row.is-hidden', {}, h('td.wt-diff-hidden', { colspan: 3 }, plural(row.count, 'hidden line')));
    const { line } = row;
    const number = line.kind === 'del' ? line.oldLine : (line.newLine ?? line.oldLine);
    return h(
      `tr.wt-diff-row.is-${line.kind}` as `tr.${string}`,
      {},
      h('td.wt-diff-num', { 'aria-hidden': 'true' }, number !== undefined ? String(number) : ''),
      h('td.wt-diff-mark', { 'aria-hidden': 'true' }),
      h('td.wt-diff-code', {}, renderDiffLineCode(line, change.path, paired.get(row.index))),
    );
  });
  const table = h('table.wt-diff-table.is-compact', { class: numbered ? '' : 'is-unnumbered' }, h('tbody', {}, ...rows));
  return h('div.wt-diff-scroll', { tabindex: 0, 'aria-label': `Diff for ${basename(change.path)}` }, table);
}
function changeSections(change: ThreadFileChange | undefined, { action, entry }: ActionInput): ToolSection[] {
  const failed = action.state === 'failed' && entry?.output ? entry.output : undefined;
  const sections: ToolSection[] = [];
  if (change)
    sections.push({
      key: `diff:${change.lines.length}:${change.additions}:${change.deletions}:${change.truncated ? 1 : 0}:${change.lines.some((line) => line.newLine !== undefined) ? 1 : 0}`,
      build: () =>
        h('div.wt-diff-body', {}, change.lines.length ? renderCompactDiff(change) : h('p.wt-diff-note', {}, 'No diff available'), change.truncated ? h('p.wt-diff-note', {}, 'Diff preview truncated. Open the file to see the rest.') : null),
    });
  else if (!failed)
    sections.push(entry ? { key: 'none', build: () => h('div.wt-diff-body', {}, h('p.wt-diff-note', {}, 'No diff available')) } : { key: 'missing', build: () => h('div.wt-diff-body', {}, missing('what this edit changed')) });
  if (failed) sections.push({ key: `error:${failed.length}`, build: () => h('div.wt-diff-body', {}, renderToolCodeSection(failed, { lang: 'txt', copyLabel: 'Copy error', isOutput: true })) });
  return sections;
}
function deliverableActions(relPath: string, ctx: () => ThreadActivityContext): HTMLElement {
  return h(
    'span.wt-tr-actions',
    {},
    h('button.wt-tr-action.wt-change-preview', { type: 'button', onclick: () => ctx().onOpenPath?.({ path: relPath }) }, icon('file', 12), 'Preview'),
    ctx().sendToWhiteboard ? h('button.wt-tr-action.wt-change-board', { type: 'button', onclick: () => ctx().sendToWhiteboard?.(relPath) }, icon('board', 12), 'Send to Whiteboard') : null,
  );
}
/** What a call was given and what came back, each part on its own so the result can arrive under an open row. */
function resultSections(input: ActionInput, lang: string, empty: string): ToolSection[] {
  const { action, entry } = input;
  if (!entry) return [{ key: 'missing', build: () => h('div.wt-tool-body', {}, missing('what this call was given and returned')) }];
  const images = pictureSection(input, action.detail);
  const output = images.length ? threadOutputText(entry) : entry.output;
  const args = action.arguments ? threadArgumentsText(entry.input, action.arguments) : '';
  const tool = action.officeTool;
  if (tool) {
    const waiting = action.state === 'working';
    const label = waiting ? 'Progress' : action.result;
    const result = waiting ? 'Waiting for a response.' : output || (images.length ? '' : empty);
    return [
      {
        key: `office:${tool}:${args}:${label}`,
        build: () => h('div.wt-office-detail', {}, h('code', {}, tool), h('div', {}, 'Input'), h('pre', {}, args || '{}'), h('div', {}, label), h('span', {}, result)),
        update: (node) => setText(node.lastElementChild as HTMLElement, result),
      },
      ...images,
    ];
  }
  const field = action.arguments?.field;
  const argLang = field === 'command' ? 'sh' : field === 'patch' || field === 'input' ? 'diff' : lang;
  const part = (key: string, label: string | undefined, build: () => HTMLElement): ToolSection => ({ key, build: () => h('div.wt-tool-body', {}, label ? h('div.wt-detail-label', {}, label) : null, build()) });
  return [
    ...(args ? [part(`given:${args.length}`, action.arguments?.label ?? 'Input', () => renderToolCodeSection(args, { lang: argLang, copyLabel: `Copy ${(action.arguments?.label ?? 'input').toLowerCase()}` }))] : []),
    ...(output
      ? [part(`result:${output.length}`, action.result, () => renderToolCodeSection(output, { lang, copyLabel: 'Copy output', isOutput: true }))]
      : images.length
        ? []
        : [part(`empty:${action.state}`, action.result, () => h('p.wt-tool-empty', {}, action.state === 'working' ? 'Pending...' : empty))]),
    ...images.map((section) => ({ key: section.key, build: () => h('div.wt-tool-body', {}, section.build()) })),
  ];
}
type ActionView = { elements: HTMLElement[]; update: (input: ActionInput) => void };
const base = ({ action, ctx, rowLive, nested }: ActionInput) => ({
  id: action.id,
  toggles: ctx.userToggles,
  open: !!ctx.toolsOpen,
  icon: action.icon ?? ('tool' as const),
  state: rowState(action, rowLive, ctx.live?.(action.id)),
  failedLabel: action.failedLabel,
  dense: nested,
});
const named = (action: ThreadModelAction) => ({ verb: action.verb ?? action.title, subject: action.verb === undefined ? action.detail : action.subject });
/** The rows of one call. Handlers read `now`, so they act on the call as it is, not as it first appeared. */
function createActionView(explore: boolean): ActionView {
  let now: ActionInput;
  const rows = new Map<string, ToolRow>();
  const rowFor = (key: string): ToolRow => {
    let row = rows.get(key);
    if (!row) rows.set(key, (row = createToolRow()));
    return row;
  };
  const view: ActionView = { elements: [], update: () => undefined };
  const single = (opts: ToolRowOptions) => {
    const row = rowFor('');
    const { action } = now;
    const hint = action.state === 'failed' ? action.failedLabel : action.status;
    row.update(action.officeTool ? { ...opts, testId: 'office-row', status: '', hint } : opts);
    view.elements = [row.element];
  };
  const exploring = () => {
    const { action, entry, ctx } = now;
    const path = action.icon === 'read' ? argumentsOf(entry).file_path : undefined;
    const own = base(now);
    const rel = typeof path === 'string' && ctx.onOpenPath && own.state === 'complete' ? toWorkspaceRelPath(path, ctx.floorDir) : null;
    const pictured = !!entry?.images?.length;
    const openFile = () => {
      const { offset } = argumentsOf(now.entry);
      now.ctx.onOpenPath?.({ path: rel ?? '', ...(typeof offset === 'number' && offset > 0 ? { line: offset } : {}) });
    };
    single({ ...own, ...named(action), open: false, dense: true, ...(pictured ? { body: () => resultSections(now, 'txt', 'No result') } : rel ? { onActivate: openFile } : {}), testId: 'explore-row' });
  };
  const command = () => {
    const { action, entry, ctx, nested } = now;
    const line = commandOf(action);
    const own = base(now);
    const started = ctx.live?.(action.id)?.startedAt ?? entry?.at;
    single({
      ...own,
      icon: 'terminal',
      verb: nested ? 'Ran' : '',
      subject: action.subject || action.command?.summary || line,
      subjectTitle: line,
      failedLabel: action.failedLabel ?? 'Command failed',
      hideFailedWhenOpen: true,
      hint: own.state === 'working' && started !== undefined && Date.now() - started >= PROGRESS_HINT_MS ? 'Click to see progress' : undefined,
      headerEnd: { key: 'copy', build: () => copyButton(() => `$ ${commandOf(now.action)}\n${commandOutput(now)}`.trimEnd()) },
      body: () => [commandSection(() => now), ...pictureSection(now, line)],
      testId: 'execute-row',
    });
  };
  const delegate = () => {
    const { action, ctx } = now;
    const delegation = action.delegation ?? { agent: 'Subagent', summary: action.title };
    const target = ctx.openWorker ? resolveDelegatedWorkerId(delegation, ctx.owner.id, ctx.team) : undefined;
    single({
      ...base(now),
      icon: action.icon ?? 'bot',
      verb: action.verb || delegation.agent,
      subject: action.subject ?? delegation.summary,
      headerAlways: target ? { key: target, build: () => h('button.wt-tr-action.wt-delegate-open', { type: 'button', onclick: () => now.ctx.openWorker?.(target) }, 'Open thread', toolGlyph('arrowRight', 12)) } : null,
      body: () => resultSections(now, 'md', 'No report recorded in this session.'),
      testId: 'task-row',
    });
  };
  const generic = () => {
    const { action, asking } = now;
    const own = base(now);
    const waiting = asking && own.state === 'working';
    const status = action.icon === 'spec' && waiting ? 'Awaiting review' : undefined;
    single({ ...own, ...named(action), status, body: () => resultSections(now, now.action.icon === 'spec' ? 'md' : 'txt', 'No result'), testId: 'tool-row' });
  };
  const change = () => {
    const { action, ctx } = now;
    const own = { ...base(now), chip: true, hideFailedWhenOpen: true, testId: 'change-row' };
    const changes = action.changes ?? [];
    if (!changes.length) return single({ ...own, icon: action.icon ?? 'edit', verb: action.verb || action.title, subject: action.subject ?? action.detail, body: () => changeSections(undefined, now) });
    view.elements = changes.map((file, i) => {
      const name = basename(file.path);
      const rel = ctx.onOpenPath ? toWorkspaceRelPath(file.path, ctx.floorDir) : null;
      const row = rowFor(i ? file.path : '');
      const current = () => now.action.changes?.find(({ path }) => path === file.path) ?? file;
      const open = () => {
        const line = firstDiffTargetLine(current());
        now.ctx.onOpenPath?.({ path: rel ?? '', ...(line !== undefined ? { line } : {}) });
      };
      row.update({
        ...own,
        id: changes.length === 1 ? action.id : `change:${action.id}:${file.path}`,
        icon: changes.length === 1 && action.icon ? action.icon : changeIcon(file),
        verb: changes.length === 1 && action.verb ? action.verb : changeVerb(file),
        subject: name,
        subjectTitle: file.path,
        // `Write 6 lines` has said it, and only the result tells what an overwritten file lost.
        chipEnd: action.icon === 'create' ? null : { key: `${file.additions}:${file.deletions}`, build: () => diffStats(file.additions, file.deletions) },
        headerEnd: rel ? { key: rel, build: () => headerButton('external', `Open ${name}`, open, 'wt-change-open') } : null,
        headerAlways: rel && action.state === 'complete' && file.kind === 'added' && threadDeliverable(file.path) ? { key: `${rel}:${!!ctx.sendToWhiteboard}`, build: () => deliverableActions(rel, () => now.ctx) } : null,
        body: () => changeSections(current(), now),
      });
      return row.element;
    });
  };
  const files = createActionViewLater();
  const manyChanges = () => {
    const { action } = now;
    single({
      ...base(now),
      open: false,
      icon: action.icon ?? 'edit',
      verb: action.verb ?? action.title,
      subject: `${action.changes?.length} files`,
      body: () => [
        {
          key: 'files',
          build: () => {
            const node = h('div');
            return files().update({ ...now, nested: true, ctx: { ...now.ctx, flatTools: false } }), place(node, files().elements), node;
          },
          update: (node) => void (files().update({ ...now, nested: true, ctx: { ...now.ctx, flatTools: false } }), place(node, files().elements)),
        },
      ],
      testId: 'change-row',
    });
  };
  view.update = (input) => {
    now = input;
    const card = explore ? 'explore' : input.action.card;
    if (card === 'explore') exploring();
    else if (card === 'change') (input.ctx.flatTools && (input.action.changes?.length ?? 0) > 1 ? manyChanges : change)();
    else if (card === 'command') command();
    else if (card === 'delegate') delegate();
    else generic();
  };
  return view;
}
const createActionViewLater = () => {
  let view: ActionView | undefined;
  return () => (view ??= createActionView(false));
};
const plainSegments = (blocks: readonly ThreadBlock[]): ThreadSegment[] =>
  blocks.flatMap((block): ThreadSegment[] => (block.kind === 'thought' ? [{ kind: 'thought', blockId: block.id }] : block.actions.map((action) => ({ kind: 'tool', blockId: block.id, actionId: action.id }))));
/** `unfolded`: hidden while the turn is folded. `always`: a pinned row that stays. `folded`: stands in for a pinned row inside a closed group. */
type Cell = { el: HTMLElement; when: 'unfolded' | 'always' | 'folded' };
export type ActivityInput = { row: ActivityRow; loaded: ReadonlyMap<string, ThreadEntry>; asking: boolean; ctx: ThreadActivityContext; tail: HTMLElement[]; fresh: boolean };
export type ActivityView = { element: HTMLElement; update: (input: ActivityInput) => void; showTail: (tail: HTMLElement[], fresh: boolean) => void; fold: (folded: boolean, motion: boolean) => void };
export function createActivityView(element: HTMLElement): ActivityView {
  element.classList.add('activity');
  const actionViews = new Map<string, ActionView>();
  const groups = new Map<string, ToolGroup>();
  const pictures = new Map<string, HTMLElement>();
  let own: Cell[] = [];
  let cells: Cell[] = [];
  let folded = false;
  const settle = (motion: boolean) => {
    const open = !element.hidden;
    const any = cells.some(({ when }) => (folded ? when !== 'unfolded' : when !== 'folded'));
    if (any) for (const { el, when } of cells) setShown(el, folded ? when !== 'unfolded' : when !== 'folded', motion && open);
    setShown(element, any, motion);
  };
  /** Thoughts the transcript doesn't hold yet follow the row's own cells. */
  const show = (tail: readonly HTMLElement[], fresh: boolean, standIns?: ReadonlySet<HTMLElement>) => {
    const known = new Set(cells.map(({ el }) => el));
    const newborn = !cells.length;
    cells = [...own, ...tail.filter((el) => !own.some((cell) => cell.el === el)).map((el): Cell => ({ el, when: 'unfolded' }))];
    place(
      element,
      cells.map(({ el }) => el),
    );
    settle(false);
    if (fresh && !newborn) for (const { el } of cells) if (!known.has(el) && !standIns?.has(el) && !el.hidden) enter(el);
  };
  return {
    element,
    fold(next, motion) {
      if (folded === next) return;
      void ((folded = next), settle(motion));
    },
    showTail: (tail, fresh) => show(tail, fresh),
    update({ row, loaded, asking, ctx, tail, fresh }) {
      const blocks = new Map(row.blocks.map((block) => [block.id, block] as const));
      const actions = new Map(row.blocks.flatMap((block) => (block.kind === 'tools' ? block.actions.map((action) => [action.id, action.card || !block.card ? action : { ...action, card: block.card }] as const) : [])));
      const pinned = new Set(row.turn?.pinned ?? []);
      const next: Cell[] = [];
      const used = new Set<string>();
      /** Groups that take the place of a row already on the page, so they don't fade in. */
      const standIns = new Set<HTMLElement>();
      const rowsOf = (id: string, nested: boolean, style: 'explore' | 'tool' | 'pinned' = 'tool'): HTMLElement[] => {
        const action = actions.get(id);
        if (!action) return [];
        const key = `${style}:${id}`;
        let view = actionViews.get(key);
        if (!view) actionViews.set(key, (view = createActionView(style === 'explore')));
        void (used.add(key), view.update({ action, entry: loaded.get(id), ctx, rowLive: row.live, asking, nested }));
        return view.elements;
      };
      const add = (els: readonly HTMLElement[], when: Cell['when'] = 'unfolded') => void next.push(...els.map((el) => ({ el, when })));
      const inlinePictures = (ids: readonly string[]) => {
        for (const id of ids) {
          const action = actions.get(id);
          const entry = loaded.get(id);
          if (action?.icon !== 'read' || !entry?.images?.length) continue;
          const key = `pictures:${id}`;
          const shown = pictures.get(key) ?? ctx.pictures(entry, action.title, action.detail, ctx.owner);
          if (shown) void (pictures.set(key, shown), used.add(key), add([shown]));
        }
      };
      let segments = (ctx.clusterSteps !== false && row.stepSegments?.length ? row.stepSegments : row.segments) ?? plainSegments(row.blocks);
      if (ctx.flatTools) {
        const order = new Map(row.sourceIds.map((id, index) => [id, index]));
        const position = (segment: ThreadSegment) => order.get(segment.kind === 'tool' ? segment.actionId : segment.kind === 'thought' ? segment.blockId : '') ?? Infinity;
        segments = plainSegments(row.blocks).sort((a, b) => position(a) - position(b));
      }
      // A call the reader opened stays where it is: its repeats join it once it is closed.
      segments = segments.flatMap((segment): ThreadSegment[] =>
        segment.kind === 'repeat' && !ctx.userToggles.has(segment.id) && segment.actionIds.some((id) => ctx.userToggles.get(id)) ? segment.actionIds.map((actionId) => ({ kind: 'tool', blockId: '', actionId })) : [segment],
      );
      for (const segment of segments) {
        if (segment.kind === 'thought') {
          const block = blocks.get(segment.blockId);
          const thought = block?.kind === 'thought' ? ctx.thought(block, loaded.get(block.id)) : null;
          if (thought) add([thought]);
          continue;
        }
        if (segment.kind === 'tool') {
          void (add(rowsOf(segment.actionId, false), pinned.has(segment.actionId) ? 'always' : 'unfolded'), inlinePictures([segment.actionId]));
          continue;
        }
        let group = groups.get(segment.id);
        if (!group) {
          groups.set(segment.id, (group = createToolGroup()));
          if (segment.kind === 'repeat' && actionViews.has(`tool:${segment.actionIds[0]}`)) standIns.add(group.element);
        }
        used.add(segment.id);
        const own = { id: segment.id, toggles: ctx.userToggles, open: segment.open || !!ctx.toolsOpen };
        const office = segment.kind === 'explore' && actions.get(segment.actionIds[0])?.officeTool;
        const rows = segment.actionIds.flatMap((id) => rowsOf(id, true, segment.kind === 'explore' && !office ? 'explore' : 'tool'));
        if (office && segment.kind === 'explore') {
          const failed = segment.actionIds.filter((id) => actions.get(id)?.state === 'failed').length;
          group.update({
            ...own,
            action: segment.action,
            details: segment.details,
            lead: { key: 'building', build: () => toolGlyph('building') },
            failed,
            count: segment.actionIds.some((id) => actions.get(id)?.state === 'working') ? 'Running' : undefined,
            rows,
            capped: false,
            testId: 'office-group',
          });
        } else if (segment.kind === 'explore') {
          const providers = segment.providers?.slice(0, 3) ?? [];
          const lead = providers.length
            ? { key: providers.join(), build: () => h('span.wt-sg-providers', {}, ...providers.map((provider) => h('span.wt-sg-provider', { title: provider }, toolGlyph(provider.toLowerCase().includes('memory') ? 'memory' : 'tool', 14)))) }
            : null;
          group.update({ ...own, action: segment.action, details: segment.details, lead, rows, testId: 'explore-group' });
        } else if (segment.kind === 'repeat')
          group.update({
            ...own,
            action: segment.summaries.join(' → '),
            details: `× ${segment.times}`,
            // A settled row keeps the groups it had, and a call's result can change as the turn ends.
            failed: segment.actionIds.filter((id) => actions.get(id)?.state === 'failed').length,
            lead: { key: 'terminal', build: () => toolGlyph('terminal', 14) },
            rows,
            capped: false,
            testId: 'repeat-group',
          });
        else if (segment.kind === 'step') group.update({ ...own, action: segment.label, details: '', failed: segment.failed, rows, capped: false, testId: 'step-group' });
        else
          group.update({
            ...own,
            action: segment.label,
            details: '',
            lead: { key: 'bot', build: () => toolGlyph('bot', 14) },
            failed: segment.failed,
            count: `${segment.settled}/${segment.actionIds.length}`,
            rows,
            capped: false,
            testId: 'tasks-group',
          });
        void (add([group.element]), inlinePictures(segment.actionIds));
        for (const id of segment.actionIds) if (pinned.has(id)) add(rowsOf(id, false, 'pinned'), 'folded');
      }
      for (const kept of [actionViews, groups, pictures]) for (const key of kept.keys()) if (!used.has(key)) kept.delete(key);
      void ((own = next), show(tail, fresh, standIns));
    },
  };
}
