import type { WorkerInfo } from '../../../shared/protocol';
import { isBusy } from '../../../shared/status';
import type { ThreadBlock, ThreadRow, ThreadTurnEdit } from '../../../shared/thread-presentation';
import { thoughtLabel } from '../../../shared/thread-status';
import type { ThreadEntry } from '../../../shared/worker-thread';
import { withToken } from '../../token';
import { h } from '../dom';
import { threadFileImageUrl } from '../file-preview';
import { icon } from '../icons';
import { setDisclosureOpen, type ThreadCardRenderContext } from '../thread-diff-view';
import { entryAt, entryTook } from '../thread-live-view';
import { threadMarkdown, threadUserMarkdown } from '../thread-markdown';
import { openImageLightbox } from '../thread-md-lightbox';
import { threadMessageActions } from '../thread-message-actions';
import { renderThreadActivity } from '../thread-tool-activity';
import { pinnedRow, turnClock, turnHead } from './turn-fold';
import type { ThreadContext, ThreadRenderOptions } from './types';

export interface RowRendererDeps {
  ctx: ThreadContext;
  expandedMessages: Set<string>;
  userToggles: Map<string, boolean>;
  expandedDiffs: Set<string>;
  onLayoutChange: () => void;
  updateClamps: (within?: HTMLElement) => void;
  rewindConversation: (entryId: string) => void;
}

export const chevron = () => h('span.wt-chevron', { 'aria-hidden': true }, icon('chevron', 14));

/** Renders one transcript row (activity, notice, assistant reply, or user message). */
export function createRowRenderer(deps: RowRendererDeps) {
  const { ctx } = deps;

  const thought = (block: Extract<ThreadBlock, { kind: 'thought' }>, entry: ThreadEntry | undefined, toggles: ReadonlyMap<string, boolean>) => {
    const { thinking } = ctx.viewPrefs();
    if (thinking === 'hidden') return null;
    const label = thoughtLabel(entryTook(entry));
    const summary = h('summary', { 'aria-label': `Expand ${label}` }, h('span.wt-thought-label', {}, label), chevron());
    const body = threadMarkdown(entry?.text ?? block.preview, { onOpenPath: ctx.onOpenPathFor(ctx.worker()) });
    const details = h('details.wt-thinking', { 'data-disclosure': block.id }, summary, h('div.wt-thinking-text', {}, body));
    details.addEventListener('toggle', () => summary.setAttribute('aria-label', `${details.open ? 'Collapse' : 'Expand'} ${label}`));
    return setDisclosureOpen(details, toggles.get(block.id) ?? (block.open || thinking === 'open'));
  };

  /** An entry's pictures, each opening at full size, read from `owner`'s session. A cloud worker's session has none here. */
  const pictures = (entry: ThreadEntry | undefined, title: string, about?: string, owner: WorkerInfo = ctx.worker()) => {
    const imgs = !owner.cloud && ctx.opts.floor ? (entry?.images ?? []) : [];
    if (!imgs.length) return null;
    const gallery = imgs.map((image, i) => ({
      src: withToken(`/api/thread/image?${new URLSearchParams({ floor: ctx.opts.floor ?? '', worker: owner.id, image: image.id })}`),
      alt: imgs.length > 1 ? `${title} · ${i + 1} of ${imgs.length}` : title,
      description: [about, image.width && image.height ? `${image.width} × ${image.height}` : undefined].filter(Boolean).join(' · '),
      filename: `image.${image.type.substring('image/'.length).replace('jpeg', 'jpg')}`,
    }));
    return h(
      'div.wt-images',
      {},
      ...imgs.map((image, i) => {
        const { src, alt: name } = gallery[i];
        return h(
          'button.wt-image',
          { type: 'button', title: 'Open the picture', 'aria-label': `Open ${name}`, onclick: () => openImageLightbox(gallery, i) },
          h('img', { src, alt: name, loading: 'lazy', decoding: 'async', width: image.width, height: image.height, draggable: 'false' }),
        );
      }),
    );
  };

  /**
   * A settled stretch of work folded in place under its turn line ("Worked for 23s", "Work details"),
   * its steps inside in their order. Failures, handoffs and deliverables stay below it while it is shut.
   */
  const foldActivity = (node: HTMLElement, row: Extract<ThreadRow, { kind: 'activity' }>, toggles: ReadonlyMap<string, boolean>, pinned: HTMLElement | null) => {
    const key = `turn:${row.id}`;
    const head = turnHead(row, turnClock(ctx));
    const summary = h('summary', { 'aria-label': `Expand ${head.text}` }, head.label, chevron());
    const details = h('details.wt-turn-fold', { 'data-disclosure': key, 'data-search-fold': '' }, summary, h('div.wt-turn-body', {}, ...node.childNodes));
    details.addEventListener('toggle', () => summary.setAttribute('aria-label', `${details.open ? 'Collapse' : 'Expand'} ${head.text}`));
    node.append(setDisclosureOpen(details, toggles.get(key) ?? false));
    if (pinned?.childElementCount) node.append(pinned);
    return node;
  };

  /** Opens the folds and rows holding a file's changes, and brings the first into view. */
  const revealEdit = (from: HTMLElement, edit: ThreadTurnEdit) => {
    const list = from.closest('.wt-list');
    let first: HTMLElement | undefined;
    for (const change of edit.changes) {
      const row = [...(list?.children ?? [])].find((el): el is HTMLElement => el instanceof HTMLElement && el.dataset.entry === change.rowId);
      const fold = row?.querySelector<HTMLDetailsElement>(':scope > details.wt-turn-fold');
      if (fold && !fold.open) {
        setDisclosureOpen(fold, true);
        if (fold.dataset.disclosure) deps.userToggles.set(fold.dataset.disclosure, true);
      }
      const id = `change:${change.actionId}:${edit.path}`;
      // The change in its place in the steps, not its pinned copy under a shut fold.
      const target = [...(row?.querySelectorAll<HTMLElement>('.wt-tr[data-disclosure]') ?? [])].find((el) => el.dataset.disclosure === id && !el.closest('.wt-turn-pinned'));
      // A change grouped under a step or summary opens what holds it first, outermost first.
      const holders: HTMLElement[] = [];
      for (let el = target?.parentElement?.closest<HTMLElement>('.wt-sg, .wt-tr'); el && row?.contains(el); el = el.parentElement?.closest<HTMLElement>('.wt-sg, .wt-tr')) holders.unshift(el);
      for (const holder of holders) if (!holder.classList.contains('is-open')) holder.querySelector<HTMLButtonElement>(':scope > .wt-sg-trigger, :scope > .wt-tr-head > .wt-tr-trigger')?.click();
      if (target && !target.classList.contains('is-open')) target.querySelector<HTMLButtonElement>(':scope > .wt-tr-head > .wt-tr-trigger')?.click();
      first ??= target;
    }
    first?.scrollIntoView({ block: 'center' });
    first?.querySelector<HTMLButtonElement>('.wt-tr-trigger')?.focus({ preventScroll: true });
  };

  /** "Files edited (N)": each file the turn changed, opening its changes in place. */
  const editsList = (edits: readonly ThreadTurnEdit[] | undefined, author: WorkerInfo) => {
    if (!edits?.length) return null;
    const floorDir = ctx.resolveFloorDir();
    const title = (path: string) => (floorDir && path.startsWith(`${floorDir}/`) ? path.slice(floorDir.length + 1) : path);
    const label = `Files edited (${edits.length})`;
    const nav: HTMLElement = h(
      'nav.wt-edits',
      { 'aria-label': label, 'data-owner': author.id },
      h('span.wt-edits-label', {}, label),
      h('ul.wt-edits-list', {}, ...edits.map((edit) => h('li', {}, h('button.wt-edit-link', { type: 'button', title: title(edit.path), onclick: () => revealEdit(nav, edit) }, edit.name)))),
    );
    return nav;
  };

  // While the worker waits on the owner, its run isn't working: the question card says what it's on.
  return (row: ThreadRow, loaded: ReadonlyMap<string, ThreadEntry>, asking: boolean, renderOpts: ThreadRenderOptions = {}) => {
    const worker = ctx.worker();
    const author = renderOpts.author ?? worker;
    const expanded = renderOpts.expanded ?? deps.expandedMessages;
    const toggles = renderOpts.toggles ?? deps.userToggles;
    const diffs = renderOpts.diffs ?? deps.expandedDiffs;

    const node = h('article.wt-entry', { 'data-entry': row.id });
    if (row.kind === 'activity') {
      node.setAttribute('data-response-message-id', row.id);
      const cardCtx: ThreadCardRenderContext = {
        owner: author,
        floorDir: ctx.resolveFloorDir(),
        userToggles: toggles,
        expandedDiffs: diffs,
        onOpenPath: ctx.onOpenPathFor(author),
        team: ctx.opts.team?.(),
        openWorker: ctx.opts.openWorker,
        pictures,
        onLayoutChange: deps.onLayoutChange,
        ...(ctx.opts.sendToWhiteboard && ctx.canOpenFiles(author) ? { sendToWhiteboard: (path: string) => ctx.opts.sendToWhiteboard?.(author.id, path) } : {}),
      };
      const { work, steps, tools } = ctx.viewPrefs();
      const activityCtx = {
        ...cardCtx,
        thought: (block: Extract<ThreadBlock, { kind: 'thought' }>, entry: ThreadEntry | undefined) => thought(block, entry, toggles),
        live: (id: string) => ctx.liveTools.get(id),
        toolsOpen: tools === 'open',
        clusterSteps: steps === 'statements',
        flatTools: ctx.sharedLevel() === 'Detailed',
      };
      renderThreadActivity(node, row, loaded, asking, activityCtx);
      // Hidden thinking can leave a stretch of nothing but thoughts with nothing to show: no fold, and no row to take a gap in the list.
      if (!node.childElementCount) {
        node.hidden = true;
        return node;
      }
      const edits = editsList(row.edits, author);
      // Finished work folds; running work and a stretch the worker is asking in show their steps. A row with no
      // turn line (a lone thought after the answer) is no work to fold.
      if (work === 'fold' && row.turn && !asking && !row.live) {
        const pinned = pinnedRow(row);
        const shown = pinned ? renderThreadActivity(h('div.wt-turn-pinned', { 'data-search-skip': '' }), pinned, loaded, asking, activityCtx) : null;
        foldActivity(node, row, toggles, shown);
      } else if (row.turn?.first) {
        const head = turnHead(row, turnClock(ctx));
        node.prepend(h('div.wt-turn-head', {}, head.label));
      }
      if (edits) node.append(edits);
      return node;
    }

    node.classList.add(row.role, row.kind === 'message' ? 'text' : 'notice');
    if (row.kind === 'notice') {
      const compaction = loaded.get(row.id)?.name === 'compaction' || row.id.startsWith('compaction:');
      if (compaction) {
        node.append(h('div.wt-compact-divider', { role: 'separator' }, h('span', {}, 'Compacted')));
        return node;
      }
      const imgs = row.tone === 'attachment' ? pictures(loaded.get(row.id), row.role === 'user' ? 'Picture you sent' : `Picture from ${author.name}`, undefined, author) : null;
      node.append(imgs ?? h('p.wt-turn', { class: row.tone }, row.text));
      return node;
    }

    const entry = loaded.get(row.id);
    const text = entry?.text ?? '';
    if (row.role === 'assistant') {
      if (row.startsTurn) {
        const dot = h('span.wt-who-dot', { 'aria-hidden': 'true' });
        dot.style.setProperty('--who', author.color);
        node.append(h('div.wt-who', {}, dot, author.name));
      }
      const streaming = isBusy(author.status) && Boolean(renderOpts.isLastRow);
      const body = threadMarkdown(text, {
        key: row.id,
        streaming: streaming && !!author.cloud,
        onOpenPath: ctx.onOpenPathFor(author),
        ...(ctx.canOpenFiles(author) ? { imageUrl: (path: string) => threadFileImageUrl({ floor: ctx.opts.floor ?? '', workerId: author.id, path }) } : {}),
      });
      const actions = renderOpts.turnEnd ? threadMessageActions({ text: () => text, at: entryAt(entry) }) : null;
      if (ctx.sharedLevel() === 'Compact' && !streaming) {
        const key = `reply:${row.id}`;
        const preview = text.trim().split(/\r?\n/, 1)[0].slice(0, 180) || 'Response';
        const summary = h('summary', { 'data-search-skip': '' }, h('span.wt-reply-preview', {}, preview), chevron());
        const reply = h('details.wt-reply', { 'data-disclosure': key, 'data-search-fold': '' }, summary, body, actions);
        node.append(setDisclosureOpen(reply, toggles.get(key) ?? false));
      } else {
        node.append(body);
        const edits = editsList(row.edits, author);
        if (edits) node.append(edits);
        if (actions) node.append(actions);
      }
      return node;
    }

    // The pictures sent with the prompt, above its text, in place of where the office kept them.
    node.setAttribute('data-response-message-id', row.id);
    const sent = pictures(entry, 'Picture you sent', undefined, author);
    if (sent) node.append(sent);
    if (sent && !text.trim()) return node;
    const userMd = threadUserMarkdown(text);
    while (userMd.lastChild?.nodeType === Node.TEXT_NODE && !userMd.lastChild.textContent?.trim()) {
      userMd.lastChild.remove();
    }
    const content = h('div.wt-user-content', { id: `wt-message-${author.id}-${row.id}`, class: expanded.has(row.id) ? '' : 'clamped' }, userMd);
    const more = h(
      'button.btn.sm.ghost.wt-message-more',
      {
        type: 'button',
        'aria-expanded': String(expanded.has(row.id)),
        'aria-controls': content.id,
        onclick: () => {
          const on = !expanded.has(row.id);
          if (on) expanded.add(row.id);
          else expanded.delete(row.id);
          content.classList.toggle('clamped', !on);
          more.setAttribute('aria-expanded', String(on));
          more.textContent = on ? 'Show less' : 'Show all';
          deps.updateClamps();
        },
      },
      expanded.has(row.id) ? 'Show less' : 'Show all',
    );
    node.append(h('div.wt-user-text', {}, content));
    node.append(
      threadMessageActions({
        text: () => text,
        at: entryAt(entry),
        more,
        ...(author.id === worker.id && !ctx.cloud && !ctx.readOnly ? { rewind: () => deps.rewindConversation(row.id) } : {}),
      }),
    );
    return node;
  };
}
