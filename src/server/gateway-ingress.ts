import { mkdtempSync, rmdirSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { native } from './rust-engine.js';
import { markGateway } from './lan.js';

type Binding = { port: number; close(): void };
type Service = 'guest' | 'serve' | 'mcp';
type Bindings = { GatewayIngress: new (file: string, service: Service, ports: number[]) => Binding };
const listeners = new WeakMap<Server, Binding>();
export function gatewayPort(server: Server) {
  return listeners.get(server)?.port ?? (server.address() as AddressInfo).port;
}
export function stopGateway(server: Server) {
  listeners.get(server)?.close();
  listeners.delete(server);
}
function listen(server: Server, address: number | string) {
  return new Promise<void>((resolve, reject) => {
    const ready = () => {
      server.off('error', failed);
      resolve();
    };
    const failed = (err: Error) => {
      server.off('listening', ready);
      reject(err);
    };
    server.once('error', failed);
    if (typeof address === 'string') server.listen(address, ready);
    else server.listen(address, '127.0.0.1', ready);
  });
}
export async function bindGateway(server: Server, service: Service, ports: number[]) {
  if (process.platform === 'win32') {
    for (const port of ports)
      try {
        await listen(server, port);
        return;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE' || !port) throw e;
      }
    throw new Error('No available Tailscale port');
  }
  // Each transport gets an independent private endpoint. An HTTP header
  // cannot turn a connection into a host, guest or Serve socket.
  const dir = mkdtempSync('/tmp/office-gateway-');
  const file = path.join(dir, 'events.sock');
  const cleanup = () => {
    stopGateway(server);
    try {
      rmdirSync(dir);
    } catch {}
  };
  server.on('connection', markGateway);
  server.once('close', cleanup);
  try {
    await listen(server, file);
    const binding = new (native<Bindings>().GatewayIngress)(file, service, ports);
    listeners.set(server, binding);
  } catch (e) {
    if (server.listening) server.close();
    else cleanup();
    throw e;
  }
}
