import { execFile } from 'node:child_process';
import { Engine } from './rust-engine.js';
const policy = new Engine('access', { kind: 'policy' });
export type TailscaleSelf = { dnsName?: string; ips: string[]; login?: string };
const TAILSCALE_BINARIES = ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale'];
let binaries: readonly string[] = TAILSCALE_BINARIES;
export const useTailscaleBinary = (bin: string | undefined): void => void (binaries = bin ? [bin] : TAILSCALE_BINARIES);
export function parseTailscaleStatus(status: unknown): TailscaleSelf | undefined {
  return policy.call<TailscaleSelf | null>('tailscaleStatus', { status }) ?? undefined;
}
export type ServeRoute = { port: number; proxy?: string; funnel: boolean };
function parseServeStatus(status: unknown, dnsName: string): ServeRoute[] {
  return policy.call('serveStatus', { status, dnsName });
}
let serveWork: Promise<unknown> = Promise.resolve();
export function withServeLock<T>(task: () => Promise<T>): Promise<T> {
  const run = serveWork.then(task);
  return (serveWork = run.catch(() => undefined)), run;
}
type Plan = { port: number; existing: boolean };
export const planServe = (routes: readonly ServeRoute[], target: string, preferred?: number, previousTarget?: string): Plan | undefined => policy.call<Plan | null>('plan', { routes, target, preferred, previousTarget }) ?? undefined;
export const FUNNEL_PORTS = [443, 8443, 10000];
export const planFunnel = (routes: readonly ServeRoute[], target: string, preferred?: number, previousTarget?: string): Plan | undefined =>
  policy.call<Plan | null>('plan', { routes, target, preferred, previousTarget, funnel: true }) ?? undefined;
export type CliRun = (bin: string, args: string[], timeoutMs: number) => Promise<{ ok: boolean; stdout: string; stderr: string }>;
const runCli: CliRun = (bin, args, timeoutMs) =>
  new Promise((resolve) => void execFile(bin, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => resolve({ ok: !err, stdout: String(stdout), stderr: String(stderr) })));
export function serveFailure(output: string): { message: string; fixUrl?: string } {
  return policy.call('serveFailure', { output });
}
export class TailscaleCli {
  private bin?: string;
  constructor(
    private readonly bins?: readonly string[],
    private readonly run: CliRun = runCli,
  ) {}
  async self(): Promise<TailscaleSelf | undefined> {
    const bins = this.bins ?? binaries;
    if (this.bin && !bins.includes(this.bin)) this.bin = undefined;
    for (const bin of this.bin ? [this.bin, ...bins.filter((b) => b !== this.bin)] : bins) {
      const r = await this.run(bin, ['status', '--json'], 3000);
      if (!r.ok) continue;
      try {
        const self = parseTailscaleStatus(JSON.parse(r.stdout));
        if (self) return (this.bin = bin), self;
      } catch {
        // not this one
      }
    }
    return undefined;
  }
  async routes(dnsName: string): Promise<ServeRoute[] | undefined> {
    if (!this.bin) return undefined;
    const r = await this.run(this.bin, ['serve', 'status', '--json'], 5000);
    if (!r.ok) return undefined;
    try {
      return parseServeStatus(JSON.parse(r.stdout.trim() || '{}'), dnsName);
    } catch {
      return undefined;
    }
  }
  async serve(port: number, target: string): Promise<{ ok: true } | { ok: false; message: string; fixUrl?: string }> {
    if (!this.bin) return { ok: false, message: 'Tailscale isn’t running on this computer.' };
    const r = await this.run(this.bin, ['serve', '--bg', '--yes', `--https=${port}`, target], 20_000);
    return r.ok ? { ok: true } : { ok: false, ...serveFailure(`${r.stdout}\n${r.stderr}`) };
  }
  async unserve(port: number): Promise<boolean> {
    return !this.bin ? false : (await this.run(this.bin, ['serve', '--yes', `--https=${port}`, 'off'], 10_000)).ok;
  }
  async funnel(port: number, target: string): Promise<{ ok: true } | { ok: false; message: string; fixUrl?: string }> {
    if (!this.bin) return { ok: false, message: 'Tailscale isn’t running on this computer.' };
    const r = await this.run(this.bin, ['funnel', '--bg', '--yes', `--https=${port}`, target], 20_000);
    return r.ok ? { ok: true } : { ok: false, ...serveFailure(`${r.stdout}\n${r.stderr}`) };
  }
  async unfunnel(port: number): Promise<boolean> {
    return !this.bin ? false : (await this.run(this.bin, ['funnel', '--yes', `--https=${port}`, 'off'], 10_000)).ok;
  }
}
const statusFrom = (bin: string, timeoutMs: number): Promise<TailscaleSelf | undefined> =>
  new Promise((resolve) => {
    execFile(bin, ['status', '--json'], { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
      if (err) return resolve(undefined);
      try {
        resolve(parseTailscaleStatus(JSON.parse(stdout)));
      } catch {
        resolve(undefined);
      }
    });
  });
export async function tailscaleSelf(bins: readonly string[] = binaries, timeoutMs = 2000): Promise<TailscaleSelf | undefined> {
  for (const bin of bins) {
    const self = await statusFrom(bin, timeoutMs);
    if (self) return self;
  }
  return undefined;
}
export class TailscaleWatch {
  private last?: { at: number; self: TailscaleSelf | undefined };
  private pending?: Promise<TailscaleSelf | undefined>;
  constructor(
    private readonly ask: () => Promise<TailscaleSelf | undefined> = () => tailscaleSelf(),
    private readonly ttlMs = 30_000,
    private readonly now: () => number = Date.now,
  ) {}
  get(): Promise<TailscaleSelf | undefined> {
    if (this.last && this.now() - this.last.at < this.ttlMs) return Promise.resolve(this.last.self);
    return (
      (this.pending ??= this.ask()
        .catch(() => undefined)
        .then((self) => ((this.last = { at: this.now(), self }), (this.pending = undefined), self))),
      this.pending
    );
  }
  peek(): TailscaleSelf | undefined {
    if (!this.last || this.now() - this.last.at >= this.ttlMs) void this.get();
    return this.last?.self;
  }
}
