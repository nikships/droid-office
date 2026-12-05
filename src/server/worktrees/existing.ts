import { existsSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { WorktreeState } from '../../shared/protocol.js';
import { BRANCH_PREFIX, WORKTREES_DIR, describeWork, gitError, isDir, real, within } from './paths.js';
import type { ListedWorktree, SentHome, WorktreeOwnership, WorktreeRef } from './types.js';

export interface ExistingWorktrees {
  dir: string;
  root: string;
  git(args: string[], cwd?: string): Promise<string>;
  currentBranch(): string | undefined;
  commonDir(): string | undefined;
  hasBranch(branch: string): Promise<boolean>;
  branchOf(wt: WorktreeRef): Promise<string | undefined>;
  followed(wt: WorktreeRef): Promise<WorktreeRef>;
  wouldLose(branch: string, besides?: string[]): Promise<string>;
  madeSince(branch: string, than: string): Promise<boolean>;
  renamedTo(from: string, branch: string): Promise<boolean>;
  createdAt(branch: string): Promise<number | undefined>;
  inspect(wt: WorktreeRef): Promise<WorktreeState>;
  owns(abs: string): boolean;
}

/**
 * What deleting `branch` would lose that no remote, the project's checkout or the `besides`
 * branches have, as describeWork says it; '' when nothing.
 */
export async function wouldLose(ctx: ExistingWorktrees, branch: string, besides: string[] = []): Promise<string> {
  const state: WorktreeState = { exists: false, dirty: 0, ahead: 0, unpushed: 0 };
  try {
    state.unpushed = Number(await ctx.git(['rev-list', '--count', branch, '--not', 'HEAD', '--remotes', ...besides, '--']));
  } catch (err) {
    state.error = gitError(err);
  }
  return describeWork(state);
}

/**

 * What a worktree holds: uncommitted changes, commits since it was made, and the commits only it has.
 * `landed` is a commit already delivered (the head of its merged pull request): it and the commits
 * before it don't count as unpushed, even once the forge has deleted the branch.
 */
export async function inspect(ctx: ExistingWorktrees, wt: WorktreeRef, landed?: string): Promise<WorktreeState> {
  const abs = wt.path ? path.join(ctx.dir, wt.path) : undefined;
  const exists = !!abs && existsSync(abs);
  const state: WorktreeState = { exists, dirty: 0, ahead: 0, unpushed: 0 };
  try {
    if (exists) state.dirty = (await ctx.git(['status', '--porcelain'], abs)).split('\n').filter(Boolean).length;
    // A commit this checkout never fetched (the forge updated the branch itself) can't be left out.
    const known =
      landed &&
      /^[0-9a-f]{40,64}$/.test(landed) &&
      (await ctx.git(['cat-file', '-e', `${landed}^{commit}`]).then(
        () => true,
        () => false,
      ));
    // The office's own branch, when the worker has moved to another, holds its work too.
    const made = wt.made && wt.made !== wt.branch && (await ctx.hasBranch(wt.made)) ? [wt.made] : [];
    // The worktree's own HEAD, which a detached checkout (`git checkout --detach`, a rebase) moves
    // past every branch: those commits go with the folder.
    const head = exists ? await ctx.git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], abs).catch(() => '') : '';
    const tips = [wt.branch, ...made, ...(head ? [head] : [])];
    // On no remote and not in the project's own checkout either: what deleting the branch would lose.
    state.unpushed = Number(await ctx.git(['rev-list', '--count', ...tips, '--not', 'HEAD', '--remotes', ...(known ? [landed] : [])]));
    state.ahead = Number(await ctx.git(['rev-list', '--count', ...tips, '--not', wt.base ?? 'HEAD']).catch(() => state.unpushed));
  } catch (err) {
    state.error = gitError(err);
  }
  return state;
}

/**
 * Sends one worktree home: decides which branch dies, deletes it, and says what was kept.
 * `worktree` removes only the folder. `all` also removes the office's branch and a branch the worker
 * made, but never one that was already there, and never the office's branch while it still has
 * commits no remote, the project's checkout or the branch it's on has. One `wouldLose` check, and
 * only for a ref that remembers the office's branch in `made`: a ref without one (prune's, after its
 * own `describeWork` and `--force` check) loses the branch it names under 'all'.
 * Gun dismissal (`dismiss`) does not come through here.
 */
export async function sendHome(ctx: ExistingWorktrees, wt: WorktreeRef, cleanup: 'worktree' | 'all'): Promise<SentHome> {
  const cur = await ctx.followed(wt);
  let mode = cleanup;
  let gone = cur;
  let keptBranch: string | undefined;
  let keptWhy: string | undefined;
  if (mode === 'all' && cur.made) {
    if (!(await ctx.hasBranch(cur.made))) {
      // The agent deleted the office's branch (a rename is followed, see followed), so git can't say
      // whether the one it's on is its own or was there before it: that one stays.
      mode = 'worktree';
      keptBranch = cur.branch;
    } else {
      // The office's own branch stays while it has commits that no remote, the project's checkout
      // or the branch it's on has.
      const work = await ctx.wouldLose(cur.made, [cur.branch]);
      if (work) {
        keptBranch = cur.made;
        keptWhy = work;
      }
      // A branch it made itself goes with it; one that was there before it (main, say) isn't the office's to delete.
      if (await ctx.madeSince(cur.branch, cur.made)) {
        if (work) gone = { ...cur, made: undefined };
      } else if (work) mode = 'worktree';
      else {
        gone = { ...cur, branch: cur.made, made: undefined };
        keptBranch = undefined;
        keptWhy = undefined;
      }
    }
  } else if (mode === 'worktree') keptBranch = cur.branch;
  const extra = mode === 'all' && gone.made && gone.made !== gone.branch ? gone.made : undefined;
  const kept = keptBranch ? `${mode === 'all' ? ', and' : ' and'} kept branch ${keptBranch}${keptWhy ? ` — it has ${keptWhy}` : ''}` : '';
  const note = mode === 'all' ? `worktree and branch ${gone.branch}${kept}` : `worktree${kept}`;
  try {
    if (gone.path) {
      const abs = path.join(ctx.dir, gone.path);
      if (existsSync(abs)) {
        try {
          await ctx.git(['worktree', 'remove', '--force', '--force', abs]);
        } catch (err) {
          // Git won't (a lock, a submodule), but it is the office's own folder: take it out ourselves.
          if (!ctx.owns(abs)) throw err;
          await rm(abs, { recursive: true, force: true });
        }
      }
    }
    // Forget worktrees whose folders are gone: this one, and any someone rm -rf'd by hand.
    await ctx.git(['worktree', 'prune']);
    if (mode === 'all') {
      await ctx.git(['branch', '-D', gone.branch]);
      // Already decided this one holds nothing the other lacks: a failure here doesn't undo that.
      if (extra) await ctx.git(['branch', '-D', extra]).catch(() => undefined);
    }
    return { note };
  } catch (err) {
    return { error: gitError(err) };
  }
}

/** MCP cleanup never uses force, even if a worker writes between preflight and removal. */
export async function removeClean(ctx: ExistingWorktrees, wt: WorktreeRef, keepBranch: boolean, home = ctx.dir, ownership?: WorktreeOwnership): Promise<SentHome> {
  try {
    const cur = await ctx.followed(wt);
    if (!cur.path || !within(path.join(real(home), WORKTREES_DIR), real(path.resolve(ctx.dir, cur.path)))) throw new Error('refusing to remove the main checkout or a worktree outside the owning office');
    const abs = path.resolve(ctx.dir, cur.path);
    if (real(path.resolve(abs, await ctx.git(['rev-parse', '--git-common-dir'], abs))) !== ctx.commonDir()) throw new Error('the worktree belongs to a different repository');
    if (!(await ctx.branchOf(cur))) throw new Error('keep a detached worktree until its commits are on a local branch');
    if ((await ctx.inspect(cur)).dirty) throw new Error('worktree has uncommitted changes; commit them or keep the worktree');
    // Git refuses dirty/untracked/locked worktrees and checked-out branches without force.
    await ctx.git(['worktree', 'remove', abs]);
    if (!keepBranch) {
      if (cur.branch === ctx.currentBranch() || (ownership?.existing.includes(cur.branch) && cur.branch !== ownership.branch)) return { note: `Removed worktree; kept pre-existing branch ${cur.branch}` };
      try {
        await ctx.git(['branch', '-d', cur.branch]);
      } catch {
        return { note: `Removed worktree; kept branch ${cur.branch} because Git refused safe deletion` };
      }
    }
    return { note: `Removed worktree${keepBranch ? `; kept branch ${cur.branch}` : ` and branch ${cur.branch}`}` };
  } catch (err) {
    return { error: gitError(err) };
  }
}

/** Gun dismissal: discard owned work, never a project checkout or a branch that predates this worker. */
export async function dismiss(ctx: ExistingWorktrees, wt: WorktreeRef, home = ctx.dir, ownership?: WorktreeOwnership): Promise<string | undefined> {
  try {
    if (!wt.path) throw new Error('the worker has no owned worktree folder');
    const abs = path.resolve(ctx.dir, wt.path);
    if (!within(path.join(real(home), WORKTREES_DIR), real(abs))) throw new Error('refusing to delete a worktree outside the owning office');
    if (existsSync(abs) && real(path.resolve(abs, await ctx.git(['rev-parse', '--git-common-dir'], abs))) !== ctx.commonDir()) throw new Error('the worktree belongs to a different repository');
    const original = ownership?.branch ?? wt.made ?? wt.branch;
    const branches = new Set<string>();
    if (original.startsWith(BRANCH_PREFIX)) branches.add(original);
    const candidates = new Set([wt.branch]);
    if (existsSync(abs)) {
      const live = await ctx.branchOf(wt);
      if (live) candidates.add(live);
      // Includes earlier branches the worker created and left behind, not just the active one.
      const log = await ctx.git(['reflog', 'show', '--format=%gs', 'HEAD'], abs);
      for (const line of log.split('\n')) {
        const checkout = /^checkout: moving from (\S+) to (\S+)$/.exec(line);
        if (checkout) {
          candidates.add(checkout[1]);
          candidates.add(checkout[2]);
        }
      }
    }
    for (const branch of candidates) {
      if (branch === ctx.currentBranch() || ownership?.existing.includes(branch) || !(await ctx.hasBranch(branch))) continue;
      if (await ctx.renamedTo(original, branch)) branches.add(branch);
      else if (ownership) {
        const createdAt = await ctx.createdAt(branch);
        if (createdAt !== undefined && createdAt >= ownership.createdAt) branches.add(branch);
      } else if (branch !== original && (await ctx.madeSince(branch, original))) {
        // Old state has no branch inventory: ties cannot prove that a branch wasn't already there.
        const [createdAt, originalAt] = await Promise.all([ctx.createdAt(branch), ctx.createdAt(original)]);
        if (createdAt !== undefined && originalAt !== undefined && createdAt > originalAt) branches.add(branch);
      }
    }
    branches.delete(ctx.currentBranch() ?? '');
    // Unlike ordinary send-home, this does not consult dirty/unpushed or wouldLose protections.
    if (existsSync(abs)) {
      try {
        await ctx.git(['worktree', 'remove', '--force', '--force', abs]);
      } catch (err) {
        // Across repositories this folder is inside the owning office, not this repository's office.
        if (!within(path.join(real(home), WORKTREES_DIR), real(abs))) throw err;
        await rm(abs, { recursive: true, force: true });
      }
    }
    await ctx.git(['worktree', 'prune']);
    const errors: string[] = [];
    for (const branch of branches) {
      if (!(await ctx.hasBranch(branch))) continue;
      try {
        await ctx.git(['branch', '-D', branch]);
      } catch (err) {
        errors.push(`${branch}: ${gitError(err)}`);
      }
    }
    return errors.length ? errors.join('; ') : undefined;
  } catch (err) {
    return gitError(err);
  }
}

/**
 * The worktrees git has under .droid-office/worktrees, every office/* branch, and folders there git
 * doesn't know. A workspace (a worker across repositories) is a folder there with worktrees in it,
 * not a stray. `elsewhere` are office/* branches checked out somewhere else: in another floor's
 * workspace, by a worker across repositories that this project's office doesn't list.
 */
export async function list(ctx: ExistingWorktrees): Promise<{ worktrees: ListedWorktree[]; branches: string[]; strays: string[]; elsewhere: Map<string, string> }> {
  const home = path.join(ctx.root, WORKTREES_DIR);
  const worktrees: ListedWorktree[] = [];
  const elsewhere = new Map<string, string>();
  let cur: ListedWorktree | undefined;
  let abs = '';
  for (const line of (await ctx.git(['worktree', 'list', '--porcelain'])).split('\n')) {
    if (line.startsWith('worktree ')) {
      abs = real(line.slice('worktree '.length));
      cur = within(home, abs) ? { path: path.relative(ctx.root, abs), head: '' } : undefined;
      if (cur) worktrees.push(cur);
    } else if (cur && line.startsWith('HEAD ')) cur.head = line.slice('HEAD '.length);
    else if (line.startsWith('branch ')) {
      const branch = line.slice('branch '.length).replace(/^refs\/heads\//, '');
      if (cur) cur.branch = branch;
      else if (branch.startsWith(BRANCH_PREFIX)) elsewhere.set(branch, abs);
    }
  }
  const branches = (await ctx.git(['for-each-ref', '--format=%(refname:short)', `refs/heads/${BRANCH_PREFIX}`])).split('\n').filter(Boolean);
  const known = worktrees.map((w) => path.join(ctx.root, w.path));
  const strays = existsSync(home)
    ? readdirSync(home)
        .map((n) => path.join(home, n))
        .filter((p) => !known.some((k) => k === p || within(p, k)) && isDir(p))
        .map((p) => path.relative(ctx.root, p))
    : [];
  return { worktrees, branches, strays, elsewhere };
}
