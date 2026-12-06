import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { LostBranch, WorktreeState } from '../shared/protocol.js';
import { FloorCheckout } from './worktrees/checkout.js';
import { dismiss, inspect, list, removeClean, sendHome, wouldLose, type ExistingWorktrees } from './worktrees/existing.js';
import { BRANCH_PREFIX, WORKTREES_DIR, gitError, real, within } from './worktrees/paths.js';
import type { ListedWorktree, SentHome, WorktreeOwnership, WorktreeRef, WorktreeStart } from './worktrees/types.js';

export type { WorktreeCleanup, WorktreeState } from '../shared/protocol.js';
export { WORKSPACE_FILES, WORKTREES_DIR, describeWork, gitError, workspaceOf } from './worktrees/paths.js';
export type { Freshened, ListedWorktree, SentHome, WorktreeOwnership, WorktreeRef, WorktreeStart } from './worktrees/types.js';

/** Git plumbing for the worktrees the office makes for its workers: hiring, sending home and pruning. */
export class Worktrees extends FloorCheckout {
  constructor(dir: string, plain = false) {
    super(dir, plain);
  }

  /**
   * A new branch and worktree, from where `start` says (see startOf). `from` is the branch it was
   * cut from, which the worker's pull request targets; `note` says when commits the project has were
   * left out. Returns what went wrong as a string. Does not move the project's checkout.
   *
   * For a worker across repositories, `sub` puts it in the folder of that name in the workspace
   * `slug`, which is in `root` (the worker's own floor, when that isn't this project). The path it
   * returns is relative to `root`.
   */
  create(slug: string, sub?: string, root = this.dir, start: WorktreeStart = 'checkout', requestedBranch?: string): (Required<Omit<WorktreeRef, 'made'>> & { from?: string; note?: string }) | string {
    const made = this.createOwned(slug, sub, root, start, requestedBranch);
    if (typeof made === 'string') return made;
    const { ownership: _ownership, ...ref } = made;
    return ref;
  }

  /**
   * Creates a worktree and returns both the worktree ref and its pre-hire branch ownership snapshot,
   * reusing the ref scan already performed for `startOf` instead of running `git for-each-ref` twice.
   */
  createOwned(slug: string, sub?: string, root = this.dir, start: WorktreeStart = 'checkout', requestedBranch?: string): (Required<Omit<WorktreeRef, 'made'>> & { from?: string; note?: string; ownership: WorktreeOwnership }) | string {
    try {
      const { base, from, note, existingHeads } = this.startOf(start);
      const rel = path.join(WORKTREES_DIR, slug, sub ?? '');
      const branch = requestedBranch ?? `${BRANCH_PREFIX}${slug}`;
      const fastSafeBranch = !requestedBranch && /^[a-z0-9][a-z0-9._-]*$/i.test(slug) && !slug.includes('..') && !slug.endsWith('.lock') && !slug.endsWith('.');
      if (!fastSafeBranch) this.gitSync(['check-ref-format', '--branch', branch]);
      this.gitSync(['worktree', 'add', '-b', branch, path.resolve(root, rel), base]);
      const ownership: WorktreeOwnership = existingHeads ? { branch, existing: existingHeads.filter((b) => b !== branch), createdAt: Math.floor(Date.now() / 1000) } : this.ownership(branch);
      return { path: rel, branch, base, from, note, ownership };
    } catch (err) {
      return `Could not create a git worktree: ${gitError(err)}`;
    }
  }

  /** Copy HEAD, index, working files and non-ignored untracked files, without stashing or changing the source. */
  fork(slug: string, source: string, sub?: string, root = this.dir): ReturnType<Worktrees['create']> {
    let made: Exclude<ReturnType<Worktrees['create']>, string> | undefined;
    const git = (args: string[], cwd = source, input?: Buffer) => execFileSync('git', args, { cwd, input, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, maxBuffer: 64 * 1024 * 1024, timeout: 20_000, stdio: ['pipe', 'pipe', 'pipe'] });
    try {
      const at = this.resolve('HEAD', source);
      if (!at || new Worktrees(source).commonDir() !== this.commonDir()) return 'The source is not a worktree of this repository';
      if (git(['diff', '--name-only', '--diff-filter=U']).length) return 'Resolve the source worktree conflicts before forking';
      const gitlinks = [git(['diff', '--cached', '--raw', 'HEAD', '--ignore-submodules=none']), git(['diff', '--raw', '--ignore-submodules=none'])];
      if (gitlinks.some((diff) => /^:.*160000/m.test(diff.toString()))) return 'Commit or clean up submodule changes before forking';
      const options = ['--binary', '--full-index', '--no-ext-diff', '--no-textconv'];
      const staged = git(['diff', '--cached', ...options, at.commit, '--', '.', ':(exclude).droid-office']);
      const unstaged = git(['diff', ...options, '--', '.', ':(exclude).droid-office']);
      const untracked = git(['ls-files', '--others', '--exclude-standard', '-z'])
        .toString()
        .split('\0')
        .filter((f) => f && f !== '.droid-office' && !f.startsWith('.droid-office/'));
      const result = this.create(slug, sub, root, at);
      if (typeof result === 'string') return result;
      made = result;
      const target = path.resolve(root, made.path);
      if (staged.length) git(['apply', '--index', '--binary', '-'], target, staged);
      if (unstaged.length) git(['apply', '--binary', '-'], target, unstaged);
      for (const file of untracked) {
        const dest = path.join(target, file);
        mkdirSync(path.dirname(dest), { recursive: true });
        cpSync(path.join(source, file), dest, { dereference: false, verbatimSymlinks: true, errorOnExist: true, force: false });
      }
      return made;
    } catch (err) {
      let cleanup = '';
      if (made) {
        try {
          this.gitSync(['worktree', 'remove', '--force', path.resolve(root, made.path)]);
          this.gitSync(['branch', '-D', made.branch]);
        } catch (error) {
          cleanup = `; could not clean up the incomplete fork: ${gitError(error)}`;
        }
      }
      return `Could not fork the git worktree: ${gitError(err)}${cleanup}`;
    }
  }

  /**
   * The branch a worktree is on now, which may be one the worker made itself; undefined when HEAD
   * is detached (mid-rebase, say) or the folder is gone.
   */
  async branchOf(wt: WorktreeRef): Promise<string | undefined> {
    if (!wt.path) return undefined;
    const abs = path.join(this.dir, wt.path);
    if (!existsSync(abs)) return undefined;
    const b = await this.git(['rev-parse', '--abbrev-ref', 'HEAD'], abs).catch(() => '');
    return b && b !== 'HEAD' ? b : undefined;
  }

  /**
   * Whether `branch` was made since `than` was, going by the first line of each one's reflog: a
   * worker's own branch, made after the office made it one. False when git can't say.
   */
  async madeSince(branch: string, than: string): Promise<boolean> {
    const [a, b] = await Promise.all([this.createdAt(branch), this.createdAt(than)]);
    return a !== undefined && b !== undefined && a >= b;
  }

  /** When a branch was made (seconds), while its reflog still starts there. */
  private async createdAt(branch: string): Promise<number | undefined> {
    const log = await this.git(['log', '-g', '--date=unix', '--format=%gd %gs', `refs/heads/${branch}`, '--']).catch(() => '');
    const first = /@\{(\d+)\} branch: Created from /.exec(log.split('\n').filter(Boolean).pop() ?? '');
    return first ? Number(first[1]) : undefined;
  }

  /** Where a branch still is: in the project, only on origin (it was pushed), or nowhere. */
  branchState(branch: string): LostBranch {
    const has = (ref: string) => {
      try {
        this.gitSync(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
        return true;
      } catch {
        return false;
      }
    };
    return has(`refs/heads/${branch}`) ? 'here' : has(`refs/remotes/origin/${branch}`) ? 'origin' : 'gone';
  }

  /**
   * Puts back a worktree whose folder was deleted outside the office, where it was: on its branch
   * while that's still here, else on origin's copy of it, else on the branch made again from where it
   * started (`base`, or HEAD when even that commit is gone). Says which, or what went wrong.
   */
  async restore(wt: WorktreeRef): Promise<{ from: LostBranch } | { error: string }> {
    if (!wt.path) return { error: 'it has no folder to put back' };
    const abs = path.join(this.dir, wt.path);
    try {
      // Git still lists the deleted folder, and won't check its branch out anywhere else while it does.
      await this.git(['worktree', 'prune']);
      const from = this.branchState(wt.branch);
      if (from === 'here') await this.git(['worktree', 'add', abs, wt.branch]);
      else if (from === 'origin') await this.git(['worktree', 'add', '-b', wt.branch, abs, `refs/remotes/origin/${wt.branch}`]);
      else {
        const base =
          wt.base &&
          (await this.git(['cat-file', '-e', `${wt.base}^{commit}`]).then(
            () => true,
            () => false,
          ))
            ? wt.base
            : 'HEAD';
        await this.git(['worktree', 'add', '-b', wt.branch, abs, base]);
      }
      return { from };
    } catch (err) {
      return { error: gitError(err) };
    }
  }

  /** Whether a branch is still there: not once it's deleted, or renamed (`git branch -m`). */
  async hasBranch(branch: string): Promise<boolean> {
    return this.git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(
      () => true,
      () => false,
    );
  }

  /** Recorded before the agent starts, so same-second reflogs cannot make a pre-existing branch its own. */
  ownership(branch: string): WorktreeOwnership {
    return {
      branch,
      existing: this.gitSync(['for-each-ref', '--format=%(refname:short)', 'refs/heads'])
        .split('\n')
        .filter((b) => b && b !== branch),
      createdAt: Math.floor(Date.now() / 1000),
    };
  }

  /**
   * Whether `from` was renamed to `branch` (`git branch -m`), going by the reflog that moved with it.
   * Only the rename line counts. "Created from" and a deleted branch are not a rename: git can't say
   * the branch the worktree is on is the office's, so send-home must leave that branch alone.
   */
  async renamedTo(from: string, branch: string): Promise<boolean> {
    const log = await this.git(['log', '-g', '--format=%gs', `refs/heads/${branch}`, '--']).catch(() => '');
    return log.split('\n').includes(`Branch: renamed refs/heads/${from} to refs/heads/${branch}`);
  }

  /**
   * The worktree on the branch it's on now, with the office's own branch kept in `made`. The same ref
   * when nothing moved (a detached HEAD, a missing folder). A rename (`git branch -m`) is followed.
   * A deleted office branch is not a rename: `made` stays so send-home can tell the branch it's on
   * apart from one the worker made.
   */
  async followed(wt: WorktreeRef): Promise<WorktreeRef> {
    const live = await this.branchOf(wt);
    if (!live) return wt;
    let made = wt.made ?? (live === wt.branch ? undefined : wt.branch);
    if (made === live || (made && (await this.renamedTo(made, live)))) made = undefined;
    return live === wt.branch && made === wt.made ? wt : { ...wt, branch: live, made };
  }

  /** What deleting a branch would lose beyond the checkout, remotes and any supplied branches. */
  wouldLose(branch: string, besides: string[] = []): Promise<string> {
    return wouldLose(this.existing, branch, besides);
  }

  /** Uncommitted and unpushed work, excluding work already delivered by a merged PR. */
  inspect(wt: WorktreeRef, landed?: string): Promise<WorktreeState> {
    return inspect(this.existing, wt, landed);
  }

  /** Remove a worker's worktree and apply the office's branch retention rules. */
  sendHome(wt: WorktreeRef, cleanup: 'worktree' | 'all'): Promise<SentHome> {
    return sendHome(this.existing, wt, cleanup);
  }

  /** MCP cleanup never uses force, even if a worker writes between preflight and removal. */
  removeClean(wt: WorktreeRef, keepBranch: boolean, home = this.dir, ownership?: WorktreeOwnership): Promise<SentHome> {
    return removeClean(this.existing, wt, keepBranch, home, ownership);
  }

  /** Gun dismissal: discard owned work, never a project checkout or a branch that predates this worker. */
  dismiss(wt: WorktreeRef, home = this.dir, ownership?: WorktreeOwnership): Promise<string | undefined> {
    return dismiss(this.existing, wt, home, ownership);
  }

  /** List registered worktrees and branches, including strays and branches checked out elsewhere. */
  list(): Promise<{ worktrees: ListedWorktree[]; branches: string[]; strays: string[]; elsewhere: Map<string, string> }> {
    return list(this.existing);
  }

  /** True for a folder inside .droid-office/worktrees, the only place this class deletes on its own. */
  owns(abs: string): boolean {
    return within(path.join(this.root, WORKTREES_DIR), real(abs));
  }

  private readonly existing: ExistingWorktrees = {
    dir: this.dir,
    root: this.root,
    git: (args, cwd) => this.git(args, cwd),
    currentBranch: () => this.currentBranch(),
    commonDir: () => this.commonDir(),
    hasBranch: (branch) => this.hasBranch(branch),
    branchOf: (wt) => this.branchOf(wt),
    followed: (wt) => this.followed(wt),
    wouldLose: (branch, besides) => this.wouldLose(branch, besides),
    madeSince: (branch, than) => this.madeSince(branch, than),
    renamedTo: (from, branch) => this.renamedTo(from, branch),
    createdAt: (branch) => this.createdAt(branch),
    inspect: (wt) => this.inspect(wt),
    owns: (abs) => this.owns(abs),
  };
}
