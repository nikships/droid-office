import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ORCHESTRATOR_ID } from '../../shared/mission-control.js';
import type { ClientMsg } from '../../shared/protocol.js';
import { AUTO_DESK } from '../../shared/protocol.js';
import { formatImageLines, type StoredImageMeta } from '../office-images.js';
import { mcpDeepLinkBase } from './deep-links.js';
import type { OfficeMcpDeps, OfficeMcpServer } from './index.js';
import { officeError } from './index.js';
import { floorNamed } from './floor-ref.js';
import { buildingOnly, findMissionAgent, findWorker, missionControlRefusal, outsideOffice, ownerResult, type OwnerAction, type OwnerOffice } from './owner.js';
import { cloud, effort, floorRef, id, images, model, text, workerRef } from './owner-schemas.js';
import { withImageOrigin } from './team-events.js';
type WireInput<A extends OwnerAction> = Omit<Extract<ClientMsg, { t: A }>, 't' | 'request' | 'requestId' | 'requestFloor' | 'floor'>;
type Input<A extends OwnerAction> = ('workerId' extends keyof WireInput<A> ? Omit<WireInput<A>, 'workerId'> & { worker: string } : WireInput<A>) & { floor?: string };
type Scope = 'floor' | 'worker';
type Effect = 'read' | 'write' | 'delete';
const tool = <A extends OwnerAction>(action: A, name: string, description: string, inputSchema: z.ZodObject & z.ZodType<Input<NoInfer<A>>>, scope: Scope, effect: Effect = 'write', external = false) => ({
  action,
  name,
  description,
  inputSchema,
  scope,
  annotations: { readOnlyHint: effect === 'read', destructiveHint: effect === 'delete', idempotentHint: effect === 'read', openWorldHint: external },
});
const floor = { floor: floorRef.optional() };
const worker = { worker: workerRef, ...floor };
const number = z.number().int().positive();
export const OWNER_TOOLS = [
  tool(
    'worker.spawn',
    'office_worker_spawn',
    'Spawn a standalone owner-managed agent, shell, or cloud worker at a desk when the owner asks for one. kind: "cloud" starts a Factory session, which may incur charges. Delegated work goes through team_hire instead, so the subagent reports back to you for review and integration.',
    z
      .strictObject({
        floor: floorRef,
        deskId: id.max(32).default(AUTO_DESK).describe(`Seat id, or ${AUTO_DESK}.`),
        prompt: text.optional(),
        worktree: z.boolean().optional().describe('Isolated Git worktree.'),
        kind: z.enum(['agent', 'shell', 'cloud']).default('agent'),
        model: model.optional(),
        effort: effort.optional(),
        issue: number.optional().describe('Forge issue number.'),
        repos: z.array(id).optional().describe('Extra floor ids for multi-repo.'),
        images: images.optional(),
        cloud: cloud.optional().describe('Required for cloud.'),
      })
      .refine((a) => (a.kind === 'cloud') === (a.cloud !== undefined), 'Supply cloud exactly when kind is cloud.'),
    'floor',
    'write',
    true,
  ),
  tool(
    'worker.interrupt',
    'office_worker_interrupt',
    'Stop a floor worker’s running turn without dismissing it: a local agent gets Escape (Droid’s cancel key) and a cloud worker’s Factory session is interrupted. Shells have no turn and are refused, as is a worker that is not running. The worker keeps its desk and session, ready for team_message.',
    z.strictObject(worker),
    'worker',
    'delete',
    true,
  ),
  tool(
    'thread.read',
    'office_worker_thread',
    'Read one page of a local or cloud worker’s conversation (or Orchestrator’s), read-only.',
    z.strictObject({ ...worker, before: z.number().int().nonnegative().optional().describe('Entry sequence for older history.') }),
    'worker',
    'read',
    true,
  ),
] as const;
export function registerOwnerTools(server: OfficeMcpServer, owner: OwnerOffice, deps?: OfficeMcpDeps): void {
  for (const entry of OWNER_TOOLS)
    server.tool(entry, buildingOnly, async (input, caller, signal) => {
      const args: Record<string, unknown> = { ...input };
      const ref = typeof args.floor === 'string' ? args.floor : undefined;
      delete args.floor;
      let floor: string | undefined;
      if (entry.scope === 'worker') {
        const target = String(args.worker);
        delete args.worker;
        const found = findWorker(owner.floors(), target, ref);
        if (typeof found === 'string') {
          const building = findMissionAgent(owner, target);
          if (!building) return officeError(found);
          if (entry.action !== 'thread.read') return officeError(missionControlRefusal(building, entry.name));
          if (building.worker.id !== ORCHESTRATOR_ID) return officeError(outsideOffice(building, 'conversation'));
          args.workerId = building.worker.id;
        } else {
          void ((args.workerId = found.worker.id), (floor = found.floor.id));
        }
      } else {
        const at = ref ?? caller.floor?.id;
        if (!at) return officeError('Name the floor: office_floors lists them.');
        const picked = floorNamed(owner.floors(), at);
        if (typeof picked === 'string') return officeError(picked);
        floor = picked.id;
      }
      if (entry.action === 'thread.read') args.request = randomUUID();
      if (signal.aborted) return officeError('Cancelled before taking the action.');
      const result = await owner.act(caller.worker, { ...args, t: entry.action }, { floor, signal });
      const out = ownerResult(entry.name, result, { floor, linkBase: deps ? mcpDeepLinkBase(deps) : undefined });
      if (!out.isError && entry.action === 'thread.read' && result.reply?.t === 'thread.snapshot' && owner.threadImages) {
        let metas: StoredImageMeta[] = [];
        try {
          metas = await owner.threadImages(String(args.workerId), result.reply.entries, floor);
        } catch (err) {
          console.error(`${entry.name} threadImages failed:`, err);
        }
        const imageOrigin = caller.remoteOrigin ?? (deps?.images ?? deps?.remote?.images)?.origin();
        const refs = withImageOrigin(metas, imageOrigin);
        if (refs?.length) void ((out.structuredContent = { ...(out.structuredContent as Record<string, unknown>), images: refs }), out.content.push({ type: 'text', text: formatImageLines(refs).join('\n') }));
      }
      return out;
    });
}
