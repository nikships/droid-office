import { TailscaleGateway } from './tailscale-gateway.js';
import type { TailscaleCli } from './tailscale.js';
import { createServer, type IncomingMessage, type RequestListener } from 'node:http';
import type { Duplex } from 'node:stream';
import { acceptsIngress, markProxied } from './lan.js';
import type { TailnetHttpsState } from '../shared/devices.js';
export const TAILNET_HTTPS_FILE = 'tailnet-https.json';
type Options = { dataDir: string; request: RequestListener; upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void; cli?: TailscaleCli; retryMs?: number };
export function tailnetHttpsListener(opts: Pick<Options, 'request' | 'upgrade'> & { origin(): string | undefined; owner(): string | undefined }) {
  const accepts = (req: IncomingMessage) => {
    if (!acceptsIngress(req, 'serve', opts.origin(), opts.owner())) return false;
    markProxied(req);
    delete req.headers['x-forwarded-host'];
    return true;
  };
  const server = createServer((req, res) => {
    if (!accepts(req)) return void res.writeHead(403).end();
    opts.request(req, res);
  });
  server.on('upgrade', (req, socket, head) => {
    if (!accepts(req)) return socket.destroy();
    opts.upgrade(req, socket, head);
  });
  const sockets = new Set<Duplex>();
  void (server.on('connection', (socket) => void (sockets.add(socket), socket.on('close', () => sockets.delete(socket)))), (server.headersTimeout = 10_000));
  return {
    server,
    close() {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}
export class TailnetHttps extends TailscaleGateway<TailnetHttpsState> {
  constructor(opts: Options) {
    super({ ...opts, guest: false, listen: (origin, owner) => tailnetHttpsListener({ ...opts, origin, owner }) });
  }
}
