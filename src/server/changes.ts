import { execute } from './rust-engine.js';
import { changedImageType, type ChangesState } from '../shared/protocol.js';
import { githubPulls } from './github.js';
import type { PullHost } from './forge.js';
import { Worktrees } from './worktrees.js';
import { checkoutDirty, choosePullBase, pushBranch } from './open-pull.js';
const POLL_MS = 10_000;
const UNHOOKED_POLL_MS = 2000;
export type ChangesTarget = {
  name: string;
  cwd: string;
  rel: string;
  worktreeBase?: string;
  baseBranch?: string | null;
  prBaseFallback?: string | null;
  openPull?(branch: string): { number: number; url: string } | undefined;
  refreshGitHub?(): void;
  hooked?: boolean;
};
export type ChangesEvents = { state(state: ChangesState, clients: string[]): void; toast(text: string, level: 'info' | 'warn' | 'error', workerId?: string): void; refreshGitHub(): void };
type Watch = { workerId: string; repo?: string; clients: Set<string>; timer?: NodeJS.Timeout; polling: boolean; again?: boolean; last?: ChangesState; lastKey?: string; busy?: string };
const task = <T>(action: string, payload: unknown) => execute<T>('building', {}, action, payload);
type Snapshot = Pick<ChangesState, 'base' | 'ahead' | 'subject' | 'files' | 'more'> & { branch: string };
export async function insideCheckout(cwd: string, path: string): Promise<string | undefined> {
  return (await task<string | null>('changes.inside', { cwd, path })) ?? undefined;
}
const watchKey = (workerId: string, repo?: string) => (repo ? `${workerId} ${repo}` : workerId);
const openedKey = (repo: string | undefined, branch: string) => `${repo ?? ''}\n${branch}`;
export class Changes {
  private watches = new Map<string, Watch>();
  private opened = new Map<string, { number: number; url: string }>();
  constructor(
    private baseBranch: string | undefined,
    private target: (workerId: string, repo?: string) => ChangesTarget | undefined,
    private openPull: (branch: string) => { number: number; url: string } | undefined,
    private events: ChangesEvents,
    private pulls: PullHost = githubPulls,
  ) {
    if (baseBranch === 'HEAD') this.baseBranch = undefined;
  }
  watch(workerId: string, clientId: string, repo?: string) {
    const key = watchKey(workerId, repo);
    const w = this.entry(workerId, repo);
    void ((w.timer ??= setInterval(() => void this.poll(key), this.target(workerId, repo)?.hooked ? POLL_MS : UNHOOKED_POLL_MS)), w.clients.add(clientId));
    if (w.last) this.events.state(w.last, [clientId]);
    void this.poll(key, true);
  }
  unwatch(workerId: string, clientId: string, repo?: string) {
    this.unwatchKey(watchKey(workerId, repo), clientId);
  }
  unwatchAll(clientId: string) {
    for (const key of [...this.watches.keys()]) this.unwatchKey(key, clientId);
  }
  touched(workerId: string) {
    for (const [key, w] of this.watches) if (w.workerId === workerId && w.clients.size) void this.poll(key, true);
  }
  forget(workerId: string) {
    for (const [key, w] of [...this.watches]) if (w.workerId === workerId) this.drop(key);
  }
  stop() {
    for (const key of [...this.watches.keys()]) this.drop(key);
  }
  private checkout(t: ChangesTarget) {
    const baseBranch = t.baseBranch === undefined ? this.baseBranch : t.baseBranch === 'HEAD' ? undefined : (t.baseBranch ?? undefined);
    return { cwd: t.cwd, baseBranch, worktreeBase: t.worktreeBase };
  }
  async diff(workerId: string, path: string, repo?: string): Promise<{ diff: string; truncated: boolean } | string> {
    const t = this.target(workerId, repo);
    if (!t) return 'No such worker';
    try {
      return await task('changes.diff', { ...this.checkout(t), path });
    } catch (err) {
      return (err as Error).message;
    }
  }
  async file(workerId: string, path: string, side: 'old' | 'new', repo?: string): Promise<{ type: string; body: Buffer } | { status: number; error: string }> {
    if (!changedImageType(path)) return { status: 415, error: 'Only pictures can be previewed' };
    const t = this.target(workerId, repo);
    if (!t) return { status: 404, error: 'No such worker' };
    try {
      const result = await task<{ type: string; body: string } | { status: number; error: string }>('changes.image', { ...this.checkout(t), path, side });
      return 'error' in result ? result : { type: result.type, body: Buffer.from(result.body, 'base64') };
    } catch (err) {
      return { status: 500, error: (err as Error).message };
    }
  }
  async commit(workerId: string, message: string, who: string, repo?: string): Promise<string | undefined> {
    const msg = message.trim();
    if (!msg) return 'The commit needs a message';
    return this.action(workerId, repo, 'Committing…', async (t) => {
      await task('changes.commit', { cwd: t.cwd, message: msg });
      const subject = msg.split('\n')[0];
      this.events.toast(`${who} committed “${subject.length > 60 ? `${subject.slice(0, 59)}…` : subject}” at ${t.name}'s desk`, 'info', workerId);
    });
  }
  async discard(workerId: string, filePath: string | undefined, who: string, repo?: string): Promise<string | undefined> {
    return this.action(workerId, repo, 'Discarding…', async (t, w) => {
      const name = await task<string | null>('changes.discard', { cwd: t.cwd, path: filePath, all: filePath === undefined });
      if (name !== null) {
        this.events.toast(`${who} discarded the changes to ${name} at ${t.name}'s desk`, 'info', workerId);
      } else {
        const n = w.last?.files.filter((f) => f.uncommitted).length ?? 0;
        this.events.toast(`${who} discarded ${n ? `${n} uncommitted change${n > 1 ? 's' : ''}` : 'the uncommitted changes'} at ${t.name}'s desk`, 'info', workerId);
      }
      return undefined;
    });
  }
  async pullRequest(workerId: string, title: string, body: string, who: string, repo?: string): Promise<string | undefined> {
    if (!title.trim()) return 'The pull request needs a title';
    return this.action(workerId, repo, 'Pushing the branch and opening a pull request…', async (t, w) => {
      const s = await this.compute(w, t);
      if (s.error) return s.error;
      if (!s.branch || !s.prBase) return "This checkout isn't on a branch of its own";
      if (s.pr) return `There's already a pull request for ${s.branch}: ${s.pr.url}`;
      if (await checkoutDirty(t.cwd)) return 'Commit the changes first';
      if (!s.ahead) return `${s.branch} has no commits that ${s.prBase} lacks`;
      await pushBranch(t.cwd, s.branch, 120_000);
      const { number, url } = await this.pulls.createPull(t.cwd, s.branch, s.prBase, title.trim(), body);
      void (this.opened.set(openedKey(repo, s.branch), { number, url }), this.events.toast(`${who} opened a pull request for ${t.name}: ${url}`, 'info', workerId));
      if (t.refreshGitHub) t.refreshGitHub();
      else this.events.refreshGitHub();
      return undefined;
    });
  }
  private drop(key: string) {
    const w = this.watches.get(key);
    if (!w) return;
    void (clearInterval(w.timer), this.watches.delete(key));
  }
  private unwatchKey(key: string, clientId: string) {
    const w = this.watches.get(key);
    if (!w) return;
    w.clients.delete(clientId);
    if (!w.clients.size && !w.busy) this.drop(key);
  }
  private entry(workerId: string, repo?: string): Watch {
    const key = watchKey(workerId, repo);
    let w = this.watches.get(key);
    if (!w) void ((w = { workerId, repo, clients: new Set(), polling: false }), this.watches.set(key, w));
    return w;
  }
  private async action(workerId: string, repo: string | undefined, label: string, fn: (t: ChangesTarget, w: Watch) => Promise<string | undefined>): Promise<string | undefined> {
    const t = this.target(workerId, repo);
    if (!t) return 'No such worker';
    const key = watchKey(workerId, repo);
    const w = this.entry(workerId, repo);
    if (w.busy) return `Hold on — still ${w.busy.toLowerCase().replace(/…$/, '')}`;
    w.busy = label;
    if (w.last) this.push(w, { ...w.last, busy: label });
    let error: string | undefined;
    try {
      error = await fn(t, w);
    } catch (err) {
      error = String((err as Error).message ?? err);
    }
    void ((w.busy = undefined), (w.lastKey = undefined), await this.poll(key, true));
    if (!w.clients.size) this.drop(key);
    return error;
  }
  private async poll(key: string, now = false) {
    const w = this.watches.get(key);
    if (!w || (!now && !w.clients.size)) return;
    if (w.polling) {
      if (now) w.again = true;
      return;
    }
    w.polling = true;
    try {
      const t = this.target(w.workerId, w.repo);
      const state = t ? await this.compute(w, t) : errorState(w, '', 'No such worker');
      if (w.busy) state.busy = w.busy;
      const key = JSON.stringify({ ...state, at: 0 });
      if (key !== w.lastKey) void ((w.lastKey = key), this.push(w, state));
      w.last = state;
    } finally {
      w.polling = false;
      if (w.again && this.watches.get(key) === w) void ((w.again = false), void this.poll(key, true));
    }
  }
  private push(w: Watch, state: ChangesState) {
    w.last = state;
    if (w.clients.size) this.events.state(state, [...w.clients]);
  }
  private async compute({ workerId, repo }: { workerId: string; repo?: string }, t: ChangesTarget): Promise<ChangesState> {
    try {
      const checkout = this.checkout(t);
      const state = await task<Snapshot>('changes.state', checkout);
      const { branch } = state;
      const named = (b: string | null | undefined) => (b && b !== 'HEAD' ? b : undefined);
      let prBase: string | undefined;
      if (named(branch) && branch !== checkout.baseBranch) {
        const trees = new Worktrees(t.cwd);
        prBase = await choosePullBase(trees, branch, { from: named(t.baseBranch), configured: t.openPull ? undefined : this.baseBranch, current: named(t.prBaseFallback), defaultBranch: trees.defaultBranch() });
      }
      const pr = named(branch) ? (this.opened.get(openedKey(repo, branch)) ?? (t.openPull ?? this.openPull)(branch)) : undefined;
      return { workerId, ...(repo ? { repo } : {}), dir: t.rel, ...state, prBase, pr, at: Date.now() };
    } catch (err) {
      return errorState({ workerId, repo }, t.rel, String((err as Error).message ?? err));
    }
  }
}
function errorState({ workerId, repo }: { workerId: string; repo?: string }, dir: string, error: string): ChangesState {
  return { workerId, ...(repo ? { repo } : {}), dir, base: 'HEAD', ahead: 0, files: [], more: 0, error, at: Date.now() };
}
