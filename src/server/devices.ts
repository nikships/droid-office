import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import type { PairedDevice, PairingAddress, PairingState, TailnetHttpsState } from '../shared/devices.js';
import { requestFacts } from './lan.js';
import { Engine } from './rust-engine.js';
const policy = new Engine('access', { kind: 'policy' });
export const SEEN_EVERY_MS = 60_000;
export function cleanDeviceName(name: unknown, fallback = 'Android phone'): string {
  return policy.call('cleanName', { name, fallback });
}
type Pair = { device: PairedDevice; token: string };
type Decision = { ok: boolean; device?: PairedDevice; header?: boolean; unpaired?: boolean; rebound?: boolean };
export class DevicesStore {
  private readonly registry: Engine;
  constructor(
    dataDir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.registry = new Engine('access', { kind: 'devices', dataDir });
  }
  pair(name: unknown, kind?: 'browser'): Pair | undefined {
    return this.registry.call<Pair | null>('pair', { name, kind, now: this.now() }) ?? undefined;
  }
  issue(name: unknown, browser: boolean, office: PairingState['office']) {
    return this.registry.call<{ status: number; name?: string; body: unknown }>('issue', { name, kind: browser ? 'browser' : undefined, office, now: this.now() });
  }
  state(data: { port: number; tls: boolean; disabled: boolean; https: TailnetHttpsState; tailscale: boolean; companion: boolean; office: PairingState['office']; token: string }): PairingState {
    return this.registry.call('state', data);
  }
  verify(token: string | null | undefined): PairedDevice | undefined {
    return this.registry.call<PairedDevice | null>('verify', { token }) ?? undefined;
  }
  access(req: IncomingMessage, url: URL, token: string): Decision {
    return this.registry.call('access', { ...requestFacts(req), token, device: url.searchParams.get('d'), candidate: url.searchParams.get('t') });
  }
  seen(id: string): void {
    this.registry.call('seen', { id, now: this.now() });
  }
  forget(id: string): boolean {
    return this.registry.call('forget', { id });
  }
  list(): PairedDevice[] {
    return this.registry.call('list');
  }
}
export function machineName(): string {
  return policy.call('machineName', { fallback: os.hostname() });
}
export function joinRefusal(api: boolean, unpaired: boolean) {
  return policy.call<{ error: string } | { headers: Record<string, string>; html: string }>('refusal', { api, unpaired });
}
export function pairingAddresses(origin?: string): PairingAddress[] {
  return policy.call('pairingAddresses', { origin });
}
