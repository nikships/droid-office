import type { ClientMsg } from '../../../shared/protocol';
import { humanBytes } from '../../../shared/whiteboard/artifact-shared';
import type { Net } from '../../net';
import { store } from '../../state';
import { h } from '../dom';
import { openHostUpdate } from '../host-update';
import { hotReloadSettings } from '../hot-reload';
import { confirmDialog } from '../prompt';
import { card, desc, group, toggle } from './helpers';
function telemetryCard(net: Net) {
  let busy = false;
  let failure = '';
  const status = h('span.list-meta');
  const path = h('code.list-meta');
  const note = h('div.setting-note.bad', { role: 'alert' });
  const toggleOn = toggle(
    'Local telemetry',
    () => !!store.telemetry?.on,
    (on) => void request({ t: 'telemetry.set', on }),
  );
  toggleOn.el.input.dataset.tel = 'telemetry.toggle';
  const open = h('button.btn.sm', { type: 'button', 'data-tel': 'telemetry.open', onclick: () => void request({ t: 'telemetry.open' }) }, 'Open folder');
  const remove = h(
    'button.btn.sm.ghost',
    {
      type: 'button',
      'data-tel': 'telemetry.delete',
      onclick: () =>
        confirmDialog('Delete all telemetry?', 'This stops recording and permanently deletes the local event logs. Worker sessions and transcripts stay intact.', 'Delete all', () => void request({ t: 'telemetry.delete' }), 'cancel'),
    },
    'Delete all…',
  );
  async function request(msg: Extract<ClientMsg, { t: 'telemetry.set' | 'telemetry.open' | 'telemetry.delete' }>) {
    busy = true;
    failure = '';
    paint();
    const result = await net.request(msg);
    busy = false;
    failure = result.error ?? '';
    paint();
  }
  function paint() {
    const state = store.telemetry;
    const unavailable = !store.localOwner || busy || !net.up || !state;
    toggleOn.paint();
    toggleOn.el.input.disabled = unavailable || !!state?.locked;
    open.disabled = unavailable || !state?.bytes;
    remove.disabled = open.disabled || !!(state?.on && state.locked);
    path.textContent = path.title = state?.path ?? '';
    status.textContent =
      state && net.up
        ? [state.on ? 'On' : 'Off', humanBytes(state.bytes), state.oldest ? `Oldest event: ${new Date(state.oldest).toLocaleString()}` : 'No events yet', state.locked && 'Set by DROID_OFFICE_TELEMETRY'].filter(Boolean).join(' · ')
        : 'Waiting for the office…';
    note.textContent = failure || state?.error || '';
    note.classList.toggle('hidden', !note.textContent);
  }
  paint();
  const off = store.on('telemetry', paint);
  const connection = net.onStatus(paint);
  return {
    row: card('Local telemetry', {
      desc: desc('Record clicks, chat, Shell input, tool calls and errors locally for up to 21 days or 512 MB. Droid prompts stay in Factory sessions. Calls without a session include arguments and results.'),
      control: toggleOn.el,
      below: [h('div.stack.tight', {}, status, path), store.localOwner ? h('div.row.wrap', {}, open, remove) : desc('Manage recording and files on the computer running the office.'), note],
    }),
    dispose: () => void (off(), connection()),
  };
}
export function officeFloorsRows(net: Net) {
  const dirInput = h('input.input', { type: 'text', placeholder: '~/Workspace', 'aria-label': 'Workspace folder', spellcheck: 'false', autocomplete: 'off' }) as HTMLInputElement;
  const dirSave = h('button.btn', { type: 'button' }, 'Save');
  const dirDefault = h('button.btn.ghost', { type: 'button' }, 'Use the default');
  const dirRow = h('div.row.wrap', {}, h('div.input-group.grow', {}, dirInput, dirSave), dirDefault);
  const dirNote = desc();
  const paintDir = () => {
    const { dir, custom } = store.projectsDir;
    void ((dirInput.value = dir), dirDefault.classList.toggle('hidden', !custom));
    dirNote.textContent = 'Adding a floor lists the git projects in this folder (up to four levels deep), opens your pick where it is, and clones pasted GitHub or GitLab URLs here.';
  };
  paintDir();
  const saveDir = () => {
    const dir = dirInput.value.trim();
    if (!dir) return dirInput.focus();
    if (dir !== store.projectsDir.dir) net.send({ t: 'floor.projectsDir', dir });
  };
  void (dirSave.addEventListener('click', saveDir),
  dirInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveDir();
  }));
  dirDefault.addEventListener('click', () => net.send({ t: 'floor.projectsDir', dir: '' }));
  const offDir = store.on('projectsDir', paintDir);
  const telemetry = telemetryCard(net);
  const reload = store.localOwner ? hotReloadSettings() : undefined;
  return {
    groups: [
      group(null, card('Workspace folder', { desc: dirNote, below: [dirRow] })),
      group(
        'App',
        card('Host desktop app', { desc: desc('Check for a signed update to the Mac app. Workers keep running while it restarts.'), control: h('button.btn', { type: 'button', onclick: openHostUpdate }, 'Check for updates…') }),
        telemetry.row,
        card('Source hot reload', reload ? { desc: reload.note, below: [reload.element] } : { desc: desc('Manage source builds on the computer running the office.') }),
      ),
    ],
    dispose: () => void (offDir(), telemetry.dispose(), reload?.dispose()),
  };
}
