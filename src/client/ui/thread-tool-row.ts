import { h } from './dom';
import { fillSlot, place, setAttr, setShown, setText, type Slot } from './retained';
import { type ThreadToolGlyph as ToolGlyph, toolGlyph } from './svg/dom';
/** Sent by a disclosure the reader opened or closed; `settled` follows once it has its final size. */
export const DISCLOSE = 'wt-disclose';
export type DiscloseDetail = { open: boolean; settled: boolean };
const announce = (el: HTMLElement, detail: DiscloseDetail) => el.dispatchEvent(new CustomEvent<DiscloseDetail>(DISCLOSE, { bubbles: true, detail }));
export type DisclosureState = { id: string; open: boolean; toggles: Map<string, boolean> };
/** Open state of one row: what the reader chose, otherwise what the view asks for. Only the reader's own click moves. */
function disclosure(root: HTMLElement, trigger: HTMLButtonElement, content: HTMLElement, onOpen: () => void) {
  let now: DisclosureState & { label: string; enabled: boolean } = { id: '', open: false, toggles: new Map(), label: '', enabled: false };
  let open = false;
  const paint = (motion: boolean) => {
    if (open) onOpen();
    void (root.classList.toggle('is-open', open), setShown(content, open, motion, motion ? () => announce(root, { open, settled: true }) : undefined));
    void (setAttr(trigger, 'aria-expanded', now.enabled ? String(open) : null), setAttr(trigger, 'aria-label', now.enabled ? `${open ? 'Collapse' : 'Expand'} ${now.label}` : now.label));
  };
  trigger.addEventListener('click', () => {
    if (!now.enabled) return;
    void ((open = !open), now.toggles.set(now.id, open), announce(root, { open, settled: false }), paint(true));
  });
  content.hidden = true;
  return {
    isOpen: () => open,
    update(next: typeof now) {
      now = next;
      open = next.enabled && (next.toggles.get(next.id) ?? next.open);
      paint(false);
    },
  };
}
export type ToolGroupOptions = DisclosureState & { action: string; details: string; lead?: Slot | null; failed?: number; count?: string; rows: HTMLElement[]; capped?: boolean; testId: string };
export type ToolGroup = { element: HTMLElement; update: (opts: ToolGroupOptions) => void };
/** Reads often finish within a few frames of each other; each wording of their line stays long enough to be read. */
const WORDING_MS = 400;
export function createToolGroup(): ToolGroup {
  const lead = h('span.wt-sg-lead');
  const action = h('span.wt-sg-action');
  const details = h('span.wt-sg-details');
  const label = h('span.wt-sg-label', {}, action, ' ', details);
  const failed = h('span.wt-sg-failed');
  const count = h('span.wt-sg-count');
  const meta = h('span.wt-sg-meta', {}, failed, count);
  const trigger = h('button.wt-sg-trigger', { type: 'button', 'data-transcript-row': 'true' }, lead, label, h('span.wt-caret', { 'aria-hidden': 'true' }, toolGlyph('chevronDown', 12)), meta);
  const rows = h('div.wt-sg-rows');
  const scroll = h('div.wt-sg-scroll', {}, rows);
  const content = h('div.wt-sg-content', {}, scroll);
  const element = h('div.wt-sg', {}, trigger, content);
  let wording: { action: string; details: string } | undefined;
  let wordedAt = -Infinity;
  let rewording: ReturnType<typeof setTimeout> | undefined;
  const word = () => {
    rewording = undefined;
    if (!wording) return;
    const { action: verb, details: rest } = wording;
    if (verb !== action.textContent || rest !== details.textContent) wordedAt = performance.now();
    void (setText(action, verb), setText(details, rest), (details.hidden = !rest), (label.title = [verb, rest].filter(Boolean).join(' ')));
  };
  const holders = new WeakMap<HTMLElement, HTMLElement>();
  const shown = disclosure(element, trigger, content, () => undefined);
  const fade = () => {
    const over = scroll.scrollHeight > scroll.clientHeight + 1;
    void (content.toggleAttribute('data-top-fade', over && scroll.scrollTop > 0), content.toggleAttribute('data-bottom-fade', over && scroll.scrollTop + scroll.clientHeight < scroll.scrollHeight - 1));
  };
  scroll.addEventListener('scroll', fade, { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(fade).observe(rows);
  return {
    element,
    update(opts) {
      const title = [opts.action, opts.details].filter(Boolean).join(' ');
      void (setAttr(element, 'data-disclosure', opts.id), setAttr(element, 'data-testid', opts.testId), element.classList.toggle('is-uncapped', opts.capped === false));
      void (fillSlot(lead, opts.lead), (wording = { action: opts.action, details: opts.details }));
      const wait = wordedAt + WORDING_MS - performance.now();
      if (wait <= 0) word();
      else if (!rewording) rewording = setTimeout(word, wait);
      void (setText(failed, `${opts.failed ?? 0} failed`), (failed.hidden = !opts.failed), setText(count, opts.count ?? ''), (count.hidden = !opts.count), (meta.hidden = !opts.failed && !opts.count));
      const wanted = opts.rows.map((row) => {
        let holder = holders.get(row);
        if (!holder) holders.set(row, (holder = h('div.wt-sg-row')));
        if (row.parentElement !== holder) place(holder, [row]);
        return holder;
      });
      const atEnd = shown.isOpen() && scroll.scrollTop > 0 && scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 4;
      place(rows, wanted);
      if (atEnd) scroll.scrollTop = scroll.scrollHeight;
      shown.update({ id: opts.id, open: opts.open, toggles: opts.toggles, label: title, enabled: true });
    },
  };
}
export type ToolRowState = 'complete' | 'working' | 'failed' | 'interrupted' | 'pending';
/** One part of an open row. It is built once per key; `update` runs on the kept node instead of building it again. */
export type ToolSection = { key: string; build: () => HTMLElement | null; update?: (node: HTMLElement) => void };
export type ToolRowOptions = DisclosureState & {
  icon?: ToolGlyph;
  verb: string;
  subject?: string;
  chip?: boolean;
  chipEnd?: Slot | null;
  subjectTitle?: string;
  state: ToolRowState;
  failedLabel?: string;
  hideFailedWhenOpen?: boolean;
  headerEnd?: Slot | null;
  headerAlways?: Slot | null;
  status?: string;
  hint?: string;
  dense?: boolean;
  body?: () => ToolSection[];
  onActivate?: () => void;
  testId: string;
};
export type ToolRow = { element: HTMLElement; update: (opts: ToolRowOptions) => void };
export function createToolRow(): ToolRow {
  let now: ToolRowOptions | undefined;
  const glyph = h('span.wt-tr-icon');
  const verb = h('span.wt-tr-verb');
  const subject = h('span.wt-tr-subject');
  const chipEnd = h('span.wt-tr-chip-end');
  const title = h('span.wt-tr-title', {}, subject, chipEnd);
  const hint = h('span.wt-tr-hint');
  const caret = h('span.wt-caret', { 'aria-hidden': 'true' }, toolGlyph('chevronDown', 12));
  const trigger = h('button.wt-tr-trigger', { type: 'button' }, glyph, verb, title, hint, caret);
  const openEnd = h('span.wt-tr-end.is-open-only');
  const end = h('span.wt-tr-end');
  const state = h('span.wt-tr-state');
  const head = h('div.wt-tr-head', {}, trigger, openEnd, end, state);
  const box = h('div.wt-tr-box');
  const content = h('div.wt-tr-content', {}, box);
  const element = h('div.wt-tr', {}, head, content);
  const sections = new Map<string, HTMLElement | null>();
  const fill = () => {
    const wanted = now?.body?.() ?? [];
    const keep = new Set(wanted.map(({ key }) => key));
    for (const key of sections.keys()) if (!keep.has(key)) sections.delete(key);
    for (const { key, build, update } of wanted) {
      const kept = sections.get(key);
      if (kept) update?.(kept);
      else if (!sections.has(key)) sections.set(key, build());
    }
    place(
      box,
      wanted.flatMap(({ key }) => sections.get(key) ?? []),
    );
  };
  const shown = disclosure(element, trigger, content, fill);
  trigger.addEventListener('click', () => {
    if (!now?.body) now?.onActivate?.();
  });
  return {
    element,
    update(opts) {
      now = opts;
      const interactive = !!opts.body && opts.state !== 'pending';
      const label = opts.status ?? (opts.state === 'failed' ? (opts.failedLabel ?? 'Error') : opts.state === 'interrupted' ? 'interrupted' : opts.state === 'pending' ? 'Pending review' : '');
      void (setAttr(element, 'data-disclosure', opts.id), setAttr(element, 'data-testid', opts.testId));
      for (const name of ['complete', 'working', 'failed', 'interrupted', 'pending']) void (element.classList.toggle(`is-${name}`, opts.state === name), state.classList.toggle(`is-${name}`, opts.state === name));
      void (element.classList.toggle('is-dense', !!opts.dense), head.classList.toggle('is-interactive', interactive), title.classList.toggle('wt-tr-chip', !!opts.chip && !!opts.subject));
      const { icon } = opts;
      void (fillSlot(glyph, icon && { key: icon, build: () => toolGlyph(icon, 14) }), setText(verb, opts.verb), (verb.hidden = !opts.verb));
      void (setText(subject, opts.subject ?? ''), (subject.title = opts.subjectTitle ?? opts.subject ?? ''), (title.hidden = !opts.subject), fillSlot(chipEnd, opts.chip ? opts.chipEnd : null));
      void (setText(hint, opts.hint ?? ''), (hint.hidden = !opts.hint), (caret.hidden = !interactive));
      void (fillSlot(openEnd, opts.headerEnd), fillSlot(end, opts.headerAlways));
      void (setText(state, label), (state.hidden = !label), state.classList.toggle('hides-open', !!opts.hideFailedWhenOpen));
      const active = interactive || !!opts.onActivate;
      void ((trigger.disabled = !active), setAttr(trigger, 'tabindex', active ? null : '-1'));
      shown.update({ id: opts.id, open: opts.open, toggles: opts.toggles, label: [opts.verb, opts.subject].filter(Boolean).join(' '), enabled: interactive });
    },
  };
}
