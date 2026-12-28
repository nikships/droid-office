import type { Project } from '../../shared/projects';
import type { WorkerInfo } from '../../shared/protocol';
import { draftKey } from '../browser-session';
import { mountProjectCanvas } from '../project-canvas';
import { store } from '../state';
import { withToken } from '../token';
import { h, toast } from '../ui/dom';
import { icon } from '../ui/icons';
import { btn } from '../ui/kit';
import { mdIcon, strokeSvg } from '../ui/svg/dom';
import type { DashboardConnection } from './connection';
import { dialog, draft, editable, leadFailure, projectControls, rememberDrawerFocus, report, row, workerName, workers, type ProjectWrite } from './project-controls';
import { projectStart } from './project-start';
import { read, remember } from './storage';
import '../styles/dashboard-projects.css';

function status(p: Project) {
  if (p.archived) return 'Archived';
  if (p.status !== 'active') return { paused: 'Paused', accepted: 'Complete', review: 'Ready for review' }[p.status];
  const team = new Set([p.leadId, ...p.members.map((m) => m.workerId)]);
  return leadFailure(p) || workers(p.floorId).some((w) => team.has(w.id) && w.status === 'needs_input') || p.members.some((m) => m.status === 'blocked' || m.status === 'failed') ? 'Needs you' : 'Active';
}

export function createProjects(connection: DashboardConnection, entry: URLSearchParams, enter: () => void, openThread: (worker: string, floor: string) => void) {
  const phone = matchMedia('(max-width: 800px)');
  const tab = h(
    'button.dash-floor-chip.pj-tab',
    {
      type: 'button',
      hidden: true,
      onclick: () => {
        active = true;
        enter();
      },
    },
    strokeSvg('<path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/>'),
    'Projects',
  );
  const links = h('nav', { 'aria-label': 'Projects' });
  const keys = h(
    'details.dash-keys-fold',
    {},
    h('summary', {}, 'Keyboard shortcuts', icon('chevron', 12)),
    h(
      'div.dash-keys',
      {},
      ...['⌘ N|New project', '⌘ K|Switch floors', '⌘ ↵|Start project', '↵|Send message', 'Esc|Close dialog'].map((pair) => {
        const [key, label] = pair.split('|');
        return h('span', {}, h('span.key', {}, key), label);
      }),
    ),
  );
  const sidebarStart = btn('New project', () => start(), 'pj-new');
  sidebarStart.prepend(icon('plus', 14));
  const libraryStart = btn('New project', () => start(), 'accent');
  const side = h('aside.pj-side', {}, links, h('footer', {}, sidebarStart, keys));
  const header = h('div.pj-header');
  const loader = h('div.pj-loading', { role: 'status' }, icon('cube', 22), 'Loading projects…');
  const error = h('div.note.warn', { role: 'alert', hidden: true });
  const main = h('main', { id: 'project-detail', tabindex: -1 }, header, error);
  const shade = h('button.pj-shade', { 'aria-label': 'Close sidebar', onclick: toggleSide });
  const el = h('div.pj-shell', { hidden: true }, side, shade, main);
  let active = false;
  let sideOpen = !phone.matches;
  let initial = entry.get('projects') === '1' || entry.has('promote');
  let promotion = entry.get('promote');
  let projects: Project[] = [];
  let page = '';
  let loaded = false;
  let etag = '';
  let loading = false;
  let epoch = 0;
  let stamp = '';
  let form: ReturnType<typeof projectStart> | undefined;
  let canvas: ReturnType<typeof mountProjectCanvas> | undefined;
  let mounted = '';
  let draftId = '';
  const surface = h('div.pj-surface');
  const compose = h('div.pj-compose');
  const delivery = h('div.note.warn', { role: 'alert', hidden: true });
  let composerSize: ResizeObserver | undefined;
  const pending = new Set<string>();
  const allowed = () => connection.abilities.owner && connection.status.authorized && !connection.guestToken;
  const current = () => projects.find((p) => p.id === page);
  const write: ProjectWrite = async (p, body) => {
    const id = p?.id ?? '';
    const session = epoch;
    if (!allowed() || !connection.live()) throw new Error('Reconnect to the office before sending.');
    if (pending.has(id)) throw new Error('Wait for the previous change to finish.');
    pending.add(id);
    try {
      const res = await fetch(withToken(`/api/projects${p ? `/${encodeURIComponent(id)}` : ''}`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: p?.revision, ...body }),
        signal: AbortSignal.timeout(60000),
      });
      const result = await res.json();
      if (epoch !== session || !allowed()) throw new Error('The office session changed.');
      if (!res.ok || !result.project) {
        if (res.status === 409) void refresh();
        throw new Error(result.error || 'Project change refused.');
      }
      const next: Project = result.project;
      if (!projects.some((item) => item.id === next.id && item.revision > next.revision)) projects = [next, ...projects.filter((item) => item.id !== next.id)];
      etag = '';
      if (active && p) render();
      return next;
    } finally {
      pending.delete(id);
    }
  };
  const controls = projectControls(() => projects, write, openThread);
  async function refresh() {
    if (loading || !allowed() || !connection.live() || !active || document.hidden) return;
    const session = epoch;
    const before = projects;
    loading = true;
    try {
      const res = await fetch(withToken('/api/projects'), { cache: 'no-store', headers: etag ? { 'If-None-Match': etag } : {}, signal: AbortSignal.timeout(15000) });
      const data = res.status === 304 ? undefined : await res.json();
      if (session !== epoch || !allowed() || projects !== before) return;
      if (res.status !== 304) {
        if (!res.ok || !Array.isArray(data.projects)) throw new Error(data.error || 'Projects unavailable.');
        etag = res.headers.get('etag') ?? '';
        projects = data.projects;
        if (surface.isConnected && !current()) {
          clearPage();
          page = 'all';
        }
        loaded = true;
      }
      error.hidden = true;
      if (!active) return;
      if (promotion) {
        const id = promotion;
        promotion = null;
        for (const f of store.floors) {
          const worker = workers(f.id).find((w) => w.id === id);
          if (worker) return promote(worker, f.id);
        }
        toast('That worker is no longer available.', 'warn');
      }
      if (!page) page = projects.find((p) => p.id === read('droid-office.project'))?.id ?? (projects.length ? 'all' : 'new');
      render();
    } catch (e) {
      if (session !== epoch) return;
      loader.remove();
      error.hidden = false;
      error.replaceChildren(
        e instanceof SyntaxError ? 'Could not load projects.' : e instanceof Error ? e.message : 'Projects unavailable.',
        btn('Retry', () => void refresh(), 'sm'),
      );
    } finally {
      loading = false;
    }
  }
  setInterval(() => void refresh(), 3000);
  function drawer() {
    side.hidden = page === 'new' || (phone.matches && !sideOpen);
    side.inert = !sideOpen;
    shade.hidden = side.hidden || !phone.matches;
    main.inert = !shade.hidden;
  }
  function toggleSide() {
    if (page === 'new') return;
    sideOpen = !sideOpen;
    drawer();
    enter();
    if (sideOpen) links.querySelector('button')?.focus({ preventScroll: true });
    else main.focus();
  }
  phone.onchange = () => {
    sideOpen = !phone.matches;
    drawer();
    if (active) enter();
  };
  el.onkeydown = (e) => {
    if (shade.hidden) return;
    if (e.key === 'Escape') toggleSide();
    if (e.key === 'Tab') {
      const first = side.querySelector('button');
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        shade.focus();
      } else if (!e.shiftKey && document.activeElement === shade) {
        e.preventDefault();
        first?.focus();
      }
    }
  };
  function sync() {
    tab.hidden = !allowed();
    if (tab.hidden && (active || loaded || loading)) {
      active = false;
      epoch++;
      loaded = false;
      projects = [];
      page = stamp = etag = '';
      clearPage();
      links.replaceChildren();
    }
    if (initial && !tab.hidden && connection.live()) {
      initial = false;
      active = true;
    }
    const opening = active && el.hidden;
    el.hidden = !active;
    tab.classList.toggle('on', active);
    if (active) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
    if (!active) return;
    drawer();
    if (opening) {
      form?.goal.focus({ preventScroll: true });
      void refresh();
    }
    if (loaded || page) render();
    else if (error.hidden && !loader.isConnected) header.replaceChildren(loader);
  }
  function clearPage() {
    canvas?.destroy();
    composerSize?.disconnect();
    canvas = form = undefined;
    mounted = draftId = '';
    surface.replaceChildren();
    compose.replaceChildren();
    main.replaceChildren(header, error);
    header.replaceChildren();
  }
  function navigate(next: string) {
    if (page !== next) clearPage();
    page = next;
    promotion = null;
    if (phone.matches) sideOpen = false;
    remember('droid-office.project', current()?.id ?? '');
    stamp = '';
    render();
    drawer();
    if (phone.matches && active) enter();
    if (!form) main.focus({ preventScroll: true });
  }
  function creationForm(worker?: WorkerInfo, floor = store.floor ?? '') {
    const fromSidebar = document.activeElement === sidebarStart;
    const previous = page === 'archive' ? 'archive' : 'all';
    const cancel = () => {
      navigate(previous);
      (fromSidebar && sideOpen ? sidebarStart : libraryStart).focus();
    };
    return projectStart(() => projects, write, navigate, cancel, floor, worker);
  }
  function start(worker?: WorkerInfo, floor = store.floor ?? '') {
    const next = creationForm(worker, floor);
    clearPage();
    page = 'new';
    form = next;
    navigate('new');
  }
  function promote(worker: WorkerInfo, floor: string) {
    const existing = projects.find((p) => p.leadId === worker.id || p.members.some((m) => m.workerId === worker.id));
    active = true;
    if (!loaded) {
      promotion = worker.id;
      enter();
      void refresh();
      return;
    }
    enter();
    if (existing) navigate(existing.id);
    else start(worker, floor);
  }
  function projectRow(p: Project, click = () => navigate(p.id)) {
    const state = status(p);
    const floor = store.floors.find((f) => f.id === p.floorId)?.name;
    const item = row(p.name, [workerName(p, p.leadId), floor].filter(Boolean).join(' · '), click, icon('projectCube', 18));
    item.dataset.nav = p.id;
    item.append(h('small.pj-state', { 'data-state': state }, state));
    item.title += ` · ${state}`;
    if (p.id === page) item.setAttribute('aria-current', 'page');
    return item;
  }
  function search() {
    const input = h('input.input', { type: 'search', placeholder: 'Search by name or status…', 'aria-label': 'Search projects and workers' });
    const results = h('div');
    const modal = dialog('Find a project or worker', input, results);
    const filter = () => {
      results.replaceChildren();
      const q = input.value.toLowerCase().trim();
      for (const p of projects) {
        if ([p.name, status(p), p.goal].join(' ').toLowerCase().includes(q))
          results.append(
            projectRow(p, () => {
              modal.close();
              navigate(p.id);
            }),
          );
        for (const id of [p.leadId, ...p.members.map((m) => m.workerId)]) {
          const name = workerName(p, id);
          if (q && name.toLowerCase().includes(q))
            results.append(
              row(
                name,
                p.name,
                () => {
                  modal.close();
                  navigate(p.id);
                  openThread(id, p.floorId);
                },
                icon('bot'),
              ),
            );
        }
      }
      if (!results.childElementCount) results.append(h('p.pj-empty', {}, 'No matching projects or workers. Try a name or status.'));
    };
    input.oninput = filter;
    input.onkeydown = (e) => {
      if (e.isComposing) return;
      const first = results.querySelector('button');
      if (e.key === 'Enter') {
        e.preventDefault();
        first?.click();
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        first?.focus();
      }
    };
    filter();
  }
  function composer(p: Project, unavailable: boolean) {
    const key = draftKey(p.floorId, `project:${p.id}:message:${p.leadId}`);
    const label = `Message ${workerName(p, p.leadId)}`;
    const input = draft(key, label);
    input.rows = 1;
    input.placeholder = unavailable ? 'Draft a message…' : `${label}…`;
    const send = btn(icon('arrowUp'), () => void submit(), 'accent icon', { 'aria-label': 'Send message' });
    function resize() {
      input.style.height = 'auto';
      input.style.height = `${input.scrollHeight}px`;
      send.disabled = unavailable || input.readOnly || !input.value.trim();
    }
    async function submit() {
      const target = current();
      if (!target || target.id !== p.id || target.leadId !== p.leadId || send.disabled) return;
      const text = input.value;
      input.readOnly = true;
      send.replaceChildren(icon('clock'));
      send.setAttribute('aria-busy', 'true');
      resize();
      try {
        await write(target, { type: 'message', text });
        if (read(key) === text) remember(key, '');
        input.value = '';
        toast('Message queued.');
      } catch (e) {
        report(e);
      } finally {
        send.replaceChildren(icon('arrowUp'));
        send.removeAttribute('aria-busy');
        input.readOnly = false;
        resize();
      }
    }
    input.oninput = resize;
    input.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        void submit();
      }
    };
    compose.replaceChildren(h('div.pj-box', {}, icon('bot', 20), input, send));
    let width = 0;
    composerSize = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return;
      width = entry.contentRect.width;
      if (width) resize();
    });
    composerSize.observe(input);
  }
  function render() {
    const p = current();
    form?.refresh();
    const next = JSON.stringify([page, projects.map((item) => [item.id, item.revision, status(item), workerName(item, item.leadId)]), p?.members.map((m) => workerName(p, m.workerId))]);
    if (next === stamp) return;
    stamp = next;
    const restore = rememberDrawerFocus();
    renderPage(p);
    restore?.();
  }
  function renderPage(p: Project | undefined) {
    const recent = projects.filter((item) => !item.archived);
    links.replaceChildren(
      row('Search', '', search, icon('search')),
      row('All projects', '', () => navigate('all'), icon('projectGrid')),
      row('Archived', '', () => navigate('archive'), icon('projectArchive')),
    );
    if (page === 'all' || page === 'archive') links.children[page === 'all' ? 1 : 2].setAttribute('aria-current', 'page');
    if (recent.length) links.append(h('h2', {}, 'Recent projects'), ...recent.slice(0, 6).map((item) => projectRow(item)));
    if (page === 'new') {
      drawer();
      header.remove();
      form ??= creationForm();
      if (!form.el.isConnected) {
        main.append(form.el);
        form.goal.focus({ preventScroll: true });
      }
      return;
    }
    const home = btn(h('span', {}, 'Projects'), () => navigate('all'), 'sm ghost pj-back', { 'aria-label': 'Back to all projects', title: 'All projects' });
    home.prepend(icon('back', 18));
    header.replaceChildren(home, icon('chevron', 12), h('strong', { title: p?.name }, p?.name ?? (page === 'archive' ? 'Archived' : 'All projects')));
    if (page === 'all') header.replaceChildren(icon('search'), btn('Search projects and workers', search, 'sm ghost'));
    if (!p) {
      const list = projects.filter((item) => item.archived === (page === 'archive'));
      const scroll = main.querySelector('.pj-scroll') ?? h('div.pj-scroll');
      scroll.replaceChildren(
        h(
          'div.pj-library',
          {},
          h('div.pj-library-head', {}, h('h1', {}, page === 'archive' ? 'Archived' : 'All projects'), libraryStart),
          ...list.map((item) => {
            const entry = projectRow(item);
            const event = [...item.history].reverse().find((e) => e.kind !== 'save');
            if (event) {
              const when = new Date(event.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
              const kind = event.kind
                .replace(/([A-Z])/g, ' $1')
                .replace(/_/g, ' ')
                .toLowerCase();
              const who = event.workerId && workerName(item, event.workerId);
              entry.querySelector('span')?.append(h('small.pj-latest', {}, [when, who, kind].filter(Boolean).join(' · ')));
            }
            return entry;
          }),
          !list.length &&
            h(
              'div.pj-empty',
              {},
              icon(page === 'archive' ? 'folder' : 'cube', 28),
              h('strong', {}, page === 'archive' ? 'No archived projects' : 'No projects yet'),
              page === 'archive' ? 'Projects you archive will appear here. You can restore them at any time.' : 'Start with a new lead or turn an existing worker into a project.',
            ),
        ),
      );
      if (!scroll.isConnected) main.append(scroll);
      return;
    }
    const lead = workerName(p, p.leadId);
    const state = status(p);
    header.append(
      state === 'Ready for review' ? btn('Review', () => controls.review(p), 'sm accent', { title: state }) : h('small.pj-state', { 'data-state': state, role: 'status' }, state),
      btn(icon('clock'), () => controls.history(p), 'sm ghost icon', { title: 'Project history', 'aria-label': 'Project history' }),
      btn(mdIcon('more'), () => controls.options(p), 'sm ghost icon', { title: 'Project options', 'aria-label': 'Project options' }),
    );
    const leadLink = row(lead, 'Open lead conversation', () => openThread(p.leadId, p.floorId), icon('message', 18));
    leadLink.dataset.nav = `worker:${p.leadId}`;
    links.append(h('h2', {}, 'In this project'), leadLink);
    for (const m of p.members) {
      const name = workerName(p, m.workerId);
      const person = row(name, m.status ? m.status[0].toUpperCase() + m.status.slice(1) : 'Specialist', () => openThread(m.workerId, p.floorId), icon(m.status === 'done' ? 'check' : 'bot', 18));
      person.dataset.nav = `worker:${m.workerId}`;
      if (m.status === 'blocked' || m.status === 'failed') person.classList.add('pj-urgent');
      links.append(
        h(
          'div.pj-member',
          {},
          person,
          btn(icon('pencil', 14), () => controls.assignment(p, m), 'ghost sm icon', { 'data-nav': `assignment:${m.workerId}`, 'aria-label': `Assignment for ${name}`, title: 'Assignment' }),
        ),
      );
    }
    if (!surface.isConnected) main.append(surface, delivery, compose);
    const failed = leadFailure(p);
    const last = failed ?? p.history.at(-1);
    delivery.hidden = last?.kind !== 'delivery_error';
    if (last?.kind === 'delivery_error') {
      const id = last.workerId ?? p.leadId;
      const warning = h('span', {}, `Could not reach ${workerName(p, id)}: ${last.text}`);
      delivery.replaceChildren(warning);
      if (editable(p) && id === p.leadId)
        delivery.append(
          btn(
            'Retry',
            async () => {
              try {
                await write(p, { type: 'requestUpdate' });
              } catch (e) {
                warning.textContent = e instanceof Error ? e.message : 'Retry failed.';
              }
              void refresh();
            },
            'sm',
          ),
          btn('Replace lead', () => controls.replaceLead(p), 'sm'),
        );
    }
    if (!p.canvas) {
      surface.replaceChildren(
        h(
          'div.pj-library',
          {},
          h('small.pj-label', {}, 'Project brief'),
          h('h1', {}, p.name),
          p.goal !== p.name && h('p.pj-prose', {}, p.goal),
          h(
            'div.pj-wait',
            {},
            icon('cube', 22),
            h('span', {}, editable(p) && delivery.hidden ? 'Waiting for the first canvas' : 'No canvas published', h('small', {}, 'The workspace will appear here when the lead publishes it.')),
            btn('Open thread', () => openThread(p.leadId, p.floorId), 'sm'),
          ),
        ),
      );
    } else if (mounted !== p.id) {
      mounted = p.id;
      canvas = mountProjectCanvas(surface, p, async (action, revision) => {
        const target = current();
        if (!active || !target || target.id !== p.id || target.revision !== revision || !editable(target)) throw new Error('Project changed.');
        await write(target, action.kind === 'restore' ? { type: 'restoreCanvas', canvasRevision: action.revision } : { type: 'canvas', action });
      });
    } else canvas?.update(p);
    const recipient = JSON.stringify([p.leadId, lead, !!failed, editable(p) ? 'compose' : p.revision]);
    if (draftId !== recipient) {
      draftId = recipient;
      composerSize?.disconnect();
      if (editable(p)) composer(p, !!failed);
      else {
        const next = controls.continueProject(p);
        compose.replaceChildren(h('div.pj-locked', {}, icon('lock'), `${state} · Read only`, btn(next.label, next.run, 'sm')));
      }
    }
  }
  return {
    tab,
    el,
    sync,
    toggleSide,
    start,
    promote,
    leave() {
      active = false;
      if (phone.matches) sideOpen = false;
    },
    get active() {
      return active;
    },
    get sideOpen() {
      return sideOpen;
    },
  };
}
