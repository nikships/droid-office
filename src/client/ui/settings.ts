import { SETTINGS_PANES, initialSettingsPane, searchSettings, settingsCards, settingsPaneAfter, settingsPanes, type SettingsPane, type SettingsSurface } from '../../shared/settings-nav';
import type { Net } from '../net';
import { appearanceSettings } from './appearance-settings';
import { claimEscape, h, openModal } from './dom';
import { orchestratorIcon } from './icons';
import { connectionsRows } from './settings/connections';
import { card, group, type OfficeSettings, type SettingsOptions } from './settings/helpers';
import { officeDisplayRows, officeFloorsRows } from './settings/office-display';
import { phoneRows, sharingRows } from './settings/sharing-phone';
import { terminalRows, threadRows } from './settings/thread-terminal';
import { modelsRows, orchestratorRows, subagentsRows, workersRows } from './settings/workers-models';

export type { OfficeSettings, SettingsOptions, SettingsPane };

/** Where Settings was last on each surface, so it opens there again. */
const lastPanes: Partial<Record<SettingsSurface, SettingsPane>> = {};

/**
 * Settings: the categories down the side, the one picked on the right. `surface` decides which
 * categories and settings there are (see SETTINGS_CARDS); the 3D office passes its own rows in `office`.
 */
export function openSettings(net: Net, opts: SettingsOptions) {
  const { surface, first, hireForSetup } = opts;
  const only = opts.surface === 'office' ? officeDisplayRows(opts.office) : undefined;
  const appearance = surface === 'office' ? undefined : appearanceSettings();
  const threadPane = threadRows();
  const terminalPane = terminalRows(net);
  const shown = settingsPanes(surface);
  let closeModal: (() => void) | undefined;
  const workersPane = workersRows(
    net,
    hireForSetup
      ? () => {
          closeModal?.();
          hireForSetup();
        }
      : undefined,
  );
  const modelsPane = modelsRows(net, opts.office);
  const subagentsPane = subagentsRows(net);
  const orchestratorPane = orchestratorRows(net);
  const connectionsPane = connectionsRows(net, surface === 'office');
  const officePane = officeFloorsRows(net, only);

  const panes: Partial<Record<SettingsPane, Node[]>> = {
    ...(only ? { you: only.you, sound: only.sound, graphics: only.graphics } : {}),
    ...(appearance
      ? {
          appearance: [
            group(null, card('Theme', appearance.theme)),
            group('Backdrop', card('Wallpaper', appearance.wallpaper), card('Glass', appearance.glass), card('Motion', appearance.motion)),
            group(null, card('Restore Appearance defaults', appearance.restore)),
          ],
        }
      : {}),
    thread: threadPane.groups,
    terminal: terminalPane.groups,
    workers: workersPane.groups,
    models: modelsPane.groups,
    subagents: subagentsPane.groups,
    orchestrator: orchestratorPane.groups,
    connections: connectionsPane.groups,
    office: officePane.groups,
    ...(shown.some((p) => p.id === 'phone') ? { phone: phoneRows(surface) } : {}),
    sharing: sharingRows(net),
  };

  // The categories down the side, grouped under Personal / Workers / Office, the one picked on the right.
  // On a phone the row is across the top. The search at the top of the side finds a setting by name
  // without knowing its category, and a pick jumps to its row and flashes it.
  const searchInput = h('input.input.settings-search', { type: 'search', placeholder: 'Search settings…', 'aria-label': 'Search settings' }) as HTMLInputElement;
  const results = h('section.settings-pane.settings-results', { 'aria-label': 'Search results' });
  results.classList.add('hidden');
  const nav = h('nav.settings-nav', { role: 'tablist', 'aria-label': 'Settings' }, h('div.settings-search-wrap', {}, searchInput));
  const tabs = new Map<SettingsPane, HTMLButtonElement>();
  const bodies = new Map<SettingsPane, HTMLElement>();
  let navSection = '';
  for (const p of shown) {
    if (p.section !== navSection) {
      navSection = p.section;
      nav.append(h('div.settings-nav-section', { 'aria-hidden': 'true' }, p.section));
    }
    const tab = h(
      'button.settings-tab',
      { type: 'button', role: 'tab', id: `settings-tab-${p.id}`, 'aria-controls': `settings-pane-${p.id}`, onclick: () => show(p.id) },
      h('span.icon', { 'aria-hidden': 'true' }, p.id === 'orchestrator' ? orchestratorIcon(14, { animated: false }) : p.icon),
      h('span', {}, p.label),
    ) as HTMLButtonElement;
    tabs.set(p.id, tab);
    nav.append(tab);
    bodies.set(
      p.id,
      h(
        'section.settings-pane',
        { role: 'tabpanel', id: `settings-pane-${p.id}`, 'aria-labelledby': `settings-tab-${p.id}` },
        h(
          'div.settings-head',
          {},
          h('div.settings-head-row', {}, h('h3', {}, h('span.icon', { 'aria-hidden': 'true' }, p.id === 'orchestrator' ? orchestratorIcon(15, { animated: false }) : p.icon), p.label), h('span.pill', {}, p.scope)),
          h('p', {}, p.blurb),
        ),
        ...(panes[p.id] ?? []),
      ),
    );
  }
  /** Each card's row, by its title, so a search pick can jump to it. Only rows the registry names count. */
  const rowByTitle = new Map<string, { pane: SettingsPane; row: HTMLElement }>();
  {
    const known = new Set<string>(settingsCards(surface).map((c) => c.title));
    for (const [pane, body] of bodies) {
      for (const row of body.querySelectorAll<HTMLElement>('.group-row')) {
        const title = row.querySelector(':scope > .group-label > b')?.textContent ?? '';
        if (known.has(title) && !rowByTitle.has(title)) rowByTitle.set(title, { pane, row });
      }
    }
  }
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  /** Flashes a setting's row. One hidden with the setting it hangs off (Classic rows under Remastered, subagent options while they're off, the epic before Jira is connected) flashes that setting instead. */
  const flashRow = (title: string) => {
    const hit = rowByTitle.get(title);
    if (!hit) return;
    if (lastPane !== hit.pane) show(hit.pane);
    let row = hit.row;
    if (!row.getClientRects().length) {
      // The row the nest hangs off is the nearest setting row before it (another nest, like HDR before Classic's, can sit between).
      let parent = row.closest('.group-nest')?.previousElementSibling;
      while (parent && !parent.matches('.group-row')) parent = parent.previousElementSibling;
      row = parent instanceof HTMLElement && parent.getClientRects().length ? parent : (row.closest('.group')?.querySelector<HTMLElement>(':scope > .group-row') ?? row);
    }
    clearTimeout(flashTimer);
    for (const el of bodies.get(hit.pane)?.querySelectorAll('.group-row.flash') ?? []) el.classList.remove('flash');
    row.classList.add('flash');
    row.scrollIntoView({ block: 'center' });
    flashTimer = setTimeout(() => row.classList.remove('flash'), 2000);
  };
  const remembered = lastPanes[surface];
  let lastPane = remembered && shown.some((p) => p.id === remembered) ? remembered : shown[0].id;
  const show = (id: SettingsPane) => {
    lastPane = lastPanes[surface] = id;
    searchInput.value = '';
    results.classList.add('hidden');
    for (const [t, tab] of tabs) {
      tab.classList.toggle('on', t === id);
      tab.setAttribute('aria-selected', String(t === id));
      tab.tabIndex = t === id ? 0 : -1;
    }
    for (const [t, body] of bodies) body.classList.toggle('hidden', t !== id);
    const pane = bodies.get(id)!;
    pane.scrollTop = 0;
    // On a phone the categories are a row across the top that scrolls sideways.
    tabs.get(id)!.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  const paintSearch = () => {
    const query = searchInput.value.trim();
    if (!query) return show(lastPane);
    const hits = searchSettings(query, surface).filter((hit) => rowByTitle.has(hit.title));
    const paneLabel = new Map(SETTINGS_PANES.map((p) => [p.id, p]));
    results.replaceChildren(
      h(
        'div.settings-head',
        {},
        h('h3', {}, 'Search results'),
        h(
          'p',
          {},
          hits.length
            ? `${hits.length} setting${hits.length === 1 ? ' matches' : 's match'} “${query}”. Pick one to jump to it.`
            : `No settings match “${query}”. Try a setting's name, like ${surface === 'office' ? '“Jira”, “models” or “volume”' : '“models”, “worktree” or “Factory”'}.`,
        ),
      ),
      ...(hits.length
        ? [
            h(
              'div.list.boxed.settings-hit-list',
              {},
              ...hits.map((hit) => {
                const pane = paneLabel.get(hit.pane)!;
                return h(
                  'button.list-row.settings-hit',
                  {
                    type: 'button',
                    onclick: () => {
                      show(hit.pane);
                      flashRow(hit.title);
                    },
                  },
                  h('span.icon', { 'aria-hidden': 'true' }, pane.id === 'orchestrator' ? orchestratorIcon(14, { animated: false }) : pane.icon),
                  h('span.list-main', {}, h('span.list-title', {}, hit.title), h('span.list-meta', {}, `${pane.section} · ${pane.label}`)),
                );
              }),
            ),
          ]
        : []),
    );
    for (const tab of tabs.values()) {
      tab.classList.remove('on');
      tab.setAttribute('aria-selected', 'false');
    }
    for (const body of bodies.values()) body.classList.add('hidden');
    results.classList.remove('hidden');
    results.scrollTop = 0;
  };
  searchInput.addEventListener('input', paintSearch);
  const offSearchEscape = claimEscape(searchInput, () => {
    if (!searchInput.value) return false;
    searchInput.value = '';
    show(lastPane);
    return true;
  });
  nav.addEventListener('keydown', (e) => {
    const next = settingsPaneAfter(lastPane, e.key, surface);
    if (!next) return;
    e.preventDefault();
    show(next);
    tabs.get(next)!.focus();
  });
  const wide = window.matchMedia('(min-width: 721px)');
  const orient = () => nav.setAttribute('aria-orientation', wide.matches ? 'vertical' : 'horizontal');
  orient();
  wide.addEventListener('change', orient);

  const close = h('button.btn.close', { 'aria-label': 'Close' }, '✕');
  const el = h('div.modal.xl.settings', { role: 'dialog', 'aria-label': 'Settings' }, h('header', {}, h('h2', {}, 'Settings'), close), h('div.split.settings-body', {}, nav, ...bodies.values(), results));
  const modal = openModal(el, {
    doing: '⚙️ in settings',
    onClose: () => {
      offSearchEscape();
      clearTimeout(flashTimer);
      wide.removeEventListener('change', orient);
      only?.dispose();
      appearance?.dispose();
      threadPane.dispose();
      terminalPane.dispose();
      workersPane.dispose();
      modelsPane.dispose();
      subagentsPane.dispose();
      orchestratorPane.dispose();
      connectionsPane.dispose();
      officePane.dispose();
    },
  });
  closeModal = () => modal.close();
  show(initialSettingsPane({ surface, first, remembered }));
  close.addEventListener('click', () => modal.close());
  only?.character.addEventListener('click', () => {
    modal.close();
    opts.office?.onCharacter();
  });
}
