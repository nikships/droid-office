import type { Project, ProjectMember } from '../../shared/projects';
import { draftKey } from '../browser-session';
import { projectHistoryText } from '../project-canvas';
import { store } from '../state';
import { h, openModal, toast, type Child } from '../ui/dom';
import { icon, type IconName } from '../ui/icons';
import { disclosure, field, windowHeader } from '../ui/kit';
import { modelPicker } from '../ui/model-picker';
import { droidCatalogue, pickerModel } from '../ui/models';
import { projectPicker } from './project-picker';
import { read, remember } from './storage';

export function activityLabel(kind: string) {
  return kind
    .replace(/([A-Z])/g, ' $1')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
}

export function workers(floor: string) {
  return floor === store.floor ? [...store.workers.values()] : (store.building.get(floor)?.workers ?? []);
}
export function workerName(p: Project, id: string) {
  const name = workers(p.floorId).find((w) => w.id === id)?.name;
  if (name) return name;
  if (id === p.leadId) return 'Project lead';
  const index = p.members.findIndex((m) => m.workerId === id);
  return index < 0 ? id : `Specialist ${index + 1}`;
}
export function editable(p: Project) {
  return !p.archived && (p.status === 'active' || p.status === 'review');
}
export function leadFailure(p: Project) {
  if (!editable(p)) return;
  for (let i = p.history.length - 1; i >= 0; i--) {
    const event = p.history[i];
    if (event.kind === 'delivery_error' && event.workerId === p.leadId) return event;
    if (event.workerId === p.leadId || ['resume', 'reopen', 'message', 'requestUpdate'].includes(event.kind)) return;
  }
}
export function candidates(floor: string, projects: Project[]) {
  const used = new Set(projects.filter((p) => p.floorId === floor).flatMap((p) => [p.leadId, ...p.members.map((m) => m.workerId)]));
  return workers(floor).filter((w) => w.kind === 'agent' && !w.remote && !w.cloud && !w.ssh && !w.lost && !w.lead && !used.has(w.id));
}
export function row(label: string, note: string, click: () => void, mark?: Node) {
  return h('button.pj-row', { type: 'button', onclick: click, title: [label, note].filter(Boolean).join(' · ') }, mark, h('span', {}, h('b', {}, label), note && h('small', {}, note)));
}
export function rememberProjectFocus() {
  const button = document.activeElement;
  const nav = button?.closest('.pj-side nav, .pj-header, .pj-scroll, .pj-compose');
  if (!(button instanceof HTMLButtonElement) || !nav) return;
  const key = button.dataset.nav ?? button.title;
  return () => {
    const buttons = [...nav.querySelectorAll('button')];
    const target = buttons.find((item) => (item.dataset.nav ?? item.title) === key) ?? buttons.find((item) => !item.disabled);
    (target ?? nav.querySelector('textarea'))?.focus({ preventScroll: true });
  };
}
export function dialog(title: string, ...children: Child[]) {
  const opener = document.activeElement;
  const restore = rememberProjectFocus();
  const body = h('div.body.stack', {}, ...children);
  const el = h('div.modal.pj-dialog', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, windowHeader(title), body);
  const modal = openModal(el, {
    onClose: () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
      else restore?.();
    },
  });
  requestAnimationFrame(() => {
    if (el.isConnected) (body.querySelector<HTMLElement>('input,textarea,button:not(:disabled),select,summary') ?? el.querySelector('button'))?.focus({ preventScroll: true });
  });
  return { ...modal, body };
}
export function draft(key: string, label: string, initial = '') {
  const input = h('textarea.input', { 'aria-label': label, rows: 4 });
  input.value = read(key) || initial;
  input.addEventListener('input', () => remember(key, input.value));
  return input;
}
export function report(error: unknown) {
  toast(error instanceof Error ? error.message : 'Could not update project.', 'warn');
}
export type ProjectWrite = (p: Project | undefined, body: Record<string, unknown>) => Promise<Project>;

export function projectControls(all: () => Project[], write: ProjectWrite, openThread: (worker: string, floor: string) => void) {
  function edit(p: Project, title: string, label: string, controls: Child[], submit: () => Record<string, unknown> | undefined, key?: string) {
    const error = h('div.field-error', { role: 'alert' });
    const modal = dialog(title, ...controls, error);
    const save = h(
      'button.btn.accent',
      {
        type: 'button',
        onclick: async () => {
          const body = submit();
          if (!body) {
            const missing = [...modal.body.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input.input, textarea.input')].find((field) => !field.readOnly && !field.value.trim());
            error.textContent = missing ? 'Complete the required fields first.' : 'Choose a lead or a model first.';
            missing?.focus();
            return;
          }
          error.textContent = '';
          save.disabled = true;
          save.textContent = 'Saving…';
          try {
            await write(p, body);
            if (key) remember(key, '');
            modal.close();
          } catch (e) {
            error.textContent = e instanceof Error ? e.message : 'Could not save changes.';
            if (!modal.el.isConnected) report(e);
          } finally {
            save.disabled = false;
            save.textContent = label;
          }
        },
      },
      label,
    );
    modal.body.oninput = () => {
      error.textContent = '';
    };
    const cancel = h('button.btn.ghost', { onclick: modal.close }, 'Cancel');
    modal.el.append(h('footer', {}, cancel, save));
    return { cancel, close: modal.close };
  }
  function brief(p: Project) {
    const key = draftKey(p.floorId, `project:${p.id}:brief`);
    const name = h('input.input', { value: p.name });
    const goal = draft(key, 'What should change?', p.goal);
    const canEdit = editable(p);
    goal.readOnly = !canEdit;
    if (!canEdit) goal.value = p.goal;
    edit(
      p,
      'Edit brief',
      'Update brief',
      [field('Project name', name), field('Goal, scope and success criteria', goal, 'Previous versions stay in project history.')],
      () => {
        const next = name.value.trim();
        if (!next || !goal.value.trim()) return;
        return goal.value.trim() === p.goal ? { type: 'rename', name: next } : { type: 'goal', goal: goal.value.trim(), name: next };
      },
      canEdit ? key : undefined,
    );
  }
  function assignment(p: Project, m: ProjectMember) {
    const key = draftKey(p.floorId, `project:${p.id}:assignment:${m.workerId}`);
    const text = draft(key, 'Assignment', m.assignment);
    const details = [field('Assignment', text), !!m.dependencies?.length && h('p', {}, `Depends on: ${m.dependencies.map((id) => workerName(p, id)).join(', ')}`), m.evidence && disclosure('Worker report', h('p.pj-prose', {}, m.evidence))];
    if (!editable(p)) {
      text.value = m.assignment;
      text.readOnly = true;
      dialog(workerName(p, m.workerId), ...details);
      return;
    }
    edit(p, workerName(p, m.workerId), 'Update assignment', details, () => (text.value.trim() ? { type: 'assign', workerId: m.workerId, assignment: text.value.trim() } : undefined), key);
  }
  function briefDetails(p: Project) {
    const brief = disclosure('Project brief', h('p.pj-prose', {}, p.goal));
    brief.meta.textContent = `Revision ${p.goalRevision}`;
    return brief;
  }
  function history(p: Project) {
    const modal = dialog('Project history', briefDetails(p));
    if (p.canvases.length) {
      const list = h('details.disclosure', {}, h('summary', {}, `Canvas revisions (${p.canvases.length})`));
      const versions = p.history.filter((e) => e.kind === 'publish' || e.kind === 'restoreCanvas');
      for (const c of [...p.canvases].reverse()) {
        const current = c.revision === p.canvas?.revision;
        const event = versions.pop();
        const date = event && new Date(event.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
        const item = row(event?.text || `Canvas ${c.revision}`, [date, current ? 'Current' : editable(p) ? 'Restore this version' : 'Read only'].filter(Boolean).join(' · '), () => {
          modal.close();
          edit(p, `Restore canvas ${c.revision}?`, 'Restore canvas', ['Only the layout changes. Your saved notes, brief, decisions and history stay intact.'], () => ({ type: 'restoreCanvas', canvasRevision: c.revision }));
        });
        item.disabled = current || !editable(p);
        list.append(item);
      }
      modal.body.append(list);
    }
    modal.body.append(h('strong.pj-label', {}, 'Activity'));
    let end = p.history.length;
    const more = h('button.btn', { onclick: page }, 'Show earlier changes');
    function page() {
      const start = Math.max(0, end - 50);
      for (let index = end - 1; index >= start; index--) {
        const event = p.history[index];
        const title = activityLabel(event.kind);
        const time = new Date(event.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
        const text = h('p.pj-prose', {}, event.text);
        const details = event.source || event.text.length > 180 ? h('details', {}, h('summary', {}, `${event.text.slice(0, 90)}…`), text) : undefined;
        if (details && event.source) {
          let loading = false;
          details.ontoggle = async () => {
            if (!details.open || loading) return;
            loading = true;
            text.textContent = 'Loading…';
            try {
              text.textContent = await projectHistoryText(p, index);
              details.ontoggle = null;
            } catch {
              text.textContent = 'Could not load this saved value. Close and reopen the entry to retry.';
              loading = false;
            }
          };
        }
        const lifecycle = ['pause', 'resume', 'archive', 'restore', 'reopen', 'accept'].includes(event.kind);
        modal.body.append(
          h('section.pj-event', {}, h('strong', {}, title), h('small', {}, [event.workerId && workerName(p, event.workerId), time].filter(Boolean).join(' · ')), details ?? ((!lifecycle || event.text !== event.kind) && text)),
        );
      }
      end = start;
      if (end) modal.body.append(more);
      else more.remove();
    }
    page();
  }
  function replaceLead(p: Project) {
    const picker = modelPicker({ label: 'Lead model', placeholder: 'Choose model', models: [], small: true, allowCustom: true });
    const select = projectPicker('New lead', () => {
      picker.element.hidden = !!select.value;
    });
    select.set([{ id: '', name: 'Hire a new lead' }, ...candidates(p.floorId, all())], '');
    void droidCatalogue()
      .then((c) => picker.setModels(c.models.map(pickerModel)))
      .catch(() => toast('Could not load lead models. Check the office connection.', 'warn'));
    edit(p, 'Replace project lead', 'Replace lead', [field('New lead', select.element), picker.element, 'The new lead takes over this project and its history.'], () =>
      select.value ? { type: 'replaceLead', workerId: select.value } : picker.value() ? { type: 'replaceLead', model: picker.value() } : undefined,
    );
  }
  function review(p: Project) {
    const evidence = [...p.history].reverse().find((event) => event.kind === 'review');
    const excluded = p.members.filter((m) => m.status === 'paused');
    const modal = edit(
      p,
      'Review work',
      'Accept work',
      [
        h('strong', {}, `From ${workerName(p, p.leadId)}`),
        h('p.pj-prose', {}, evidence?.text || 'No review notes were recorded.'),
        !!excluded.length && h('div.note.warn', {}, h('strong', {}, 'Paused assignments outside this review'), ...excluded.map((m) => h('p.pj-prose', {}, `${workerName(p, m.workerId)}: ${m.assignment}`))),
        ...p.members.filter((m) => m.evidence && m.status !== 'paused').map((m) => disclosure(workerName(p, m.workerId), h('p.pj-prose', {}, m.evidence))),
        h('small', {}, 'Acceptance marks this project complete. It does not merge or deploy.'),
      ],
      () => ({ type: 'accept' }),
    );
    modal.cancel.replaceWith(
      h(
        'button.btn',
        {
          onclick: () => {
            modal.close();
            const key = draftKey(p.floorId, `project:${p.id}:revise`);
            const text = draft(key, 'What should change?');
            edit(p, 'Request changes', 'Send feedback', [field('What should change?', text)], () => (text.value.trim() ? { type: 'revise', text: text.value.trim() } : undefined), key);
          },
        },
        'Request changes',
      ),
    );
  }
  function continueProject(p: Project) {
    const label = p.archived ? 'Restore project' : p.status === 'paused' ? 'Resume project' : 'Reopen project';
    const note = p.archived ? 'Return to the library without restarting work.' : 'Continue work on the current brief.';
    const type = p.archived ? 'restore' : p.status === 'paused' ? 'resume' : 'reopen';
    return { label, note, run: () => edit(p, label, label, [note], () => ({ type })) };
  }
  function options(p: Project) {
    const lead = workerName(p, p.leadId);
    const modal = dialog(p.name, briefDetails(p));
    function option(label: string, note: string, run: () => void, mark: IconName) {
      modal.body.append(
        row(
          label,
          note,
          () => {
            modal.close();
            run();
          },
          icon(mark, 18),
        ),
      );
    }
    function action(type: string, label: string, note: string, mark: IconName) {
      option(label, note, () => edit(p, label, label, [note], () => ({ type })), mark);
    }
    const failed = leadFailure(p);
    if (!editable(p)) {
      const next = continueProject(p);
      option(next.label, next.note, next.run, p.archived ? 'refresh' : 'play');
    } else {
      if (p.status === 'review') option('Review work', 'Read evidence, request changes or accept', () => review(p), 'check');
      if (failed) option('Replace lead', lead, () => replaceLead(p), 'bot');
      for (const m of p.members) if (m.status === 'blocked' || m.status === 'failed') option(workerName(p, m.workerId), `${m.status} · View assignment`, () => assignment(p, m), 'alert');
    }
    option('Open lead conversation', lead, () => openThread(p.leadId, p.floorId), 'message');
    option('History', 'Brief, decisions and canvas revisions', () => history(p), 'clock');
    if (p.archived) return;
    option('Edit brief', editable(p) ? 'Change the name, goal or scope' : 'Rename this project', () => brief(p), 'pencil');
    if (editable(p)) {
      option('Request update', `Ask ${lead} for the latest`, () => void write(p, { type: 'requestUpdate' }).then(() => toast('Update requested.'), report), 'refresh');
      action('pause', 'Pause project', 'Keep conversations and drafts.', 'moon');
      if (!failed) option('Replace lead', lead, () => replaceLead(p), 'bot');
    }
    action('archive', 'Archive project', 'Move this project to Archived. You can restore it later.', 'projectArchive');
  }
  return { options, history, assignment, replaceLead, review, continueProject };
}
