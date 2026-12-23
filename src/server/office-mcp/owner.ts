import { toolPlan, type Explanation } from './native-tools.js';
import { z } from 'zod';
import { DESK_BY_ID } from '../../shared/layout.js';
import { ORCHESTRATOR_ID, type MissionAgent } from '../../shared/mission-control.js';
import type { ClientMsg, ServerMsg, WorkerInfo } from '../../shared/protocol.js';
import type { ThreadEntry } from '../../shared/worker-thread.js';
import { analyzeCheckoutSafety, workerLocation } from '../floor-watch.js';
import type { StoredImageMeta } from '../office-images.js';
import { buildWorkerInspection, describeTaskLabel, formatTaskTag, formatWorkerInspection, slimWorkerInspection, type WorkerInspection, type WorkerTaskLabel } from '../worker-status.js';
import { formatBlockingSummary, formatQueueBrief, type BlockingToolState, type WorkerQueueState } from '../worker-queue.js';
import { floorDeepLink, mcpDeepLinkBase, workerDeepLink } from './deep-links.js';
import { officeError, officeResult, type OfficeMcpAccess, type OfficeMcpCaller, type OfficeMcpDeps, type OfficeMcpServer } from './index.js';
import { floorRef, resolveWorkerTarget, WORKER_TARGET_ERROR, workerTarget } from './owner-schemas.js';
import { registerOwnerTools } from './owner-tools.js';
export const OWNER_ACTIONS = ['worker.spawn', 'worker.prompt', 'worker.answer', 'worker.interrupt', 'thread.read', 'worker.kill', 'worker.worktree'] as const satisfies readonly ClientMsg['t'][];
export type OwnerAction = (typeof OWNER_ACTIONS)[number];
export const OWNER_REPLIES: Partial<Record<OwnerAction, ServerMsg['t']>> = { 'worker.worktree': 'worker.worktree', 'thread.read': 'thread.snapshot' };
export type OwnerReply = { error?: string; pending?: boolean; unconfirmed?: boolean; workerId?: string; notes: string[]; reply?: ServerMsg };
export type OwnerFloor = { id: string; name: string; dir?: string; branch?: string; baseBranch?: string; plain?: boolean; watchedBy?(leadId: string, workerId: string): boolean; workers: WorkerInfo[] };
export type OwnerOffice = {
  floors(): OwnerFloor[];
  mission(): MissionAgent[];
  tail(workerId: string, lines: number): string | undefined;
  inspect?(workerId: string, floor?: string): Promise<WorkerInspection | undefined> | WorkerInspection | undefined;
  labelsOn?(): boolean;
  workerMeta?(workerId: string): { queuedMessages?: WorkerQueueState; blockingTool?: BlockingToolState } | undefined;
  threadImages?(workerId: string, entries: readonly ThreadEntry[], floor?: string): Promise<StoredImageMeta[]>;
  act(by: WorkerInfo, msg: { t: OwnerAction } & Record<string, unknown>, opts?: { floor?: string; signal?: AbortSignal; owner?: boolean }): Promise<OwnerReply>;
};
export function findMissionAgent(owner: OwnerOffice, ref: string): MissionAgent | undefined {
  const all = owner.mission();
  const at = toolPlan<number | null>('owner.mission', { agents: all.map(({ worker: { id, name } }) => ({ id, name })), ref });
  if (at !== null) return all[at];
}
export const missionControlRefusal = (agent: MissionAgent, tool: string): string => toolPlan('owner.refusal', { name: agent.worker.name, id: agent.worker.id, tool });
export const outsideOffice = (agent: MissionAgent, what: 'terminal' | 'conversation'): string => toolPlan('owner.outside', { name: agent.worker.name, what });
export type RosterWorker = {
  id: string;
  name: string;
  kind: WorkerInfo['kind'];
  floor: string;
  floorName: string;
  floorNumber: number;
  desk: string;
  status: WorkerInfo['status'];
  title?: string;
  task?: string;
  taskLabel?: WorkerTaskLabel;
  activity?: string;
  model?: string;
  effort?: string;
  lead?: { id: string; name: string };
  yours: boolean;
  watching?: true;
  you: boolean;
  remote?: true;
  cloud?: true;
  cwd?: string;
  branch?: string;
  sharedCheckout?: true;
  warnings?: string[];
  worktree?: { branch: string };
  pr?: { number: number; url: string };
  queuedMessages?: WorkerQueueState;
  blockingTool?: BlockingToolState;
  deepLink?: string;
};
export const ownerInstructions = `You have owner-level access across floors, limited to the owner’s request. Terminal permission prompts stay with the owner. A pending or unconfirmed action may already have happened; check its state before retrying.`;
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
export const hasOwnerAccess = (caller: Pick<OfficeMcpCaller, 'building'>, owner: OwnerOffice | undefined): boolean => caller.building && !!owner;
export const buildingOnly: OfficeMcpAccess = (c) => (c.building ? undefined : 'Only building agents have owner access through the Office MCP');
export function pickFloor(floors: OwnerFloor[], ref: string): { floor: OwnerFloor; number: number } | string {
  const at = toolPlan<number | string>('owner.floor', { floors: floors.map(({ id, name }) => ({ id, name })), ref });
  return typeof at === 'string' ? at : { floor: floors[at], number: at + 1 };
}
export function roster(
  floors: OwnerFloor[],
  caller: string,
  only?: string,
  labelsOn = true,
  metaFor?: (workerId: string) => { queuedMessages?: WorkerQueueState; blockingTool?: BlockingToolState } | undefined,
  precomputedSafety?: ReturnType<typeof analyzeCheckoutSafety>,
): RosterWorker[] {
  const names = floors.flatMap((f) => f.workers.map((w) => [w.id, w.name]));
  const { perWorker } = precomputedSafety ?? analyzeCheckoutSafety(floors.filter((f) => !only || f.id === only));
  const rows = floors.flatMap((f, i) =>
    only !== undefined && f.id !== only
      ? []
      : [
          {
            id: f.id,
            name: f.name,
            number: i + 1,
            workers: f.workers.map((w) => ({
              id: w.id,
              name: w.name,
              kind: w.kind,
              desk: DESK_BY_ID.get(w.deskId)?.label ?? w.deskId,
              status: w.status,
              createdAt: w.createdAt,
              title: w.title,
              task: w.task && { name: w.task.name, summary: w.task.summary },
              taskLabel: describeTaskLabel(w, labelsOn),
              activity: w.activity,
              activeModel: w.activeModel,
              model: w.model,
              activeEffort: w.activeEffort,
              effort: w.effort,
              lead: w.lead,
              watching: !!f.watchedBy?.(caller, w.id),
              remote: !!w.remote,
              cloud: !!w.cloud,
              loc: workerLocation(w, f),
              warnings: perWorker.get(w.id),
              worktree: w.worktree && { branch: w.worktree.branch },
              pr: w.pr,
              meta: metaFor?.(w.id),
            })),
          },
        ],
  );
  return toolPlan('roster.project', { floors: rows, caller, names });
}
export function findWorker(floors: OwnerFloor[], ref: string, floor?: string): { worker: WorkerInfo; floor: OwnerFloor; number: number } | string {
  const found = toolPlan<string | { floor: number; worker: number }>('owner.worker', { floors: floors.map(({ id, name, workers }) => ({ id, name, workers: workers.map(({ id, name }) => ({ id, name })) })), ref, floor });
  if (typeof found === 'string') return found;
  const selected = floors[found.floor];
  return { floor: selected, number: found.floor + 1, worker: selected.workers[found.worker] };
}
export type CompactRosterWorker = {
  id: string;
  name: string;
  kind: WorkerInfo['kind'];
  floor: string;
  status: WorkerInfo['status'];
  task?: string;
  title?: string;
  taskLabelStale?: true;
  lead?: { id: string; name: string };
  yours: boolean;
  watching?: true;
  remote?: true;
  cloud?: true;
  cwd?: string;
  branch?: string;
  sharedCheckout?: true;
  warnings?: string[];
  pr?: { number: number; url: string };
  queuedCount?: number;
  blockingTool?: BlockingToolState;
  deepLink?: string;
};
export function ownerResult(name: string, result: OwnerReply, extra?: { floor?: string; linkBase?: string }) {
  const { reply, ...meta } = result;
  const deepLink = result.workerId ? workerDeepLink(result.workerId, extra?.floor, extra?.linkBase) : undefined;
  // Serialize the wire reply once, preserving exact JavaScript formatting.
  const outcome = toolPlan<Explanation | string>('owner.result', { name, result: meta, deepLink, replyType: reply?.t, replyJson: reply ? JSON.stringify(reply, null, 1) : undefined });
  if (typeof outcome === 'string') return officeError(outcome);
  if (reply && !outcome.data.replyTruncated) outcome.data.reply = reply;
  return officeResult(outcome.text, outcome.data);
}
export function register(server: OfficeMcpServer, deps: OfficeMcpDeps): void {
  const owner = deps.owner;
  if (!owner) return;
  const metaFor = (workerId: string) => {
    const direct = owner.workerMeta?.(workerId);
    if (direct) return direct;
    const f = deps.floor(workerId);
    if (!f) return undefined;
    const queue = f.workers.queueState?.(workerId);
    const blocking = f.workers.blockingTool?.(workerId);
    return !queue?.count && !blocking ? undefined : { ...(queue?.count ? { queuedMessages: queue } : {}), ...(blocking ? { blockingTool: blocking } : {}) };
  };
  server.tool(
    {
      name: 'office_roster',
      description: 'List workers across the building or one floor, with status, task, branch and PR, checkout warnings, blocking commands, queued count and lead, plus Mission Control agents. Read-only.',
      inputSchema: z.strictObject({
        floor: floorRef.optional(),
        detail: z.enum(['compact', 'full']).default('compact').describe('compact (default) or full worker/floor/mission metadata.'),
        include: z
          .array(z.enum(['paths', 'links']))
          .max(2)
          .optional()
          .describe('Optional extra fields in compact mode: paths (floors[].dir, workers[].cwd), links (deepLink).'),
      }),
      annotations: readOnly,
    },
    buildingOnly,
    ({ floor, detail, include }, caller) => {
      const full = detail === 'full';
      const wantPaths = full || Boolean(include?.includes('paths'));
      const wantLinks = full || Boolean(include?.includes('links'));
      const floors = owner.floors();
      const labelsOn = owner.labelsOn?.() ?? true;
      let only: string | undefined;
      if (floor) {
        const picked = pickFloor(floors, floor);
        if (typeof picked === 'string') return officeError(picked);
        only = picked.floor.id;
      }
      const selectedFloors = floors.filter((f) => !only || f.id === only);
      const safety = analyzeCheckoutSafety(selectedFloors);
      const { warnings } = safety;
      const linkBase = mcpDeepLinkBase(deps);
      const rawWorkers = roster(floors, caller.worker.id, only, labelsOn, metaFor, safety);
      const linked = rawWorkers.map((w) => (wantLinks ? { ...w, deepLink: workerDeepLink(w.id, w.floor, linkBase) } : w));
      const shown = floors
        .map((f, i) => ({
          id: f.id,
          name: f.name,
          number: i + 1,
          ...(wantPaths && f.dir ? { dir: f.dir } : {}),
          ...(f.branch ? { branch: f.branch } : {}),
          ...(f.baseBranch ? { baseBranch: f.baseBranch } : {}),
          ...(wantLinks ? { deepLink: floorDeepLink(f.id, linkBase) } : {}),
        }))
        .filter((f) => !only || f.id === only);
      const rawMission = only ? [] : owner.mission();
      const projected = toolPlan<{ text: string; workers: CompactRosterWorker[]; mission: unknown[] }>('roster.describe', {
        full,
        paths: wantPaths,
        caller: caller.worker.id,
        floors: shown,
        warnings,
        workers: linked.map((w) => ({
          worker: w,
          tag: full ? formatTaskTag(w.taskLabel) : undefined,
          blocking: w.blockingTool ? formatBlockingSummary(w.blockingTool) : undefined,
          queue: full && w.queuedMessages ? formatQueueBrief(w.queuedMessages) : undefined,
        })),
        mission: rawMission.map(({ worker: w, team }) => ({
          worker: { id: w.id, name: w.name, status: w.status, model: w.model, effort: w.effort, task: w.task && { name: w.task.name }, activity: w.activity },
          team: team.map(({ name, floorName, status }) => ({ name, floorName, status })),
          tag: full ? formatTaskTag(describeTaskLabel(w, labelsOn)) : undefined,
        })),
      });
      return officeResult(projected.text, {
        floors: shown,
        workers: full ? linked : projected.workers,
        ...(warnings.length ? { warnings } : {}),
        mission: full ? rawMission : projected.mission,
        ...(full ? { workerLabelsEnabled: labelsOn } : {}),
      });
    },
  );
  const hasWorker = (a: { worker?: string; workerId?: string; name?: string }) => resolveWorkerTarget(a) !== undefined;
  server.tool(
    {
      name: 'office_look',
      description: 'Read a local agent’s or the Orchestrator’s structured state with optional terminal output. Read-only. Use office_worker_thread for cloud workers and history.',
      inputSchema: z
        .strictObject({
          ...workerTarget,
          floor: floorRef.optional(),
          lines: z.number().int().min(0).max(400).optional().describe('Latest terminal lines (default 0 = structured state only; max 400).'),
          detail: z.enum(['compact', 'full']).default('compact').describe('compact (default) or full inspection fields.'),
          include: z
            .array(z.enum(['steps', 'links']))
            .max(2)
            .optional()
            .describe('Optional extra fields in compact mode: steps (plan.steps[] with lines > 0), links (deepLink).'),
        })
        .refine(hasWorker, WORKER_TARGET_ERROR),
      annotations: readOnly,
    },
    buildingOnly,
    async (args) => {
      const name = resolveWorkerTarget(args)!;
      const { floor, lines, detail, include } = args;
      const full = detail === 'full';
      const wantLinks = full || Boolean(include?.includes('links'));
      const wantLines = lines ?? 0;
      const wantSteps = full || wantLines === 0 || Boolean(include?.includes('steps'));
      const found = findWorker(owner.floors(), name, floor);
      const local = typeof found === 'string' ? undefined : found;
      const building = local ? undefined : findMissionAgent(owner, name);
      if (building && building.worker.id !== ORCHESTRATOR_ID) return officeError(outsideOffice(building, 'terminal'));
      const worker = local?.worker ?? building?.worker;
      if (!worker) return officeError(String(found));
      const id = worker.id;
      const state = local ? await owner.inspect?.(id, local.floor.id) : await owner.inspect?.(id);
      const deepLink = wantLinks ? workerDeepLink(id, local?.floor.id, mcpDeepLinkBase(deps)) : undefined;
      const raw = state ?? (wantLines === 0 ? buildWorkerInspection({ worker, labelsOn: owner.labelsOn?.() ?? true }) : undefined);
      const opts = { detail, includeSteps: wantSteps };
      const snap = raw ? slimWorkerInspection(raw, opts) : undefined;
      const outcome = toolPlan<Explanation | string>('owner.look', {
        name: worker.name,
        worker: id,
        mission: !!building,
        number: local?.number,
        floorName: local?.floor.name,
        floor: local?.floor.id,
        lines: wantLines,
        status: worker.status,
        cloud: !!worker.cloud,
        terminal: wantLines ? owner.tail(id, wantLines) : undefined,
        state: snap ? formatWorkerInspection(snap, opts) : undefined,
        deepLink,
      });
      if (typeof outcome === 'string') return officeError(outcome);
      return officeResult(outcome.text, { ...outcome.data, ...(snap ? { state: snap } : {}) });
    },
  );
  server.tool(
    {
      name: 'office_send_home',
      description: 'Send a floor worker home (prefer team_dismiss for subagents; accepts worker, name, or workerId). Default cleanup keeps the worktree and branch; remove them only when the owner asks.',
      inputSchema: z
        .strictObject({
          ...workerTarget,
          floor: floorRef.optional(),
          cleanup: z.enum(['keep', 'worktree', 'all']).default('keep').describe('Default keep; worktree/all only when asked.'),
          deleteSession: z.boolean().default(false).describe('Cloud only: delete Factory session when asked.'),
        })
        .refine(hasWorker, WORKER_TARGET_ERROR),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    buildingOnly,
    async (args, caller, signal) => {
      const name = resolveWorkerTarget(args)!;
      const { floor, cleanup, deleteSession } = args;
      const found = findWorker(owner.floors(), name, floor);
      if (typeof found === 'string') {
        const building = findMissionAgent(owner, name);
        return officeError(building ? missionControlRefusal(building, 'office_send_home') : found);
      }
      const { worker } = found;
      const before = worker.worktree ? await owner.act(caller.worker, { t: 'worker.worktree', workerId: worker.id }, { signal }) : undefined;
      const state = before?.reply?.t === 'worker.worktree' ? before.reply.state : undefined;
      if (signal.aborted) return officeError('Cancelled before sending anyone home.');
      const result = await owner.act(caller.worker, { t: 'worker.kill', workerId: worker.id, cleanup, deleteSession }, { signal });
      const outcome = toolPlan<Explanation | string>('owner.home', {
        result,
        name: worker.name,
        worker: worker.id,
        floor: found.floor.id,
        floorName: found.floor.name,
        floorNumber: found.number,
        cleanup,
        deleteSession,
        cloud: !!worker.cloud,
        worktree: state,
      });
      return typeof outcome === 'string' ? officeError(outcome) : officeResult(outcome.text, outcome.data);
    },
  );
  registerOwnerTools(server, owner, deps);
}
