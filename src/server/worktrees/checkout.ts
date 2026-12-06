import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { gitError, gitRefusal, real, resolveGitDirs } from './paths.js';
import type { Freshened, WorktreeStart } from './types.js';

const execFileP = promisify(execFile);
/** A fetch this recent is fresh enough for the next worktree: a burst of hires shares one. */
const FETCH_FRESH_MS = 15_000;
const FETCH_TIMEOUT_MS = 15_000;

/** Branch selection, fetching and updates for the floor's own checkout. */
export abstract class FloorCheckout {
  /** The project dir with symlinks resolved, so it compares with the paths git prints. */
  protected readonly root: string;
  /** When each branch was last fetched, and the fetches under way, by branch. */
  private fetchedAt = new Map<string, number>();
  private fetching = new Map<string, Promise<void>>();
  /** The last fetch's error, so the office's log says it once rather than on every hire. */
  private fetchError?: string;
  private branchJson?: string;
  private branchValue?: string;

  /**
   * For a plain folder (see Floor.plain), the folder it's in as a GIT_CEILING_DIRECTORIES entry: git
   * stops at the plain folder rather than answering for a checkout it's inside. Real, since git
   * compares it with the real path of where it runs.
   */
  readonly ceiling?: string;
  private env?: NodeJS.ProcessEnv;

  constructor(
    protected dir: string,
    plain = false,
  ) {
    this.root = real(dir);
    if (plain) {
      this.ceiling = path.dirname(this.root);
      this.env = { ...process.env, GIT_CEILING_DIRECTORIES: [this.ceiling, process.env.GIT_CEILING_DIRECTORIES].filter(Boolean).join(path.delimiter) };
    }
  }

  /** The owner's floor override, shared by every Worktrees instance for this checkout. */
  selectedBranch(): string | undefined {
    try {
      const json = readFileSync(this.branchFile, 'utf8');
      if (json !== this.branchJson) {
        const value = JSON.parse(json);
        this.branchValue = typeof value?.branch === 'string' && this.validBranch(value.branch) ? value.branch : undefined;
        this.branchJson = json;
      }
      return this.branchValue;
    } catch {
      this.branchJson = undefined;
      this.branchValue = undefined;
      return undefined;
    }
  }

  get branchFile(): string {
    return path.join(this.dir, '.droid-office', 'floor-branch.json');
  }

  /** Give workers a readable default setting without replacing an owner's saved choice. */
  ensureBranchFile(): void {
    const file = this.branchFile;
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    try {
      writeFileSync(file, JSON.stringify({ branch: null }), { flag: 'wx', mode: 0o600 });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }

  baseBranch(): string | undefined {
    return this.selectedBranch() ?? this.defaultBranch();
  }

  validBranch(branch: string): boolean {
    if (!branch || branch.startsWith('-') || branch.includes('@{')) return false;
    try {
      this.gitSync(['check-ref-format', '--branch', branch]);
      return true;
    } catch {
      return false;
    }
  }

  branches(): string[] {
    try {
      const refs = this.gitSync(['for-each-ref', '--format=%(refname)%00%(worktreepath)', 'refs/heads/', 'refs/remotes/origin/'])
        .split('\n')
        .map((r) => r.split('\0'));
      const elsewhere = new Set(refs.filter(([ref, cwd]) => ref.startsWith('refs/heads/') && cwd && real(cwd) !== this.root).map(([ref]) => ref.slice('refs/heads/'.length)));
      return [
        ...new Set(
          refs
            .map(([ref]) => ref)
            .filter((r) => r && r !== 'refs/remotes/origin/HEAD')
            .map((r) => r.replace(/^refs\/(heads|remotes\/origin)\//, '')),
        ),
      ]
        .filter((b) => !elsewhere.has(b))
        .sort();
    } catch {
      return [];
    }
  }

  saveBranch(branch: string | null): void {
    if (branch !== null && !this.validBranch(branch)) throw new Error('Invalid branch name');
    const file = this.branchFile;
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.tmp`, JSON.stringify({ branch }), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  }

  /** Snapshot of all local heads, origin remotes, and origin/HEAD symref in one git call. */
  protected readRefSnapshot(): { heads: Map<string, string>; remotes: Map<string, string>; originHead?: string } {
    const heads = new Map<string, string>();
    const remotes = new Map<string, string>();
    let originHead: string | undefined;
    try {
      const out = this.gitSync(['for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)', 'refs/heads/', 'refs/remotes/origin/']);
      for (const line of out.split('\n')) {
        if (!line) continue;
        const [ref, sha, symref] = line.split('\0');
        if (ref === 'refs/remotes/origin/HEAD') {
          if (symref?.startsWith('refs/remotes/origin/')) originHead = symref.slice('refs/remotes/origin/'.length);
          continue;
        }
        if (ref.startsWith('refs/heads/') && sha) heads.set(ref.slice('refs/heads/'.length), sha);
        else if (ref.startsWith('refs/remotes/origin/') && sha) remotes.set(ref.slice('refs/remotes/origin/'.length), sha);
      }
    } catch {
      // repository may have no refs yet
    }
    return { heads, remotes, originHead };
  }

  /** The branch a worktree made from `start` is cut from: the default branch for 'main' (the checkout's when there's none). */
  private branchFor(start: 'main' | 'checkout'): string | undefined {
    return start === 'main' || this.selectedBranch() ? (this.baseBranch() ?? this.currentBranch()) : this.currentBranch();
  }

  protected startOf(start: WorktreeStart): { base: string; from?: string; note?: string; existingHeads?: string[] } {
    if (typeof start === 'object') return { base: start.commit, from: start.branch };
    const snap = this.readRefSnapshot();
    const selected = this.selectedBranch();
    const cur = this.currentBranch();
    const fallbackDefault = snap.originHead ?? ['main', 'master'].find((b) => snap.remotes.has(b) || snap.heads.has(b));
    const from = start === 'main' || selected ? (selected ?? fallbackDefault ?? cur) : cur;
    if (selected && from && !snap.heads.has(from) && !snap.remotes.has(from)) {
      throw new Error(`The selected floor branch ${from} no longer exists`);
    }
    const existingHeads = [...snap.heads.keys()];
    const head = (cur ? snap.heads.get(cur) : undefined) ?? this.gitSync(['rev-parse', 'HEAD']);
    if (!from) return { base: head, existingHeads };
    const local = from === cur ? head : snap.heads.get(from);
    const remote = snap.remotes.get(from);
    if (!remote) return { from, base: local ?? head, existingHeads };
    if (local === remote || !local || this.isAncestor(local, remote)) return { from, base: remote, existingHeads };
    if (this.isAncestor(remote, local)) return { from, base: local, existingHeads };
    const n = Number(this.gitSync(['rev-list', '--count', local, '--not', remote]));
    return { from, base: remote, note: `starts from origin/${from}, without the ${n} commit${n === 1 ? '' : 's'} on ${from} that origin doesn't have`, existingHeads };
  }

  /**
   * Brings origin's copy of the branch a worktree made from `start` is cut from up to date, so it
   * starts from what's on the forge now (a pull request merged since, say) rather than from a checkout
   * nobody pulled. Resolves either way: offline, or with no origin, worktrees start from what's here.
   * Undefined when there's nothing to wait for (a fetch this recent, or no branch to fetch). Never
   * checks out or clones.
   */
  fetch(start: 'main' | 'checkout' = 'checkout'): Promise<void> | undefined {
    const from = this.branchFor(start);
    if (!from) return undefined;
    return this.fetchBranch(from);
  }

  /** Refreshes an explicitly picked origin branch, without moving a local branch, tag or commit. */
  fetchRef(ref: string, cwd = this.dir): Promise<void> | undefined {
    if (ref === 'HEAD') return undefined;
    const prefix = ['origin/', 'refs/remotes/origin/'].find((p) => ref.startsWith(p));
    if (!prefix) {
      const at = this.resolve(ref, cwd);
      if (at && (!at.branch || this.commitOf(`refs/heads/${ref}`))) return undefined;
    }
    const from = prefix ? ref.slice(prefix.length) : ref;
    if (prefix && from === 'HEAD') {
      const branch = this.defaultBranch();
      return branch ? this.fetchBranch(branch) : undefined;
    }
    try {
      this.gitSync(['check-ref-format', `refs/heads/${from}`]);
    } catch {
      return undefined;
    }
    return this.fetchBranch(from);
  }

  private fetchBranch(from: string): Promise<void> | undefined {
    const under = this.fetching.get(from);
    if (under) return under;
    if (Date.now() - (this.fetchedAt.get(from) ?? 0) < FETCH_FRESH_MS || !this.hasOrigin()) return undefined;
    // Never stop to ask for a password: there's nobody at the office's terminal to type it.
    const env = { ...(this.env ?? process.env), GIT_TERMINAL_PROMPT: '0' };
    const fetching = execFileP('git', ['fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${from}:refs/remotes/origin/${from}`], { cwd: this.dir, env, timeout: FETCH_TIMEOUT_MS })
      .then(
        () => {
          this.fetchError = undefined;
        },
        (err) => {
          // Its first complaint says what's wrong; the last line is advice about access rights.
          const why =
            String((err as { stderr?: string }).stderr ?? '')
              .split('\n')
              .find((l) => /^(fatal|error):/.test(l)) ?? gitError(err);
          if (why !== this.fetchError) console.warn(`droid-office: couldn't fetch origin/${from} in ${this.dir}, so new workers start from what's here: ${why}`);
          this.fetchError = why;
        },
      )
      .then(() => {
        this.fetchedAt.set(from, Date.now());
        this.fetching.delete(from);
      });
    this.fetching.set(from, fetching);
    return fetching;
  }

  /**
   * origin's default branch (what origin/HEAD points at), else main or master, on origin or here.
   * Undefined when the project has none of those.
   */
  defaultBranch(): string | undefined {
    try {
      const head = this.gitSync(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
      if (head.startsWith('origin/') && head.length > 'origin/'.length) return head.slice('origin/'.length);
    } catch {
      // origin/HEAD is only set by a clone (or `git remote set-head`)
    }
    return ['main', 'master'].find((b) => this.commitOf(`refs/remotes/origin/${b}`) || this.commitOf(`refs/heads/${b}`));
  }

  /**
   * A branch, tag or commit as a worktree's start, read in `cwd` (a lead's worktree, whose HEAD is
   * its own): the commit, and the branch when it names one (`origin/x` and a branch only on origin
   * count, as x). Undefined when there's no such thing.
   */
  resolve(ref: string, cwd = this.dir): { commit: string; branch?: string } | undefined {
    const at = (r: string) => {
      try {
        return this.gitSync(['rev-parse', '--verify', '--quiet', `${r}^{commit}`], cwd);
      } catch {
        return undefined;
      }
    };
    if (ref === 'HEAD') {
      const commit = at('HEAD');
      if (!commit) return undefined;
      const b = this.gitSync(['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
      return { commit, ...(b && b !== 'HEAD' ? { branch: b } : {}) };
    }
    const candidates: [string, string | undefined][] = [
      [`refs/heads/${ref}`, ref],
      [`refs/remotes/${ref}`, ref.startsWith('origin/') ? ref.slice('origin/'.length) : undefined],
      [`refs/remotes/origin/${ref}`, ref],
      [ref, undefined],
    ];
    for (const [r, branch] of candidates) {
      const commit = at(r);
      if (commit) return { commit, ...(branch ? { branch } : {}) };
    }
    return undefined;
  }

  /**
   * Brings the project's checkout to the latest of the default branch, for a worker about to start in
   * it: switches over from another branch, then fast-forwards to origin's copy (fetched beforehand,
   * see fetch). Leaves it as it is, and says why, whenever that could get in someone's way: `busy`
   * names whoever else is working in it, and uncommitted changes on another branch, a merge or rebase
   * under way, a detached HEAD, commits on the default branch that origin doesn't have, or anything
   * git refuses (an untracked file in the way, say) keep it too. Never stashes, resets or discards.
   */
  freshen(busy: string[] = [], parked: string[] = [], main = this.baseBranch()): Freshened {
    if (!main) return {};
    const current = this.currentBranch();
    const latest = this.commitOf(`refs/remotes/origin/${main}`);
    const head = this.commitOf('HEAD');
    if (current === main && (!latest || (head && this.isAncestor(latest, head)))) return { branch: main, main };
    const kept = (why: string, branch = current): Freshened => ({ kept: why, main, ...(branch ? { branch } : {}) });
    const working = (names: string[]) => `${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`} ${names.length === 1 ? 'is' : 'are'} working in it`;
    if (busy.length) return kept(working(busy));
    if (this.midOperation()) return kept('a merge, rebase or cherry-pick is under way there');
    if (!current) return kept("it isn't on a branch");
    // Workers at rest on another branch have it to come back to, and moving it under them would put their next commit on main.
    if (current !== main && parked.length) return kept(working(parked));
    const local = this.commitOf(`refs/heads/${main}`);
    // The local branch can simply move up to origin's: nothing on it would be left behind.
    const behind = !!latest && (!local || this.isAncestor(local, latest));
    let switchedFrom: string | undefined;
    if (current !== main) {
      const dirty = this.gitSync(['status', '--porcelain', '--untracked-files=no']).split('\n').filter(Boolean).length;
      if (dirty) return kept(`it has ${dirty} uncommitted change${dirty === 1 ? '' : 's'} on ${current}`);
      try {
        // One checkout straight to where it ends up, so git refusing leaves everything as it was.
        if (behind && local) this.gitSync(['switch', '--quiet', '--no-overwrite-ignore', '-C', main, `refs/remotes/origin/${main}`]);
        else if (behind) this.gitSync(['switch', '--quiet', '--no-overwrite-ignore', '--create', main, '--track', `origin/${main}`]);
        else if (local) this.gitSync(['switch', '--quiet', '--no-overwrite-ignore', main]);
        else return kept(`it has no ${main} branch`);
      } catch (err) {
        return kept(`git wouldn't switch it to ${main}: ${gitRefusal(err)}`);
      }
      switchedFrom = current;
    }
    const done: Freshened = { main, branch: main, ...(switchedFrom ? { switchedFrom } : {}) };
    const now = this.commitOf('HEAD');
    if (!latest || !now || this.isAncestor(latest, now)) return done;
    if (!this.isAncestor(now, latest)) {
      const n = Number(this.gitSync(['rev-list', '--count', now, '--not', latest]));
      return { ...done, kept: `${main} here has ${n} commit${n === 1 ? '' : 's'} that origin doesn't have, so it wasn't brought up to origin/${main}` };
    }
    try {
      this.gitSync(['merge', '--ff-only', '--quiet', '--no-overwrite-ignore', `refs/remotes/origin/${main}`]);
    } catch (err) {
      return { ...done, kept: `git wouldn't bring ${main} up to origin/${main}: ${gitRefusal(err)}` };
    }
    return done;
  }

  /**
   * Whether the project's checkout sits on a branch whose work has all landed: a merged pull request
   * of that branch ends at the very commit it's on. Nothing there is left to lose by moving off it.
   */
  delivered(pulls: readonly { state: string; headRefName: string; headRefOid?: string }[]): boolean {
    const branch = this.currentBranch();
    const head = this.commitOf('HEAD');
    if (!branch || !head || branch === this.baseBranch()) return false;
    return pulls.some((p) => p.state === 'MERGED' && p.headRefName === branch && p.headRefOid === head);
  }

  /**
   * `at` (see resolve) moved up to origin's copy of its branch when that has everything `at` has and
   * more: a lead sitting on a main nobody pulled shouldn't hand its subagents that old commit.
   */
  caughtUp(at: { commit: string; branch?: string }): { commit: string; branch?: string } {
    const remote = at.branch ? this.commitOf(`refs/remotes/origin/${at.branch}`) : undefined;
    if (!remote || remote === at.commit || !this.isAncestor(at.commit, remote)) return at;
    return { commit: remote, branch: at.branch };
  }

  /** Refreshes origin's copy of `branch` when origin has one, as fetch does for the branch a worktree is cut from. */
  refresh(branch: string): Promise<void> | undefined {
    return this.commitOf(`refs/remotes/origin/${branch}`) ? this.fetchBranch(branch) : undefined;
  }

  /** A merge, rebase, cherry-pick, revert or bisect is under way in the project's checkout. */
  private midOperation(): boolean {
    return ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG'].some((p) => {
      try {
        return existsSync(path.resolve(this.dir, this.gitSync(['rev-parse', '--git-path', p])));
      } catch {
        return false;
      }
    });
  }

  private commitOf(ref: string): string | undefined {
    try {
      return this.gitSync(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    } catch {
      return undefined;
    }
  }

  private hasOrigin(): boolean {
    try {
      return !!this.gitSync(['remote', 'get-url', 'origin']);
    } catch {
      return false;
    }
  }

  private isAncestor(a: string, b: string): boolean {
    try {
      this.gitSync(['merge-base', '--is-ancestor', a, b]);
      return true;
    } catch {
      return false;
    }
  }

  /** The git folder every worktree of this project shares, to tell two checkouts of one repository apart from two repositories. */
  commonDir(): string | undefined {
    if (!this.ceiling) {
      const fast = resolveGitDirs(this.dir);
      if (fast) return real(fast.commonDir);
    }
    try {
      return real(path.resolve(this.dir, this.gitSync(['rev-parse', '--git-common-dir'])));
    } catch {
      return undefined;
    }
  }

  /** The branch the project is on, or undefined when HEAD is detached. */
  currentBranch(): string | undefined {
    if (!this.ceiling) {
      const fast = resolveGitDirs(this.dir);
      if (fast) {
        try {
          const head = readFileSync(path.join(fast.gitDir, 'HEAD'), 'utf8').trim();
          const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
          return ref?.[1] || undefined;
        } catch {
          // fall back to git
        }
      }
    }
    try {
      const b = this.gitSync(['rev-parse', '--abbrev-ref', 'HEAD']);
      return b === 'HEAD' ? undefined : b;
    } catch {
      return undefined;
    }
  }

  /** The first candidate that exists on origin, excluding the PR's head branch. */
  async pushedBranch(candidates: (string | undefined)[], not: string): Promise<string | undefined> {
    for (const c of candidates) {
      if (!c || c === not) continue;
      try {
        await this.git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${c}`]);
        return c;
      } catch {
        // not on the remote (or never fetched)
      }
    }
    return undefined;
  }

  protected gitSync(args: string[], cwd = this.dir): string {
    return execFileSync('git', args, { cwd, env: this.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000 }).trim();
  }

  protected async git(args: string[], cwd = this.dir): Promise<string> {
    const { stdout } = await execFileP('git', args, { cwd, env: this.env, encoding: 'utf8', timeout: 60_000, maxBuffer: 16 * 1024 * 1024 });
    return stdout.trim();
  }
}
