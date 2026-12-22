import { type CloudComputer, canHost, cloudBadge, cloudHire, computerHome } from '../../shared/factory-cloud';
import { type FactoryEnvironment, canStartFrom, repoName } from '../../shared/factory-environments';
import type { AgentEffort, ClientMsg } from '../../shared/protocol';
import { store } from '../state';
import { h } from './dom';
import { groupRow } from './kit';
export type CloudChoice = { computerId: string; computerName: string; environmentId?: string; cwd: string; mode: 'session' | 'ssh' };
export type RunsOn = { rows: HTMLElement[]; choice(): CloudChoice | undefined; onChange(fn: (cloud: boolean, ssh: boolean) => void): void };
const CWD_KEY = 'droid-office.cloud-cwd';
function savedCwds(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(CWD_KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}
function saveCwd(computerId: string, cwd: string) {
  try {
    localStorage.setItem(CWD_KEY, JSON.stringify({ ...savedCwds(), [computerId]: cwd }));
  } catch {}
}
export function runsOnPicker(): RunsOn | null {
  const f = store.factory;
  const ok = f.connection.connected && !f.connection.rejected;
  const computers: CloudComputer[] = ok ? f.computers.items.filter(canHost).map(({ id, name, providerType, status, remoteUser }) => ({ id, name, providerType, status, remoteUser })) : [];
  const envs: FactoryEnvironment[] = ok ? f.environments.items.filter(canStartFrom).sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name)) : [];
  if (!computers.length && !envs.length) return null;
  const repo = store.floors
    .find((x) => x.id === store.floor)
    ?.repo?.split('/')
    .pop();
  const select = h(
    'select.select',
    { id: 'runs-on', 'aria-label': 'Runs on' },
    h('option', { value: '' }, 'This machine'),
    envs.length ? h('optgroup', { label: 'A fresh computer from an Environment' }, ...envs.map((e) => h('option', { value: `env:${e.id}` }, `⧉ ${e.name}${e.isDefault ? ' (default)' : ''}`))) : null,
    computers.length ? h('optgroup', { label: 'One of your computers' }, ...computers.map((c) => h('option', { value: c.id }, `${cloudBadge({ computerName: c.name })} · ${c.providerType}`))) : null,
  ) as HTMLSelectElement;
  const folder = h('input.input', { id: 'runs-on-cwd', type: 'text', spellcheck: false, autocomplete: 'off', 'aria-label': 'Folder on that computer' }) as HTMLInputElement;
  const note = h('small');
  const runsRow = groupRow('Runs on', 'This machine, a fresh computer from a Factory Environment, or one of your computers', select);
  runsRow.classList.add('runs-on-row');
  const cloudRow = groupRow('Folder', note, folder);
  cloudRow.classList.add('runs-on-folder', 'hidden');
  const mode = h(
    'select.select',
    { id: 'remote-interface', 'aria-label': 'Remote interface' },
    h('option', { value: 'ssh' }, 'Droid CLI over SSH · Raw TTY + Office tools'),
    h('option', { value: 'session' }, 'Factory session · Thread only'),
  ) as HTMLSelectElement;
  const modeRow = groupRow('Remote interface', 'How Droid runs on the selected computer', mode);
  modeRow.classList.add('hidden');
  const listeners: ((cloud: boolean, ssh: boolean) => void)[] = [];
  const pickedEnv = () => (select.value.startsWith('env:') ? envs.find((e) => `env:${e.id}` === select.value) : undefined);
  const picked = () => computers.find((c) => c.id === select.value);
  const paint = (restoreFolder = true) => {
    const [c, e] = [picked(), pickedEnv()];
    const isCloud = !!c || !!e;
    void (cloudRow.classList.toggle('hidden', !isCloud), modeRow.classList.toggle('hidden', !isCloud));
    const ssh = isCloud && mode.value === 'ssh';
    if (e) {
      const clone = e.repositories.find((r) => !!repo && repoName(r.url) === repoName(repo)) ?? (e.repositories.length === 1 ? e.repositories[0] : undefined);
      if (restoreFolder) folder.value = savedCwds()[`env:${e.id}`] ?? '';
      folder.placeholder = clone
        ? `Empty for its clone of ${clone.url
            .replace(/\.git$/, '')
            .split('/')
            .pop()}, or ~/…`
        : 'Empty for its home folder (/home/factory-user), or ~/…';
      note.textContent = ssh
        ? `A computer of its own starts from ${e.name}, and is deleted when it goes home. Droid CLI opens in Raw TTY with office hooks and MCP. Its folder is used as-is: no worktree, Thread or pictures.`
        : `A computer of its own starts from ${e.name} with everything installed (about 10 seconds), and is deleted when it goes home. Its Droid session runs in auto mode through Factory: no worktree or terminal here.`;
    } else if (c) {
      const home = computerHome(c);
      if (restoreFolder) folder.value = savedCwds()[c.id] ?? '';
      folder.placeholder = home ? `Empty for its home folder (${home}), or ~/repo` : `Empty for its home folder, or a full path on ${c.name}`;
      note.textContent = ssh
        ? `Droid CLI opens on ${c.name} in Raw TTY, with live office hooks and MCP over a private SSH reverse tunnel. Its folder is used as-is: no worktree, Thread or pictures.`
        : `Its Droid session runs on ${c.name}, in auto mode, through Factory: no worktree or terminal here. Clone the repository there first if it isn't.`;
    }
    for (const fn of listeners) fn(isCloud, ssh);
  };
  void (select.addEventListener('change', () => paint(true)), mode.addEventListener('change', () => paint(false)), paint(true));
  return {
    rows: [runsRow, modeRow, cloudRow],
    choice: () => {
      const e = pickedEnv();
      const c = picked();
      const m = mode.value === 'ssh' ? 'ssh' : 'session';
      return e ? { computerId: '', computerName: e.name, environmentId: e.id, cwd: folder.value.trim(), mode: m } : c && { computerId: c.id, computerName: c.name, cwd: folder.value.trim(), mode: m };
    },
    onChange: (fn) => {
      listeners.push(fn);
      const isCloud = !!picked() || !!pickedEnv();
      fn(isCloud, isCloud && mode.value === 'ssh');
    },
  };
}
export function cloudSpawn(deskId: string, text: string, o: { model?: string; effort?: AgentEffort; images: string[]; cloud: CloudChoice }): Extract<ClientMsg, { t: 'worker.spawn' }> {
  saveCwd(o.cloud.environmentId ? `env:${o.cloud.environmentId}` : o.cloud.computerId, o.cloud.cwd);
  const remote = cloudHire(o.cloud);
  return o.cloud.mode === 'ssh'
    ? { t: 'worker.spawn', deskId, prompt: text || undefined, model: o.model, effort: o.effort, ssh: remote }
    : { t: 'worker.spawn', deskId, prompt: text || undefined, model: o.model, effort: o.effort, images: o.images.length ? o.images : undefined, cloud: remote };
}
