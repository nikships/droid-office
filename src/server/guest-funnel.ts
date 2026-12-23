import { TailscaleGateway } from './tailscale-gateway.js';
import type { TailscaleCli } from './tailscale.js';
import { createServer, type IncomingMessage, type RequestListener } from 'node:http';
import type { Duplex } from 'node:stream';
import { acceptsIngress, markGuest } from './lan.js';
import type { GuestTransportState } from '../shared/guest-links.js';
export const GUEST_FUNNEL_FILE = 'guest-funnel.json';
export type GuestFunnelOptions = { dataDir: string; request: RequestListener; upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void; cli?: TailscaleCli; retryMs?: number; onState?: () => void; locked?: string };
export function guestBackendListener(opts: Pick<GuestFunnelOptions, 'request' | 'upgrade'> & { origin(): string | undefined }) {
  const accepts = (req: IncomingMessage) => {
    if (!acceptsIngress(req, 'guest', opts.origin())) return false;
    markGuest(req);
    delete req.headers['x-forwarded-host'];
    return true;
  };
  const server = createServer((req, res) => {
    if (!accepts(req)) return void res.writeHead(403, { 'cache-control': 'no-store' }).end();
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
export class GuestFunnel extends TailscaleGateway<GuestTransportState> {
  constructor(opts: GuestFunnelOptions) {
    super({ ...opts, guest: true, listen: (origin) => guestBackendListener({ ...opts, origin }) });
  }
}
