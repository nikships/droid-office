import { execute } from '../rust-engine.js';
import path from 'node:path';
import { DESK_BY_ID, nearestFreeSeat } from '../../shared/layout.js';
import { FINISH_HIRES } from '../../shared/prompts.js';
import type { WorkerInfo } from '../../shared/protocol.js';
import { isBuildingAgent, MISSION_CONTROL_DOOR } from '../building-agent.js';
import { analyzeCheckoutSafety } from '../floor-watch.js';
import { modelList } from '../model-policy.js';
import { workerDiff } from '../team-inspect.js';
import { currentBranch, handoffStart, integrateWorker, verifyPushed, workerBranch, workerCwd } from '../team-integrate.js';
import { parseAttachImages } from './delivery.js';
import { clip, no, ok, str } from './formatting.js';
import { fetchCatalogue, refuseModel, resolveModelChoice } from './models.js';
import { FROM_MAX, READ_MAX, TASK_MAX, TITLE_MAX, type TeamMember, type TeamReply, type TeamRuntimeContext, type WorkerResult } from './types.js';
export function handleWatch(ctx: TeamRuntimeContext, lead: WorkerInfo, b: Record<string, unknown>): TeamReply {
  const workers = ctx.workers.list();
  type Result = { id: string; name?: string; watching?: boolean; note?: string; error?: string; worker?: TeamMember };
  const plan = ctx.journal.read<TeamReply | { watch: boolean; results: Result[]; note?: string }>('watch', {
    lead: { id: lead.id, name: lead.name, lead: lead.lead },
    args: { watch: b.watch, worker: b.worker, workers: b.workers, all: b.all },
    workers: workers.map((w) => ({ id: w.id, name: w.name, lead: w.lead, remote: w.remote, cloud: !!w.cloud })),
    watched: [...(ctx.watched.get(lead.id) ?? [])],
  });
  if ('status' in plan) return plan;
  const index = new Map(workers.map((w) => [w.id, w]));
  const safety = ctx.opts.git ? analyzeCheckoutSafety([ctx.floorTreeContext()]) : undefined;
  let changed = false;
  for (const result of plan.results) {
    if (result.error) continue;
    const w = index.get(result.id)!;
    if (result.watching) {
      if (w.lead !== lead.id) {
        let set = ctx.watched.get(lead.id);
        if (!set) void ((set = new Set()), ctx.watched.set(lead.id, set));
        if (!set.has(w.id)) void (set.add(w.id), (changed = true));
        ctx.known.set(w.id, { name: w.name, lead: w.lead, status: w.status, prNumber: w.pr?.number });
        if (w.pr && !ctx.pullStates.has(`${w.id}:${w.pr.number}`)) void (ctx.pullStates.set(`${w.id}:${w.pr.number}`, 'open'), (changed = true));
      }
      result.worker = ctx.member(w, lead.id, safety?.perWorker.get(w.id));
    } else {
      const set = ctx.watched.get(lead.id);
      if (set?.delete(w.id)) {
        changed = true;
        if (!set.size) ctx.watched.delete(lead.id);
      }
    }
  }
  if (changed) ctx.persist();
  return ok({ ...plan, watching: ctx.watchedOf(lead.id).map((w) => ctx.member(w, lead.id, safety?.perWorker.get(w.id))) });
}
async function handoffOwner(ctx: TeamRuntimeContext, path: string) {
  const workers = ctx.workers.list().filter((w) => w.worktree);
  const id = await execute<string | null>('workers', { kind: 'team' }, 'handoffOwner', {
    path,
    workers: workers.map((w) => ({ id: w.id, cwd: workerCwd(ctx.opts.dir, w) })),
  });
  return workers.find((w) => w.id === id);
}
export async function handleHire(ctx: TeamRuntimeContext, lead: WorkerInfo, b: Record<string, unknown>): Promise<TeamReply> {
  const why = ctx.cannotHire(lead);
  if (why) return no(403, why);
  const task = str(b.task, TASK_MAX).trim();
  if (!task) return no(400, 'The subagent needs a task: provide its brief in team_hire');
  const images = parseAttachImages(ctx, b.images);
  if (images && !Array.isArray(images)) return images;
  const s = ctx.opts.settings();
  const asked = typeof b.model === 'string' ? b.model.trim() : '';
  const list = modelList(s);
  const catalogue = await fetchCatalogue(ctx);
  const choice = resolveModelChoice(ctx, b, catalogue?.defaultModel, list);
  if (typeof choice === 'string') return no(400, choice);
  const refused = await refuseModel(ctx, choice.model, !!asked, list, catalogue);
  if (refused) return no(409, refused);
  const building = isBuildingAgent(lead);
  // Check capacity again after asynchronous handoff/fetch, before assigning a desk.
  const admission = () =>
    ctx.journal.read<TeamReply | { worktree: boolean }>('hire', {
      building,
      count: ctx.teamOf(lead.id).length,
      max: s.maxPerLead,
      finish: FINISH_HIRES,
      git: ctx.opts.git,
      worktree: s.worktree,
      args: { worktree: b.worktree, structured: b.structured },
    });
  const plan = admission();
  if ('status' in plan) return plan;
  const { worktree } = plan;
  let from = typeof b.from === 'string' && b.from.trim() ? b.from.trim() : undefined;
  let handoff: Awaited<ReturnType<typeof handoffStart>> | undefined;
  if (from && worktree && (from.startsWith('worker:') || path.isAbsolute(from)))
    try {
      const source = from.startsWith('worker:') ? ctx.resolve(lead, from.slice(7)) : await handoffOwner(ctx, from);
      if (typeof source === 'string') return no(404, source);
      void ((handoff = await handoffStart(ctx.opts.dir, source ? workerCwd(ctx.opts.dir, source) : from, source)), (from = handoff.commit));
    } catch (err) {
      return no(400, (err as Error).message);
    }
  const branch = typeof b.branch === 'string' ? b.branch.trim() : undefined;
  const invalid = ctx.journal.read<TeamReply | null>('hireRefs', { branch, from, worktree, max: FROM_MAX, preview: from && clip(from, 40) });
  if (invalid) return invalid;
  if (worktree) await ctx.workers.fetchStart?.(lead.id, from);
  const still = ctx.workers.get(lead.id);
  if (!still) return no(410, "You've left the floor");
  const after = admission();
  if ('status' in after) return after;
  const at = DESK_BY_ID.get(still.deskId) ?? (building ? MISSION_CONTROL_DOOR : undefined);
  const nearest = (taken: (id: string) => boolean) => (at ? nearestFreeSeat(at.x, at.z, taken) : undefined);
  const seat = ctx.workers.pickSeat ? ctx.workers.pickSeat(nearest) : nearest((id) => ctx.workers.deskOccupied(id));
  if (!seat) return no(409, 'Every desk and bean bag on this floor is taken. Wait for a free seat or ask the owner to free one.');
  const brief = handoff
    ? `${task}\n\nHandoff: continue from ${handoff.name}'s branch ${handoff.branch} at ${handoff.commit}. Your fresh worktree includes committed work only; the original worker and its uncommitted files stay where they are.`
    : task;
  let info: WorkerInfo | string;
  if (images?.length) info = ctx.workers.hire(seat.id, still.name, brief, worktree, choice, still.id, from, branch, images);
  else if (branch === undefined) info = ctx.workers.hire(seat.id, still.name, brief, worktree, choice, still.id, from);
  else info = ctx.workers.hire(seat.id, still.name, brief, worktree, choice, still.id, from, branch);
  if (typeof info === 'string') return no(409, info);
  const title = str(b.title, TITLE_MAX).trim();
  if (title) ctx.workers.setTask(info.id, { name: title, summary: clip(task, 120) });
  void (ctx.known.set(info.id, { name: info.name, lead: still.id, status: info.status }), ctx.rememberSubagent(ctx.workers.get(info.id) ?? info));
  ctx.opts.toast(`🧭 ${still.name} hired ${info.name} at ${seat.label}${title ? `: ${title}` : ''}`, 'info', info.id, [still]);
  return ok({ worker: ctx.member(ctx.workers.get(info.id) ?? info), worktree: info.worktree ? path.resolve(ctx.opts.dir, info.worktree.path) : ctx.opts.dir, branch: info.worktree?.branch ?? null, ...(handoff ? { handoff } : {}) });
}
export async function handleMerge(ctx: TeamRuntimeContext, lead: WorkerInfo, b: Record<string, unknown>): Promise<TeamReply> {
  if (lead.ssh) return no(409, 'SSH workers cannot integrate through the office: ask for the remote branch and integrate it from a local checkout.');
  const w = ctx.resolve(lead, b.worker);
  if (typeof w === 'string') return no(404, w);
  if (w.ssh) return no(409, `${w.name} works on ${w.ssh.computerName}. Ask it for its remote branch; the office cannot read or merge that checkout.`);
  const plan = ctx.journal.read<TeamReply | { target?: string; mode: 'merge' | 'cherry-pick'; commits?: string[] }>('merge', {
    mine: w.lead === lead.id,
    control: ctx.canControlWatched(lead),
    name: w.name,
    building: isBuildingAgent(lead),
    git: ctx.opts.git,
    args: { mode: b.mode, target: b.target, commits: b.commits },
  });
  if ('status' in plan) return plan;
  try {
    const target = plan.target ?? (await currentBranch(workerCwd(ctx.opts.dir, lead)));
    const result = await integrateWorker(ctx.opts.dir, w, { target, mode: plan.mode, commits: plan.commits, lead: lead.id, workers: ctx.workers.list() });
    return { status: result.status === 'ok' ? 200 : 409, body: { worker: w.id, ...result } };
  } catch (err) {
    const summary = (err as Error).message;
    return { status: 400, body: { status: 'failed', summary, error: summary, remaining: ['Correct the repository or revision error before retrying.'] } satisfies WorkerResult & Record<string, unknown> };
  }
}
export async function handleOpenPull(ctx: TeamRuntimeContext, lead: WorkerInfo, b: Record<string, unknown>): Promise<TeamReply> {
  if (lead.ssh) return no(409, 'SSH workers cannot open PRs through the office: commit and open the PR from the remote checkout instead.');
  const w = ctx.resolve(lead, b.worker);
  if (typeof w === 'string') return no(404, w);
  if (w.ssh) return no(409, `${w.name} works on ${w.ssh.computerName}. Ask it to commit and open the PR from that remote checkout.`);
  const title = str(b.title, 200).trim();
  try {
    const plan = ctx.journal.read<TeamReply | { base?: string }>('pr', {
      mine: w.lead === lead.id,
      control: ctx.canControlWatched(lead),
      name: w.name,
      git: ctx.opts.git,
      pulls: !!ctx.opts.pulls,
      title,
      args: { base: b.base },
      fallback: b.base === undefined ? (w.worktree?.from ?? ctx.opts.baseBranch?.()) : undefined,
    });
    if ('status' in plan) return plan;
    const branch = await workerBranch(ctx.opts.dir, w);
    const { base } = plan;
    try {
      await verifyPushed(ctx.opts.dir, w, branch);
    } catch (err) {
      return {
        status: 409,
        body: {
          status: 'blocked',
          summary: `Cannot open a PR from ${branch}: ${(err as Error).message}`,
          remaining: [`Push the committed branch ${branch} to origin and confirm its remote HEAD matches.`],
          worktree: workerCwd(ctx.opts.dir, w),
        } satisfies WorkerResult & Record<string, unknown>,
      };
    }
    const pr = await ctx.opts.pulls!.createPull(workerCwd(ctx.opts.dir, w), branch, base, title, str(b.body, TASK_MAX));
    void ((w.pr = pr), ctx.onPullState(w, { number: pr.number, url: pr.url, title, state: 'open' }, { excludeLead: lead.id }), ctx.opts.onPull?.(w.id, pr));
    return ok({ status: 'ok', worker: w.id, branch, pr, artifacts: { prUrl: pr.url, prNumber: pr.number }, summary: `Opened ${pr.url} from ${branch}.` } satisfies WorkerResult & Record<string, unknown>);
  } catch (err) {
    const summary = (err as Error).message;
    return { status: 400, body: { status: 'failed', summary, error: summary, remaining: ['Read the forge error before retrying PR creation.'] } satisfies WorkerResult & Record<string, unknown> };
  }
}
export async function handleDiff(ctx: TeamRuntimeContext, caller: WorkerInfo, b: Record<string, unknown>): Promise<TeamReply> {
  const resolved = ctx.resolveWithFormer(caller, b.worker);
  if ('status' in resolved) return resolved;
  if (resolved.live?.ssh) return no(409, `${resolved.live.name} works on ${resolved.live.ssh.computerName}. Ask it for its remote diff; the office cannot read that checkout.`);
  const plan = ctx.journal.read<TeamReply | { base?: string; commits?: number }>('diff', { git: ctx.opts.git, args: { base: b.base, commits: b.commits } });
  if ('status' in plan) return plan;
  const target = resolved.live ?? { id: resolved.record.id, name: resolved.record.name, worktree: resolved.record.worktree, dismissed: true };
  try {
    return ok(await workerDiff(ctx.opts.dir, target, plan.base, plan.commits));
  } catch (err) {
    return no(400, (err as Error).message);
  }
}
export async function handleLog(ctx: TeamRuntimeContext, caller: WorkerInfo, b: Record<string, unknown>): Promise<TeamReply> {
  const w = ctx.resolve(caller, b.worker);
  if (typeof w === 'string') return no(404, w);
  await ctx.recheckIfRetrying([w]);
  const tail = Number.isInteger(b.tail) ? Math.min(READ_MAX, Math.max(0, b.tail as number)) : 100;
  const terminal = tail > 0 ? ctx.workers.tail(w.id, tail) : undefined;
  const inspection = ctx.inspectWorker(w);
  const now = ctx.now();
  const queue = ctx.workers.queueState?.(w.id, now);
  const blocking = ctx.workers.blockingTool?.(w.id, now);
  return ok({
    worker: w.id,
    tail,
    activity: w.activity ?? null,
    action: w.action ?? null,
    ...(queue?.count ? { queuedMessages: queue } : {}),
    ...(blocking ? { blockingTool: blocking } : {}),
    terminal: terminal?.slice(-48_000) ?? null,
    truncated: (terminal?.length ?? 0) > 48_000,
    inspection,
  });
}
export async function handleDismiss(ctx: TeamRuntimeContext, lead: WorkerInfo, b: Record<string, unknown>): Promise<TeamReply> {
  const w = ctx.resolve(lead, b.worker);
  if (typeof w === 'string') return no(404, w);
  const plan = ctx.journal.read<TeamReply | { safe: boolean; prune: boolean; keep: boolean }>('dismiss', {
    name: w.name,
    mine: w.lead === lead.id,
    available: !!ctx.workers.dismiss,
    args: { pruneWorktree: b.pruneWorktree, keepBranch: b.keepBranch },
  });
  if ('status' in plan) return plan;
  ctx.rememberSubagent(w);
  let result: { note?: string; error?: string };
  ctx.sending.set(w.id, 'lead');
  try {
    result = await (plan.safe ? ctx.workers.dismiss!(w.id, plan.prune, plan.keep) : ctx.workers.kill(w.id));
  } finally {
    ctx.sending.delete(w.id);
  }
  const { note, error } = result;
  if (error) return no(409, `${w.name}: ${error}`);
  return ctx.persist(), ctx.opts.toast(`👋 ${lead.name} sent ${w.name} home${note ? `. ${note}` : ''}`, 'info', undefined, [lead, w]), ok({ name: w.name, ...(note ? { note } : {}) });
}
