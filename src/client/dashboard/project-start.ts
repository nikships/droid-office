import type { Project } from '../../shared/projects';
import type { WorkerInfo } from '../../shared/protocol';
import { draftKey } from '../browser-session';
import { store } from '../state';
import { h, toast } from '../ui/dom';
import { icon } from '../ui/icons';
import { btn, field, groupRow, windowHeader } from '../ui/kit';
import { agentPicker } from '../ui/models';
import { mdIcon } from '../ui/svg/dom';
import { candidates, dialog, type ProjectWrite, report, row } from './project-controls';
import { read, remember } from './storage';

export function projectStart(all: () => Project[], write: ProjectWrite, open: (id: string) => void, cancel: () => void, initialFloor: string, initialLead?: WorkerInfo) {
  const floor = h('select.select', { 'aria-label': 'Starting floor' });
  const lead = h('select.select', { 'aria-label': 'Project lead' });
  const list = h('div.hire-recent');
  const sub = h('span');
  const goal = h('textarea.input', { 'aria-label': 'Project goal', rows: 5, placeholder: 'Describe what you want to change…' });
  const picker = agentPicker('project-lead-model');
  const model = h('div.group-row.block', {}, picker.element);
  const hint = h('span.grow', { id: 'project-start-hint', role: 'status' });
  const draftNotice = h('small.field-hint', { role: 'status', hidden: true }, 'Each floor and lead has its own draft. Switch back to resume it.');
  const start = btn('Start project', () => void submit(), 'accent pj-start', { 'aria-describedby': hint.id });
  const refs = h('div.row.wrap');
  const check = h('select.select', { 'aria-label': 'When the manager should check in' }, ...['As needed', 'Before hiring', 'Before building', 'Before shipping'].map((x) => h('option', {}, x)));
  const checkButton = btn(
    icon('settings'),
    () => {
      const modal = dialog('When should the lead check in?', field('Check-in preference', check, 'This instruction is included in the project brief.'));
      check.onchange = () => {
        remember(`${key}:check`, check.value);
        checkButton.title = check.value;
        update();
        modal.close();
      };
    },
    'ghost pj-check',
    { 'aria-label': 'When the lead should check in' },
  );
  const attach = btn(
    'Attach path or link',
    () => {
      const value = h('input.input', { placeholder: 'Type or paste a path or URL…' });
      const modal = dialog('Attach a reference', field('Project file path or link', value));
      const add = () => {
        if (!value.value.trim()) return;
        references.push(value.value.trim());
        showRefs();
        modal.close();
      };
      value.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          add();
        }
      };
      modal.el.append(h('footer', {}, btn('Attach', add, 'accent')));
    },
    'sm',
    { title: 'Attach a project file path or link' },
  );
  attach.prepend(icon('paperclip', 14));
  let references: string[] = [];
  let key = '';
  let pending = false;
  let floorKey = '';
  let leadKey = '';
  function showRefs() {
    remember(`${key}:refs`, references.join('\n'));
    refs.replaceChildren(
      ...references.map((ref, i) =>
        btn(
          h('span', {}, ref.split(/[?#]/)[0].split('/').filter(Boolean).at(-1) || ref),
          () => {
            references.splice(i, 1);
            showRefs();
          },
          'sm',
          { title: `Remove ${ref}`, 'aria-label': `Remove ${ref}` },
        ),
      ),
    );
    for (const item of refs.children) item.append(icon('x', 12));
  }
  function update() {
    const selected = lead.value;
    const name = lead.selectedOptions[0]?.textContent;
    const next = draftKey(floor.value, `project:new:${selected}`);
    if (next !== key) {
      draftNotice.hidden = !key || !(goal.value || references.length || read(next));
      key = next;
      goal.value = read(key);
      references = read(`${key}:refs`).split('\n').filter(Boolean);
      showRefs();
      check.value = read(`${key}:check`) || 'As needed';
      checkButton.title = check.value;
    }
    sub.textContent = selected ? `${name} keeps the same conversation, team and branch.` : 'Your lead will build the team and the workspace.';
    model.hidden = !!selected;
    list.hidden = !!selected || !list.childElementCount;
    checkButton.replaceChildren(icon('clock', 15), `Check in: ${check.value.toLowerCase()}`);
    start.textContent = pending ? 'Starting…' : selected ? 'Promote & start' : 'Start project';
    start.disabled = pending || !floor.value || !goal.value.trim();
    const instruction = pending ? 'Setting up your project…' : !floor.value ? 'Add a floor to start.' : !goal.value.trim() ? 'Add a goal to start.' : '';
    hint.classList.toggle('pj-ready', !start.disabled);
    if (hint.textContent !== instruction) hint.textContent = instruction;
  }
  function refresh() {
    const floors = JSON.stringify(store.floors.map((f) => [f.id, f.name]));
    if (floors !== floorKey) {
      const current = floor.value || initialFloor;
      floor.replaceChildren(...store.floors.map((f) => h('option', { value: f.id, selected: f.id === current }, f.name)));
      if (!floor.length) floor.append(h('option', { value: '' }, 'Add a floor first'));
      floorKey = floors;
    }
    const people = candidates(floor.value, all());
    const stamp = JSON.stringify([floor.value, people.map((w) => [w.id, w.name, w.title, w.status])]);
    if (stamp === leadKey) return;
    const selected = leadKey ? lead.value : initialLead?.id;
    leadKey = stamp;
    lead.replaceChildren(h('option', { value: '' }, 'New lead'), ...people.map((w) => h('option', { value: w.id, selected: w.id === selected }, w.name)));
    if (selected && !lead.value) toast('This worker is no longer available for promotion.', 'warn');
    list.replaceChildren(
      ...(people.length ? [h('div.eyebrow', {}, icon('bot', 14), 'Or continue from a worker')] : []),
      ...people.map((w) =>
        row(
          w.title || w.name,
          `${w.name} · ${floor.selectedOptions[0]?.textContent} · ${w.status}`,
          () => {
            lead.value = w.id;
            update();
            goal.focus();
          },
          icon('bot', 20),
        ),
      ),
    );
    update();
  }
  async function submit() {
    if (start.disabled || pending) return;
    const refused = !lead.value && picker.cannotRun();
    if (refused) return toast(`${refused}. Pick another model.`, 'warn');
    const originalKey = key;
    const text = [goal.value.trim(), ...references.map((ref) => `Reference: ${ref}`), check.selectedIndex > 0 ? `Check in with me ${check.value.toLowerCase()}.` : ''].filter(Boolean).join('\n\n');
    pending = true;
    box.inert = true;
    update();
    try {
      const project = await write(undefined, { floorId: floor.value, goal: text, ...(lead.value ? { leadId: lead.value } : picker.choice()) });
      for (const suffix of ['', ':refs', ':check']) remember(originalKey + suffix, '');
      if (box.isConnected && key === originalKey) open(project.id);
      else toast(`Created ${project.name}.`);
    } catch (e) {
      report(e);
    } finally {
      pending = false;
      box.inert = false;
      update();
    }
  }
  floor.onchange = () => {
    lead.value = '';
    refresh();
  };
  lead.onchange = update;
  goal.oninput = () => {
    draftNotice.hidden = true;
    remember(key, goal.value);
    update();
  };
  goal.onkeydown = (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) {
      e.preventDefault();
      void submit();
    }
  };
  const editor = h('div.hire-editor.stack', {}, h('div.hire-task.row.between', {}, h('b', {}, 'Project goal'), checkButton), h('div.prompt-input', {}, goal, h('div.prompt-attach', {}, attach), refs), draftNotice, list);
  const assignment = h('div.pj-assignment', {}, groupRow('Floor', null, floor), groupRow('Project lead', null, lead));
  const settings = h('aside.hire-settings', {}, h('div.eyebrow', {}, icon('settings', 14), 'Lead settings'), h('div.group.prompt-opts', {}, model, assignment));
  const header = windowHeader('New project', sub);
  header.prepend(h('img.hire-glyph', { src: '/factory-glyph.svg', alt: '' }));
  const help = btn(
    mdIcon('info', 18),
    () =>
      dialog(
        'How projects work',
        'Describe the outcome and choose a floor. Hire a lead with a model or promote an existing worker. The lead builds your workspace and coordinates specialists. Use Project options to review work or open the lead’s conversation.',
      ),
    'icon ghost',
    { title: 'How projects work', 'aria-label': 'How projects work' },
  );
  header.append(help, btn('✕', cancel, 'close', { 'aria-label': 'Close' }));
  const box = h('section.modal.prompt-box.hire-workbench.xl', { 'aria-label': 'New project' }, header, h('div.body.flush', {}, h('div.hire-columns', {}, editor, settings)), h('footer', {}, hint, btn('Cancel', cancel, 'ghost'), start));
  const el = h('div.pj-scroll.pj-launch', {}, box);
  box.onkeydown = (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && !pending) {
      event.stopPropagation();
      cancel();
    }
  };
  refresh();
  return { el, refresh, goal };
}
