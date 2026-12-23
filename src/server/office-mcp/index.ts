import { Engine } from '../rust-engine.js';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { CallToolResult, Tool, ToolAnnotations } from '@modelcontextprotocol/server';
import { invalidHost, McpTransport, readRequestBody, type ToolParams } from './transport.js';
import { z } from 'zod';
import type { SubagentSettings, WorkerInfo } from '../../shared/protocol.js';
import { ORCHESTRATOR_ID } from '../../shared/mission-control.js';
import type { Team, TeamViews } from '../team.js';
import type { Telemetry } from '../telemetry.js';
import type { Answers } from '../answers.js';
import type { Visits } from '../visits.js';
import type { WhiteboardStore } from '../whiteboard.js';
import { AppPreviews } from '../whiteboard/preview.js';
import type { WorkerManager } from '../workers.js';
import { workspaceOf } from '../worktrees.js';
import { sendResponse, webRequest } from './node-http.js';
import { register as registerTeam } from './team.js';
import { register as registerWhiteboard } from './whiteboard.js';
import { register as registerVisits } from './visits.js';
import { buildingInstructions, register as registerRemote } from './remote.js';
import { register as registerTeamEvents } from './team-events.js';
import { hasOwnerAccess, ownerInstructions, register as registerOwner, type OwnerOffice } from './owner.js';
import type { RemoteOffice } from '../remote-office.js';
import type { RemoteKeyId } from '../remote-workers.js';
import type { OfficeImageStore } from '../office-images.js';
import type { WakeGate } from '../wake-filter.js';
import type { WhiteboardPresenter } from '../server-runtime/whiteboard-present.js';
export const OFFICE_MCP_PATH = '/office/mcp';
export const OFFICE_MCP_WORKER_HEADER = 'x-droid-office-worker-id';
export const OFFICE_MCP_OFFICE_HEADER = 'x-droid-office-url';
const FORWARDED_HEADER = 'x-droid-office-forwarded';
const PROBE_HEADER = 'x-droid-office-mcp';
const HOP_HEADERS = ['connection', 'keep-alive', 'transfer-encoding', 'content-length', 'content-encoding'];
export type OfficeMcpFloor = {
  id: string;
  name: string;
  dir: string;
  workers: Pick<WorkerManager, 'authenticate' | 'get' | 'list'> & Partial<Pick<WorkerManager, 'screenLines' | 'screenMenu' | 'write' | 'queueState' | 'clearQueue' | 'promoteQueue' | 'blockingTool' | 'stagedPicture'>>;
  team: Pick<Team, 'handle' | 'cannotHire' | 'hasNews' | TeamViews> & Partial<Pick<Team, 'wakeContext'>>;
  visits: Pick<Visits, 'handle' | 'cannotVisit'>;
  whiteboard: WhiteboardStore;
};
export type OfficeMcpDeps = {
  telemetry?: Pick<Telemetry, 'enabled' | 'record' | 'run'>;
  remote?: RemoteOffice;
  owner?: OwnerOffice;
  orchestrator?: { authenticate(id: string, token: string): WorkerInfo | undefined; cwd: string };
  remoteTransport?: { hostname(): string | undefined; httpsPort?(): number | undefined; owner(): string | undefined };
  images?: OfficeImageStore;
  hookUrl?: string;
  deepLinkBase?: () => string | undefined;
  settings(): SubagentSettings;
  floor(workerId: string): OfficeMcpFloor | undefined;
  answers: Pick<Answers, 'answer'>;
  wakeFilter?: WakeGate;
  waitHoldMaxMs?: number;
  present?: WhiteboardPresenter['present'];
  queuePresent?: WhiteboardPresenter['queuePending'];
};
export type OfficeMcpCaller = { worker: WorkerInfo; sessionId?: string; floor?: OfficeMcpFloor; building: boolean; settings: SubagentSettings; cwd?: string; remoteOrigin?: string };
export function ownFloor(c: OfficeMcpCaller): OfficeMcpFloor {
  if (!c.floor) throw new Error(`${c.worker.name} is a building agent, with no floor of its own`);
  return c.floor;
}
export type OfficeMcpAccess = (caller: OfficeMcpCaller) => string | undefined;
const protocol = new Engine('mcp');
type Role = 'mayHire' | 'team' | 'subagent' | 'visits' | 'worker';
const checkAccess =
  (policy: Role): OfficeMcpAccess =>
  (c) => {
    const result = protocol.call<{ deny?: string; check?: 'hire' | 'team' | 'visits' } | null>('access', { policy, building: c.building, subagent: !!c.worker.lead });
    if (!result?.check) return result?.deny;
    const floor = ownFloor(c);
    if (result.check === 'visits') return floor.visits.cannotVisit(c.worker);
    if (result.check === 'team' && (floor.workers.list().some((w) => w.lead === c.worker.id || floor.team.isWatching?.(c.worker.id, w.id)) || floor.team.hasNews(c.worker.id))) return undefined;
    return floor.team.cannotHire(c.worker);
  };
export const officeAccess = {
  worker: checkAccess('worker'),
  mayHire: checkAccess('mayHire'),
  team: checkAccess('team'),
  subagent: checkAccess('subagent'),
  visits: checkAccess('visits'),
};
const capabilities = protocol.call<{ building: string[]; whiteboard: string[] }>('capabilities');
export const BUILDING_TOOLS = new Set(capabilities.building);
export const ORCHESTRATOR_WHITEBOARD_TOOLS = new Set(capabilities.whiteboard);
const identityOf = (c: OfficeMcpCaller | undefined) => c && { id: c.worker.id, name: c.worker.name, lead: c.worker.lead, building: c.building, remote: !!c.worker.remote };
export const officeError = (message: string, code = 'bad_argument', hint = message): CallToolResult => protocol.call('error', { message, code, hint });
export const officeResult = (text: string, structuredContent?: Record<string, unknown>): CallToolResult => ({ content: [{ type: 'text', text }], ...(structuredContent ? { structuredContent } : {}) });
type OfficeTool<S extends z.ZodRawShape> = { name: string; description: string; inputSchema: z.ZodObject<S>; outputSchema?: z.ZodObject; annotations?: ToolAnnotations };
export type OfficeProgress = (progress: number, message?: string) => void;
export function closedUnionAt(schema: unknown, at = ''): string | undefined {
  return protocol.call<string | null>('closedUnion', { schema, at }) ?? undefined;
}
type RegisteredTool = { schema: z.ZodObject; access: OfficeMcpAccess; run(args: unknown, caller: OfficeMcpCaller, signal: AbortSignal, progress?: OfficeProgress): CallToolResult | Promise<CallToolResult> };
const UNAUTHORIZED = 'Office MCP requires an active local agent, its worker id header and its own bearer hook token, with Office MCP on in Settings.';
export class OfficeMcpServer {
  readonly previews = new AppPreviews();
  private readonly registry = new Engine('mcp');
  private readonly tools = new Map<string, RegisteredTool>();
  private readonly mcp = new McpTransport(this.registry);
  constructor(private readonly deps: OfficeMcpDeps) {}
  readonly handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    const request = webRequest(req, controller.signal);
    const { telemetry, remoteTransport } = this.deps;
    const started = telemetry?.enabled ? performance.now() : undefined;
    const target = remoteTransport ? this.authorizeRemote(request) : this.localTarget(request);
    if (target instanceof URL) return sendResponse(res, await relay(request, target));

    // Keep the request body limit even on rejected requests. Never wait for an upload to send a refusal, or tee an SSE response.
    const payload = started === undefined ? undefined : readRequestBody(target instanceof Response ? request : request.clone()).catch(() => undefined);
    const response = target instanceof Response ? target : await this.serve(request, target.caller, 'key' in target ? target.key : undefined);
    const caller = target instanceof Response ? undefined : target.caller;
    const failure =
      payload && !response.ok && response.headers.get('content-type')?.includes('application/json')
        ? response
            .clone()
            .json()
            .catch(() => undefined)
        : undefined;
    await sendResponse(res, remoteTransport && caller ? withHeader(response, OFFICE_MCP_WORKER_HEADER, caller.worker.id) : response);
    if (started !== undefined && telemetry?.enabled) {
      const durationMs = performance.now() - started;
      const raw = await payload;
      let body: unknown;
      if (raw && !raw.tooLarge && raw.text) {
        try {
          body = JSON.parse(raw.text);
        } catch {
          body = raw.text;
        }
      }
      const sessionId = caller?.sessionId;
      const details = protocol.call<Record<string, unknown>>('mcp.telemetry', {
        body,
        error: await failure,
        method: request.method,
        remote: !!remoteTransport,
        caller: !!caller,
        session: !!sessionId,
        status: response.status,
        durationMs,
      });
      telemetry.record({
        src: 'mcp',
        surface: 'agent',
        type: 'mcp.request',
        worker: caller?.worker.id,
        floor: caller?.floor?.id,
        sessionId,
        d: details,
      });
    }
  };
  authorizeRemote(request: Request): Response | { caller: OfficeMcpCaller; remoteOrigin: string; key?: RemoteKeyId } {
    const remote = this.deps.remoteTransport;
    const hostname = remote?.hostname();
    if (hostname) {
      const badHost = invalidHost(request, hostname);
      if (badHost) return badHost;
    }
    const refusal = protocol.call<{ status: number; error: string } | null>('remoteGate', {
      host: hostname,
      origin: request.headers.has('origin'),
      owner: remote?.owner(),
      login: request.headers.get('tailscale-user-login'),
      funnel: request.headers.has('tailscale-funnel-request'),
    });
    if (refusal) return Response.json({ error: refusal.error }, { status: refusal.status });
    const who = this.caller(request);
    if (!who) return this.unauthorized(request, 'Active remote worker id and bearer credential required');
    if (who.key) this.deps.remote?.store.touch(who.caller.worker.id, who.key);
    const remoteOrigin = protocol.call<string>('mcp.origin', { hostname, host: request.headers.get('host'), port: remote?.httpsPort?.() });
    return { caller: { ...who.caller, remoteOrigin }, remoteOrigin, key: who.key };
  }
  private localTarget(request: Request): URL | Response | { caller: OfficeMcpCaller; key?: RemoteKeyId } {
    const badHost = invalidHost(request);
    if (badHost) return badHost;
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: 'POST, GET, DELETE, OPTIONS', [PROBE_HEADER]: '1' } });
    return this.peer(request) ?? this.caller(request) ?? this.unauthorized(request, UNAUTHORIZED);
  }
  private unauthorized(request: Request, error: string): Response {
    const id = request.headers.get(OFFICE_MCP_WORKER_HEADER)?.trim();
    const local = !this.deps.remoteTransport;
    const known = (id: string) => (local ? (id === ORCHESTRATOR_ID && !!this.deps.orchestrator) || !!this.deps.floor(id)?.workers.get(id) : !!this.deps.remote?.store.identity(id));
    return Response.json(protocol.call('mcp.unauthorized', { id, local, bearer: !!bearer(request), on: this.deps.settings().officeMcp, known: !!id && known(id), error }), { status: 401 });
  }
  tool<S extends z.ZodRawShape>(
    definition: OfficeTool<S>,
    access: OfficeMcpAccess,
    handler: (args: z.infer<z.ZodObject<S>>, caller: OfficeMcpCaller, signal: AbortSignal, progress: OfficeProgress) => CallToolResult | Promise<CallToolResult>,
  ): void {
    const { name, description, inputSchema, outputSchema, annotations } = definition;
    const listed: Tool = {
      name,
      description,
      inputSchema: z.toJSONSchema(inputSchema, { io: 'input' }) as Tool['inputSchema'],
      ...(outputSchema ? { outputSchema: z.toJSONSchema(outputSchema, { io: 'output' }) as Tool['outputSchema'] } : {}),
      ...(annotations ? { annotations } : {}),
    };
    this.registry.call('register', listed);
    this.tools.set(name, {
      schema: inputSchema,
      access,
      run: (args, caller, signal, progress = () => {}) => handler(args as z.infer<z.ZodObject<S>>, caller, signal, progress),
    });
  }
  private async serve(request: Request, caller: OfficeMcpCaller, key?: RemoteKeyId): Promise<Response> {
    const building = caller?.building ? buildingInstructions(caller.worker, Boolean(this.deps.remote?.store.isGrokBot(caller.worker.id))) : undefined;
    const owner = building && caller && hasOwnerAccess(caller, this.deps.owner);
    const instructions = this.registry.call<string>('instructions', { building, owner: owner ? ownerInstructions : undefined });
    return diagnosed(
      await this.mcp.fetch(request, {
        scope: [caller.worker.id, caller.sessionId, key],
        instructions,
        list: () => {
          const identity = identityOf(caller);
          const names = this.registry.call<string[]>('candidates', identity);
          const allowed = names.filter((name) => {
            const tool = this.tools.get(name);
            return tool && tool.access(caller) === undefined;
          });
          return this.registry.call<{ tools: Tool[] }>('list', { caller: identity, allowed });
        },
        call: (params, signal, progress) => this.invoke(caller, params, signal, progress),
      }),
    );
  }
  private async invoke(caller: OfficeMcpCaller, params: ToolParams, signal: AbortSignal, progress: OfficeProgress): Promise<CallToolResult> {
    const { telemetry } = this.deps;
    const started = telemetry?.enabled ? performance.now() : undefined;
    let invalid: z.ZodError | undefined;
    const invoke = () => {
      const refusal = this.registry.call<CallToolResult | null>('preflight', { name: params.name, caller: identityOf(caller) });
      if (refusal) return refusal;
      const tool = this.tools.get(params.name);
      if (!caller || !tool) return this.registry.call<CallToolResult>('internal');
      const why = tool.access(caller);
      if (why) return officeError(why, 'permission_denied');
      const args = tool.schema.safeParse(params.arguments ?? {});
      if (!args.success) {
        invalid = args.error;
        return this.registry.call<CallToolResult>('invalid', { name: params.name, message: z.prettifyError(invalid) });
      }
      return tool.run(args.data, caller, signal, progress);
    };
    let result: CallToolResult;
    let thrown: Error | undefined;
    const sessionId = caller?.sessionId;
    try {
      result = await (telemetry && started !== undefined ? telemetry.run({ by: 'mcp', worker: caller?.worker.id, floor: caller?.floor?.id, sessionId }, invoke) : invoke());
    } catch (err) {
      console.error(`Office MCP tool ${params.name} failed for ${caller?.worker.name}:`, err);
      if (started !== undefined) thrown = err instanceof Error ? err : new Error(String(err));
      result = this.registry.call<CallToolResult>('internal');
    }
    if (started !== undefined && telemetry?.enabled) {
      const worker = caller?.worker;
      const errorCode = result.isError && record(result.structuredContent) ? result.structuredContent.code : undefined;
      const toolUseId = params._meta?.tool_use_id;
      const summary = this.registry.call<Record<string, unknown>>('telemetry', {
        name: params.name,
        caller: identityOf(caller),
        session: !!sessionId,
        toolUseId: typeof toolUseId === 'string' ? toolUseId : undefined,
        error: !!result.isError,
        errorCode: typeof errorCode === 'string' ? errorCode : undefined,
        invalid: !!invalid,
        aborted: signal.aborted,
      });
      const issues = invalid?.issues.map(({ path, code, message }) => ({ path, code, message }));
      const error = thrown && { name: thrown.name, ...(sessionId ? {} : { message: thrown.message, stack: thrown.stack }) };
      // Avoid crossing the engine boundary with tool payloads or error stacks.
      const details = sessionId ? {} : { args: params.arguments ?? {}, result };
      telemetry.record({
        src: 'mcp',
        surface: 'agent',
        type: 'mcp.tool_call',
        worker: worker?.id,
        floor: caller?.floor?.id,
        sessionId,
        d: { ...summary, ...details, durationMs: performance.now() - started, errorCode, issues, error },
      });
    }
    return result;
  }
  private peer(request: Request): URL | undefined {
    const target = protocol.call<string | null>('peer', { office: request.headers.get(OFFICE_MCP_OFFICE_HEADER), hook: this.deps.hookUrl, forwarded: request.headers.has(FORWARDED_HEADER) });
    return target ? new URL(target) : undefined;
  }
  private caller(request: Request): { caller: OfficeMcpCaller; key?: RemoteKeyId } | undefined {
    const settings = this.deps.settings();
    if (!settings.officeMcp) return undefined;
    const token = bearer(request);
    if (!token) return undefined;
    const sent = request.headers.get(OFFICE_MCP_WORKER_HEADER)?.trim();
    const found = this.deps.remoteTransport ? this.deps.remote?.store.resolve(token) : undefined;
    const identity = protocol.call<{ role: 'bot' | 'orchestrator' | 'floor'; id: string } | null>('mcp.identity', {
      on: settings.officeMcp,
      bearer: !!token,
      sent,
      resolved: found?.id,
      remote: !!this.deps.remoteTransport,
      orchestrator: !!this.deps.orchestrator,
    });
    if (!identity) return undefined;
    const { id, role } = identity;
    if (role === 'bot') {
      const bot = found && this.deps.remote?.store.identity(id);
      return bot ? { caller: { worker: bot, building: true, settings }, key: found.key } : undefined;
    }
    const orchestrator = role === 'orchestrator' ? this.deps.orchestrator : undefined;
    if (orchestrator) {
      const worker = orchestrator.authenticate(id, token);
      return worker ? { caller: { worker, sessionId: worker.sessionId, building: true, settings, cwd: orchestrator.cwd } } : undefined;
    }
    const floor = this.deps.floor(id);
    const worker = floor?.workers.authenticate(id, token);
    if (!floor || !worker || !protocol.call<boolean>('localWorker', { kind: worker.kind, cloud: !!worker.cloud, remote: !!worker.remote })) return undefined;
    const relative = worker.ssh ? undefined : workspaceOf(worker);
    const cwd = worker.ssh ? worker.ssh.cwd : relative ? path.join(floor.dir, relative) : floor.dir;
    return { caller: { worker, sessionId: worker.sessionId, floor, building: false, settings, cwd } };
  }
}
export function createOfficeMcp(deps: OfficeMcpDeps): OfficeMcpServer {
  const server = new OfficeMcpServer(deps);
  return registerTeam(server, deps), registerTeamEvents(server, deps), registerWhiteboard(server, deps), registerVisits(server, deps), registerRemote(server, deps), registerOwner(server, deps), server;
}
export function tailnetIdentity(headers: Headers, owner?: string): boolean {
  return protocol.call('mcp.tailnet', { owner, login: headers.get('tailscale-user-login'), funnel: headers.has('tailscale-funnel-request') });
}
function bearer(request: Request): string | undefined {
  return /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
}
export function acceptsOnlyJson(request: Request): boolean {
  return protocol.call('mcp.json', { method: request.method, accept: request.headers.get('accept') });
}
async function diagnosed(response: Response): Promise<Response> {
  if (response.status !== 400) return response;
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined);
  const headers = new Headers(response.headers);
  for (const name of HOP_HEADERS) headers.delete(name);
  return Response.json(protocol.call('diagnose', body), { status: 400, headers });
}
function withHeader(response: Response, name: string, value: string): Response {
  const headers = new Headers(response.headers);
  return headers.set(name, value), new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function localOffice(value: string): URL | undefined {
  const origin = protocol.call<string | null>('mcp.local', value);
  return origin ? new URL(origin) : undefined;
}
async function relay(request: Request, target: URL): Promise<Response> {
  const headers = new Headers(request.headers);
  void (headers.delete('host'), headers.set(FORWARDED_HEADER, '1'));
  try {
    const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
    const response = await fetch(target, { method: request.method, headers, body, signal: request.signal });
    const back = new Headers(response.headers);
    for (const name of HOP_HEADERS) back.delete(name);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers: back });
  } catch {
    return Response.json({ error: "This worker's office is not answering. Restart it, or ask the owner to check that office." }, { status: 502 });
  }
}
export async function officeAnswers(url: string): Promise<boolean> {
  if (!localOffice(url)) return false;
  try {
    const response = await fetch(url, { method: 'OPTIONS', signal: AbortSignal.timeout(1500) });
    return response.status === 204 && response.headers.get(PROBE_HEADER) === '1';
  } catch {
    return false;
  }
}
export async function syncOfficeMcpConnection(file: string | undefined, hookUrl: string, on: boolean, answers: (url: string) => Promise<boolean> = officeAnswers): Promise<string | undefined> {
  if (!file) return;
  const sync = (probed?: string, alive?: boolean) => protocol.call<{ error?: string; peer?: string }>('mcp.config', { file, hookUrl, on, probed, alive });
  const first = sync();
  if (!first.peer) return first.error;
  return sync(first.peer, await answers(first.peer)).error;
}
