import { Engine } from '../rust-engine.js';
import { z } from 'zod';
import { MESSAGE_DELIVERY, MESSAGE_REPLY } from '../../shared/prompts.js';
import { teamBoardText, type TeamBoardMember } from '../team.js';
import { ensureCardFolder } from '../whiteboard/card-files.js';
import { floorDeepLink, mcpDeepLinkBase, workerDeepLink } from './deep-links.js';
import { officeAccess, officeError, officeResult, ownFloor, type OfficeMcpCaller, type OfficeMcpDeps, type OfficeMcpServer } from './index.js';
import { hasOwnerAccess } from './owner.js';
import { floorArg } from './team-events.js';
import { registerHire, registerIntegration } from './team/actions.js';
import { registerAlias, registerInspection, registerStatus } from './team/inspection.js';
import { registerModelsList, registerTeamModels } from './team/models.js';
import { registerReporting } from './team/reporting.js';
import { attachImagesSchema, changesState, readOnly, reply, teamCommands, text, worker } from './team/shared.js';
const events = new Engine('events');
type Identity = { text: string; data: Record<string, unknown> };
function buildingWhoami(deps: OfficeMcpDeps, caller: OfficeMcpCaller) {
  const { id, name, remote } = caller.worker;
  const teams = (deps.remote?.floors() ?? []).map((f) => ({ floor: f.id, name: f.def.name, subagents: f.workers.list().filter((w) => w.lead === id).length }));
  const identity = events.call<Identity>('command.identity', {
    building: true,
    id,
    name,
    teams,
    remote: !!remote,
    grokBot: !!remote && !!deps.remote?.store.isGrokBot(id),
    ownerAccess: hasOwnerAccess(caller, deps.owner),
    worktree: caller.settings.worktree,
    wakeLead: caller.settings.wakeLead,
    cwd: caller.cwd,
    cardFolder: caller.cwd ? ensureCardFolder(caller.cwd, id) : undefined,
    deepLink: workerDeepLink(id, undefined, mcpDeepLinkBase(deps)),
  });
  return officeResult(identity.text, identity.data);
}
export function register(server: OfficeMcpServer, deps: OfficeMcpDeps): void {
  const { command, replyFor } = teamCommands(deps);
  const execute = async (action: 'send' | 'watch' | 'dismiss' | 'switch_model', args: Record<string, unknown>, caller: OfficeMcpCaller) => {
    const request = events.call<string | { action: string; worker?: string; floor?: string; [key: string]: unknown }>('command.plan', { action, args, building: caller.building });
    if (typeof request === 'string') return officeError(request);
    const result = await command(caller, request);
    const describe = (body: Record<string, unknown>) => events.call<string>(`command.${action}`, { body, watch: args.watch });
    return action === 'dismiss' ? reply(result, describe) : replyFor(caller, result, describe);
  };
  server.tool(
    {
      name: 'team_board',
      description: 'Read sibling tasks, status, edit areas, notes and report summaries without consuming lead news.',
      inputSchema: z.strictObject({}),
      annotations: readOnly,
    },
    officeAccess.subagent,
    async (_args, caller) => reply(await ownFloor(caller).team.handle(caller.worker, { action: 'board' }), (body) => teamBoardText(body.members as TeamBoardMember[]) || 'No teammates yet.'),
  );
  server.tool(
    {
      name: 'team_note',
      description: 'Share a finding with siblings on the team board. Active siblings can receive the note mid-turn.',
      inputSchema: z.strictObject({ text: z.string().trim().min(1).max(1000).describe('Finding to share.'), areas: z.array(z.string().trim().min(1).max(200)).max(20).optional().describe('Files or edit areas ([] clears).') }),
      annotations: changesState,
    },
    officeAccess.subagent,
    async (args, caller) => reply(await ownFloor(caller).team.handle(caller.worker, { action: 'note', ...args }), (body) => events.call('command.note', { body })),
  );
  registerIntegration(server, deps);
  server.tool(
    {
      name: 'team_watch',
      description: 'Follow or unfollow independent workers without interrupting them. Their events can notify you. Choose one target: worker, workers, or all.',
      inputSchema: z.strictObject({
        worker: worker.optional(),
        workers: z.array(worker).min(1).max(100).optional(),
        all: z.literal(true).optional().describe('Watch (or unwatch) every independent worker on the floor.'),
        watch: z.boolean().default(true).describe('False to stop watching.'),
        floor: floorArg,
      }),
      annotations: changesState,
    },
    officeAccess.team,
    (args, caller) => execute('watch', args, caller),
  );
  registerStatus(server, deps);
  server.tool(
    {
      name: 'team_message',
      description: ['Send a message to one worker, a list, or all hired subagents. Choose exactly one target.', ...MESSAGE_DELIVERY, MESSAGE_REPLY, 'Delivery can differ by recipient. Permission prompts are for the owner.'].join(' '),
      inputSchema: z.strictObject({
        worker: worker.optional(),
        workers: z.array(worker).min(1).max(100).optional(),
        all: z.literal(true).optional(),
        text,
        images: attachImagesSchema,
        floor: floorArg,
        urgent: z.boolean().optional().describe('Attempt to interrupt a running turn or blocking command before delivery.'),
      }),
      annotations: changesState,
    },
    officeAccess.team,
    (args, caller) => execute('send', args, caller),
  );
  server.tool(
    {
      name: 'worker_model',
      description: 'Switch a subagent’s model, or a watched worker’s model for building agents. Applies live or at next launch. Sending /model as a message does not switch models.',
      inputSchema: z.strictObject({
        worker,
        model: z.string().trim().min(1).max(200).describe('Model id, display name, or word prefixes. Prefix matches prefer Factory models unless a gateway is named.'),
        effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional().describe('Reasoning effort supported by the chosen model.'),
        floor: floorArg,
      }),
      annotations: { ...changesState, title: 'Change Model' },
    },
    officeAccess.team,
    (args, caller) => execute('switch_model', args, caller),
  );
  server.tool(
    {
      name: 'team_dismiss',
      description: 'Send a subagent you hired home. Its worktree and branch are kept by default.',
      inputSchema: z.strictObject({
        worker,
        floor: floorArg,
        pruneWorktree: z.boolean().optional().describe('Remove the clean worktree.'),
        keepBranch: z.boolean().optional().describe('False also deletes the merged branch; requires pruneWorktree.'),
      }),
      annotations: { ...changesState, destructiveHint: true },
    },
    officeAccess.team,
    (args, caller) => execute('dismiss', args, caller),
  );
  void (registerModelsList(server, deps), registerInspection(server, deps));
  server.tool(
    {
      name: 'office_whoami',
      description: 'Read your Office identity, floor, working directory, permissions and team settings.',
      inputSchema: z.object({}),
      annotations: readOnly,
    },
    officeAccess.worker,
    async (_args, caller) => {
      if (caller.building) return buildingWhoami(deps, caller);
      const floor = ownFloor(caller);
      const { body } = await floor.team.handle(caller.worker, { action: 'whoami' });
      const visitRefusal = floor.visits.cannotVisit(caller.worker);
      const leadPush = Boolean(caller.worker.lead && deps.remote?.store.isGrokBot(caller.worker.lead));
      const linkBase = mcpDeepLinkBase(deps);
      const folder = caller.cwd && !caller.worker.ssh ? ensureCardFolder(caller.cwd, caller.worker.id) : undefined;
      const lead = caller.worker.lead ? (floor.workers.get(caller.worker.lead)?.name ?? deps.remote?.store.identity(caller.worker.lead)?.name ?? caller.worker.lead) : undefined;
      const identity = events.call<Identity>('command.identity', {
        id: caller.worker.id,
        name: caller.worker.name,
        body,
        floor: { id: floor.id, name: floor.name },
        deepLink: workerDeepLink(caller.worker.id, floor.id, linkBase),
        floorDeepLink: floorDeepLink(floor.id, linkBase),
        cwd: caller.cwd,
        cardFolder: folder,
        visitRefusal,
        leadPush,
        lead,
      });
      return officeResult(identity.text, identity.data);
    },
  );
  void (registerTeamModels(server, deps), registerHire(server, deps), registerAlias(server, deps), registerReporting(server, deps));
}
