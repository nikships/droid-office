import { z } from 'zod';
import { DESK_BY_ID } from '../../shared/layout.js';
import { ORCHESTRATOR_ID, type MissionAgent } from '../../shared/mission-control.js';
import { OFFICE_SHELL_ID } from '../../shared/office-shell.js';
import type { ClientMsg, ServerMsg, WorkerInfo, WorktreeCleanup, WorktreeState } from '../../shared/protocol.js';
import type { ThreadEntry } from '../../shared/worker-thread.js';
import { analyzeCheckoutSafety, workerLocation } from '../floor-watch.js';
import type { StoredImageMeta } from '../office-images.js';
import type { TeamReply } from '../team.js';
import { buildWorkerInspection, describeTaskLabel, formatTaskTag, type WorkerInspection, type WorkerTaskLabel } from '../worker-status.js';
import { formatBlockingSummary, formatQueueBrief, type BlockingToolState, type WorkerQueueState } from '../worker-queue.js';
import { floorDeepLink, mcpDeepLinkBase, workerDeepLink } from './deep-links.js';
import { floorNamed } from './floor-ref.js';
import { officeError, officeResult, type OfficeMcpAccess, type OfficeMcpCaller, type OfficeMcpDeps, type OfficeMcpServer } from './index.js';
import { floorRef } from './owner-schemas.js';
import { registerOwnerTools } from './owner-tools.js';
export const OWNER_ACTIONS = ['worker.spawn', 'worker.prompt', 'worker.answer', 'worker.interrupt', 'thread.read', 'worker.kill', 'worker.worktree'] as const satisfies readonly ClientMsg['t'][];
export type OwnerAction = (typeof OWNER_ACTIONS)[number];
export const OWNER_REPLIES: Partial<Record<OwnerAction, ServerMsg['t']>> = { 'worker.worktree': 'worker.worktree', 'thread.read': 'thread.snapshot' };
export type OwnerReply = { error?: string; pending?: boolean; unconfirmed?: boolean; workerId?: string; notes: string[]; reply?: ServerMsg };
export type OwnerFloor = { id: string; name: string; dir?: string; branch?: string; baseBranch?: string; plain?: boolean; watchedBy?(leadId: string, workerId: string): boolean; workers: WorkerInfo[] };
export type OwnerOffice = {
  floors(): OwnerFloor[];
  mission(): MissionAgent[];
  tail(workerId: string, lines: number, floor?: string): string | undefined;
  inspect?(workerId: string, floor?: string): Promise<WorkerInspection | undefined> | WorkerInspection | undefined;
  labelsOn?(): boolean;
  workerMeta?(workerId: string): { queuedMessages?: WorkerQueueState; blockingTool?: BlockingToolState } | undefined;
  threadImages?(workerId: string, entries: readonly ThreadEntry[], floor?: string): Promise<StoredImageMeta[]>;
  act(by: WorkerInfo, msg: { t: OwnerAction } & Record<string, unknown>, opts?: { floor?: string; signal?: AbortSignal; owner?: boolean }): Promise<OwnerReply>;
};
export function findMissionAgent(owner: OwnerOffice, ref: string): MissionAgent | undefined {
  const want = ref.trim().toLowerCase();
  const all = owner.mission();
  return all.find((a) => a.worker.id.toLowerCase() === want) ?? all.find((a) => a.worker.name.toLowerCase() === want);
}
export const missionControlRefusal = (agent: MissionAgent, tool: string): string =>
  `${agent.worker.name} (${agent.worker.id}) is a building agent in Mission Control, not a floor worker: ${tool} is not available for building agents. Nothing was sent.`;
export const outsideOffice = (agent: MissionAgent, what: 'terminal' | 'conversation'): string => `${agent.worker.name} runs outside this office, so it has no ${what} to read. Use team_status or office_inbox.`;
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
const REPLY_MAX = 60_000;
const TERMINAL_MAX = 48_000;
export function roster(
  floors: OwnerFloor[],
  caller: string,
  only?: string,
  labelsOn = true,
  metaFor?: (workerId: string) => { queuedMessages?: WorkerQueueState; blockingTool?: BlockingToolState } | undefined,
  precomputedSafety?: ReturnType<typeof analyzeCheckoutSafety>,
): RosterWorker[] {
  const names = new Map(floors.flatMap((f) => f.workers.map((w) => [w.id, w.name] as const)));
  const { perWorker } = precomputedSafety ?? analyzeCheckoutSafety(floors.filter((f) => !only || f.id === only));
  return floors.flatMap((f, i) =>
    f.id !== only && only !== undefined
      ? []
      : [...f.workers]
          .sort((a, b) => a.createdAt - b.createdAt)
          .map((w): RosterWorker => {
            const model = w.activeModel ?? w.model;
            const effort = w.activeEffort ?? w.effort;
            const taskLabel = describeTaskLabel(w, labelsOn);
            const meta = metaFor?.(w.id);
            const loc = workerLocation(w, f);
            const warnings = perWorker.get(w.id);
            const watching = f.watchedBy?.(caller, w.id) && w.lead !== caller ? (true as const) : undefined;
            return {
              id: w.id,
              name: w.name,
              kind: w.kind,
              floor: f.id,
              floorName: f.name,
              floorNumber: i + 1,
              desk: DESK_BY_ID.get(w.deskId)?.label ?? w.deskId,
              status: w.status,
              ...(w.title ? { title: w.title } : {}),
              ...(w.task ? { task: w.task.summary ? `${w.task.name}: ${w.task.summary}` : w.task.name } : {}),
              ...(taskLabel ? { taskLabel } : {}),
              ...(w.activity ? { activity: w.activity } : {}),
              ...(model ? { model } : {}),
              ...(effort ? { effort } : {}),
              ...(w.lead ? { lead: { id: w.lead, name: names.get(w.lead) ?? w.lead } } : {}),
              yours: w.lead === caller,
              ...(watching ? { watching } : {}),
              you: w.id === caller,
              ...(w.remote ? { remote: true as const } : {}),
              ...(w.cloud ? { cloud: true as const } : {}),
              ...(loc.cwd ? { cwd: loc.cwd } : {}),
              ...(loc.branch ? { branch: loc.branch } : {}),
              ...(loc.sharedCheckout ? { sharedCheckout: true as const } : {}),
              ...(warnings?.length ? { warnings } : {}),
              ...(w.worktree ? { worktree: { branch: w.worktree.branch } } : {}),
              ...(w.pr ? { pr: w.pr } : {}),
              ...(meta?.queuedMessages?.count ? { queuedMessages: meta.queuedMessages } : {}),
              ...(meta?.blockingTool ? { blockingTool: meta.blockingTool } : {}),
            };
          }),
  );
}
export function findWorker(floors: OwnerFloor[], ref: string, floor?: string): { worker: WorkerInfo; floor: OwnerFloor; number: number } | string {
  let scope = floors.map((f, i) => ({ floor: f, number: i + 1 }));
  if (floor) {
    const picked = floorNamed(floors, floor);
    if (typeof picked === 'string') return picked;
    scope = scope.filter((s) => s.floor === picked);
  }
  const want = ref.trim().toLowerCase();
  const byId = scope.flatMap((s) => s.floor.workers.filter((w) => w.id.toLowerCase() === want).map((worker) => ({ ...s, worker })));
  const found = byId.length ? byId : scope.flatMap((s) => s.floor.workers.filter((w) => w.name.toLowerCase() === want || w.name.replace(/ 🐚$/, '').toLowerCase() === want).map((worker) => ({ ...s, worker })));
  if (found.length === 1) return found[0];
  if (found.length > 1) return `${ref} is on several floors (${found.map((m) => `${m.number} ${m.floor.name}: ${m.worker.id}`).join(', ')}). Use the worker id or floor.`;
  return `No worker called ${ref}${floor ? ' on that floor' : ' in the building'}. office_roster lists everyone.`;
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
function compactRosterWorker(w: RosterWorker, opts: { paths: boolean; links: boolean; deepLink?: string }): CompactRosterWorker {
  const shownBranch = w.branch ?? w.worktree?.branch;
  return {
    id: w.id,
    name: w.name,
    kind: w.kind,
    floor: w.floor,
    status: w.status,
    ...(w.task ? { task: w.task } : w.title ? { title: w.title } : {}),
    ...(w.taskLabel?.stale ? { taskLabelStale: true as const } : {}),
    ...(w.lead ? { lead: w.lead } : {}),
    yours: w.yours,
    ...(w.watching ? { watching: true as const } : {}),
    ...(w.remote ? { remote: true as const } : {}),
    ...(w.cloud ? { cloud: true as const } : {}),
    ...(opts.paths && w.cwd ? { cwd: w.cwd } : {}),
    ...(shownBranch ? { branch: shownBranch } : {}),
    ...(w.sharedCheckout ? { sharedCheckout: true as const } : {}),
    ...(w.warnings?.length ? { warnings: w.warnings } : {}),
    ...(w.pr ? { pr: w.pr } : {}),
    ...(w.queuedMessages?.count ? { queuedCount: w.queuedMessages.count } : {}),
    ...(w.blockingTool ? { blockingTool: w.blockingTool } : {}),
    ...(opts.links && opts.deepLink ? { deepLink: opts.deepLink } : {}),
  };
}
function rosterLine(w: RosterWorker, opts?: { full?: boolean; paths?: boolean }): string {
  const full = opts?.full === true;
  const paths = full || opts?.paths === true;
  const tags = [
    w.you ? 'you' : '',
    w.yours ? 'your subagent' : '',
    w.watching ? 'watching' : '',
    w.lead && !w.yours ? `subagent of ${w.lead.name}` : '',
    w.remote ? 'external' : '',
    w.cloud ? 'cloud' : '',
    w.kind === 'shell' ? 'shell' : '',
  ].filter(Boolean);
  const queueLine = w.queuedMessages?.count ? (full ? formatQueueBrief(w.queuedMessages) : `Queued (${w.queuedMessages.count})`) : undefined;
  const shownBranch = w.branch ?? w.worktree?.branch;
  const taskTag = full ? formatTaskTag(w.taskLabel) : w.taskLabel?.stale ? ' [stale label]' : '';
  const head = full
    ? `  ${w.name} (${w.id})${tags.length ? ` [${tags.join(', ')}]` : ''}, ${w.desk}, ${w.status}${w.model ? `, ${w.model}${w.effort ? ` ${w.effort}` : ''}` : ''}`
    : `  ${w.name} (${w.id})${tags.length ? ` [${tags.join(', ')}]` : ''}, ${w.status}`;
  return [
    head,
    ...(w.task || w.title ? [`    Task: ${w.task ?? w.title}${taskTag}`] : []),
    ...(full && w.activity ? [`    Doing: ${w.activity}`] : []),
    ...(w.blockingTool ? [`    Blocking command: ${formatBlockingSummary(w.blockingTool)}`] : []),
    ...(queueLine ? [`    ${queueLine}`] : []),
    ...(paths && w.cwd ? [`    Directory: ${w.cwd}${w.sharedCheckout ? ' (shared checkout, no worktree)' : ''}`] : []),
    ...(shownBranch ? [`    Branch: ${shownBranch}${w.sharedCheckout && !paths ? ' (shared checkout)' : ''}${w.pr ? `, PR ${w.pr.url}` : ''}`] : w.pr ? [`    PR: ${w.pr.url}`] : []),
    ...(w.warnings?.length ? [`    Warning: ${w.warnings.join('; ')}`] : []),
  ].join('\n');
}
function missionLine(agent: MissionAgent, caller: string, labelsOn = true, full = false): string {
  const w = agent.worker;
  const tags = [w.id === caller ? 'you' : '', w.id === ORCHESTRATOR_ID ? 'orchestrator' : 'external'].filter(Boolean);
  if (!full) return `  ${w.name} (${w.id}) [${tags.join(', ')}], Mission Control, ${w.status}${agent.team.length ? `, ${agent.team.length} subagent${agent.team.length === 1 ? '' : 's'}` : ''}`;
  const taskLabel = describeTaskLabel(w, labelsOn);
  return [
    `  ${w.name} (${w.id}) [${tags.join(', ')}], Mission Control, ${w.status}${w.model ? `, ${w.model}${w.effort ? ` ${w.effort}` : ''}` : ''}`,
    ...(w.task ? [`    Task: ${w.task.name}${formatTaskTag(taskLabel)}`] : []),
    ...(w.activity ? [`    Doing: ${w.activity}`] : []),
    ...(agent.team.length ? [`    Team: ${agent.team.map((m) => `${m.name} on ${m.floorName} (${m.status})`).join(', ')}`] : []),
  ].join('\n');
}
function worktreeWords(s: WorktreeState): string {
  if (s.error) return `The office could not read its worktree (${s.error}).`;
  if (!s.exists) return 'Its worktree folder was already gone.';
  const parts = [s.dirty ? `${s.dirty} uncommitted file${s.dirty === 1 ? '' : 's'}` : '', s.unpushed ? `${s.unpushed} commit${s.unpushed === 1 ? '' : 's'} on no remote` : ''].filter(Boolean);
  return parts.length ? `Its worktree had ${parts.join(' and ')}.` : 'Its worktree held no unsaved or unpushed work.';
}
function outcomeText(r: OwnerReply): string {
  if (r.pending) return 'started; no outcome yet. Read the office before repeating it.';
  return r.unconfirmed ? 'sent. The office neither refused nor confirmed it; check the notes or the office before repeating it.' : 'done.';
}
function replyText(r: OwnerReply): { text: string; truncated: boolean } {
  const json = r.reply ? JSON.stringify(r.reply, null, 1) : '';
  const truncated = json.length > REPLY_MAX;
  const shown = truncated ? `${json.slice(0, REPLY_MAX)}\n[Truncated: ${json.length - REPLY_MAX} more characters]` : json;
  return { text: [...r.notes, ...(r.workerId ? [`Worker: ${r.workerId}`] : []), ...(r.reply ? [`Reply (${r.reply.t}):\n${shown}`] : [])].join('\n'), truncated };
}
const outcomeStatus = (result: OwnerReply): 'pending' | 'unconfirmed' | 'done' => (result.pending ? 'pending' : result.unconfirmed ? 'unconfirmed' : 'done');
export function ownerResult(name: string, result: OwnerReply, extra?: { floor?: string; linkBase?: string }) {
  if (result.error) return officeError(`${name} refused: ${result.error}${result.notes.length ? `\n${result.notes.join('\n')}` : ''}`);
  const details = replyText(result);
  const status = outcomeStatus(result);
  const deepLink = result.workerId ? workerDeepLink(result.workerId, extra?.floor, extra?.linkBase) : undefined;
  return officeResult(`${name}: ${outcomeText(result)}${details.text ? `\n${details.text}` : ''}`, {
    status,
    ...(result.pending ? { pending: true } : {}),
    ...(result.unconfirmed ? { unconfirmed: true } : {}),
    notes: result.notes,
    ...(result.workerId ? { workerId: result.workerId } : {}),
    ...(deepLink ? { deepLink } : {}),
    ...(result.reply ? (details.truncated ? { replyType: result.reply.t, replyTruncated: true } : { reply: result.reply }) : {}),
  });
}
const notFound = (error: string): TeamReply => ({ status: error.startsWith('No worker') ? 404 : 409, body: { error } });
/** The one floor worker a building agent names. Mission Control agents never direct one another. */
export function floorWorker(owner: OwnerOffice, tool: string, ref: string, floor?: string): Exclude<ReturnType<typeof findWorker>, string> | TeamReply {
  const found = findWorker(owner.floors(), ref, floor);
  if (typeof found !== 'string') return found;
  const agent = findMissionAgent(owner, ref);
  return agent ? { status: 403, body: { error: missionControlRefusal(agent, tool) } } : notFound(found);
}
export async function promptWorker(owner: OwnerOffice, caller: OfficeMcpCaller, w: WorkerInfo, floor: string, args: { text: string; images?: string[]; urgent?: boolean; issue?: number }, signal: AbortSignal): Promise<TeamReply> {
  if (w.cloud && args.urgent) return { status: 400, body: { error: `${w.name} is a cloud worker: call office_worker_interrupt first, then send the message without urgent.` } };
  const { text: prompt, images, urgent, issue } = args;
  const result = await owner.act(caller.worker, { t: 'worker.prompt', workerId: w.id, prompt, ...(images ? { images } : {}), ...(urgent ? { urgent } : {}), ...(issue ? { issue } : {}) }, { floor, signal });
  if (result.error) return { status: 409, body: { error: `${w.name}: ${result.error}` } };
  const status = outcomeStatus(result);
  const warning = [...(status === 'done' ? [] : [outcomeText(result)]), ...result.notes].join('\n');
  return { status: 200, body: { worker: { id: w.id, name: w.name }, floor, delivery: status === 'done' ? 'sent' : status, ...(warning ? { warning } : {}) } };
}
export async function dismissWorker(
  owner: OwnerOffice,
  caller: OfficeMcpCaller,
  { worker: w, floor }: { worker: WorkerInfo; floor: OwnerFloor },
  args: { cleanup: WorktreeCleanup; discard?: boolean; deleteSession?: boolean },
  signal: AbortSignal,
): Promise<TeamReply> {
  const { cleanup, discard, deleteSession = false } = args;
  const read = w.worktree ? await owner.act(caller.worker, { t: 'worker.worktree', workerId: w.id }, { floor: floor.id, signal }) : undefined;
  const state = read?.reply?.t === 'worker.worktree' ? read.reply.state : undefined;
  if (signal.aborted) return { status: 409, body: { error: 'Cancelled before sending anyone home.' } };
  const unsafe = !state || state.error || state.dirty || (cleanup === 'all' && state.unpushed);
  if (w.worktree && cleanup !== 'keep' && !discard && unsafe)
    return {
      status: 409,
      body: {
        error: `${w.name} was not sent home: ${state ? worktreeWords(state) : 'The office could not read its worktree.'} Keep the worktree, or pass discard: true if the owner asked to throw that work away.`,
        ...(state ? { worktree: state } : {}),
      },
    };
  const result = await owner.act(caller.worker, { t: 'worker.kill', workerId: w.id, cleanup, deleteSession }, { floor: floor.id, signal });
  if (result.error) return { status: 409, body: { error: `${w.name} was not sent home: ${result.error}` } };
  const status = outcomeStatus(result);
  const note = [...(status === 'done' ? [] : [outcomeText(result)]), ...(state ? [worktreeWords(state)] : []), ...result.notes].join('\n');
  return { status: 200, body: { id: w.id, name: w.name, floor: floor.id, status, cleanup, ...(w.cloud ? { deleteSession } : {}), ...(state ? { worktree: state } : {}), ...(note ? { note } : {}) } };
}
export async function readWorkerLog(owner: OwnerOffice, ref: string, floor: string | undefined, tail: number): Promise<TeamReply> {
  const terminalOf = (id: string, on?: string) => {
    const terminal = tail > 0 ? owner.tail(id, tail, on) : undefined;
    return { terminal: terminal?.slice(-TERMINAL_MAX) ?? null, truncated: (terminal?.length ?? 0) > TERMINAL_MAX };
  };
  if (ref.toLowerCase() === OFFICE_SHELL_ID) {
    const on = floor === undefined ? 'Name the floor whose shell to read.' : floorNamed(owner.floors(), floor);
    if (typeof on === 'string') return { status: 400, body: { error: on } };
    const shown = terminalOf(OFFICE_SHELL_ID, on.id);
    return shown.terminal === null
      ? { status: 409, body: { error: tail ? `${on.name}'s shell is not running.` : 'office-shell has only terminal lines; pass tail >= 1.' } }
      : { status: 200, body: { worker: OFFICE_SHELL_ID, floor: on.id, ...shown } };
  }
  const found = findWorker(owner.floors(), ref, floor);
  let w: WorkerInfo;
  if (typeof found === 'string') {
    const agent = findMissionAgent(owner, ref);
    if (!agent) return notFound(found);
    if (agent.worker.id !== ORCHESTRATOR_ID) return { status: 403, body: { error: outsideOffice(agent, 'terminal') } };
    w = agent.worker;
  } else w = found.worker;
  const on = typeof found === 'string' ? undefined : found.floor.id;
  if (w.cloud && tail > 0) return { status: 409, body: { error: `${w.name} is a cloud worker with no terminal here: use office_worker_thread.` } };
  const inspection = (await owner.inspect?.(w.id, on)) ?? buildWorkerInspection({ worker: w, labelsOn: owner.labelsOn?.() ?? true });
  return { status: 200, body: { worker: w.id, ...(on ? { floor: on } : {}), ...terminalOf(w.id), inspection, ...owner.workerMeta?.(w.id) } };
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
        const picked = floorNamed(floors, floor);
        if (typeof picked === 'string') return officeError(picked);
        only = picked.id;
      }
      const selectedFloors = floors.filter((f) => !only || f.id === only);
      const safety = analyzeCheckoutSafety(selectedFloors);
      const { warnings } = safety;
      const linkBase = mcpDeepLinkBase(deps);
      const rawWorkers = roster(floors, caller.worker.id, only, labelsOn, metaFor, safety);
      const workers = full
        ? rawWorkers.map((w) => ({ ...w, deepLink: workerDeepLink(w.id, w.floor, linkBase) }))
        : rawWorkers.map((w) => compactRosterWorker(w, { paths: wantPaths, links: wantLinks, deepLink: wantLinks ? workerDeepLink(w.id, w.floor, linkBase) : undefined }));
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
      const mission = full ? rawMission : rawMission.map((a) => ({ id: a.worker.id, name: a.worker.name, status: a.worker.status, teamCount: a.team.length }));
      const floorText =
        shown
          .map((f) => {
            const here = rawWorkers.filter((w) => w.floor === f.id);
            return [`Floor ${f.number}: ${f.name} (${f.id}), ${here.length} worker${here.length === 1 ? '' : 's'}`, ...here.map((w) => rosterLine(w, { full, paths: wantPaths }))].join('\n');
          })
          .join('\n\n') || 'No floors are open.';
      const warningText = warnings.length ? [`Checkout warnings\n${warnings.map((x) => `  Warning (${x.floorName}): ${x.message}`).join('\n')}`] : [];
      return officeResult([floorText, ...warningText, ...(rawMission.length ? [`Mission Control\n${rawMission.map((a) => missionLine(a, caller.worker.id, labelsOn, full)).join('\n')}`] : [])].join('\n\n'), {
        floors: shown,
        workers,
        ...(warnings.length ? { warnings } : {}),
        mission,
        ...(full ? { workerLabelsEnabled: labelsOn } : {}),
      });
    },
  );
  registerOwnerTools(server, owner, deps);
}
