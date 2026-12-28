import type { Project } from '../../shared/projects';
import type { WorkerInfo } from '../../shared/protocol';
import { draftKey } from '../browser-session';
import { store } from '../state';
import { h, toast } from '../ui/dom';
import { icon } from '../ui/icons';
import { btn, field } from '../ui/kit';
import { strokeSvg } from '../ui/svg/dom';
import { candidates, dialog, leadModel, type ProjectWrite, report, row } from './project-controls';
import { read, remember } from './storage';

export function projectStart(all: () => Project[], write: ProjectWrite, open: (id: string) => void, initialFloor: string, initialLead?: WorkerInfo) {
  const floor = h('select.select', { 'aria-label': 'Starting floor' });
  const lead = h('select.select', { 'aria-label': 'Project lead' });
  const list = h('div.pj-candidates');
  const heading = h('h1');
  const sub = h('p');
  const goal = h('textarea', { 'aria-label': 'Project goal', rows: 3, placeholder: 'Describe what you want to change…' });
  const picker = leadModel(update);
  const model = h('div.pj-choice', {}, h('span', {}, 'Lead model'), picker.element);
  const hint = h('small.pj-hint', { role: 'status' });
  const draftNotice = h('small.pj-hint', { role: 'status', hidden: true }, 'Each floor and lead has its own draft. Switch back to resume it.');
  const start = btn('Start project', () => void submit(), 'accent pj-start');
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
    icon('paperclip'),
    () => {
      const value = h('input.input', { placeholder: 'docs/brief.md or https://…' });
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
    'icon ghost',
    { title: 'Attach a reference', 'aria-label': 'Attach a reference' },
  );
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
    heading.textContent = selected ? `What’s next for ${name}?` : 'What do you want to take on?';
    sub.textContent = selected ? `${name} will lead this project with the same conversation, team and branch.` : 'Describe the outcome. Your lead will build the team and the workspace.';
    model.hidden = !!selected;
    list.hidden = !!selected;
    checkButton.replaceChildren(icon('clock', 15), `Check in: ${check.value.toLowerCase()}`);
    start.replaceChildren(pending ? 'Starting…' : selected ? `Start with ${name}` : 'Start project', icon('arrow', 15));
    start.disabled = pending || !floor.value || !goal.value.trim() || (!selected && !picker.value());
    const instruction = pending ? 'Setting up your project…' : !floor.value ? 'Add a floor to start.' : !goal.value.trim() ? 'Add a goal to start.' : !selected && !picker.value() ? 'Choose a model for your lead.' : 'Ready to start.';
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
      ...(people.length ? [h('p', {}, 'Or continue from a worker')] : []),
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
    const originalKey = key;
    const text = [goal.value.trim(), ...references.map((ref) => `Reference: ${ref}`), check.selectedIndex > 0 ? `Check in with me ${check.value.toLowerCase()}.` : ''].filter(Boolean).join('\n\n');
    pending = true;
    box.inert = true;
    update();
    try {
      const project = await write(undefined, { floorId: floor.value, goal: text, ...(lead.value ? { leadId: lead.value } : { model: picker.value() }) });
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
  const box = h(
    'div.pj-box',
    {},
    goal,
    refs,
    h('div.pj-tools', {}, h('label.pj-choice', {}, h('span', {}, 'Floor'), floor), h('label.pj-choice', {}, h('span', {}, 'Project lead'), lead), model),
    draftNotice,
    h('div.pj-actions', {}, attach, checkButton, start),
  );
  const art = h(
    'div.pj-art',
    { 'aria-hidden': 'true' },
    strokeSvg(
      `
    <path stroke-dasharray="3 5" d="M38 50h62l25 14h110l25-14h62M100 50l25-14h110l25 14"/>
    <g fill="var(--surface)" stroke="currentColor"><path d="m58 50 12-7 12 7v14l-12 7-12-7zm0 0 12 7 12-7M70 57v14" transform="translate(0 -7)"/><rect x="276" y="39" width="28" height="22" rx="5"/><path d="M290 39v-6h-6m1 15v5m10-5v5"/></g>
    <g stroke="var(--accent)"><path fill="#2b160d" d="m143 65 37-20 37 20-37 20z"/><path d="m143 72 37 20 37-20" opacity=".6"/>
    <g class="pj-core"><path fill="#92370e" d="m153 29 27-15 27 15v31l-27 15-27-15z"/><path fill="#ee6018" d="m153 29 27-15 27 15-27 15z"/><path fill="#451e0c" d="m180 44 27-15v31l-27 15z"/><path stroke="#ffac7c" d="m153 29 27 15 27-15m-27 15v31"/></g></g>`,
      { viewBox: '0 0 360 104', size: 360, strokeWidth: 1.5 },
    ),
  );
  const el = h('div.pj-scroll', {}, h('div.pj-launch', {}, art, heading, sub, box, hint, list));
  refresh();
  return { el, refresh, goal };
}
