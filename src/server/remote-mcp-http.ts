import { Engine } from './rust-engine.js';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { isLoopback } from './lan.js';
import { handleOfficeImages, parseImageRoute } from './office-images.js';
import { createOfficeMcp, OFFICE_MCP_PATH, OFFICE_MCP_WORKER_HEADER, type OfficeMcpDeps } from './office-mcp/index.js';
import type { RemoteOffice } from './remote-office.js';
import type { GrokBotInput } from './remote-workers.js';
import type { GrokWebhookResult } from './grok-webhook.js';
import { TailscaleCli, withServeLock } from './tailscale.js';
import type { RemoteMcpBot, RemoteMcpConnection, RemoteMcpState } from '../shared/remote-mcp.js';
export const REMOTE_MCP_FILE = 'remote-mcp.json';
export function remoteMcpListener(deps: OfficeMcpDeps & { remote: RemoteOffice; remoteTransport: NonNullable<OfficeMcpDeps['remoteTransport']> }) {
  const images = deps.images ?? deps.remote.images;
  const mcp = createOfficeMcp({ ...deps, images });
  const server = createServer(async (req, res) => {
    if (!isLoopback(req.socket.remoteAddress)) {
      res.writeHead(404).end();
      return;
    }
    const pathname = req.url?.split('?')[0] ?? '/';
    const imageRoute = parseImageRoute(pathname);
    if (imageRoute) {
      try {
        await handleOfficeImages(req, res, {
          route: imageRoute,
          images,
          authorize: (request) => {
            const auth = mcp.authorizeRemote(request);
            return auth instanceof Response ? auth : { workerId: auth.caller.worker.id, remoteOrigin: auth.remoteOrigin };
          },
        });
      } catch (err) {
        console.error('Office images route:', err);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }
      return;
    }
    if (pathname !== OFFICE_MCP_PATH) {
      res.writeHead(404).end();
      return;
    }
    let bytes = 0;
    req.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 2 * 1024 * 1024) req.destroy();
    });
    try {
      await mcp.handle(req, res);
    } catch {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });
  return (server.requestTimeout = 60_000), (server.headersTimeout = 10_000), server;
}
type Plan = { error: string } | { port: number; existing: boolean; target: string; funnel: boolean };
type Transport = { hostname?: string; httpsPort?: number; owner?: string | null };
export type RemoteMcpOptions = { dataDir: string; office: RemoteOffice; mcp: Omit<OfficeMcpDeps, 'remote' | 'remoteTransport'>; cli?: TailscaleCli; backendPort?: number; retryMs?: number; log?(line: string): void };
export class RemoteMcp {
  private readonly engine: Engine;
  private server?: Server;
  private work: Promise<unknown> = Promise.resolve();
  private retry?: NodeJS.Timeout;
  private readonly cli: TailscaleCli;
  constructor(private readonly opts: RemoteMcpOptions) {
    this.cli = opts.cli ?? new TailscaleCli();
    this.engine = new Engine('mcp', { kind: 'remote', file: path.join(opts.dataDir, REMOTE_MCP_FILE), backendPort: opts.backendPort, retryMs: opts.retryMs });
    this.opts.office.setImageOrigin(() => this.origin());
  }
  origin(): string | undefined {
    return this.engine.call<string | null>('origin') ?? undefined;
  }
  start(): Promise<RemoteMcpState> {
    return this.engine.call<boolean>('enabled') ? this.queue(() => this.enable()) : Promise.resolve(this.state());
  }
  set(on: boolean): Promise<RemoteMcpState> {
    this.engine.call('toggle', on);
    return this.queue(() => (on ? this.enable() : this.disable()));
  }
  refresh(): Promise<RemoteMcpState> {
    const next = this.engine.call<'start' | 'background' | 'skip'>('refresh', Date.now());
    if (next === 'start') return this.start();
    if (next === 'background') void this.start();
    return Promise.resolve(this.state());
  }
  add(name: string, grokBot?: GrokBotInput): RemoteMcpState {
    return this.opts.office.add(name, grokBot), this.state();
  }
  setGrokBot(id: string, grokBot: GrokBotInput | null): RemoteMcpState {
    return this.opts.office.setGrokBot(id, grokBot), this.state();
  }
  async testWebhook(id: string): Promise<{ state: RemoteMcpState; result: GrokWebhookResult }> {
    const result = await this.opts.office.testWebhook(id);
    return { state: this.state(), result };
  }
  rotate(id: string): RemoteMcpState {
    return this.opts.office.store.rotate(id), this.state();
  }
  revoke(id: string): RemoteMcpState {
    return this.opts.office.revoke(id), this.state();
  }
  addKey(id: string, name: string): RemoteMcpState {
    return this.opts.office.store.addKey(id, name), this.state();
  }
  revokeKey(id: string, key: string): RemoteMcpState {
    return this.opts.office.store.revokeKey(id, key), this.state();
  }
  private transport(): Transport {
    return this.engine.call('transport');
  }
  dnsName(): string | undefined {
    return this.transport().hostname;
  }
  state(): RemoteMcpState {
    const state = this.engine.call<Omit<RemoteMcpState, 'bots'>>('state');
    const { url } = state;
    const bots = this.opts.office.store.list().map((r): RemoteMcpBot => {
      const worker = this.opts.office.store.identity(r.id);
      const connection = (key?: string): RemoteMcpConnection | undefined => {
        const token = url && this.opts.office.store.token(r.id, key);
        return url && token ? { url, headers: { Authorization: `Bearer ${token}`, [OFFICE_MCP_WORKER_HEADER]: r.id } } : undefined;
      };
      const main = connection();
      return {
        id: r.id,
        name: r.name,
        createdAt: r.createdAt,
        unread: r.unread,
        ...(r.lastUsedAt ? { lastUsedAt: r.lastUsedAt } : {}),
        ...(worker ? { status: worker.status, activity: worker.activity } : {}),
        ...(main ? { connection: main } : {}),
        ...(r.grokBot ? { grokBot: r.grokBot } : {}),
        keys: r.keys.map((k) => {
          const c = connection(k.id);
          return { ...k, ...(c ? { connection: c } : {}) };
        }),
      };
    });
    return { ...state, bots };
  }
  stop() {
    this.engine.call('stop');
    clearTimeout(this.retry);
    this.closeListener();
  }
  private queue(task: () => Promise<void>): Promise<RemoteMcpState> {
    const run = this.work.then(() => withServeLock(task));
    return (
      (this.work = run.catch(() => undefined)),
      run.then(
        () => this.state(),
        (err: Error) => (this.unavailable(err.message), this.state()),
      )
    );
  }
  private async enable() {
    clearTimeout(this.retry);
    const ports = this.engine.call<number[] | null>('begin', Date.now());
    if (!ports) return;
    const backend = await this.listen(ports);
    if (!this.engine.call<boolean>('enabled')) return this.closeListener();
    const self = await this.cli.self();
    const hostname = self?.dnsName;
    const routes = hostname ? await this.cli.routes(hostname) : undefined;
    const plan = this.engine.call<Plan | null>('plan', { backend, hostname, routes });
    if (!plan) return;
    if ('error' in plan) return this.unavailable(plan.error);
    if (!plan.existing) {
      const done = await this.cli.serve(plan.port, plan.target);
      if (!done.ok) return this.unavailable(done.message, done.fixUrl);
    }
    const url = this.engine.call<string | null>('ready', { hostname, owner: self?.login, backend, port: plan.port, funnel: plan.funnel });
    if (url && !plan.existing) this.log(`  🔌  External workers’ MCP is on your tailnet: ${url}`);
  }
  private async disable() {
    clearTimeout(this.retry);
    const backend = this.server?.listening ? (this.server.address() as AddressInfo).port : undefined;
    const livePort = this.engine.call<number | null>('disable');
    this.closeListener();
    const self = await this.cli.self();
    if (!self?.dnsName) return;
    const routes = await this.cli.routes(self.dnsName);
    const ports = this.engine.call<number[]>('remove', { backend, livePort, routes });
    for (const port of ports) await this.cli.unserve(port);
  }
  private unavailable(reason: string, fixUrl?: string) {
    clearTimeout(this.retry);
    const wait = this.engine.call<number | null>('unavailable', { reason, fixUrl });
    if (wait !== null) this.retry = setTimeout(() => void this.start(), wait).unref();
  }
  private async listen(ports: number[]): Promise<number> {
    if (this.server?.listening) return (this.server.address() as AddressInfo).port;
    const server = remoteMcpListener({
      ...this.opts.mcp,
      remote: this.opts.office,
      images: this.opts.mcp.images ?? this.opts.office.images,
      remoteTransport: { hostname: () => this.dnsName(), httpsPort: () => this.transport().httpsPort, owner: () => this.transport().owner ?? undefined },
    });
    for (const p of ports)
      try {
        void (await new Promise<void>((resolve, reject) => void (server.once('error', reject), server.listen(p, '127.0.0.1', () => void (server.off('error', reject), resolve())))), (this.server = server));
        return (server.address() as AddressInfo).port;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE' || p === 0) throw err;
      }
    throw new Error('No free port for the external workers’ MCP');
  }
  private closeListener() {
    void (this.server?.closeAllConnections(), this.server?.close(), (this.server = undefined));
  }
  private log(line: string) {
    (this.opts.log ?? console.log)(line);
  }
}
