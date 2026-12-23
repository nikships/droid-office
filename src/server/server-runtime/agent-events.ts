import http from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { OFFICE_MCP_PATH, type OfficeMcpServer } from '../office-mcp/index.js';
import { PREVIEW_PATH } from '../whiteboard/preview.js';
import type { WorkerManager } from '../workers.js';
import { native } from '../rust-engine.js';
import { readBody, send } from './http-utils.js';
type Delivery = { worker: string; token: string; event: string; payload: unknown; version: number };
type Ingress = { readonly port: number; close(): void };
type Bindings = { WorkerIngress: new (dir: string, tools: string, hook: (message: string) => string | null) => Ingress };
type Options = { dataDir: string; hostSocket?: string; workersOf(id: string): Pick<WorkerManager, 'hookReply'> | undefined; notifyWorker(workerId: string): void };

export async function startAgentEvents({ dataDir, hostSocket, workersOf, notifyWorker }: Options) {
  let officeMcp: OfficeMcpServer | undefined;
  let listener: Ingress | undefined;
  const deliver = ({ worker, token, event, payload, version }: Delivery) => {
    const reply = workersOf(worker)?.hookReply(worker, token, event, payload, version);
    if (reply !== undefined) notifyWorker(worker);
    return reply ?? null;
  };
  const hookServer = http.createServer(async (req, res) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      return send(res, 400, {});
    }
    if (url.pathname === OFFICE_MCP_PATH || url.pathname.startsWith(PREVIEW_PATH))
      return !officeMcp ? send(res, 503, { error: 'Office MCP is starting' }) : url.pathname === OFFICE_MCP_PATH ? officeMcp.handle(req, res) : officeMcp.previews.serve(req, res, url, listener?.port);
    // An app-owned listener forwards only tool and preview HTTP streams.
    // Standalone offices still receive hook requests on their own HTTP socket.
    if (hostSocket || req.method !== 'POST' || url.pathname !== '/hooks/droid') return send(res, 404, { ok: false });
    let payload: unknown = {};
    try {
      const body = await readBody(req);
      payload = body ? JSON.parse(body) : {};
    } catch {
      return send(res, 400, { ok: false });
    }
    const reply = deliver({
      worker: url.searchParams.get('worker') ?? '',
      token: (req.headers.authorization ?? '').replace(/^Bearer\s+/i, ''),
      event: url.searchParams.get('event') ?? '',
      payload,
      version: Number(url.searchParams.get('v')) || 0,
    });
    if (reply === null) return send(res, 401, {});
    void (res.writeHead(200, { 'content-type': reply ? 'application/json' : 'text/plain' }), res.end(reply));
  });
  const hookPortPath = path.join(dataDir, 'hook-port');
  hookServer.once('close', () => {
    listener?.close();
    officeMcp?.previews.close();
  });
  const listen = (address: number | string) =>
    new Promise<void>((resolve, reject) => {
      const ready = () => {
        hookServer.off('error', reject);
        resolve();
      };
      hookServer.once('error', reject);
      if (typeof address === 'number') hookServer.listen(address, '127.0.0.1', ready);
      else hookServer.listen(address, ready);
    });
  let hookPort: number;
  if (hostSocket) {
    const tools = path.join(path.dirname(hostSocket), 'tools.sock');
    await listen(tools);
    try {
      listener = new (native<Bindings>().WorkerIngress)(dataDir, tools, (input) => deliver(JSON.parse(input)));
      hookPort = listener.port;
    } catch (error) {
      hookServer.close();
      throw error;
    }
  } else {
    let lastHookPort = 0;
    try {
      lastHookPort = Number(readFileSync(hookPortPath, 'utf8')) || 0;
    } catch {}
    await listen(lastHookPort).catch(() => listen(0));
    hookPort = (hookServer.address() as { port: number }).port;
    writeFileSync(hookPortPath, String(hookPort), { mode: 0o600 });
  }
  const stopHooks = () => {
    listener?.close();
    hookServer.close();
  };
  return { hookServer, hookPort, stopHooks, setOfficeMcp: (server: OfficeMcpServer) => (officeMcp = server) };
}
