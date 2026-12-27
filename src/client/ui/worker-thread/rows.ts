import type { WorkerInfo } from '../../../shared/protocol';
import { isBusy } from '../../../shared/status';
import type { ThreadBlock, ThreadRow } from '../../../shared/thread-presentation';
import type { ThreadPending } from '../../../shared/thread-live';
import { thoughtLabel } from '../../../shared/thread-status';
import type { ThreadEntry } from '../../../shared/worker-thread';
import { withToken } from '../../token';
import { h } from '../dom';
import { threadFileImageUrl, threadFileVideoUrl } from '../file-preview';
import { place, setAttr, setText } from '../retained';
import { setDisclosureOpen } from '../thread-diff-view';
import { entryAt, entryTook } from '../thread-live-view';
import { createThreadMarkdown, threadUserMarkdown } from '../thread-markdown';
import { openImageLightbox } from '../thread-md-lightbox';
import { threadMessageActions } from '../thread-message-actions';
import { DRAIN_MS, TextReveal } from '../thread-reveal';
import type { ThreadActivityContext } from '../thread-tool-activity';
import { chevron } from './chevron';
import type { ThreadContext } from './types';
/** The prompt a worker was hired with, until the transcript has it. */
export const OPENING_ID = 'opening';
export type RowDeps = {
  ctx: ThreadContext;
  expandedMessages: Set<string>;
  userToggles: Map<string, boolean>;
  updateClamps: (within?: HTMLElement) => void;
  rewindConversation: (entryId: string) => void;
};
type MessageRow = Extract<ThreadRow, { kind: 'message' }>;
type NoticeRow = Extract<ThreadRow, { kind: 'notice' }>;
type ThoughtBlock = Extract<ThreadBlock, { kind: 'thought' }>;
/** A thought from its first word until it is part of the transcript, always the same element. */
export type ThoughtView = { element: HTMLDetailsElement; growing: (block: ThreadPending, open: boolean) => void; saved: (id: string, text: string, tookMs: number | undefined, open: boolean) => void };
/** A reply: written word by word while it is pending, then the saved row. */
export type ReplyView = {
  element: HTMLElement;
  growing: (block: ThreadPending) => void;
  /** True when its last words only came with this. */
  saved: (row: MessageRow, entry: ThreadEntry | undefined, turnEnd: boolean, folded: boolean) => boolean;
  /** Shows the next frame's worth of words; true while more are waiting. */
  advance: (ms: number) => boolean;
  /** Shows all of it now. */
  skip: () => void;
};
/** The owner's message. One shown before the transcript has it becomes the saved row. */
export type PromptView = { element: HTMLElement; text: string; land: (row: MessageRow, entry: ThreadEntry | undefined) => boolean };
export type Rows = ReturnType<typeof createRows>;
export function createRows(deps: RowDeps) {
  const { ctx } = deps;
  const thoughts = new Map<string, ThoughtView>();
  const linkOptions = (author: WorkerInfo) => ({
    onOpenPath: ctx.onOpenPathFor(author),
    ...(ctx.canOpenFiles(author)
      ? {
          imageUrl: (path: string) => threadFileImageUrl({ floor: ctx.opts.floor ?? '', workerId: author.id, path }),
          videoUrl: (path: string) => threadFileVideoUrl({ floor: ctx.opts.floor ?? '', workerId: author.id, path }),
        }
      : {}),
  });
  const createThought = (id: string): ThoughtView => {
    const label = h('span.wt-thought-label');
    const summary = h('summary', {}, label, chevron());
    const body = h('div.wt-thinking-text');
    const element = h('details.wt-thinking', { 'data-disclosure': id }, summary, body);
    let markdown: ReturnType<typeof createThreadMarkdown> | undefined;
    let text = '';
    let streaming = false;
    // Most thoughts are never opened, so their text is only laid out once they are.
    const fill = () => {
      if (!element.open) return;
      if (!markdown) void ((markdown = createThreadMarkdown({ onOpenPath: ctx.onOpenPathFor(ctx.worker()) })), body.append(markdown.element));
      markdown.update(text, streaming);
    };
    const name = () => setAttr(summary, 'aria-label', `${element.open ? 'Collapse' : 'Expand'} ${label.textContent}`);
    element.addEventListener('toggle', () => void (fill(), name()));
    const show = (key: string, title: string, next: string, live: boolean, open: boolean) => {
      element.dataset.disclosure = key;
      void (setText(label, title), label.classList.toggle('wt-shimmer', live), ([text, streaming] = [next, live]));
      const want = deps.userToggles.get(key) ?? open;
      if (element.open !== want) setDisclosureOpen(element, want);
      void (fill(), name());
    };
    return {
      element,
      growing: (block, open) => show(block.id, block.until === undefined ? 'Thinking' : thoughtLabel(block.until - block.since), block.text, block.until === undefined, open),
      saved: (key, next, tookMs, open) => show(key, thoughtLabel(tookMs), next, false, open),
    };
  };
  const thought = (id: string): ThoughtView => {
    let view = thoughts.get(id);
    if (!view) thoughts.set(id, (view = createThought(id)));
    return view;
  };
  const thoughtOpen = () => ctx.viewPrefs().thinking === 'open';
  const pictures: ThreadActivityContext['pictures'] = (entry, title, about, owner = ctx.worker()) => {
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
  const activityContext = (): ThreadActivityContext => {
    const owner = ctx.worker();
    const { steps, tools } = ctx.viewPrefs();
    return {
      owner,
      floorDir: ctx.resolveFloorDir(),
      userToggles: deps.userToggles,
      onOpenPath: ctx.onOpenPathFor(owner),
      team: ctx.opts.team?.(),
      openWorker: ctx.opts.openWorker,
      pictures,
      ...(ctx.opts.sendToWhiteboard && ctx.canOpenFiles(owner) ? { sendToWhiteboard: (path: string) => ctx.opts.sendToWhiteboard?.(owner.id, path) } : {}),
      thought: (block: ThoughtBlock, entry) => {
        if (ctx.viewPrefs().thinking === 'hidden') return null;
        const view = thought(block.id);
        return view.saved(block.id, entry?.text ?? block.preview, entryTook(entry), block.open || thoughtOpen()), view.element;
      },
      live: (id: string) => ctx.liveTools.get(id),
      toolsOpen: tools === 'open',
      clusterSteps: steps === 'statements',
      flatTools: ctx.sharedLevel() === 'Detailed',
    };
  };
  const createReply = (id: string): ReplyView => {
    const author = ctx.worker();
    const element = h('article.wt-entry.assistant.text', { 'data-entry': id });
    const markdown = createThreadMarkdown({ key: id, ...linkOptions(author) });
    const reveal = new TextReveal();
    let who: HTMLElement | undefined;
    let actions: HTMLElement | undefined;
    let compact: HTMLDetailsElement | undefined;
    let text = '';
    let painted: string | undefined;
    let streaming = false;
    const paint = () => {
      const next = reveal.text;
      const done = !streaming && reveal.settled;
      const key = `${done}|${reveal.finished}|${next}`;
      if (key === painted) return;
      void ((painted = key), markdown.update(next, !done, reveal.whole, reveal.finished));
    };
    const layout = () => place(element, [...(who ? [who] : []), ...(compact ? [compact] : [markdown.element, ...(actions ? [actions] : [])])]);
    layout();
    return {
      element,
      growing(block) {
        void ((text = block.text), (streaming = true), reveal.set(text, block.until === undefined ? {} : { complete: true, within: DRAIN_MS }));
        if (reveal.settled) paint();
      },
      skip: () => void (reveal.skip(), paint()),
      saved(row, entry, turnEnd, folded) {
        const next = entry?.text ?? '';
        let late = false;
        element.dataset.entry = row.id;
        markdown.element.dataset.responseMessageId = row.id;
        if (streaming || next !== text) {
          late = streaming && !(reveal.settled && next === text);
          void ((text = next), (streaming = false), reveal.set(text, { complete: true }), reveal.skip(), paint());
        }
        if (row.startsTurn && !who) {
          const dot = h('span.wt-who-dot', { 'aria-hidden': 'true' });
          void (dot.style.setProperty('--who', author.color), (who = h('div.wt-who', {}, dot, author.name)));
        }
        if (turnEnd) actions ??= threadMessageActions({ text: () => text, at: entryAt(entry) });
        else actions = undefined;
        if (folded) {
          const key = `reply:${row.id}`;
          const preview = text.trim().split(/\r?\n/, 1)[0].slice(0, 180) || 'Response';
          compact ??= h('details.wt-reply', { 'data-disclosure': key, 'data-search-fold': '' }, h('summary', { 'data-search-skip': '' }, h('span.wt-reply-preview'), chevron()));
          const summary = compact.firstElementChild as HTMLElement;
          setText(summary.firstElementChild as HTMLElement, preview);
          place(compact, [summary, markdown.element, ...(actions ? [actions] : [])]);
          setDisclosureOpen(compact, deps.userToggles.get(key) ?? false);
        } else compact = undefined;
        layout();
        return late;
      },
      advance(ms) {
        if (reveal.settled) return false;
        return reveal.advance(ms), paint(), !reveal.settled;
      },
    };
  };
  const createPrompt = (row: Pick<MessageRow, 'id'>, entry: ThreadEntry | undefined): PromptView => {
    const worker = ctx.worker();
    const { expandedMessages: expanded } = deps;
    const text = entry?.text ?? '';
    let { id } = row;
    const node = h('article.wt-entry.user.text', { 'data-entry': row.id, 'data-response-message-id': row.id });
    const sent = pictures(entry, 'Picture you sent', undefined, worker);
    if (sent) node.append(sent);
    if (sent && !text.trim()) return { element: node, text, land: () => false };
    const userMd = threadUserMarkdown(text);
    while (userMd.lastChild?.nodeType === Node.TEXT_NODE && !userMd.lastChild.textContent?.trim()) userMd.lastChild.remove();
    const content = h('div.wt-user-content', { id: `wt-message-${worker.id}-${row.id}`, class: expanded.has(row.id) ? '' : 'clamped' }, userMd);
    const more = h(
      'button.btn.sm.ghost.wt-message-more',
      {
        type: 'button',
        'aria-expanded': String(expanded.has(row.id)),
        'aria-controls': content.id,
        onclick: () => {
          const on = !expanded.has(id);
          if (on) expanded.add(id);
          else expanded.delete(id);
          void (content.classList.toggle('clamped', !on), more.setAttribute('aria-expanded', String(on)), (more.textContent = on ? 'Show less' : 'Show all'), deps.updateClamps());
        },
      },
      expanded.has(row.id) ? 'Show less' : 'Show all',
    );
    node.append(h('div.wt-user-text', {}, content));
    const actionsFor = (saved: typeof entry) => threadMessageActions({ text: () => text, at: entryAt(saved), more, ...(!ctx.cloud && !ctx.readOnly && id !== OPENING_ID ? { rewind: () => deps.rewindConversation(id) } : {}) });
    let actions = actionsFor(entry);
    node.append(actions);
    return {
      element: node,
      text,
      land(next, saved) {
        if (saved?.text?.trim() !== text.trim() || saved.images?.length) return false;
        if (expanded.delete(id)) expanded.add(next.id);
        id = next.id;
        void ((node.dataset.entry = id), (node.dataset.responseMessageId = id));
        const landed = actionsFor(saved);
        void (actions.replaceWith(landed), (actions = landed));
        return true;
      },
    };
  };
  const createNotice = (row: NoticeRow, entry: ThreadEntry | undefined): HTMLElement => {
    const node = h(`article.wt-entry.${row.role}.notice` as `article.${string}`, { 'data-entry': row.id });
    const compaction = entry?.name === 'compaction' || row.id.startsWith('compaction:');
    if (compaction) return node.append(h('div.wt-compact-divider', { role: 'separator' }, h('span', {}, 'Compacted'))), node;
    const imgs = row.tone === 'attachment' ? pictures(entry, row.role === 'user' ? 'Picture you sent' : `Picture from ${ctx.worker().name}`, undefined, ctx.worker()) : null;
    return node.append(imgs ?? h('p.wt-turn', { class: row.tone }, row.text)), node;
  };
  return {
    activityContext,
    createReply,
    createPrompt,
    createNotice,
    /** A guest's Compact view shows a finished reply as one line. */
    foldsReply: (last: boolean) => ctx.sharedLevel() === 'Compact' && !(last && isBusy(ctx.worker().status)),
    pendingThought(block: ThreadPending): HTMLElement {
      const view = thought(block.id);
      return view.growing(block, thoughtOpen()), view.element;
    },
    /** The pending thought is now entry `id`; its element and what the reader did with it carry over. */
    landThought(pendingId: string, id: string): void {
      const view = thoughts.get(pendingId);
      if (!view || thoughts.has(id)) return;
      void (thoughts.delete(pendingId), thoughts.set(id, view));
      const chosen = deps.userToggles.get(pendingId);
      if (chosen !== undefined) deps.userToggles.set(id, chosen);
    },
    /** Lets go of thoughts that left the transcript. */
    keepThoughts(held: (id: string) => boolean): void {
      for (const id of thoughts.keys()) if (!held(id)) thoughts.delete(id);
    },
    reset: () => thoughts.clear(),
  };
}
