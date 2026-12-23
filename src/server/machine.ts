import { execFile } from 'node:child_process';
import { Engine } from './rust-engine.js';
import os from 'node:os';
import type { MachineState } from '../shared/protocol.js';
export const MAX_WORKER_LIMIT = 500;
export type Capacity = { full(): string | undefined; room(): number };
export function parseWorkerLimit(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v.trim()) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_WORKER_LIMIT ? n : undefined;
}
const TOTAL_MEM = os.totalmem();
const CPU_CORES = os.cpus().length;
function cpuTimes(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) void ((idle += c.times.idle), (total += c.times.user + c.times.nice + c.times.sys + c.times.irq + c.times.idle));
  return { idle, total };
}
function availableMemory(): Promise<number> {
  if (process.platform !== 'darwin') return Promise.resolve(os.freemem());
  return new Promise((resolve) => {
    execFile('sysctl', ['-n', 'kern.memorystatus_level'], { timeout: 2000 }, (err, out) => {
      const level = Number(String(out).trim());
      resolve(!err && Number.isFinite(level) && level >= 0 && level <= 100 ? (os.totalmem() * level) / 100 : os.freemem());
    });
  });
}
export class Machine implements Capacity {
  private readonly engine: Engine;
  private timer?: NodeJS.Timeout;
  private told = -1;
  constructor(
    dataDir: string,
    ceiling: number | undefined,
    private count: () => number,
    private onState: (state: MachineState) => void,
  ) {
    this.engine = new Engine('workers', { kind: 'capacity', dataDir, ceiling, cores: CPU_CORES, total: TOTAL_MEM, used: os.totalmem() - os.freemem(), maximum: MAX_WORKER_LIMIT });
  }
  start() {
    this.engine.call('cpu', cpuTimes());
    void this.sample(false);
    this.timer = setInterval(() => void this.sample(), this.engine.call<number>('sampleMs'));
    this.timer.unref();
  }
  stop() {
    clearInterval(this.timer);
  }
  get limit(): number | undefined {
    return this.engine.call<number | null>('limit') ?? undefined;
  }
  room(): number {
    return this.engine.call<number | null>('room', this.count()) ?? Infinity;
  }
  full(): string | undefined {
    return this.engine.call<string | null>('full', this.count()) ?? undefined;
  }
  state(): MachineState {
    return this.engine.call<MachineState>('state', this.count());
  }
  setLimit(limit: number | undefined, by: string): string | undefined {
    const error = this.engine.call<string | null>('set', { limit, by, at: Date.now() });
    if (error) return error;
    this.emit();
  }
  workersChanged() {
    if (this.count() !== this.told) this.emit();
  }
  private async sample(cpu = true) {
    if (cpu) this.engine.call('cpu', cpuTimes());
    this.engine.call('memory', { total: os.totalmem(), available: await availableMemory(), record: cpu });
    this.emit();
  }
  private emit() {
    const state = this.state();
    void ((this.told = state.workers), this.onState(state));
  }
}
