import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import { Engine } from './rust-engine.js';
const policy = new Engine('access', { kind: 'policy' });
export const mintLanToken = (): string => policy.call('mint');
export const isLoopback = (remote: string | undefined): boolean => policy.call('loopback', { remote });
// Keep provenance attached to the actual transport object. Forwarded headers
// cannot set these flags, even on sockets accepted by the desktop listener.
const desktop = new WeakSet<IncomingMessage['socket']>();
export const markDesktop = (socket: IncomingMessage['socket']): void => void desktop.add(socket);
// A gateway peer is a loopback Tailscale backend, never the local owner.
const gateways = new WeakSet<IncomingMessage['socket']>();
export const markGateway = (socket: IncomingMessage['socket']): void => void gateways.add(socket);
export const isGateway = (req: IncomingMessage) => gateways.has(req.socket);
const proxied = new WeakSet<IncomingMessage>();
export const markProxied = (req: IncomingMessage): void => void proxied.add(req);
const guests = new WeakSet<IncomingMessage>();
export const markGuest = (req: IncomingMessage): void => void (proxied.add(req), guests.add(req));
export const isGuestRequest = (req: IncomingMessage): boolean => guests.has(req);
export function hostHeader(req: IncomingMessage): string | undefined {
  const host = req.headers.host;
  return typeof host === 'string' ? host : undefined;
}
export function requestFacts(req: IncomingMessage, cfg?: { trustProxy?: boolean }) {
  return {
    desktop: desktop.has(req.socket),
    proxied: proxied.has(req),
    guest: guests.has(req),
    remote: req.socket?.remoteAddress,
    host: hostHeader(req),
    origin: req.headers.origin,
    authorization: req.headers.authorization,
    site: req.headers['sec-fetch-site'],
    trustProxy: cfg?.trustProxy,
    forwardedHost: req.headers['x-forwarded-host'],
  };
}
export const isLocalRequest = (req: IncomingMessage): boolean => policy.call('local', requestFacts(req));
export const reboundLoopback = (req: IncomingMessage): boolean => policy.call('rebound', requestFacts(req));
export const loopbackHost = (host: string | undefined): boolean => policy.call('localHost', { host });
export const lanTokenOk = (candidate: string | null | undefined, token: string): boolean => policy.call('tokenOk', { candidate, token });
export const lanAllowed = (req: IncomingMessage, url: URL, token: string): boolean => policy.call('allowed', { ...requestFacts(req), candidate: url.searchParams.get('t'), token });
export const ownerPage = (req: IncomingMessage, cfg: { trustProxy?: boolean }): boolean => policy.call('ownerPage', requestFacts(req, cfg));
export const sameOrigin = (req: IncomingMessage, cfg: { trustProxy?: boolean }): boolean => policy.call('sameOrigin', requestFacts(req, cfg));
export const statusRequest = (req: IncomingMessage): boolean => policy.call('statusRequest', requestFacts(req));
export const bearerToken = (req: IncomingMessage): string | undefined => policy.call<string | null>('bearer', { authorization: req.headers.authorization }) ?? undefined;
export const isTailscaleIPv4 = (address: string): boolean => policy.call('tailnet', { address });
function addresses(tailscale: boolean): string[] {
  const interfaces = Object.entries(os.networkInterfaces()).flatMap(([name, list]) => (list ?? []).map(({ address, family, internal }) => ({ name, address, family, internal })));
  return policy.call('addresses', { interfaces, tailscale });
}
export const lanIPv4s = (): string[] => addresses(false);
export const tailscaleIPv4s = (): string[] => addresses(true);

export function acceptsIngress(req: IncomingMessage, transport: 'serve' | 'guest', expected: string | undefined, owner?: string): boolean {
  return policy.call('ingress', {
    transport,
    expected,
    owner,
    remote: isGateway(req) ? '127.0.0.1' : req.socket.remoteAddress,
    host: hostHeader(req),
    origin: req.headers.origin,
    login: req.headers['tailscale-user-login'],
    funnel: 'tailscale-funnel-request' in req.headers,
  });
}
