import { existsSync } from 'node:fs';
import path from 'node:path';
import type { GhPull, WorkerInfo } from '../../shared/protocol.js';
import type { Worktrees, WorktreeStart } from '../worktrees.js';
import { isBusy } from '../../shared/status.js';
import type { Worker } from './state.js';

import type { WorkerEvents } from './contracts.js';

interface FloorCheckoutDependencies {
  readonly buildingIdentity: (id: string) => WorkerInfo | undefined;
  readonly dir: string;
  readonly events: WorkerEvents;
  readonly freshMain: () => boolean | undefined;
  readonly get: (id: string) => WorkerInfo | undefined;
  readonly pullList: () => GhPull[] | undefined;
  readonly trees: Worktrees;
  readonly workers: Map<string, Worker>;
}

export function createFloorCheckout(ctx: FloorCheckoutDependencies) {
  let selectingBranch = false;
  let settling = false;
  /**
   * Fetches the branch a fresh worker starts from (the default branch, or the one the project is on;
   * see freshMain), so it starts from what's on the forge now (see Worktrees.fetch). With `checkout`,
   * for one hired into the project's checkout, which is only moved when freshMain is on. Undefined
   * when there's nothing to wait for.
   */
  function fetchBase(checkout = false): Promise<void> | undefined {
    const fresh = freshBase();
    if (checkout && !fresh) return undefined;
    return ctx.trees.fetch(fresh ? 'main' : 'checkout');
  }

  function freshBase(): boolean {
    return !!ctx.trees.selectedBranch() || (ctx.freshMain() ?? false);
  }

  function branchState() {
    return { branches: ctx.trees.branches(), defaultBranch: ctx.trees.defaultBranch(), selectedBranch: ctx.trees.selectedBranch() };
  }

  /** An explicit floor switch has the same no-data-loss and checkout-occupancy guards as a hire. */
  async function selectBranch(branch: string | null): Promise<string | undefined> {
    if (selectingBranch) return 'A floor branch switch is already in progress';
    if (branch !== null && (!ctx.trees.validBranch(branch) || !ctx.trees.branches().includes(branch))) return 'Choose an existing local or origin branch';
    const target = branch ?? ctx.trees.defaultBranch();
    if (!target) return 'This floor has no default branch';
    selectingBranch = true;
    try {
      await ctx.trees.fetchRef(`origin/${target}`);
      const r = freshenWith(false, target);
      if (r.kept && r.branch !== target) return `Couldn't switch the floor to ${target}: ${r.kept}`;
      ctx.trees.saveBranch(branch);
      ctx.events.checkout?.(r.branch ?? target);
      ctx.events.toast(`🌿 Floor branch set to ${target}${branch === null ? ' (repository default)' : ''}${r.kept ? `: ${r.kept}` : ''}`, 'info');
      return undefined;
    } catch (err) {
      return `Couldn't switch the floor branch: ${(err as Error).message}`;
    } finally {
      selectingBranch = false;
    }
  }

  /**
   * Fetches what a subagent of `lead` starts from, independently of freshMain: the origin branch the
   * lead picked, or the one its own HEAD is on, so a lead sitting on an old main doesn't hand it that.
   */
  function fetchStart(lead: string, from?: string): Promise<void> | undefined {
    const boss = ctx.get(lead) ?? ctx.buildingIdentity(lead);
    if (!boss) return undefined;
    const cwd = boss.worktree ? path.join(ctx.dir, boss.worktree.path) : ctx.dir;
    const where = existsSync(cwd) ? cwd : ctx.dir;
    if (from !== undefined) return ctx.trees.fetchRef(from, where);
    const branch = ctx.trees.resolve('HEAD', where)?.branch;
    return branch ? ctx.trees.refresh(branch) : undefined;
  }

  /**
   * Where a subagent's worktree starts: `from` when its lead names it, else where the lead is (its
   * own worktree's HEAD, or the checkout's for a lead in the checkout), so what the lead has
   * committed is there. Says why not when `from` is nothing git knows.
   */
  function leadStart(lead: WorkerInfo, from: string | undefined): WorktreeStart | string {
    const cwd = lead.worktree ? path.join(ctx.dir, lead.worktree.path) : ctx.dir;
    const at = ctx.trees.resolve(from ?? 'HEAD', existsSync(cwd) ? cwd : ctx.dir);
    if (at) return from === undefined ? ctx.trees.caughtUp(at) : at;
    return from === undefined ? `${lead.name}'s checkout has no commit to start from` : `There's no branch, tag or commit called ${from} here`;
  }

  /**
   * A fresh worker without a worktree starts in the project's checkout: it's brought to the latest
   * of the default branch first, unless someone else is working there or it holds work that a branch
   * switch would get in the way of (see Worktrees.freshen). Toasts what happened when it's news.
   */
  function freshenCheckout(name: string) {
    const r = freshenWith(ctx.trees.delivered(ctx.pullList() ?? []));
    if (r.switchedFrom) {
      ctx.events.checkout?.(r.branch ?? r.main ?? '');
      ctx.events.toast(`🌿 Switched the checkout from ${r.switchedFrom} to ${r.main} for ${name}`, 'info');
    }
    if (r.kept) ctx.events.toast(`🌿 ${name} starts on ${r.branch ?? 'the checkout'} as it is, not the latest ${r.main}: ${r.kept}`, 'info');
  }

  /**
   * Worktrees.freshen with who's in the checkout sorted out: workers mid-turn block it;
   * workers at rest only block leaving a branch they may come back to, which they don't once its
   * work has landed (`delivered`).
   */
  function freshenWith(delivered: boolean, target?: string) {
    const there = [...ctx.workers.values()].filter((w) => w.pty && !w.info.worktree && !w.info.ssh);
    const active = there.filter((w) => isBusy(w.info.status)).map((w) => w.info.name);
    const resting = delivered ? [] : there.filter((w) => !isBusy(w.info.status)).map((w) => w.info.name);
    return ctx.trees.freshen(active, resting, target);
  }

  /**
   * Puts the project's checkout back on the latest default branch once the branch it's on has merged,
   * so the next worker hired starts from there even when whoever merged it never switched back (or a
   * person merged it on the forge). Called when the pull request list comes in. Quiet when it has to
   * leave the checkout alone (it looks again with the next list), and does nothing with *Latest main*
   * off. Never touches a branch whose work hasn't landed, uncommitted changes, or a worker mid-turn.
   */
  async function settleCheckout(): Promise<void> {
    if (settling || selectingBranch || !freshBase()) return;
    const landed = () => ctx.trees.delivered(ctx.pullList() ?? []);
    if (!landed()) return;
    settling = true;
    try {
      await ctx.trees.fetch('main');
      if (selectingBranch) return;
      if (!landed()) return;
      const r = freshenWith(true);
      if (!r.switchedFrom) return;
      ctx.events.checkout?.(r.branch ?? r.main ?? '');
      ctx.events.toast(`🌿 Switched the checkout from ${r.switchedFrom} to ${r.main}: its pull request merged`, 'info');
    } finally {
      settling = false;
    }
  }

  return {
    fetchBase,
    freshBase,
    branchState,
    selectBranch,
    fetchStart,
    leadStart,
    freshenCheckout,
    settleCheckout,
    get selectingBranch() {
      return selectingBranch;
    },
  };
}
