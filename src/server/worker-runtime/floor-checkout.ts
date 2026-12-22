import { existsSync } from 'node:fs';
import path from 'node:path';
import type { GhPull, WorkerInfo } from '../../shared/protocol.js';
import type { Worktrees, WorktreeStart } from '../worktrees.js';
import { isBusy } from '../../shared/status.js';
import type { Worker } from './state.js';
import type { WorkerEvents } from './contracts.js';
type FloorCheckoutDependencies = {
  readonly buildingIdentity: (id: string) => WorkerInfo | undefined;
  readonly dir: string;
  readonly events: WorkerEvents;
  readonly freshMain: () => boolean | undefined;
  readonly get: (id: string) => WorkerInfo | undefined;
  readonly pullList: () => GhPull[] | undefined;
  readonly trees: Worktrees;
  readonly workers: Map<string, Worker>;
};
export function createFloorCheckout(ctx: FloorCheckoutDependencies) {
  let settling = false;
  function fetchBase(checkout = false): Promise<void> | undefined {
    const fresh = freshBase();
    return checkout && !fresh ? undefined : ctx.trees.fetch(fresh ? 'main' : 'checkout');
  }
  function freshBase(): boolean {
    return ctx.freshMain() ?? false;
  }
  function fetchStart(lead: string, from?: string): Promise<void> | undefined {
    const boss = ctx.get(lead) ?? ctx.buildingIdentity(lead);
    if (!boss) return undefined;
    const cwd = boss.worktree ? path.join(ctx.dir, boss.worktree.path) : ctx.dir;
    const where = existsSync(cwd) ? cwd : ctx.dir;
    if (from !== undefined) return ctx.trees.fetchRef(from, where);
    const branch = ctx.trees.resolve('HEAD', where)?.branch;
    return branch ? ctx.trees.refresh(branch) : undefined;
  }
  function leadStart(lead: WorkerInfo, from: string | undefined): WorktreeStart | string {
    const cwd = lead.worktree ? path.join(ctx.dir, lead.worktree.path) : ctx.dir;
    const at = ctx.trees.resolve(from ?? 'HEAD', existsSync(cwd) ? cwd : ctx.dir);
    return at ? (from === undefined ? ctx.trees.caughtUp(at) : at) : from === undefined ? `${lead.name}'s checkout has no commit to start from` : `There's no branch, tag or commit called ${from} here`;
  }
  function freshenCheckout(name: string) {
    const r = freshenWith(ctx.trees.delivered(ctx.pullList() ?? []));
    if (r.switchedFrom) void (ctx.events.checkout?.(r.branch ?? r.main ?? ''), ctx.events.toast(`🌿 Switched the checkout from ${r.switchedFrom} to ${r.main} for ${name}`, 'info'));
    if (r.kept) ctx.events.toast(`🌿 ${name} starts on ${r.branch ?? 'the checkout'} as it is, not the latest ${r.main}: ${r.kept}`, 'info');
  }
  function freshenWith(delivered: boolean) {
    const there = [...ctx.workers.values()].filter((w) => w.pty && !w.info.worktree && !w.info.ssh);
    const active = there.filter((w) => isBusy(w.info.status)).map((w) => w.info.name);
    const resting = delivered ? [] : there.filter((w) => !isBusy(w.info.status)).map((w) => w.info.name);
    return ctx.trees.freshen(active, resting);
  }
  async function settleCheckout(): Promise<void> {
    if (settling || !freshBase()) return;
    const landed = () => ctx.trees.delivered(ctx.pullList() ?? []);
    if (!landed()) return;
    settling = true;
    try {
      await ctx.trees.fetch('main');
      if (!landed()) return;
      const r = freshenWith(true);
      if (!r.switchedFrom) return;
      void (ctx.events.checkout?.(r.branch ?? r.main ?? ''), ctx.events.toast(`🌿 Switched the checkout from ${r.switchedFrom} to ${r.main}: its pull request merged`, 'info'));
    } finally {
      settling = false;
    }
  }
  return {
    fetchBase,
    freshBase,
    fetchStart,
    leadStart,
    freshenCheckout,
    settleCheckout,
  };
}
