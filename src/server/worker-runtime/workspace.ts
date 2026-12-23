import { Engine, execute } from '../rust-engine.js';
import path from 'node:path';
import type { WorkerInfo, WorkerRepo } from '../../shared/protocol.js';
import { Worktrees, describeWork, type WorktreeCleanup, type WorktreeRef, type WorktreeStart, type WorktreeState } from '../worktrees.js';
import { officePrompt, type PromptSource } from '../prompts.js';
import { setupStep, writePlan, type SetupStep } from '../worktree-setup.js';
import { readHeadBranch } from '../floor-watch.js';
import type { Worker } from './state.js';
import type { RepoSource, WorkerEvents } from './contracts.js';
import { originRepo } from './pr-workflow.js';
const launch = new Engine('launch');
type Worktree = NonNullable<WorkerInfo['worktree']>;
type WorkspaceDependencies = {
  readonly cwd: (info: WorkerInfo) => string;
  readonly dataDir: string;
  readonly dir: string;
  readonly emitUpdate: (w: Worker) => void;
  readonly events: WorkerEvents;
  readonly persist: (onShutdown?: boolean) => void;
  readonly plain: boolean;
  readonly prompts: PromptSource | undefined;
  readonly resume: (id: string, prompt?: string | undefined, images?: readonly string[] | undefined) => string | undefined;
  readonly setupScript: string | undefined;
  readonly trees: Worktrees;
  readonly workers: Map<string, Worker>;
};
export function createWorkspace(ctx: WorkspaceDependencies) {
  function planSetup(id: string, wt: Worktree, others: WorkerRepo[] | undefined, source?: WorkerInfo): string | undefined {
    try {
      const plans = launch.call<{ root: string; dir: string; dataDir: string; label?: string }[]>('workspace.plan', {
        script: ctx.setupScript,
        dir: ctx.dir,
        dataDir: ctx.dataDir,
        wt,
        others,
        source: source && { worktree: source.worktree, repos: source.repos },
      });
      const steps = plans.map((p) => setupStep(p.root, p.dir, p.dataDir, p.label)).filter((s): s is SetupStep => !!s);
      return steps.length ? writePlan(ctx.dataDir, id, steps) : undefined;
    } catch (err) {
      ctx.events.toast(`Worktree setup could not start: ${(err as Error).message} The worker will start without setup.`, 'warn', id);
      return undefined;
    }
  }
  function makeWorkspace(slug: string, repos: RepoSource[], start: WorktreeStart = 'checkout'): { worktree: NonNullable<WorkerInfo['worktree']>; repos: WorkerRepo[]; notes: string[] } | string {
    const made = launch.call<{ worktree: Worktree; repos: WorkerRepo[]; notes: string[] } | string>('workspace.create', { slug, repos, start, dir: ctx.dir });
    if (typeof made === 'string') return made;
    try {
      writeBrief(
        made.worktree,
        made.repos.map((r, i) => ({ name: r.name, project: repos[i].repo ?? repos[i].name, from: r.from })),
      );
    } catch (error) {
      const failed = launch.call<string>('workspace.failed', { dir: ctx.dir, ...made });
      return `Could not write the workspace's brief: ${(error as Error).message}${failed ? `; incomplete workspace cleanup: ${failed}` : ''}`;
    }
    return made;
  }
  function writeBrief(primary: { path: string; branch: string; from?: string }, others: { name: string; project: string; from?: string }[]) {
    const vars = launch.call<{ branch: string; home: string; repos: string }>('workspace.brief', { dir: ctx.dir, home: originRepo(ctx.dir), primary, others });
    const brief = officePrompt(ctx.prompts, 'worker.repos', vars);
    launch.call('workspace.write', { dir: ctx.dir, primary, brief });
  }
  async function clearRepos(info: WorkerInfo, cleanup: WorktreeCleanup | undefined, landed?: string, landedRepos?: Record<string, string | undefined>): Promise<{ note?: string; error?: string }> {
    const trees = treesOf(info, landed, landedRepos).map(({ name, dir, ref, landed }) => ({ name, dir, ref, landed }));
    return execute('launch', {}, 'workspace.clearRepos', { dir: ctx.dir, name: info.name, primary: info.worktree, cleanup, trees });
  }
  function treesOf(info: WorkerInfo, landed?: string, landedRepos?: Record<string, string | undefined>): { name: string; dir: string; trees: Worktrees; ref: WorktreeRef; landed?: string }[] {
    const wt = info.worktree!;
    return [
      { name: path.basename(wt.path), dir: ctx.dir, trees: ctx.trees, ref: wt, landed },
      ...(info.repos ?? []).map((r) => ({ name: r.name, dir: r.dir, trees: new Worktrees(r.dir), ref: { path: path.relative(r.dir, path.join(ctx.dir, r.path)), branch: r.branch, base: r.base }, landed: landedRepos?.[r.floor] })),
    ];
  }
  async function holdsWork(id: string, landed?: string, landedRepos?: Record<string, string | undefined>): Promise<boolean> {
    const info = ctx.workers.get(id)?.info;
    if (!info?.worktree) return false;
    const states = await Promise.all(treesOf(info, landed, landedRepos).map(async (t) => describeWork(await t.trees.inspect(t.ref, t.landed))));
    return states.some(Boolean);
  }
  async function inspectWorktree(id: string): Promise<WorktreeState | undefined> {
    const w = ctx.workers.get(id);
    const info = w?.info;
    if (!w || !info?.worktree) return undefined;
    if (!info.repos?.length) return await syncBranch(w), ctx.trees.inspect(info.worktree);
    const repos = await Promise.all(treesOf(info).map(async (t) => ({ name: t.name, state: await t.trees.inspect(t.ref) })));
    return launch.call('workspace.inspect', repos);
  }
  async function syncBranches(): Promise<void> {
    if (!ctx.plain) {
      const live = readHeadBranch(ctx.dir);
      if (live.found && live.branch) ctx.events.checkout?.(live.branch);
    }
    await Promise.all([...ctx.workers.values()].map((w) => syncBranch(w)));
  }
  async function syncBranch(w: Worker): Promise<void> {
    const wt = w.info.worktree;
    if (!wt || w.info.repos?.length) return;
    const now = await current(wt);
    if (now === wt || ctx.workers.get(w.info.id) !== w || w.info.worktree !== wt) return;
    void ((w.info.worktree = now), ctx.emitUpdate(w), ctx.persist());
  }
  async function current(wt: Worktree): Promise<Worktree> {
    const now = await ctx.trees.followed(wt);
    return now === wt ? wt : { ...wt, branch: now.branch, made: now.made };
  }
  function checkLost(w: Worker, recheck = false): boolean {
    const { info } = w;
    const branch = launch.call<NonNullable<WorkerInfo['lost']>['branch'] | null>('workspace.lost', { dir: ctx.dir, wt: info.worktree, repos: info.repos, lost: info.lost, recheck });
    if ((branch ?? undefined) !== info.lost?.branch) void ((info.lost = branch ? { branch } : undefined), ctx.emitUpdate(w));
    return !!branch;
  }
  function watchFolder(w: Worker) {
    if (!w.info.worktree) return;
    const was = !!w.info.lost;
    if (!checkLost(w) && was && !w.pty) ctx.resume(w.info.id);
  }
  return { planSetup, makeWorkspace, writeBrief, clearRepos, treesOf, holdsWork, inspectWorktree, syncBranches, syncBranch, current, checkLost, watchFolder };
}
export function reposHomeNote(name: string, branch: string, where: string, sent: { name: string; note?: string }[]): string {
  return launch.call('workspace.note', { name, branch, where, sent });
}
export function workspaceNames(dirs: string[]): string[] {
  return launch.call('workspace.names', dirs);
}
export function clearWorkspace(abs: string) {
  launch.call('workspace.clear', abs);
}
