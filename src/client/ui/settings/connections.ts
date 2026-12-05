import { AUTOPILOT_MAX, LINEAR_PICKUPS, type LinearPickup } from '../../../shared/linear';
import type { Net } from '../../net';
import { store } from '../../state';
import { benchmarksSettings } from '../benchmarks-settings';
import { h } from '../dom';
import { droidSettings } from '../droid-settings';
import { factoryKeySettings } from '../factory-settings';
import { geminiSettings } from '../gemini-settings';
import { onJiraSetup } from '../jira';
import { field } from '../kit';
import { onLinearSetup } from '../linear';
import { modelPicker } from '../model-picker';
import { droidCatalogue, pickerModel } from '../models';
import { subscriptionsSettings } from '../subscriptions-settings';
import { card, desc, group, nest, setting, toggle } from './helpers';

/** Jira: the office's one account (a read-only token is enough), and the epic this floor's issue board shows. */
function jiraSection(net: Net) {
  const jiraSite = h('input.input', { type: 'text', placeholder: 'https://your-site.atlassian.net', 'aria-label': 'Jira Cloud site', spellcheck: 'false', autocomplete: 'off' }) as HTMLInputElement;
  const jiraEmail = h('input.input', { type: 'email', placeholder: 'you@example.com', 'aria-label': 'Atlassian account email', spellcheck: 'false', autocomplete: 'off' }) as HTMLInputElement;
  const jiraToken = h('input.input', { type: 'password', placeholder: 'Read-only is enough', 'aria-label': 'Atlassian API token', spellcheck: 'false', autocomplete: 'new-password' }) as HTMLInputElement;
  const jiraConnect = h('button.btn.primary', { type: 'button' }, 'Connect') as HTMLButtonElement;
  const jiraCancel = h('button.btn.ghost', { type: 'button' }, 'Cancel');
  const jiraForm = h('div.stack.tight.jira-form', {}, field('Site', jiraSite), field('Account email', jiraEmail), field('API token', jiraToken), h('div.row', {}, jiraConnect, jiraCancel));
  const jiraChange = h('button.btn.sm', { type: 'button' }, 'Change');
  const jiraRemove = h('button.btn.sm.danger', { type: 'button' }, 'Remove');
  const jiraActions = h('div.row', {}, jiraChange, jiraRemove);
  const jiraNote = desc();
  const jiraFail = h('p.note.bad', { role: 'alert' });
  const epicInput = h('input.input', { type: 'text', placeholder: 'Epic key, e.g. EDP-168', 'aria-label': 'Jira epic for this floor', spellcheck: 'false', autocomplete: 'off' }) as HTMLInputElement;
  const epicSave = h('button.btn', { type: 'button' }, 'Set epic') as HTMLButtonElement;
  const epicRemove = h('button.btn.ghost', { type: 'button' }, 'Remove epic');
  const epicRow = h('div.row.wrap', {}, h('div.input-group.grow', {}, epicInput, epicSave), epicRemove);
  const epicNote = desc();
  const epicFail = h('p.note.bad', { role: 'alert' });
  const epicCard = card("This floor's Jira epic", { desc: epicNote, below: [epicRow, epicFail] });
  let editingJira = false;
  let jiraBusy: '' | 'connect' | 'epic' = '';
  let jiraError = '';
  let epicError = '';
  const paintJira = () => {
    const { connection, epic } = store.jira;
    jiraForm.classList.toggle('hidden', !!connection && !editingJira);
    jiraCancel.classList.toggle('hidden', !connection);
    jiraActions.classList.toggle('hidden', !connection || editingJira);
    jiraConnect.disabled = jiraBusy === 'connect';
    jiraConnect.textContent = jiraBusy === 'connect' ? 'Checking…' : 'Connect';
    jiraFail.classList.toggle('hidden', !jiraError);
    jiraFail.textContent = jiraError;
    jiraNote.textContent = connection
      ? `Reading ${connection.site} as ${connection.name === connection.email ? connection.email : `${connection.name} (${connection.email})`}. The office only reads Jira; it never changes a ticket.`
      : 'Connect with your site, email and an API token from https://id.atlassian.com/manage-profile/security/api-tokens (read:jira-work is enough). Each floor then picks its own epic.';
    epicCard.classList.toggle('hidden', !connection || !store.floor);
    epicRemove.classList.toggle('hidden', !epic);
    epicSave.disabled = jiraBusy === 'epic';
    epicSave.textContent = jiraBusy === 'epic' ? 'Checking…' : 'Set epic';
    if (!epicInput.value && epic) epicInput.value = epic.key;
    epicFail.classList.toggle('hidden', !epicError);
    epicFail.textContent = epicError;
    epicNote.textContent = epic
      ? `This floor’s issue board has a Jira tab for ${epic.key}${epic.summary ? ` (“${epic.summary}”)` : ''}, in To Do, In Progress and Done.`
      : 'Give this floor an epic and its issue board gets a Jira tab with the epic’s tickets.';
  };
  const offSetup = onJiraSetup((msg) => {
    if (msg.step === 'connect') {
      jiraBusy = '';
      jiraError = msg.error ?? '';
      if (msg.ok) {
        editingJira = false;
        jiraToken.value = '';
      }
    } else {
      jiraBusy = '';
      epicError = msg.error ?? '';
    }
    paintJira();
  });
  paintJira();
  const connectJira = () => {
    if (!jiraSite.value.trim()) return jiraSite.focus();
    if (!jiraEmail.value.trim()) return jiraEmail.focus();
    if (!jiraToken.value.trim()) return jiraToken.focus();
    jiraBusy = 'connect';
    jiraError = '';
    net.send({ t: 'jira.connect', site: jiraSite.value.trim(), email: jiraEmail.value.trim(), token: jiraToken.value.trim() });
    paintJira();
  };
  jiraConnect.addEventListener('click', connectJira);
  jiraToken.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') connectJira();
  });
  jiraChange.addEventListener('click', () => {
    editingJira = true;
    jiraSite.value = store.jira.connection?.site ?? '';
    jiraEmail.value = store.jira.connection?.email ?? '';
    paintJira();
    jiraToken.focus();
  });
  jiraCancel.addEventListener('click', () => {
    editingJira = false;
    jiraError = '';
    jiraToken.value = '';
    paintJira();
  });
  jiraRemove.addEventListener('click', () => {
    if (confirm('Disconnect the office from Jira? Every floor’s Jira tab goes away until someone connects it again.')) net.send({ t: 'jira.disconnect' });
  });
  const saveEpic = () => {
    const key = epicInput.value.trim();
    if (!key) return epicInput.focus();
    jiraBusy = 'epic';
    epicError = '';
    net.send({ t: 'jira.epic', key });
    paintJira();
  };
  epicSave.addEventListener('click', saveEpic);
  epicInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveEpic();
  });
  epicRemove.addEventListener('click', () => {
    epicInput.value = '';
    net.send({ t: 'jira.epic', key: '' });
  });
  const offJira = store.on('jira', paintJira);

  return {
    element: group('Jira', card('Jira', { desc: jiraNote, below: [jiraForm, jiraFail, jiraActions] }), epicCard),
    dispose: () => {
      offJira();
      offSetup();
    },
  };
}

/** Linear: the office's one workspace (a personal API key), this floor's team, and the floor's autopilot. */
function linearSection(net: Net) {
  const linearKeyIn = h('input.input', { type: 'password', placeholder: 'lin_api_…', 'aria-label': 'Linear API key', spellcheck: 'false', autocomplete: 'new-password' }) as HTMLInputElement;
  const linearConnect = h('button.btn.primary', { type: 'button' }, 'Connect') as HTMLButtonElement;
  const linearCancel = h('button.btn.ghost', { type: 'button' }, 'Cancel');
  const linearForm = h(
    'div.stack.tight.jira-form',
    {},
    field('Personal API key', linearKeyIn, 'In Linear: Settings → Account → Security & access → Personal API keys. Full access lets workers move, write and comment on tickets.'),
    h('div.row', {}, linearConnect, linearCancel),
  );
  const linearChange = h('button.btn.sm', { type: 'button' }, 'Change key');
  const linearRemove = h('button.btn.sm.danger', { type: 'button' }, 'Remove');
  const linearActions = h('div.row', {}, linearChange, linearRemove);
  const linearNote = desc();
  const linearFail = h('p.note.bad', { role: 'alert' });
  const teamSelect = h('select.select', { 'aria-label': 'Linear team for this floor' }) as HTMLSelectElement;
  const projectSelect = h('select.select', { 'aria-label': 'Linear project for this floor' }) as HTMLSelectElement;
  const teamNote = desc();
  const teamFail = h('p.note.bad', { role: 'alert' });
  const teamCard = card("This floor's Linear team", { desc: teamNote, below: [h('div.row.wrap', {}, teamSelect, projectSelect), teamFail] });
  const pilotNote = desc();
  const pilotFail = h('p.note.bad', { role: 'alert' });
  const pilotOn = toggle(
    'Linear autopilot',
    () => store.linear.autopilot.on,
    (on) => net.send({ t: 'linear.autopilot', on }),
  );
  const PICKUP_LABEL: Record<LinearPickup, string> = { triage: 'Triage', backlog: 'Backlog', unstarted: 'Todo' };
  const pickupRow = h('div.chips', { role: 'group', 'aria-label': 'States autopilot takes tickets from' });
  const maxSelect = h('select.select', { 'aria-label': 'Most autopilot workers at once' }, ...Array.from({ length: AUTOPILOT_MAX }, (_, i) => h('option', { value: String(i + 1) }, String(i + 1)))) as HTMLSelectElement;
  const existingOn = toggle(
    'Older tickets too',
    () => store.linear.autopilot.existing,
    (existing) => net.send({ t: 'linear.autopilot', existing }),
  );
  const pilotModel = modelPicker({ label: 'Autopilot model', small: true, models: [], value: store.linear.autopilot.model ?? '', none: { label: 'Office default', note: 'What new workers start on' } });
  let pilotModels = false;
  const pilotCard = card('Linear autopilot', { desc: pilotNote, control: pilotOn.el });
  const pilotOptions = nest(
    setting('Takes tickets from', { desc: desc('Tickets waiting in these states get a worker. Todo is where a ticket you write lands.'), control: pickupRow }),
    setting('At most', { desc: desc('Autopilot workers on this floor at once. The next ticket waits for one to finish.'), control: maxSelect }),
    setting('Older tickets too', { desc: desc('Off: only tickets written after autopilot was turned on. On: everything already waiting, too.'), control: existingOn.el }),
    setting('Model', { desc: desc('What autopilot workers run on.'), control: pilotModel.element }),
    pilotFail,
  );
  let editingLinear = false;
  let linearBusy = false;
  let linearError = '';
  let teamError = '';
  let pilotError = '';
  // Rebuilding a select's options closes it while open, so they're rebuilt only when they change.
  let teamOptions = '';
  let projectOptions = '';
  const paintLinear = () => {
    const { connection, setup, autopilot, working } = store.linear;
    linearForm.classList.toggle('hidden', !!connection && !editingLinear);
    linearCancel.classList.toggle('hidden', !connection);
    linearActions.classList.toggle('hidden', !connection || editingLinear);
    linearConnect.disabled = linearBusy;
    linearConnect.textContent = linearBusy ? 'Checking…' : 'Connect';
    linearFail.classList.toggle('hidden', !linearError);
    linearFail.textContent = linearError;
    linearNote.textContent = connection
      ? `Working ${connection.workspace} as ${connection.name} (${connection.email}). Workers on every floor can read, move, write and comment on its tickets.`
      : 'Connect a Linear workspace and each floor’s issue board gets a Linear tab. Workers take tickets, move them through In Progress, In Review and Done, and write new ones.';
    const floored = !!connection && !!store.floor;
    teamCard.classList.toggle('hidden', !floored);
    const teams = connection?.teams ?? [];
    const teamKey = JSON.stringify(teams.map((t) => [t.id, t.name, t.key]));
    if (teamKey !== teamOptions) {
      teamOptions = teamKey;
      teamSelect.replaceChildren(h('option', { value: '' }, 'No team'), ...teams.map((t) => h('option', { value: t.id }, `${t.name} (${t.key})`)));
    }
    teamSelect.value = setup?.team.id ?? '';
    const team = teams.find((t) => t.id === setup?.team.id);
    const projectKey = JSON.stringify((team?.projects ?? []).map((p) => [p.id, p.name]));
    if (projectKey !== projectOptions) {
      projectOptions = projectKey;
      projectSelect.replaceChildren(h('option', { value: '' }, 'Every project'), ...(team?.projects ?? []).map((p) => h('option', { value: p.id }, p.name)));
    }
    projectSelect.value = setup?.project?.id ?? '';
    projectSelect.classList.toggle('hidden', !team?.projects.length);
    teamFail.classList.toggle('hidden', !teamError);
    teamFail.textContent = teamError;
    teamNote.textContent = setup
      ? `The issue board’s Linear tab shows ${setup.team.name}${setup.project ? `’s ${setup.project.name} project` : ''}. Tickets workers write land here too.`
      : 'Pick the team whose tickets this floor’s workers take.';
    pilotCard.classList.toggle('hidden', !floored || !setup);
    pilotOptions.classList.toggle('hidden', !floored || !setup || !autopilot.on);
    pilotOn.paint();
    existingOn.paint();
    pilotNote.textContent = autopilot.on
      ? `On: every new ${setup?.team.key ?? ''} ticket in ${autopilot.pickup.map((p) => PICKUP_LABEL[p]).join(' or ')} gets a worker of its own, which takes it to a merged pull request. ${working} working now.`
      : 'Every ticket you write gets a worker of its own, who moves it along and opens a pull request. Your only job is writing tickets.';
    pickupRow.replaceChildren(
      ...LINEAR_PICKUPS.map((p) => {
        const on = autopilot.pickup.includes(p);
        return h(
          'button.chip',
          {
            type: 'button',
            'aria-pressed': String(on),
            class: on ? 'on' : '',
            onclick: () => {
              const next = on ? autopilot.pickup.filter((x) => x !== p) : [...autopilot.pickup, p];
              pilotError = '';
              net.send({ t: 'linear.autopilot', pickup: next });
            },
          },
          PICKUP_LABEL[p],
        );
      }),
    );
    maxSelect.value = String(autopilot.max);
    if (pilotModel.value() !== (autopilot.model ?? '')) pilotModel.set(autopilot.model ?? '');
    pilotFail.classList.toggle('hidden', !pilotError);
    pilotFail.textContent = pilotError;
    if (autopilot.on && !pilotModels) {
      pilotModels = true;
      void droidCatalogue()
        .then((c) => pilotModel.setModels(c.models.map(pickerModel), { label: 'Office default', note: 'What new workers start on' }))
        .catch(() => (pilotModels = false));
    }
  };
  const offLinearSetup = onLinearSetup((msg) => {
    if (msg.step === 'connect') {
      linearBusy = false;
      linearError = msg.error ?? '';
      if (msg.ok) {
        editingLinear = false;
        linearKeyIn.value = '';
      }
    } else if (msg.step === 'team') teamError = msg.error ?? '';
    else if (msg.step === 'autopilot') pilotError = msg.error ?? '';
    paintLinear();
  });
  const connectLinear = () => {
    if (linearBusy) return;
    if (!linearKeyIn.value.trim()) return linearKeyIn.focus();
    linearBusy = true;
    linearError = '';
    net.send({ t: 'linear.connect', key: linearKeyIn.value.trim() });
    paintLinear();
  };
  linearConnect.addEventListener('click', connectLinear);
  linearKeyIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') connectLinear();
  });
  linearChange.addEventListener('click', () => {
    editingLinear = true;
    paintLinear();
    linearKeyIn.focus();
  });
  linearCancel.addEventListener('click', () => {
    editingLinear = false;
    linearError = '';
    linearKeyIn.value = '';
    paintLinear();
  });
  linearRemove.addEventListener('click', () => {
    if (confirm('Disconnect the office from Linear? Every floor’s Linear tab and autopilot stop until someone connects it again.')) net.send({ t: 'linear.disconnect' });
  });
  teamSelect.addEventListener('change', () => {
    teamError = '';
    teamFail.classList.add('hidden');
    net.send({ t: 'linear.team', team: teamSelect.value });
  });
  projectSelect.addEventListener('change', () => {
    teamError = '';
    teamFail.classList.add('hidden');
    net.send({ t: 'linear.team', team: teamSelect.value, project: projectSelect.value });
  });
  const sendAutopilot = (change: { max?: number; model?: string }) => {
    pilotError = '';
    pilotFail.classList.add('hidden');
    net.send({ t: 'linear.autopilot', ...change });
  };
  maxSelect.addEventListener('change', () => sendAutopilot({ max: Number(maxSelect.value) }));
  pilotModel.element.addEventListener('change', () => sendAutopilot({ model: pilotModel.value() }));
  paintLinear();
  const offLinear = store.on('linear', paintLinear);

  return {
    element: group('Linear', card('Linear', { desc: linearNote, below: [linearForm, linearFail, linearActions] }), teamCard, pilotCard, pilotOptions),
    dispose: () => {
      offLinear();
      offLinearSetup();
      pilotModel.close();
    },
  };
}

/** Connections pane: Factory, Subscriptions, Benchmarks, Google AI, and (on desktop) Linear & Jira. */
export function connectionsRows(net: Net, includeIssueTrackers: boolean) {
  const droid = droidSettings(net);
  const factoryKey = factoryKeySettings(net);
  const gemini = geminiSettings(net);
  const subscriptions = subscriptionsSettings(net);
  const subscriptionGroup = group('Subscriptions', card('DroidProxy', subscriptions.proxy), card('Accounts', subscriptions.accounts), card('Models in Droid', subscriptions.models));
  subscriptions.hideWhenUnsupported(subscriptionGroup);
  const geminiGroup = group('Google AI', card('Gemini Decisions API', gemini.card));
  const benchmarks = benchmarksSettings(net);
  const benchmarksGroup = group('Model benchmarks', card('Artificial Analysis', benchmarks.card));
  const linear = includeIssueTrackers ? linearSection(net) : undefined;
  const jira = includeIssueTrackers ? jiraSection(net) : undefined;

  return {
    groups: [group('Factory', card('Droid', droid.parts), card('Factory API key', factoryKey.key)), subscriptions.unsupported, subscriptionGroup, benchmarksGroup, geminiGroup, ...(linear && jira ? [linear.element, jira.element] : [])],
    dispose: () => {
      factoryKey.dispose();
      gemini.dispose();
      benchmarks.dispose();
      subscriptions.dispose();
      droid.dispose();
      linear?.dispose();
      jira?.dispose();
    },
  };
}
