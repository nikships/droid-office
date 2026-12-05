import type { ServerMsg } from '../../shared/protocol';
import { h, openModal, toast } from './dom';
import { guestCountText, LIMITED_TEXT, limitedPage, linkEnded, switchEnabled, transportView, type ShareState } from './guest-links-model';
import { call, shareState, shareSummary, type Fail } from './guest-links/api';
import { createShareAuditList } from './guest-links/audit-list';
import { createShareForm } from './guest-links/create-form';
import { createShareLinksList } from './guest-links/links-list';
import { icon } from './icons';
import { toggle, windowHeader } from './kit';

// The 🔗 Share window: the external-sharing switch, new share links, the links with their live guests,
// and what guests changed. Any owner page may read it; `GuestLinksState.manage` says how much it may
// change. `full` (the office's own page on its own machine) does everything; `limited` (the owner's
// other pages) may revoke links and turn sharing off, but not create links or turn sharing on, so the
// window hides those there. The secret link lives in this window's DOM only while it shows it: never
// in storage or logs.

export { shareState, shareSummary };

/** What the window hears from the office: `guestLinks.changed` pushes, and a fresh welcome after a reconnect. */
export interface ShareFeed {
  onMessage(fn: (msg: ServerMsg) => void): () => void;
}

/** Opens the Share window. `onChange` hears the state whenever it's read again. */
export function openShare(feed: ShareFeed, onChange?: (state: ShareState | string) => void) {
  const controls = shareControls(feed, undefined, onChange);
  const footer = h('footer', {}, h('span.grow', {}, 'Guests never reach Settings, pairing or sharing. Revoking a link or turning sharing off disconnects its guests at once.'));
  const el = h('div.modal.lg.share', { role: 'dialog', 'aria-label': 'Share' }, windowHeader('🔗 Share', 'Secret links that open the web companion for people outside your tailnet'), h('div.body', {}, controls.el), footer);
  openModal(el, { doing: '🔗 managing share links', onClose: controls.dispose });
}

/** With a floor, show the compact invite form in chat instead of the full Settings view. */
export function shareControls(feed: ShareFeed, floorId?: string, onChange?: (state: ShareState | string) => void) {
  let last: ShareState | undefined;
  let disposed = false;
  let stopped = false;
  let busy = false;
  let poll: ReturnType<typeof setTimeout> | undefined;

  // ---- The switch ------------------------------------------------------------------------------
  const sw = toggle({
    label: 'External sharing',
    bare: true,
    disabled: true,
    onChange: async (on) => {
      if (on) return void setOn(true);
      sw.input.checked = true;
      const { confirmDialog } = await import('./prompt');
      if (disposed) return;
      const guests = last?.guests ?? 0;
      confirmDialog(
        'Turn off external sharing?',
        `${guests ? `${guestCountText(guests)} now. Every one` : 'Every connected guest'} is disconnected at once, and no share link opens until you turn sharing back on. Links that haven’t expired or been revoked work again then.`,
        'Turn off',
        () => void setOn(false),
      );
    },
  });
  const pill = h('span.pill');
  const heroText = h('small');
  const heroExtra = h('div.share-origin');
  const enable = h('button.btn.accent', { type: 'button', onclick: () => void setOn(true) }, icon('link', 14), 'Turn on sharing');
  const hero = h('section.share-hero', {}, h('span.share-hero-icon', {}, icon('globe', 24)), h('div.share-hero-text', {}, h('div.share-hero-title', {}, h('b', {}, 'External sharing'), pill), heroText, heroExtra), sw, floorId && enable);
  const status = h('p.note', { role: 'status', 'aria-live': 'polite' }, 'Checking sharing…');

  const fail = (text: string, final = false) => {
    stopped ||= final;
    status.textContent = text;
    status.className = 'note bad';
    if (final) {
      sections.classList.add('hidden');
      hero.classList.add('hidden');
      linksUI.clearTick();
      clearTimeout(poll);
    }
  };
  /** Only a lost session ends the window; anything else (a 403 included) shows the office's own words. */
  const finalFail = (r: Fail): boolean => {
    if (r.status === 401) {
      fail('The office restarted: reopen it from the join link in its terminal.', true);
      return true;
    }
    return false;
  };

  const sharedDeps = {
    floorId,
    getState: () => last,
    isBusy: () => busy,
    setBusy: (next: boolean) => {
      busy = next;
    },
    isDisposed: () => disposed,
    isStopped: () => stopped,
    finalFail,
    onState: (state: ShareState) => paint(state),
    onReload: () => void load(),
  };

  const createForm = createShareForm(sharedDeps);
  const linksUI = createShareLinksList(sharedDeps);
  const auditUI = createShareAuditList(sharedDeps);

  const sections = h(
    'div.stack.loose.share-sections.hidden',
    {},
    floorId && linksUI.manageLinks,
    createForm.section,
    !floorId && h('section.section', {}, h('div.eyebrow', {}, h('span.no', {}, '02'), 'Share links', linksUI.linksCount), linksUI.linksList),
    !floorId && h('section.section', {}, h('div.eyebrow', {}, h('span.no', {}, '03'), 'Guest activity'), auditUI.auditNote, auditUI.auditList, h('div.row.share-more', {}, auditUI.auditMore)),
  );
  const el = h('div.stack.loose', {}, hero, status, sections);
  hero.classList.add('hidden');

  const paintHero = (state: ShareState) => {
    const view = transportView(state.on, state.transport);
    sw.input.checked = state.on;
    sw.input.disabled = busy || !switchEnabled(state);
    const canEnable = !!floorId && !state.on && switchEnabled(state);
    sw.classList.toggle('hidden', canEnable);
    enable.classList.toggle('hidden', !canEnable);
    enable.disabled = busy;
    sw.title = switchEnabled(state) ? '' : (state.transport.locked ?? (limitedPage(state) ? LIMITED_TEXT : ''));
    pill.className = `pill share-pill ${view.tone}`;
    pill.textContent = view.pill;
    heroText.textContent = view.text;
    if (canEnable && !state.transport.reason)
      heroText.textContent = state.links.some((l) => !linkEnded(l)) ? 'Turning sharing on will also reopen existing links that haven’t expired or been revoked.' : 'Turn on sharing to invite someone to this floor with a private link.';
    else if (floorId && view.origin) heroText.textContent = 'Anyone with a link can join with the access you choose.';
    const extra: Node[] = [];
    if (view.origin && !floorId) extra.push(h('code', { title: view.origin }, view.origin));
    if (view.fixUrl) extra.push(h('a', { href: view.fixUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Fix this in Tailscale', icon('external', 12)));
    heroExtra.replaceChildren(...extra);
    heroExtra.classList.toggle('hidden', !extra.length);
    hero.classList.toggle('off', !state.on);
  };

  const paint = (state: ShareState) => {
    last = state;
    sections.classList.remove('hidden');
    hero.classList.remove('hidden');
    paintHero(state);
    createForm.paint(state);
    linksUI.paint(state);
    linksUI.scheduleTick();
    clearTimeout(poll);
    // The transport says when it's done publishing, but poll too in case that push is missed.
    if (state.on && state.transport.status === 'starting') poll = setTimeout(() => void load(), 2000);
    onChange?.(state);
  };

  const load = async () => {
    if (disposed || stopped) return;
    const r = await call<ShareState>('GET', '/api/guest-links');
    if (disposed) return;
    if (!r.ok) {
      if (!finalFail(r)) {
        fail(r.error);
        clearTimeout(poll);
        poll = setTimeout(() => void load(), 3000);
      }
      return;
    }
    status.className = 'note hidden';
    status.textContent = '';
    const focusName = !floorId && !last && document.activeElement === document.body;
    paint(r.data);
    if (focusName) createForm.focusName();
  };

  const setOn = async (on: boolean) => {
    if (disposed || busy) return;
    busy = true;
    sw.input.disabled = enable.disabled = true;
    const r = await call<ShareState>('PUT', '/api/guest-links', { on });
    busy = false;
    if (disposed) return;
    if (!r.ok) {
      if (!finalFail(r)) fail(r.error);
      if (last) paint(last);
      // A refusal can mean this page's rights changed: read them again.
      void load();
      return;
    }
    toast(on ? '🔗 External sharing on' : '🔗 External sharing off: every guest was disconnected', 'info');
    paint(r.data);
  };

  const off = feed.onMessage((msg) => {
    if (msg.t === 'guestLinks.changed') {
      void load();
      if (msg.audit) void auditUI.load('refresh');
    } else if (msg.t === 'welcome') {
      // Back after a reconnect (or an office restart): whatever changed meanwhile was not pushed here.
      void load();
      void auditUI.load('refresh');
    }
  });

  if (!floorId) auditUI.paint();
  void load();
  void auditUI.load('refresh');
  return {
    el,
    dispose() {
      disposed = true;
      off();
      clearTimeout(poll);
      createForm.dispose();
      linksUI.dispose();
    },
  };
}
