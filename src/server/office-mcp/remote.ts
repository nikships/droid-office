import { Engine } from '../rust-engine.js';
import { z } from 'zod';
import type { WorkerInfo } from '../../shared/protocol.js';
import { floorDeepLink, mcpDeepLinkBase } from './deep-links.js';
import { OFFICE_MCP_WORKER_HEADER, officeError, officeResult, type OfficeMcpAccess, type OfficeMcpDeps, type OfficeMcpServer } from './index.js';
const native = new Engine('remote');
export function buildingInstructions(worker: Pick<WorkerInfo, 'id' | 'name' | 'remote'>, grokBot = false): string {
  return native.call('instructions', { name: worker.name, id: worker.id, remote: !!worker.remote, grok: grokBot, header: OFFICE_MCP_WORKER_HEADER });
}
const building: OfficeMcpAccess = (c) => (c.building ? undefined : 'Only building agents use this tool');
const external: OfficeMcpAccess = (c) => (c.worker.remote ? undefined : 'Only external bots report their own status; the office watches the Orchestrator itself');
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
export function register(server: OfficeMcpServer, deps: OfficeMcpDeps) {
  if (!deps.remote) return;
  const office = deps.remote;
  server.tool({ name: 'office_floors', description: 'List open repository floors with checkout paths, your teams, and unread team counts.', inputSchema: z.object({}), annotations: readOnly }, building, (_, c) => {
    const linkBase = mcpDeepLinkBase(deps);
    const floors = office.list(c.worker.id).map((f) => ({ ...f, deepLink: floorDeepLink(f.id, linkBase) }));
    return officeResult(JSON.stringify(floors), { floors });
  });
  server.tool(
    {
      name: 'office_inbox',
      description: 'Read queued cross-floor messages and team updates.',
      inputSchema: z.object({
        ack: z.array(z.string().trim().min(1).max(256)).max(500).default([]).describe('Pass the IDs of items you handled. A delivery ID acknowledges the entire batch; omit ack to leave items queued.'),
        ids: z.array(z.string().trim().min(1).max(256)).min(1).max(500).optional().describe('Filter to these item IDs, including already acknowledged items.'),
        deliveryId: z.string().trim().min(1).max(128).optional().describe('Limit this call’s reads and acknowledgments to one delivery. Use the incoming deliveryId when handling a batch.'),
        limit: z.number().int().min(1).max(100).default(50).describe('Max messages (1–100).'),
      }),
    },
    building,
    ({ ack, ids, deliveryId, limit }, c, signal) => {
      if (signal.aborted) return officeError('Request cancelled; no acknowledgments applied');
      const error = office.ackError(c.worker.id, ack, deliveryId);
      if (error) return officeError(error, 'unknown_delivery');
      const hasFilter = ids !== undefined || deliveryId !== undefined || c.remoteOrigin !== undefined;
      const raw = hasFilter ? office.inbox(c.worker.id, ack, limit, !!c.worker.remote, { ids, deliveryId, origin: c.remoteOrigin }) : office.inbox(c.worker.id, ack, limit, !!c.worker.remote);
      const linkBase = mcpDeepLinkBase(deps);
      const result = { ...raw, floors: raw.floors.map((f) => ({ ...f, deepLink: floorDeepLink(f.id, linkBase) })) };
      return officeResult(JSON.stringify(result), result);
    },
  );
  server.tool(
    {
      name: 'office_status',
      description: 'Set your displayed Mission Control status and short activity (display only).',
      inputSchema: z.object({ status: z.enum(['idle', 'working', 'done']).describe('Displayed status.'), activity: z.string().trim().max(140).optional().describe('Short activity (<=140 chars).') }),
    },
    external,
    ({ status, activity }, c) => (office.store.report(c.worker.id, status, activity), officeResult(`Status: ${status}.`)),
  );
}
