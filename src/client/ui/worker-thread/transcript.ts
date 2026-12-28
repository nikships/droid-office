import { isAsleep, isBusy } from '../../../shared/status';
import { contextLabel, type ThreadLivePhase, type ThreadPending } from '../../../shared/thread-live';
import { turnDuration } from '../../../shared/thread-status';
import type { ThreadRow, ThreadSegment, ThreadTurnRow } from '../../../shared/thread-presentation';
import type { ThreadEntry } from '../../../shared/worker-thread';
import { showOfficeTeam } from '../../team-thread';
import { detailedThreadRows } from '../../thread-history';
import { CARD_WAIT_MS } from '../../question-wait';
import { cloudStarting, openingPrompt, threadStarting } from '../../thread-startup';
import type { TurnSigns } from '../../turn-running';
import { applyHorizontalScrollCue, measureHorizontalScrollCue, type HorizontalScrollCueMeasurement } from '../code-highlight';
import { h } from '../dom';
import { icon } from '../icons';
import { enter, foldTogether, isShown, place, setShown } from '../retained';
import { setDisclosureOpen } from '../thread-diff-view';
import { refreshMessageTimes } from '../thread-message-actions';
import { LiveStep } from '../thread-live-view';
import { SentenceReader } from '../thread-reveal';
import { ThreadScroll, type ParkedSpot } from '../thread-scroll';
import { mountThreadSearch } from '../thread-search';
import { createActivityView, type ActivityView } from '../thread-tool-activity';
import { DISCLOSE, type DiscloseDetail } from '../thread-tool-row';
import { createLiveLine, saysNothing } from './live-line';
import { mountGuestTools, mountTeamActivity } from './live-sections';
import { createRows, OPENING_ID, type PromptView, type ReplyView } from './rows';
import { createTurnView, type TurnView } from './turn-row';
import { EARLIER_SCROLL_PX, hasDelegateCard, rowContent, type ThreadContext } from './types';
export type TranscriptDeps = {
  ctx: ThreadContext;
  rootElement: () => HTMLElement;
  read: (before?: number, minIntervalMs?: number) => void;
  rewindConversation: (entryId: string) => void;
  onAfterEntries: () => void;
  /** Told at every paint, so what stands around the transcript changes with it. */
  onTurn: (signs: TurnSigns) => void;
  onBackToLatest: () => void;
};
export type TranscriptController = {
  scroll: HTMLElement;
  latestAnchor: HTMLElement;
  search: ReturnType<typeof mountThreadSearch>;
  /** The rows changed. Whatever else arrives before the next frame joins the same paint. */
  paintEntries: (older?: boolean) => void;
  /** The first thing a page shows, in the frame it opens. */
  paintFirst: () => void;
  /** Only the live state or the worker changed. */
  paintLive: () => void;
  follow: () => void;
  updateControls: () => void;
  /** `fresh`: another worker or session, which may open with its own prompt. */
  resetSession: (fresh?: boolean) => void;
  clearToggles: () => void;
  onDeactivate: () => void;
  onActivate: () => void;
  /** The browser tab is looked at again. */
  returned: () => void;
  dispose: () => void;
};
const FOLD_WAIT_MS = 500;
/** How often to ask for the transcript again while the live state doesn't fit it. */
const LOST_READ_MS = 5000;
/** Something is going on, and there is nothing to say about it. */
const GLYPH_ONLY: ThreadLivePhase = { kind: 'working', label: 'Working' };
/** The turn of a prompt that is still on its way. */
const OPENING_TURN: ThreadTurnRow = { kind: 'turn', id: 'turn:opening', from: 0, to: 0, turnId: 'opening', current: true, label: 'Working', steps: 0, failed: 0 };
type ActivityRow = Extract<ThreadRow, { kind: 'activity' }>;
type RowView = { id: string; key: string; element: HTMLElement; prompt?: PromptView; reply?: ReplyView; activity?: ActivityView; turn?: TurnView; grouped?: ActivityRow };
/** A turn's row and everything drawn under it, up to the next turn. */
type TurnSpan = { row: ThreadTurnRow; rows: ThreadRow[] };
const callsOf = (segments: readonly ThreadSegment[] = []) => segments.flatMap((segment) => (segment.kind === 'thought' ? [segment.blockId] : segment.kind === 'tool' ? [segment.actionId] : segment.actionIds)).join();
/** A settled turn groups its calls more tightly. A row someone is looking at keeps the groups it has. */
function keepGroups(row: ActivityRow, shown: ActivityRow | undefined): ActivityRow {
  if (!shown || callsOf(shown.segments) !== callsOf(row.segments)) return row;
  return { ...row, ...(shown.segments ? { segments: shown.segments } : {}), ...(shown.stepSegments ? { stepSegments: shown.stepSegments } : {}) };
}
export function mountTranscript(deps: TranscriptDeps): TranscriptController {
  const { ctx } = deps;
  const views = new Map<string, RowView>();
  const expandedMessages = new Set<string>();
  const userToggles = new Map<string, boolean>();
  const rowJson = new WeakMap<object, string>();
  /** Turns the reader was working in when they settled: those stay open. */
  const heldOpen = new Set<string>();
  /** Turns that are over and fold once the last words of their answer are down and the page has come to rest. */
  const folding = new Set<string>();
  let foldBy = 0;
  const wasCurrent = new Set<string>();
  let shownRows: HTMLElement[] = [];
  let paintedOnce = false;
  let emptyKey = '';
  const earlier = h('button.btn.sm.wt-earlier.hidden', { type: 'button', onclick: () => void (position.detach(), deps.read(ctx.history.entries[0]?.seq, 0)) }, 'Load previous messages');
  const list = h('div.wt-list');
  const empty = h('div.wt-empty', { role: 'status' }, 'Reading the conversation…');
  const live = createLiveLine();
  const guestTools = mountGuestTools(ctx, userToggles);
  const team = mountTeamActivity(ctx);
  const scroll = h('div.wt-scroll', { tabindex: 0, 'aria-label': 'Conversation history' }, earlier, list, guestTools.element, live.element, team.element, empty, ctx.opts.question);
  live.element.hidden = true;
  const updateClamps = (within: HTMLElement = deps.rootElement()) => {
    const clamps: [HTMLButtonElement, boolean][] = [];
    for (const text of within.querySelectorAll<HTMLElement>('.wt-user-content')) {
      const button = text.parentElement?.nextElementSibling?.querySelector<HTMLButtonElement>('.wt-message-more');
      if (button instanceof HTMLButtonElement) clamps.push([button, text.classList.contains('clamped') && text.scrollHeight <= text.clientHeight + 1]);
    }
    const cues: HorizontalScrollCueMeasurement[] = [];
    for (const frame of within.querySelectorAll<HTMLElement>('.wt-code-scroll')) {
      const measured = measureHorizontalScrollCue(frame);
      if (measured) cues.push(measured);
    }
    for (const [button, hidden] of clamps) if (button.hidden !== hidden) button.hidden = hidden;
    for (const cue of cues) applyHorizontalScrollCue(cue);
  };
  const rows = createRows({ ctx, expandedMessages, userToggles, updateClamps, rewindConversation: deps.rewindConversation });
  const showingIntro = () => !empty.hidden && empty.classList.contains('wt-intro');
  const latest = h(
    'button.btn.icon.wt-latest.hidden',
    {
      type: 'button',
      onclick: () => {
        if (ctx.history.historical) deps.onBackToLatest();
        else position.jump();
      },
    },
    icon('arrowDown', 16),
  );
  const latestAnchor = h('div.wt-latest-anchor', {}, latest);
  const updateLatest = () => {
    const { historical } = ctx.history;
    const label = historical ? 'Back to the latest' : 'Scroll to bottom';
    void (latest.classList.toggle('hidden', showingIntro() || (!historical && (position.following || position.distance <= 120))), latest.setAttribute('aria-label', label), (latest.title = label));
  };
  const position = new ThreadScroll(scroll, list, [live.element, ctx.opts.question], () => shownRows.filter((el) => !el.hidden), {
    wake: () => request(),
    moved: () => {
      updateLatest();
      if (ctx.active() && !showingIntro() && !position.following && scroll.scrollTop <= EARLIER_SCROLL_PX && ctx.history.hasMore && ctx.history.entries.length) deps.read(ctx.history.entries[0].seq, 0);
    },
  });
  // Every change to the transcript happens in one place, once per displayed frame: rows, then words, then the scroll position.
  let frame = 0;
  let lastFrame = 0;
  let dirty: 'rows' | 'live' | undefined;
  let olderPage = false;
  let caughtUp = false;
  let disposed = false;
  const request = () => {
    if (!frame && !disposed) frame = requestAnimationFrame(step);
  };
  const step = (now: number) => {
    const ms = lastFrame ? now - lastFrame : 1000 / 60;
    frame = 0;
    const [what, older] = [dirty, olderPage];
    void ((dirty = undefined), (olderPage = false));
    let writing = false;
    position.hold(() => {
      if (what) paint(what === 'rows', older);
      if (caughtUp) away = caughtUp = false;
      for (const { reply } of views.values()) if (reply?.advance(ms)) writing = true;
    });
    if (folding.size && ((!writing && position.arrived) || now > foldBy)) foldSettled();
    const moving = !showingIntro() && !ctx.history.historical && position.step(ms);
    lastFrame = writing || moving ? now : 0;
    if (writing || moving) request();
  };
  const mark = (what: 'rows' | 'live') => {
    if (dirty !== 'rows') dirty = what;
    request();
  };
  const search = mountThreadSearch(
    () => [list],
    (range) => {
      position.detach();
      const el = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
      const reply = el?.closest<HTMLDetailsElement>('details[data-search-fold]');
      if (reply && !reply.open) {
        setDisclosureOpen(reply, true);
        if (reply.dataset.disclosure) userToggles.set(reply.dataset.disclosure, true);
      }
      const row = el?.closest<HTMLElement>('.wt-entry[hidden], .wt-entry.activity');
      const turn = row && spans().find((span) => span.rows.some(({ id }) => views.get(id)?.element === row));
      if (turn && !turnOpen(turn.row)) void (userToggles.set(turn.row.id, true), foldTurn(turn, false));
      void (el?.scrollIntoView({ block: 'center' }), updateLatest());
    },
  );
  let clampedAt = 0;
  const resize = new ResizeObserver((changes) => {
    const { clientWidth, clientHeight } = scroll;
    if (!clientHeight || showingIntro()) return;
    if (clampedAt !== clientWidth) void ((clampedAt = clientWidth), updateClamps());
    if (changes.some(({ target }) => target === scroll)) position.resized();
    else position.relaid();
  });
  for (const el of [scroll, list, team.element, guestTools.element, ctx.opts.question]) resize.observe(el);
  scroll.addEventListener(DISCLOSE, (event) => {
    const { open, settled } = (event as CustomEvent<DiscloseDetail>).detail;
    if (open && !settled) position.reveal(event.target as HTMLElement);
    else if (!open && settled) {
      // Repeats of the call that closed may now join it, and nothing else may arrive to repaint its row.
      const closed = [...views.values()].find((view) => view.activity && view.element.contains(event.target as Node));
      if (closed) void ((closed.key = ''), mark('rows'));
      position.rejoin();
    }
    if (settled && event.target instanceof HTMLElement) updateClamps(event.target);
  });
  // `toggle` comes a frame late; the page must not have moved on by then.
  scroll.addEventListener('click', (event) => {
    const details = event.target instanceof Element ? event.target.closest('summary')?.parentElement : null;
    if (details instanceof HTMLDetailsElement && !details.open) position.detach();
  });
  scroll.addEventListener(
    'toggle',
    (event) => {
      if (!(event.target instanceof HTMLDetailsElement)) return;
      const details = event.target;
      const expected = details.dataset.expectedOpen;
      if (expected !== undefined && String(details.open) === expected) return;
      details.dataset.expectedOpen = String(details.open);
      const key = details.dataset.disclosure;
      if (key) userToggles.set(key, details.open);
      if (details.open) position.reveal(details);
      else position.rejoin();
      updateClamps(details);
    },
    true,
  );
  const paintEmpty = () => {
    const worker = ctx.worker();
    const error = ctx.error();
    const received = ctx.received();
    const connected = ctx.connected();
    const starting = threadStarting(worker);
    const cloudWaiting = received && cloudStarting(worker, Date.now());
    const intro = ctx.introNow();
    const key = JSON.stringify([error, received, starting, cloudWaiting, connected, !!intro]);
    if (key === emptyKey) return;
    emptyKey = key;
    const enteringIntro = !!intro && !empty.classList.contains('wt-intro');
    empty.classList.toggle('wt-intro', !!intro);
    if (intro) empty.removeAttribute('role');
    else empty.setAttribute('role', 'status');
    empty.setAttribute('aria-busy', String(!intro && connected && !error && !received));
    if (intro) empty.replaceChildren(intro);
    else if (error) empty.textContent = `Conversation unavailable. Retry below${ctx.orFallback}.`;
    else if (!connected) empty.textContent = 'Waiting for the office to reconnect…';
    else if (!received)
      empty.replaceChildren(
        h('span.spinner.wt-loading-spinner', { 'aria-hidden': true }),
        h('b', {}, starting ? 'Starting worker…' : 'Reading the conversation…'),
        h('p', {}, starting ? 'Preparing the workspace and starting Droid. This can take a moment.' : 'Messages will appear here as soon as they’re ready.'),
      );
    else if (cloudWaiting)
      empty.replaceChildren(h('span.spinner.wt-loading-spinner', { 'aria-hidden': true }), h('b', {}, `Starting on ${worker.cloud?.computerName}…`), h('p', {}, 'Its messages appear here as Factory lists them, a few seconds behind.'));
    else empty.replaceChildren(h('span.wt-empty-mark', { 'aria-hidden': true }), h('b', {}, 'No messages yet. Start a conversation!'));
    if (enteringIntro) scroll.scrollTop = 0;
  };
  let currentRows: readonly ThreadRow[] = [];
  const spans = (): TurnSpan[] => {
    const out: TurnSpan[] = [];
    for (const row of currentRows)
      if (row.kind === 'turn') out.push({ row, rows: [] });
      else out.at(-1)?.rows.push(row);
    return out;
  };
  const turnOpen = (turn: ThreadTurnRow) => userToggles.get(turn.id) ?? (turn.current || ctx.viewPrefs().work === 'steps' || heldOpen.has(turn.turnId) || folding.has(turn.turnId));
  const foldTurn = (span: TurnSpan, motion: boolean) => {
    const open = turnOpen(span.row);
    for (const row of span.rows) {
      const view = views.get(row.id)?.activity;
      if (!view) continue;
      const box = motion ? view.element.getBoundingClientRect() : undefined;
      const port = motion ? scroll.getBoundingClientRect() : undefined;
      // A folded row has no box; it opens right under the turn line, where the reader is looking.
      const seen = !!box && !!port && (!box.height || (box.bottom > port.top && box.top < port.bottom));
      view.fold(!open, seen);
    }
    paintTurn(span.row);
  };
  const paintTurn = (turn: ThreadTurnRow) => views.get(turn.id)?.turn?.update(turn, turnOpen(turn), ctx.liveView()?.skew ?? 0, ctx.connected() && ctx.active() && !document.hidden);
  const toggleTurn = (id: string) => {
    const span = spans().find(({ row }) => row.id === id);
    if (!span) return;
    const open = !turnOpen(span.row);
    void (userToggles.set(id, open), position.detach());
    if (open) {
      for (const row of span.rows) {
        const view = views.get(row.id);
        if (view?.grouped && !span.row.current) void ((view.grouped = undefined), (view.key = ''));
      }
    }
    toggled = id;
    position.hold(() => paint(true, false));
    toggled = '';
    if (!open) setTimeout(() => position.rejoin(), toggleMs + 50);
  };
  /** The reader opened something in this turn, or has scrolled to it: folding would pull it away. */
  const readerIsIn = (span: TurnSpan): boolean => {
    const mine = new Set<Element>(span.rows.flatMap(({ id }) => views.get(id)?.element ?? []));
    if (position.reading.some((row) => mine.has(row))) return true;
    for (const el of mine) for (const opened of el.querySelectorAll<HTMLElement>('[data-disclosure]')) if (userToggles.get(opened.dataset.disclosure ?? '')) return true;
    return false;
  };
  const foldSettled = () => {
    const over = spans().filter(({ row }) => folding.has(row.turnId));
    for (const span of over) if (readerIsIn(span)) heldOpen.add(span.row.turnId);
    folding.clear();
    // The answer pushed the line out of view; the fold must not bring its last glimmer back.
    if (live.element.getBoundingClientRect().top >= scroll.getBoundingClientRect().bottom) live.end();
    position.fold(() => void foldTogether(list, () => over.forEach((span) => void foldTurn(span, true))));
  };
  const isCurrentLive = () => {
    const view = ctx.liveView();
    return !!view && ctx.connected() && !ctx.history.historical && (view.after === undefined || view.after === ctx.history.entries.at(-1)?.id);
  };
  let pending: ThreadPending[] = [];
  const roster = () => (ctx.opts.team?.() ?? []).map((w) => `${w.id}:${w.name}:${w.lead ?? ''}`).join(',');
  const adopt = (from: string, id: string): RowView | undefined => {
    const view = views.get(from);
    if (!view) return undefined;
    void (views.delete(from), (view.id = id), (view.key = ''), views.set(id, view), (view.element.dataset.entry = id));
    return view;
  };
  const activityFor = (id: string): RowView => {
    const activity = createActivityView(h('article.wt-entry', { 'data-entry': id, 'data-response-message-id': id }));
    return { id, key: '', element: activity.element, activity };
  };
  const replyFor = (id: string): RowView => {
    const reply = rows.createReply(id);
    return { id, key: '', element: reply.element, reply };
  };
  const createView = (row: ThreadRow, entry: ThreadEntry | undefined): RowView => {
    if (row.kind === 'activity') return activityFor(row.id);
    if (row.kind === 'turn') {
      const turn = createTurnView(row.id, () => toggleTurn(view.id));
      const view: RowView = { id: row.id, key: '', element: turn.element, turn };
      return view;
    }
    if (row.kind === 'message' && row.role === 'assistant') return replyFor(row.id);
    if (row.kind !== 'message') return { id: row.id, key: '', element: rows.createNotice(row, entry) };
    const prompt = rows.createPrompt(row, entry);
    return { id: row.id, key: '', element: prompt.element, prompt };
  };
  let globals = '';
  /** A conversation that was taken back to its start no longer opens with the hire's prompt. */
  let begun = false;
  /** The office's name for the prompt it says is on its way. */
  let openingId = '';
  /** The reply is on screen and speaks for itself. */
  let spoken = false;
  const liveStep = new LiveStep();
  let toggled = '';
  let toggleMs = 0;
  let blockedAt = 0;
  const sentences = new SentenceReader();
  let nextSentence: ReturnType<typeof setTimeout> | undefined;
  /** The question the turn waits for has had its card; once that is gone, the turn goes on. */
  let asked = false;
  /** Nobody has seen the page since it last changed: what it missed is shown at once, not played back. */
  let away = false;
  const paint = (rowsChanged: boolean, older: boolean) => {
    const worker = ctx.worker();
    const busy = isBusy(worker.status);
    const asking = worker.status === 'needs_input';
    const viewKey = ctx.viewRowKey();
    const rosterKey = roster();
    const everything = JSON.stringify([worker.status, rosterKey, viewKey]);
    const full = rowsChanged || everything !== globals;
    globals = everything;
    const liveView = ctx.liveView();
    const synced = isCurrentLive();
    const lost = liveStep.lost(synced || !ctx.connected() || !liveView || ctx.history.historical, performance.now());
    if (lost) deps.read(undefined, LOST_READ_MS);
    // A reply to a read can be newer than the live state; what is on screen waits for the state that fits it.
    if (!ctx.connected() || !liveView || ctx.history.historical) pending = [];
    else if (synced) pending = liveView.pending;
    else if (lost) pending = [];
    const landed = new Map(Object.entries(liveView?.landed ?? {}).map(([from, to]) => [to, from]));
    pending = pending.filter(({ id }) => !(liveView?.landed[id] && ctx.history.entries.some((entry) => entry.id === liveView.landed[id])));
    const animate = paintedOnce && !older && !away && ctx.active();
    if (full) currentRows = ctx.sharedLevel() === 'Detailed' ? detailedThreadRows(ctx.history.rows, ctx.history.entries, busy) : ctx.history.rows;
    const loaded = new Map(ctx.history.entries.map((entry) => [entry.id, entry]));
    const lastRow = currentRows.at(-1);
    if (lastRow) begun = true;
    // Until the office says what is going on, a new worker's own record says what it was hired to do.
    const hiredWith = begun || liveView || ctx.error() ? undefined : openingPrompt(worker, Date.now());
    const opening = ctx.history.historical || !ctx.connected() ? undefined : (liveView?.prompt?.text ?? (hiredWith && !ctx.introNow() ? hiredWith : undefined));
    if (liveView?.prompt) openingId = liveView.prompt.id;
    const ends = new Set<ThreadRow>();
    let ended = !currentRows.some((row) => row.kind === 'turn' && row.current) && !pending.some(({ kind }) => kind === 'text');
    for (let i = currentRows.length - 1; i >= 0; i--) {
      const row = currentRows[i];
      if (row.kind !== 'message') continue;
      if (row.role === 'assistant' && ended) ends.add(row);
      ended = row.role === 'user';
    }
    const { thinking } = ctx.viewPrefs();
    const shownPending = pending.filter((block) => block.text.trim() && (block.kind === 'text' || (thinking !== 'hidden' && (block.until !== undefined || thinking === 'open'))));
    const firstText = shownPending.findIndex(({ kind }) => kind === 'text');
    const tail = lastRow?.kind === 'activity' ? shownPending.slice(0, firstText < 0 ? undefined : firstText) : [];
    const activityContext = rows.activityContext();
    const born: HTMLElement[] = [];
    const changed: HTMLElement[] = [];
    const want: HTMLElement[] = [];
    const keep = new Set<string>();
    const show = (view: RowView) => void (keep.add(view.id), want.push(view.element));
    for (const row of currentRows) {
      let view = views.get(row.id);
      const isLast = row === lastRow;
      const tailKey = isLast && tail.length ? tail.map((block) => `${block.id}:${block.until ?? block.text.length}`).join() : '';
      // Between two sets of rows only running work, clocks and the end of the page can differ.
      const moving = !view || full || (row.kind === 'activity' && row.live) || isLast;
      if (view && !moving) {
        show(view);
        continue;
      }
      const entry = loaded.get(row.id);
      if (!view && row.kind !== 'turn') {
        const from = landed.get(row.kind === 'activity' ? row.sourceIds[0] : row.id);
        if (from) view = adopt(`pending:${from}`, row.id);
      }
      if (!view && row.kind === 'turn' && row.current) view = adopt(OPENING_TURN.id, row.id);
      if (row.kind === 'activity') for (const id of row.sourceIds) if (landed.has(id)) rows.landThought(landed.get(id) ?? '', id);
      let json = rowJson.get(row);
      if (json === undefined) void ((json = JSON.stringify(row)), rowJson.set(row, json));
      const runs = row.kind === 'activity' && row.live ? `${liveView?.rev}:${Math.floor(Date.now() / 1000)}` : '';
      const foldsReply = row.kind === 'message' && row.role === 'assistant' && rows.foldsReply(isLast);
      const key = `${json}|${row.kind === 'activity' && asking}|${foldsReply}|${ends.has(row)}|${hasDelegateCard(row) ? rosterKey : ''}|${JSON.stringify(rowContent(row, loaded))}|${viewKey}|${tailKey}|${runs}`;
      const opened = row.kind === 'message' && row.role === 'user' && (!openingId || landed.get(row.id) === openingId) ? views.get(OPENING_ID) : undefined;
      if (!view && opened && row.kind === 'message') {
        view = opened.prompt?.land(row, entry) ? adopt(OPENING_ID, row.id) : createView(row, entry);
        void (views.set(row.id, view ?? opened), view && ((view.key = key), changed.push(view.element)));
      }
      const fresh = !view;
      if (view && view.key !== key && !view.reply && !view.activity && !view.turn) view = undefined;
      if (!view) void ((view = createView(row, entry)), views.set(row.id, view), fresh && born.push(view.element));
      if (view.key !== key) {
        void ((view.key = key), changed.push(view.element));
        if (row.kind === 'message' && view.reply?.saved(row, entry, ends.has(row), foldsReply)) position.hasten();
        if (row.kind === 'activity') {
          const tailEls = isLast ? tail.map((block) => rows.pendingThought(block)) : [];
          const shown = row.turn && !row.turn.current && !fresh ? keepGroups(row, view.grouped) : row;
          if (shown !== row || row.turn?.current) view.grouped = shown;
          view.activity?.update({ row: shown, loaded, asking, ctx: activityContext, tail: tailEls, fresh: animate && !fresh });
        }
      }
      show(view);
    }
    if (opening) {
      let view = views.get(OPENING_ID);
      if (view?.prompt?.text !== opening) {
        const prompt = rows.createPrompt({ id: OPENING_ID }, { id: OPENING_ID, seq: 0, role: 'user', kind: 'text', text: opening });
        if (!view) born.push(prompt.element);
        void ((view = { id: OPENING_ID, key: '', element: prompt.element, prompt }), views.set(OPENING_ID, view), changed.push(view.element));
      }
      show(view);
      let turn = views.get(OPENING_TURN.id);
      if (!turn) void ((turn = createView(OPENING_TURN, undefined)), turn.turn?.update(OPENING_TURN, true, 0, false), views.set(OPENING_TURN.id, turn), born.push(turn.element));
      show(turn);
    } else openingId = '';
    let group: RowView | undefined;
    for (const block of shownPending.slice(tail.length)) {
      const id = `pending:${block.id}`;
      let view = block.kind === 'text' ? views.get(id) : (group ?? views.get(id));
      if (!view) void ((view = block.kind === 'text' ? replyFor(id) : activityFor(id)), views.set(id, view), born.push(view.element));
      if (block.kind === 'text') void ((group = undefined), view.reply?.growing(block));
      else {
        const thoughts = shownPending.slice(shownPending.indexOf(block));
        const until = thoughts.findIndex(({ kind }) => kind === 'text');
        if (!group) {
          view.activity?.showTail(
            thoughts.slice(0, until < 0 ? undefined : until).map((thought) => rows.pendingThought(thought)),
            animate && !born.includes(view.element),
          );
          show(view);
        }
        group = view;
        continue;
      }
      show(view);
    }
    for (const [id, view] of views) if (!keep.has(id)) void (view.turn?.dispose(), views.delete(id));
    for (const id of expandedMessages) if (!keep.has(id)) expandedMessages.delete(id);
    if (full) rows.keepThoughts((id) => loaded.has(id) || pending.some((block) => block.id === id));
    place(list, want);
    for (const span of spans()) {
      const { row } = span;
      if (wasCurrent.has(row.turnId) && !row.current) {
        if (animate) void (folding.add(row.turnId), (foldBy = performance.now() + FOLD_WAIT_MS));
        else if (readerIsIn(span)) heldOpen.add(row.turnId);
      }
      if (row.current) wasCurrent.add(row.turnId);
      else wasCurrent.delete(row.turnId);
      if (row.id === toggled) toggleMs = foldTogether(list, () => foldTurn(span, true));
      else foldTurn(span, false);
    }
    const first = !shownRows.length && want.length > 0;
    shownRows = want;
    if (animate) for (const el of born) if (!el.hidden) enter(el);
    // Words still being written move only what comes after them, so a reply with rows under it is shown whole.
    const lowest = want.at(-1);
    if (!older) for (const { reply, element } of views.values()) if (!animate || element !== lowest) reply?.skip();
    for (const el of changed) updateClamps(el);
    const card = isShown(ctx.opts.question);
    const told = synced ? liveView?.phase : lost && busy && !asking ? GLYPH_ONLY : undefined;
    asked = told?.kind === 'blocked' && (asked || card);
    // The call is on record a moment before its card can be drawn. Until then only the spark shows.
    if (told?.kind !== 'blocked' || asked) blockedAt = 0;
    else if (!blockedAt) void ((blockedAt = performance.now()), setTimeout(() => mark('live'), CARD_WAIT_MS));
    const coming = !!blockedAt && performance.now() - blockedAt < CARD_WAIT_MS - 20;
    const phase: ThreadLivePhase | undefined = (asked && !card) || coming ? GLYPH_ONLY : told;
    const thought = pending.at(-1);
    spoken = phase?.kind === 'reply' ? spoken || shownPending.some(({ kind }) => kind === 'text') : spoken && !!phase && saysNothing(phase);
    const usage = ctx.opts.contextInHeader && ctx.viewPrefs().showContext && worker.contextPercent !== undefined ? undefined : liveView?.contextPercent;
    const preview = phase?.kind === 'thinking' && thinking === 'folded' && thought?.kind === 'thinking' && thought.until === undefined ? sentences.read(thought.id, thought.text, performance.now()) : undefined;
    clearTimeout(nextSentence);
    const elapsed = phase?.startedAt === undefined ? undefined : Math.max(0, Date.now() - (liveView?.skew ?? 0) - phase.startedAt);
    const due = elapsed !== undefined && ctx.connected() && ctx.active() && !document.hidden ? 1000 - (elapsed % 1000) : preview?.dueMs;
    if (due) nextSentence = setTimeout(() => mark('live'), due);
    if (!card && (synced || lost || !liveView || !ctx.connected() || ctx.history.historical))
      live.update({
        phase: phase ?? (opening && ctx.connected() ? GLYPH_ONLY : undefined),
        quiet: spoken,
        cut: born.length > 0 || changed.length > 0,
        detail: elapsed === undefined ? preview?.sentence : `· ${turnDuration(elapsed)}`,
        context: phase && phase.kind !== 'blocked' ? contextLabel(liveView?.context, usage) : undefined,
      });
    guestTools.paint(synced);
    team.paint(showOfficeTeam(ctx.active() && ctx.connected() && !ctx.history.historical, card || ctx.answering(), phase));
    if (ctx.connected()) deps.onTurn({ busy, shown: !isAsleep(worker.status) && (!!phase || currentRows.some((row) => row.kind === 'turn' && row.current)), coming: !!opening });
    void ((empty.hidden = want.length > 0), setShown(live.element, want.length > 0 && !card, animate));
    if ((first || (away && position.following)) && !ctx.history.historical) position.snap();
    if (!full) return;
    void (earlier.classList.toggle('hidden', !ctx.history.hasMore), paintEmpty(), deps.onAfterEntries());
    if (!paintedOnce && ctx.received() && want.length) void ((paintedOnce = true), ctx.history.historical || position.snap());
    void (updateLatest(), search.refresh(), refreshMessageTimes(deps.rootElement()));
  };
  let parked: ParkedSpot | undefined;
  return {
    scroll,
    latestAnchor,
    search,
    paintEntries: (older = false) => void ((olderPage ||= older), (caughtUp = true), mark('rows')),
    paintFirst: () => {
      if (!shownRows.length) paint(true, false);
      mark('live');
    },
    paintLive: () => mark('live'),
    follow: () => position.follow(),
    updateControls: () => {
      const waiting = ctx.pending();
      void ((earlier.disabled = !!waiting || !ctx.connected()), (earlier.textContent = waiting?.before !== undefined ? 'Loading previous messages…' : 'Load previous messages'));
      empty.classList.toggle('error', !!ctx.error() && !ctx.history.entries.length);
      if (!shownRows.length) paintEmpty();
    },
    resetSession: (fresh = false) => {
      // A hired worker gets its session while its prompt already shows: nothing on the page is of another session.
      if (!fresh && !begun) return mark('rows');
      if (fresh) begun = false;
      for (const { turn } of views.values()) turn?.dispose();
      void (views.clear(), rows.reset(), expandedMessages.clear(), userToggles.clear(), heldOpen.clear(), folding.clear(), wasCurrent.clear());
      void ((spoken = false), (currentRows = []), (shownRows = []), (pending = []), (paintedOnce = false), (parked = undefined), live.update({}), list.replaceChildren(), mark('rows'));
    },
    clearToggles: () => void userToggles.clear(),
    onDeactivate: () => {
      if (scroll.isConnected && scroll.clientHeight) parked = position.park();
      mark('live');
    },
    returned: () => void ((away = true), (caughtUp = false), mark('live')),
    onActivate: () => {
      const spot = parked;
      void ((away = true), (caughtUp = false), mark('rows'));
      if (!spot) return;
      position.unpark(spot);
      requestAnimationFrame(() => {
        if (parked !== spot || !ctx.active()) return;
        void ((parked = undefined), position.unpark(spot));
      });
    },
    dispose: () => {
      disposed = true;
      clearTimeout(nextSentence);
      for (const { turn } of views.values()) turn?.dispose();
      void (cancelAnimationFrame(frame), position.dispose(), search.dispose(), resize.disconnect());
    },
  };
}
