import type { GhCheck, GhComment, GhLabel } from '../../../shared/protocol';
import type { Net } from '../../net';
import { AVATAR_COLORS, words } from '../../state';
import { h, timeAgo } from '../dom';
import { emptyState } from '../kit';
import { markdown } from '../markdown';
import { DRAFT_KEY, commentWaiters, pref, savePref } from './api';

/** A label in its own color, with text that stays readable on dark ones. */
export function labelChip(l: GhLabel) {
  const n = parseInt(l.color.slice(1), 16);
  const lum = Number.isNaN(n) ? 1 : (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  const chip = h('span.label', { class: lum < 0.55 ? 'dark' : '' }, l.name);
  chip.style.setProperty('--label', l.color);
  return chip;
}

export function avatar(name: string) {
  let x = 0;
  for (const ch of name) x = (x * 31 + ch.charCodeAt(0)) | 0;
  const el = h('span.gh-avatar', { 'aria-hidden': 'true' }, (name[0] ?? '?').toUpperCase());
  el.style.setProperty('--avatar', AVATAR_COLORS[Math.abs(x) % AVATAR_COLORS.length]);
  // A GitHub login has a public picture; the initial on its color shows under it and stays if it can't load.
  if (words().site === 'GitHub' && /^[A-Za-z0-9-]+(\[bot\])?$/.test(name)) {
    const img = h('img', { src: `https://github.com/${encodeURIComponent(name.replace(/\[bot\]$/, ''))}.png?size=48`, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => img.remove());
    el.append(img);
  }
  return el;
}

/** A callout under a form: what's happening (with a spinner) or what went wrong. Hidden while empty. */
export function setNote(el: HTMLElement, kind: 'info' | 'bad' | 'good' | 'warn' | null, ...children: (Node | string)[]) {
  el.className = kind ? `note ${kind}` : 'note hidden';
  el.replaceChildren(...children);
}

/** A row in the side column of an issue or PR window: an eyebrow and what it holds. */
export function sideSection(title: string, ...content: (Node | string | null)[]) {
  return h('section.gh-side-sec', {}, h('div.eyebrow', {}, title), ...content.filter((c): c is Node | string => c != null));
}

/**
 * The action bar of an issue or PR window: groups of buttons that each stay on one line, with a
 * hairline between groups. On a narrow window whole groups wrap to the next row.
 */
export function actionGroups(...groups: (HTMLElement | null)[][]): HTMLElement[] {
  return groups
    .map((g) => g.filter((b): b is HTMLElement => b !== null))
    .filter((g) => g.length)
    .map((g) => h('div.gh-group', {}, ...g));
}

/** A file tree row indented `depth` levels. */
export function depthOf(depth: number, row: HTMLElement): HTMLElement {
  row.style.setProperty('--depth', String(depth));
  return row;
}

export function when(iso: string, url?: string) {
  const title = iso ? new Date(iso).toLocaleString() : '';
  return url ? h('a.when', { href: url, target: '_blank', rel: 'noopener noreferrer', title }, timeAgo(iso)) : h('span.when', { title }, timeAgo(iso));
}

export const REVIEW_BADGE: Record<string, [string, string]> = {
  APPROVED: ['✅ approved', 'ok'],
  CHANGES_REQUESTED: ['🛠 requested changes', 'bad'],
  COMMENTED: ['💬 reviewed', ''],
  DISMISSED: ['review dismissed', 'muted'],
};

export function commentCard(c: GhComment, itemUrl: string, verb: string, badge?: [string, string]) {
  return h(
    'article.gh-card',
    { class: badge?.[1] ? `is-${badge[1]}` : '' },
    h('header', {}, avatar(c.author), h('b', {}, c.author), h('span', {}, verb), when(c.createdAt, c.url), badge ? h('span.gh-badge', { class: badge[1] }, badge[0]) : null),
    c.body.trim() || !badge ? markdown(c.body, itemUrl) : null,
  );
}

/** Drops the nulls of optional pieces, for replaceChildren. */
export function nodes(...xs: (Node | string | null | undefined)[]): (Node | string)[] {
  return xs.filter((x): x is Node | string => x != null);
}

export function spinnerRow(text: string) {
  return h('div.gh-loading', {}, h('span.spinner'), text);
}

export function errorBox(text: string, retry?: () => void) {
  const box = emptyState('⚠️', `Couldn't load from ${words().site}`, text, retry ? h('button.btn', { type: 'button', onclick: retry }, 'Try again') : undefined);
  box.classList.add('gh-error');
  return box;
}

const CHECK_ICON: Record<GhCheck['state'], string> = { pass: '✅', fail: '❌', pending: '🟡', skip: '⚪' };

export function stateOf(it: { state: string; isDraft?: boolean }): [string, string] {
  if (it.state === 'MERGED') return ['merged', 'merged'];
  if (it.state === 'CLOSED') return ['closed', 'offline'];
  return it.isDraft ? ['draft', 'idle'] : ['open', 'working'];
}

export function checksList(checks: GhCheck[]) {
  const order: GhCheck['state'][] = ['fail', 'pending', 'pass', 'skip'];
  const sorted = [...checks].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  return h('ul.gh-checks', {}, ...sorted.map((c) => h('li', {}, h('span', { 'aria-label': c.state }, CHECK_ICON[c.state]), c.url ? h('a', { href: c.url, target: '_blank', rel: 'noopener noreferrer' }, c.name) : h('span', {}, c.name))));
}

// ---- Comment box --------------------------------------------------------------------------------

export interface CommentBox {
  el: HTMLElement;
  /** Names the GitHub or GitLab account the comment goes out as, once the window knows it. */
  setViewer(login: string): void;
  /** Stops waiting for an answer; the window closed. */
  dispose(): void;
}

/**
 * Where you comment on an issue or a PR's conversation. It goes out through the server's gh or glab, so
 * as that account rather than as you. The draft is kept per item until it is posted, so Esc or a
 * closed window doesn't lose it.
 */
export function commentBox(kind: 'issue' | 'pull', number: number, itemUrl: string, net: Net, onPosted: (c: GhComment) => void): CommentBox {
  const draftKey = `${DRAFT_KEY}${itemUrl}`;
  const waitKey = `${kind}#${number}`;
  let busy = false;
  let timer = 0;
  const ta = h('textarea.input', { rows: 4, placeholder: 'Leave a comment. Markdown works.', 'aria-label': 'Comment' }) as HTMLTextAreaElement;
  ta.value = pref<string>(draftKey, '');
  const shown = h('div.gh-compose-preview.hidden');
  const write = h('button.btn.sm.on', { type: 'button' }, 'Write');
  const preview = h('button.btn.sm', { type: 'button' }, 'Preview');
  const who = h('span.grow', {}, `Posts to ${words().site} as the office's ${words().cli} account`);
  const postText = h('span', {}, 'Comment');
  const post = h('button.btn.primary', { type: 'button', title: 'Post it (⌘/Ctrl+Enter)' }, postText, h('span.key', {}, '⌘↵'));
  const result = h('div.note.bad.hidden');
  const el = h('article.gh-card.gh-compose', {}, h('header', {}, h('b', {}, 'Add a comment'), h('span.grow'), h('div.seg', {}, write, preview)), h('div.gh-compose-body', {}, ta, shown, result), h('div.gh-compose-foot', {}, who, post));

  const sync = () => {
    post.disabled = busy || !ta.value.trim();
    ta.readOnly = busy;
    postText.textContent = busy ? 'Posting…' : 'Comment';
  };
  const saveDraft = () => {
    if (ta.value) savePref(draftKey, ta.value);
    else
      try {
        localStorage.removeItem(draftKey);
      } catch {
        // storage blocked
      }
  };
  const setPreview = (on: boolean) => {
    write.classList.toggle('on', !on);
    preview.classList.toggle('on', on);
    ta.classList.toggle('hidden', on);
    shown.classList.toggle('hidden', !on);
    if (on) shown.replaceChildren(ta.value.trim() ? markdown(ta.value, itemUrl) : h('p.gh-quiet', {}, 'Nothing to preview.'));
    else ta.focus();
  };
  const fail = (text: string) => setNote(result, 'bad', text);
  const settle = () => {
    commentWaiters.delete(waitKey);
    clearTimeout(timer);
    busy = false;
  };
  const submit = () => {
    const body = ta.value;
    if (busy || !body.trim()) return;
    busy = true;
    result.classList.add('hidden');
    sync();
    commentWaiters.set(waitKey, (msg) => {
      settle();
      if (msg.comment) {
        ta.value = '';
        saveDraft();
        setPreview(false);
        onPosted(msg.comment);
      } else fail(msg.error ?? `${words().site} did not take the comment`);
      sync();
    });
    // The office drops messages while it's disconnected, and then no answer comes.
    timer = window.setTimeout(() => {
      settle();
      fail('No answer from the office. Reload the conversation to see whether the comment went through before posting it again.');
      sync();
    }, 45_000);
    net.send({ t: 'gh.comment', kind, number, body });
  };

  ta.addEventListener('input', () => (saveDraft(), sync()));
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      submit();
    }
  });
  write.addEventListener('click', () => setPreview(false));
  preview.addEventListener('click', () => setPreview(true));
  post.addEventListener('click', submit);
  sync();
  return {
    el,
    setViewer(login) {
      if (login) who.textContent = `Posts to ${words().site} as @${login}`;
    },
    dispose: settle,
  };
}
