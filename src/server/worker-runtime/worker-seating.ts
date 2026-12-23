import { policy } from './policy.js';
import { Engine } from '../rust-engine.js';
import type { AgentChoice, AgentEffort, TeamBadge, WorkerInfo, WorkerKind, WorkerRepo } from '../../shared/protocol.js';
import type { SshWorker } from '../../shared/factory-cloud.js';
import { leadBadge, memberBadge } from '../../shared/team.js';
import { withImages } from '../../shared/drops.js';
import type { Worktrees, WorktreeRef, WorktreeStart } from '../worktrees.js';
import { DESK_BY_ID } from '../../shared/layout.js';
import { officePrompt, type PromptSource } from '../prompts.js';
import { forgeVars, placeholders, PROMPTS, withoutReminders, workerMessageVars } from '../../shared/prompts.js';
import type { Forge } from '../../shared/floors.js';
import { validateWorkerEffort, validateWorkerModel } from '../agents.js';
import type { DropStore } from '../drops.js';
import type { Capacity } from '../machine.js';
import { newWorker, type Worker } from './state.js';
import type { RepoSource, WorkerEvents, WorkerHolds } from './contracts.js';
import { NAMES, COLORS, DEFAULT_COLS, DEFAULT_ROWS, MAX_REPOS } from './contracts.js';
type SeatingDependencies = {
  readonly buildingIdentity: (id: string) => WorkerInfo | undefined;
  readonly capacity: Capacity | undefined;
  readonly closing: () => boolean;
  readonly dir: string;
  readonly drops: DropStore;
  readonly emitUpdate: (w: Worker) => void;
  readonly events: WorkerEvents;
  readonly forge: Forge;
  readonly freshBase: () => boolean;
  readonly freshenCheckout: (name: string) => void;
  readonly get: (id: string) => WorkerInfo | undefined;
  readonly holds: () => WorkerHolds | undefined;
  readonly launch: (w: Worker, prompt: string | undefined, resumeSessionId: string | undefined) => void;
  readonly leadStart: (lead: WorkerInfo, from: string | undefined) => string | { commit: string; branch?: string | undefined };
  readonly list: () => WorkerInfo[];
  readonly localDeskOccupied: (deskId: string) => boolean;
  readonly makeWorkspace: (
    slug: string,
    repos: RepoSource[],
    start?: WorktreeStart,
  ) => string | { worktree: { path: string; branch: string; base: string; from?: string | undefined; made?: string | undefined }; repos: WorkerRepo[]; notes: string[] };
  readonly modelGate: (model: string | undefined) => string | undefined;
  readonly notePrompt: (w: Worker, prompt: string) => void;
  readonly officeDefault: () => AgentChoice | undefined;
  readonly persist: (onShutdown?: boolean) => void;
  readonly plain: boolean;
  readonly planSetup: (id: string, wt: { path: string; branch: string; base: string; from?: string | undefined; made?: string | undefined }, others: WorkerRepo[] | undefined, source?: WorkerInfo | undefined) => string | undefined;
  readonly prompts: PromptSource | undefined;
  readonly subagentContext: (info: WorkerInfo) => string | undefined;
  readonly trees: Worktrees;
  readonly treesOf: (info: WorkerInfo, landed?: string | undefined, landedRepos?: Record<string, string | undefined> | undefined) => { name: string; dir: string; trees: Worktrees; ref: WorktreeRef; landed?: string | undefined }[];
  readonly workers: Map<string, Worker>;
};
const native = new Engine('launch');
type Seated = { info: WorkerInfo; shown: string; text?: string; hired?: boolean; pendingFork?: Worker['pendingFork'] };
const seatWorker = (opts: object) => native.call<Seated>('seat.worker', { ...opts, colors: COLORS, cols: DEFAULT_COLS, rows: DEFAULT_ROWS, now: Date.now() });
export function createSeating(ctx: SeatingDependencies) {
  function spawn(
    deskId: string,
    by: string,
    prompt?: string,
    worktree = false,
    kind: Exclude<WorkerKind, 'cloud'> = 'agent',
    model?: string,
    effort?: AgentEffort,
    repos: RepoSource[] = [],
    lead?: string,
    images?: readonly string[],
    from?: string,
    branch?: string,
    ssh?: SshWorker,
    resumeSessionId?: string,
    forkSessionId?: string,
  ): WorkerInfo | string {
    const request = { kind, ssh: !!ssh, worktree, repositories: repos.length, lead: lead !== undefined, from: from !== undefined, branch: branch !== undefined };
    const denied = policy.call<string | null>('admit', { ...request, closing: ctx.closing(), resume: resumeSessionId, fork: forkSessionId, pictures: !!images?.length });
    if (denied) return denied;
    const picked = kind === 'agent' && model === undefined ? ctx.officeDefault() : undefined;
    if (picked) void ((model = picked.model), (effort ??= picked.effort));
    const modelError = validateWorkerModel(kind, model);
    if (modelError) return modelError;
    const effortError = validateWorkerEffort(kind, effort);
    if (effortError) return effortError;
    const gated = kind === 'agent' ? ctx.modelGate(model) : undefined;
    if (gated) return gated;
    const seat = DESK_BY_ID.get(deskId);
    const boss = lead === undefined ? undefined : (ctx.get(lead) ?? ctx.buildingIdentity(lead));
    const error = policy.call<string | null>('seat', { ...request, exists: !!seat, beanbag: seat?.beanbag, occupied: seat && ctx.localDeskOccupied(deskId), plain: ctx.plain, maximum: MAX_REPOS, boss: !!boss, nested: !!boss?.lead });
    if (error) return error;
    const holds = ctx.holds();
    const {
      id,
      name,
      slug,
      freshen,
      start: base,
    } = native.call<{ id: string; name: string; slug: string; freshen: boolean; start: WorktreeStart }>('seat.plan', {
      ...request,
      plain: ctx.plain,
      fresh: !ctx.plain && ctx.freshBase(),
      names: NAMES,
      here: [...[...ctx.workers.values()].map((w) => w.info.name), ...(holds?.names() ?? [])],
      live: [...(holds?.liveNamesElsewhere?.() ?? [])],
      all: [...(holds?.allNamesElsewhere?.() ?? [])],
    });
    let start = base;
    if (boss && worktree) {
      const at = ctx.leadStart(boss, from);
      if (typeof at === 'string') return at;
      start = at;
    }
    const full = ctx.capacity?.full();
    if (full) return full;
    let wt: WorkerInfo['worktree'];
    let others: WorkerRepo[] | undefined;
    let primaryOwnership: ReturnType<Worktrees['ownership']> | undefined;
    if (freshen) ctx.freshenCheckout(name);
    if (worktree) {
      const made = repos.length ? ctx.makeWorkspace(slug, repos, start) : ctx.trees.createOwned(slug, undefined, ctx.dir, start, branch);
      if (typeof made === 'string') return made;
      if ('repos' in made) {
        ({ worktree: wt, repos: others } = made);
        for (const note of made.notes) ctx.events.toast(`🌿 ${name}'s worktree of ${note}`, 'info', undefined, [{ id, repos: others }]);
      } else {
        const { note, ownership, ...ref } = made;
        void ((wt = ref), (primaryOwnership = ownership));
        if (note) ctx.events.toast(`🌿 ${name}'s worktree ${note}`, 'info');
      }
    }
    const team = lead !== undefined ? formTeam(lead) : undefined;
    const text = kind === 'agent' && images?.length ? withImages(prompt ?? '', ctx.drops.adopt(id, images)) : prompt?.trim();
    const {
      info,
      shown,
      hired,
      pendingFork,
      text: initial,
    } = seatWorker({ id, kind, model, effort, deskId, name, by, prompt, text, sessionId: resumeSessionId, fork: forkSessionId, worktree: wt, repos: others, ssh, lead, team: team ? memberBadge(team) : undefined });
    const w = newWorker(info);
    if (hired) w.hiredSession = true;
    if (pendingFork) w.pendingFork = pendingFork;
    ctx.notePrompt(w, shown);
    if (info.worktree)
      w.worktreeOwnership =
        primaryOwnership && !others?.length ? { [ctx.dir]: primaryOwnership } : Object.fromEntries(ctx.treesOf(info).map((t) => [t.dir, t.dir === ctx.dir && primaryOwnership ? primaryOwnership : t.trees.ownership(t.ref.branch)]));
    if (wt) w.setupPlan = ctx.planSetup(id, wt, others);
    return ctx.workers.set(id, w), ctx.launch(w, briefed(w, initial), resumeSessionId), ctx.persist(), info;
  }
  function formTeam(leadId: string): TeamBadge | undefined {
    const lead = ctx.workers.get(leadId);
    if (!lead) {
      const agent = ctx.buildingIdentity(leadId);
      if (!agent) return undefined;
      const worn = [...ctx.workers.values()].find((w) => w.info.lead === leadId && w.info.team?.id === leadId)?.info.team;
      return worn ? { ...worn, role: 'lead' } : leadBadge(agent, ctx.list());
    }
    const badge = leadBadge(
      lead.info,
      [...ctx.workers.values()].map((w) => w.info),
    );
    if (lead.info.team !== badge) void ((lead.info.team = badge), ctx.emitUpdate(lead));
    return badge;
  }
  function briefed(w: Worker, prompt: string | undefined): string | undefined {
    if (!prompt) return prompt;
    const lead = w.info.lead ? (ctx.get(w.info.lead) ?? ctx.buildingIdentity(w.info.lead)) : undefined;
    if (!lead) return prompt;
    const where = native.call<string>('seat.location', { dir: ctx.dir, wt: w.info.worktree, plain: ctx.plain });
    const template = ctx.prompts?.text('subagent.brief') ?? PROMPTS['subagent.brief'].text;
    const brief = officePrompt(ctx.prompts, 'subagent.brief', { name: w.info.name, lead: lead.name, where, ...forgeVars(ctx.forge), ...workerMessageVars(prompt) });
    return native.call('seat.brief', { brief, prompt, hasTask: placeholders(template).includes('text'), context: ctx.subagentContext(w.info) });
  }
  function spawnDeskless(id: string, name: string, color: string, by: string, prompt: string | undefined, model?: string, effort?: AgentEffort, images?: readonly string[]): WorkerInfo | string {
    const denied = native.call<string | null>('seat.deskless', { closing: ctx.closing(), exists: ctx.workers.has(id) });
    if (denied) return denied;
    const modelError = validateWorkerModel('agent', model) ?? validateWorkerEffort('agent', effort) ?? ctx.modelGate(model);
    if (modelError) return modelError;
    const typed = (prompt ?? '').replace(/\r\n?/g, '\n').trim();
    const text = images?.length ? withImages(typed, ctx.drops.adopt(id, images)) : typed;
    if (!text && prompt !== undefined) return 'Empty prompt';
    const shown = text ? withoutReminders(typed) || 'See the attached images' : undefined;
    const { info } = seatWorker({ id, kind: 'agent', model, effort, deskId: '', name, color, by, prompt: shown, text });
    const w = newWorker(info);
    if (shown) ctx.notePrompt(w, shown);
    return ctx.workers.set(id, w), ctx.launch(w, text || undefined, undefined), ctx.persist(), info;
  }
  return { spawn, briefed, spawnDeskless };
}
