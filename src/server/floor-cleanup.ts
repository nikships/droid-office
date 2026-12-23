import os from 'node:os';
import type { FloorDef } from './building.js';
import { Engine, execute } from './rust-engine.js';

const files = new Engine('building', {});
export function floorIdentity(dir: string) {
  return files.call<string>('identity', { dir });
}
export function writeRegistry(file: string, value: unknown) {
  files.call('write', { file, value });
}

export class FloorCleanup {
  constructor(
    office: string,
    private engine = new Engine('building', { office, tmp: os.tmpdir(), home: os.homedir() }),
  ) {}

  record(dir: string, local = false, identity?: string) {
    this.engine.call('record', { dir, local, identity });
  }
  async probe(dir: string) {
    const removal = this.engine.call<{ id: string; socket: string } | null>('probe', { dir });
    if (!removal) return;
    await execute('building', {}, 'inactive', removal);
    return removal.id;
  }
  finish(dir: string, active: readonly FloorDef[], home: string, stopped?: string | true) {
    this.engine.call('finish', { dir, active, home, stopped });
  }
  async recover(active: readonly FloorDef[] | undefined, home: string, localOff?: string) {
    try {
      const dirs = this.engine.call<string[]>('pending', { registry: !active, localOff });
      for (const dir of dirs) {
        try {
          const stopped = await this.probe(dir);
          // Re-read the live registry after the async probe to protect floors
          // opened while the socket was being checked.
          this.engine.call('finish', { dir, active, home, stopped });
        } catch (err) {
          console.error(`droid-office: couldn't clean ${dir}: ${(err as Error).message}`);
        }
      }
    } catch (err) {
      console.error(`droid-office: couldn't load removed floors: ${(err as Error).message}`);
    }
  }
}
