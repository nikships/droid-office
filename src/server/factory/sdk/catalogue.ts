// Native discovery uses an isolated SDK adapter. Keep no more than two
// subprocesses active across all floors, leaving room for file and DNS I/O.
import { fileURLToPath } from 'node:url';
import { execute } from '../../rust-engine.js';
import type { DroidModelCatalogue } from '../../droid-models.js';
import type { DroidSlashCommand } from '../../../shared/slash-commands.js';
export class FactoryCatalogue {
  private active = 0;
  private waiting: (() => void)[] = [];
  constructor(
    private readonly dataDir: string,
    private readonly entry = fileURLToPath(new URL('./sidecar.js', import.meta.url)),
  ) {}
  private async query<T>(request: unknown): Promise<T> {
    if (this.active >= 2) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.active++;
    try {
      return await execute<T>('catalog', { node: process.execPath, entry: this.entry, dataDir: this.dataDir }, 'discover', request);
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
  models(command: string, cwd: string, settings: DroidModelCatalogue): Promise<DroidModelCatalogue> {
    return this.query({ command, cwd, kind: 'models', settings });
  }
  commands(command: string, cwd: string): Promise<DroidSlashCommand[]> {
    return this.query({ command, cwd, kind: 'commands' });
  }
}
