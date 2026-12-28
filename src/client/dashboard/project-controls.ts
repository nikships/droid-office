import type { Project, ProjectMember } from '../../shared/projects';
import { draftKey } from '../browser-session';
import { store } from '../state';
import { h, openModal, toast, type Child } from '../ui/dom';
import { field, windowHeader } from '../ui/kit';
import { modelPicker } from '../ui/model-picker';
import { droidCatalogue, pickerModel } from '../ui/models';
import { read, remember } from './storage';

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
export function candidates(floor: string, projects: Project[]) {
  const used = new Set(projects.filter((p) => p.floorId === floor).flatMap((p) => [p.leadId, ...p.members.map((m) => m.workerId)]));
  return workers(floor).filter((w) => w.kind === 'agent' && !w.remote && !w.cloud && !w.ssh && !w.lost && !w.lead && !used.has(w.id));
}
export function row(label: string, note: string, click: () => void, mark?: Node) {
  return h('button.pj-row', { type: 'button', onclick: click, title: [label, note].filter(Boolean).join(' · ') }, mark, h('span', {}, h('b', {}, label), note && h('small', {}, note)));
}
export function dialog(title: string, ...children: Child[]) {
  const opener = document.activeElement;
  const body = h('div.body.stack', {}, ...children);
  const el = h('div.modal.pj-dialog', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, windowHeader(title), body);
  const modal = openModal(el, {
    onClose: () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    },
  });
  requestAnimationFrame(() => {
    if (el.isConnected) (body.querySelector<HTMLElement>('input,textarea,button,select') ?? el.querySelector('button'))?.focus();
  });
  return { ...modal, body };
}
export function draft(key: string, label: string, initial = '') {
  const input = h('textarea.input', { 'aria-label': label, rows: 4 });
  input.value = read(key) || initial;
  input.addEventListener('input', () => remember(key, input.value));
  return input;
}
export function leadModel(onChange?: (value: string) => void) {
  const picker = modelPicker({ label: 'Lead model', placeholder: 'Choose model', models: [], small: true, allowCustom: true, onChange });
  void droidCatalogue()
    .then((c) => picker.setModels(c.models.map(pickerModel)))
    .catch(() => toast('Could not load lead models. Check the office connection.', 'warn'));
  return picker;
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
            error.textContent = 'Complete the required fields first.';
            return;
          }
          save.disabled = true;
          try {
            await write(p, body);
            if (key) remember(key, '');
            modal.close();
          } catch (e) {
            error.textContent = e instanceof Error ? e.message : 'Could not save changes.';
            if (!modal.el.isConnected) report(e);
          } finally {
            save.disabled = false;
          }
        },
      },
      label,
    );
    modal.el.append(h('footer', {}, h('button.btn.ghost', { onclick: modal.close }, 'Cancel'), save));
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
    const details = [field('Assignment', text), !!m.dependencies?.length && h('p', {}, `Depends on: ${m.dependencies.map((id) => workerName(p, id)).join(', ')}`), m.evidence && h('p.pj-prose', {}, m.evidence)];
    if (!editable(p)) {
      text.value = m.assignment;
      text.readOnly = true;
      dialog(workerName(p, m.workerId), ...details);
      return;
    }
    edit(p, workerName(p, m.workerId), 'Update assignment', details, () => (text.value.trim() ? { type: 'assign', workerId: m.workerId, assignment: text.value.trim() } : undefined), key);
  }
  function history(p: Project) {
    const modal = dialog('Project history', h('strong', {}, `Brief · revision ${p.goalRevision}`), h('p.pj-prose', {}, p.goal));
    if (p.canvases.length) {
      const list = h('details', {}, h('summary', {}, `Canvas revisions (${p.canvases.length})`));
      for (const c of [...p.canvases].reverse()) {
        const current = c.revision === p.canvas?.revision;
        const item = row(`Canvas ${c.revision}`, current ? 'Current' : editable(p) ? 'Restore this version' : 'Read only', () => {
          modal.close();
          edit(p, `Restore canvas ${c.revision}?`, 'Restore canvas', ['The brief, decisions and history will stay intact.'], () => ({ type: 'restoreCanvas', canvasRevision: c.revision }));
        });
        item.disabled = current || !editable(p);
        list.append(item);
      }
      modal.body.append(list);
    }
    let end = p.history.length;
    const more = h('button.btn', { onclick: page }, 'Show earlier changes');
    function page() {
      const start = Math.max(0, end - 50);
      for (const event of p.history.slice(start, end).reverse())
        modal.body.append(h('section', {}, h('small', {}, [new Date(event.at).toLocaleString(), event.kind, event.workerId && workerName(p, event.workerId)].filter(Boolean).join(' · ')), h('p.pj-prose', {}, event.text)));
      end = start;
      if (end) modal.body.append(more);
      else more.remove();
    }
    page();
  }
  function replaceLead(p: Project) {
    const select = h('select.select', {}, h('option', { value: '' }, 'Hire a new lead'), ...candidates(p.floorId, all()).map((w) => h('option', { value: w.id }, w.name)));
    const picker = leadModel();
    select.onchange = () => {
      picker.element.hidden = !!select.value;
    };
    edit(p, 'Replace project lead', 'Replace lead', [field('New lead', select), picker.element, 'The new lead takes over this project and its history.'], () =>
      select.value ? { type: 'replaceLead', workerId: select.value } : picker.value() ? { type: 'replaceLead', model: picker.value() } : undefined,
    );
  }
  function options(p: Project) {
    const lead = workerName(p, p.leadId);
    const modal = dialog(p.name, h('p.pj-prose', {}, p.goal));
    function option(label: string, note: string, run: () => void) {
      modal.body.append(
        row(label, note, () => {
          modal.close();
          run();
        }),
      );
    }
    function action(type: string, label: string, note: string) {
      option(label, note, () => edit(p, label, label, [note], () => ({ type })));
    }
    option(`Conversation with ${lead}`, 'Project lead', () => openThread(p.leadId, p.floorId));
    option('History', 'Brief, decisions and canvas revisions', () => history(p));
    if (p.archived) {
      action('restore', 'Restore project', 'Return to the library without restarting work.');
      return;
    }
    option('Edit brief', editable(p) ? 'Change the name, goal or scope' : 'Rename this project', () => brief(p));
    if (p.status === 'paused') action('resume', 'Resume project', 'Continue work on the current brief.');
    if (p.status === 'accepted') action('reopen', 'Reopen project', 'Continue work on the current brief.');
    if (editable(p)) {
      option('Request update', `Ask ${lead} for the latest`, () => void write(p, { type: 'requestUpdate' }).then(() => toast('Update requested.'), report));
      if (p.status === 'review') {
        option('Request changes', 'Send feedback to the lead', () => {
          const key = draftKey(p.floorId, `project:${p.id}:revise`);
          const text = draft(key, 'What should change?');
          edit(p, 'Request changes', 'Send feedback', [field('What should change?', text)], () => (text.value.trim() ? { type: 'revise', text: text.value.trim() } : undefined), key);
        });
        action('accept', 'Accept work', 'Record your review only. This does not merge or deploy.');
      }
      action('pause', 'Pause project', 'Keep conversations and drafts.');
      option('Replace lead', lead, () => replaceLead(p));
    }
    action('archive', 'Archive project', 'Move this project to Archived. You can restore it later.');
  }
  return { options, history, assignment };
}
