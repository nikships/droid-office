import { z } from 'zod';
import { FINISH_HIRES } from '../../../shared/prompts.js';
import type { TeamMember, TeamReply } from '../../team.js';
import { officeAccess, officeError, officeResult, type OfficeMcpDeps, type OfficeMcpServer } from '../index.js';
import { floorArg } from '../team-events.js';
import { memberText } from './presentation.js';
import { attachImagesSchema, changesState, reply, teamCommands, text, worker } from './shared.js';
function integrationReply(result: TeamReply) {
  if (result.status < 400 || !result.body.status) return reply(result, (body) => String(body.summary));
  const body = result.body;
  const hint = (body.remaining as string[] | undefined)?.join('\n') ?? String(body.summary);
  const code = (body.conflicts as unknown[] | undefined)?.length ? 'merge_conflict' : body.status === 'blocked' ? 'integration_blocked' : 'integration_failed';
  return { ...officeResult(`${body.summary}\n${hint}`, { ...body, code, hint }), isError: true };
}
export function registerIntegration(server: OfficeMcpServer, deps: OfficeMcpDeps): void {
  const { command } = teamCommands(deps);
  server.tool(
    {
      name: 'team_merge',
      description: 'Integrate committed work into a local branch. Building agents can also integrate watched workers. Conflicts leave Git state open for resolution.',
      inputSchema: z.strictObject({
        worker,
        floor: floorArg,
        target: z.string().trim().min(1).max(200).optional().describe('Local target branch. Defaults to the floor lead’s current branch; required for building agents.'),
        mode: z.enum(['merge', 'cherry-pick']).optional().describe('Default merge; cherry-pick replays non-merge commits.'),
        commits: z.array(z.string().trim().min(1).max(200)).min(1).max(1000).optional().describe('Selected commits in order; requires cherry-pick mode.'),
      }),
      annotations: changesState,
    },
    officeAccess.team,
    async (args, caller) => (args.floor && !caller.building ? officeError('Floor workers manage only their own floor') : integrationReply(await command(caller, { action: 'merge', ...args }))),
  );
  server.tool(
    {
      name: 'team_pr',
      description: 'Open a PR or MR from a worker worktree’s pushed branch. Building agents can also open one for a watched worker. Does not push or merge.',
      inputSchema: z.strictObject({
        worker,
        floor: floorArg,
        title: z.string().trim().min(1).max(200),
        body: z.string().max(20_000).optional().describe('PR description and checks.'),
        base: z.string().trim().min(1).max(200).optional().describe('Forge base branch (omit for recorded/floor branch).'),
      }),
      annotations: { ...changesState, openWorldHint: true },
    },
    officeAccess.team,
    async (args, caller) => (args.floor && !caller.building ? officeError('Floor workers manage only their own floor') : integrationReply(await command(caller, { action: 'pr', ...args }))),
  );
}
export function registerHire(server: OfficeMcpServer, deps: OfficeMcpDeps): void {
  const { command, replyFor } = teamCommands(deps);
  server.tool(
    {
      name: 'team_hire',
      description: 'Hire a subagent. First check team_models for owner preferences, availability, capabilities and cost. A worktree starts from a commit, not pending edits. Leave compaction to the Droid CLI harness.',
      inputSchema: z.strictObject({
        title: z.string().trim().min(1).max(80).describe('Short task title.'),
        brief: text.describe('Task instructions.'),
        floor: floorArg,
        from: z
          .string()
          .trim()
          .min(1)
          .max(4096)
          .optional()
          .describe('Where its worktree starts: ref, your subagent as worker:<name/id>, or its absolute worktree path. Pins committed HEAD without moving the source. Omit for lead HEAD/floor base.'),
        branch: z.string().trim().min(1).max(200).optional().describe('New local branch name.'),
        prNumber: z.number().int().positive().optional().describe('Pull request to add to the brief.'),
        acceptanceCriteria: z.array(z.string().trim().min(1).max(2000)).max(30).optional().describe('Checklist to add to the brief.'),
        model: z.string().trim().min(1).optional().describe('Exact model id from team_models.'),
        effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional().describe('Effort from team_models.'),
        images: attachImagesSchema,
        worktree: z.boolean().optional().describe('True: isolated worktree; false: shared checkout (omit from and branch). Defaults to true with from or branch, otherwise to the owner’s setting.'),
      }),
      annotations: changesState,
    },
    officeAccess.mayHire,
    async ({ brief, prNumber, acceptanceCriteria, ...args }, caller) => {
      if (args.floor && !caller.building) return officeError('Floor workers manage only their own floor');
      const task = [brief, ...(prNumber ? [`Pull request: #${prNumber}`] : []), ...(acceptanceCriteria?.length ? [`Acceptance criteria:\n${acceptanceCriteria.map((c) => `- ${c}`).join('\n')}`] : [])].join('\n\n');
      if (task.length > 20_000) return officeError('The brief with its pull request and acceptance criteria must fit in 20,000 characters.');
      return replyFor(caller, await command(caller, { action: 'hire', ...args, task }), (body) => {
        const hired = `Hired ${memberText(body.worker as TeamMember)}\n${FINISH_HIRES}`;
        if (caller.building || !caller.settings.wakeLead) return hired;
        return `${hired}\nWake the lead is on. When only waiting for workers, end your turn now instead of polling. Their reports will wake you to continue.`;
      });
    },
  );
}
