import { execFileSync } from 'node:child_process';
import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import type { PairedDevice, PairingAddress } from '../shared/devices.js';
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
let cachedMachineName: string | undefined;
export function machineName(): string {
  if (cachedMachineName) return cachedMachineName;
  let name = '';
  if (process.platform === 'darwin') {
    try {
      name = execFileSync('scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: 1000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      // Not there (a minimal macOS image): the host name below.
    }
  }
  return (cachedMachineName = name || os.hostname().replace(/\.local$/i, '') || 'Droid Office'), cachedMachineName;
}
export function pairingAddresses(origin?: string): PairingAddress[] {
  return policy.call('pairingAddresses', { origin });
}
