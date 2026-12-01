import type { WorkerInfo } from '../../shared/protocol.js';

type ComputerWorker = Pick<WorkerInfo, 'name' | 'cloud' | 'ssh'>;

/** Serializes asynchronous Factory-session and SSH hires for each existing computer. */
export class ComputerHires {
  private readonly holds = new Set<string>();

  constructor(private readonly workers: () => Iterable<ComputerWorker>) {}

  private inUse(computerId: string): ComputerWorker | undefined {
    for (const worker of this.workers()) {
      if (worker.ssh?.computerId === computerId || worker.cloud?.computerId === computerId) return worker;
    }
    return undefined;
  }

  /** Claims a computer before the first await, so either worker mode excludes the other. */
  claim(computerId: string): string | undefined {
    const existing = this.inUse(computerId);
    if (existing) return `${existing.name} already uses ${existing.ssh?.computerName ?? existing.cloud?.computerName ?? computerId}: one worker per computer`;
    if (this.holds.has(computerId)) return 'That computer already has a worker being prepared';
    this.holds.add(computerId);
    return undefined;
  }

  /** Rechecks live workers after asynchronous preparation without mistaking its own hold for a peer. */
  conflict(computerId: string): string | undefined {
    const existing = this.inUse(computerId);
    return existing ? `${existing.name} already uses ${existing.ssh?.computerName ?? existing.cloud?.computerName ?? computerId}: one worker per computer` : undefined;
  }

  release(computerId: string): void {
    if (!computerId) return;
    this.holds.delete(computerId);
  }
}
