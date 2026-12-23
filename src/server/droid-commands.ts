import type { FactoryCatalogue } from './factory/sdk/catalogue.js';
import { Engine } from './rust-engine.js';
import { homedir } from 'node:os';
import type { DroidSlashCommand } from '../shared/slash-commands.js';
import { askDroid, DROID_LIST } from './droid-rpc.js';
export const DROID_COMMANDS_TTL_MS = 60_000;
const catalog = new Engine('catalog');
export type DroidCommandLister = (command: string, cwd: string) => Promise<DroidSlashCommand[]>;
export function parseDroidCommands(commands: unknown, skills: unknown): DroidSlashCommand[] {
  return catalog.call('commands', { commands, skills });
}
export const listDroidCommands: DroidCommandLister = async (command, cwd) => {
  const [commands, skills] = await askDroid(command, cwd, [DROID_LIST.commands, DROID_LIST.skills]);
  if (commands === undefined && skills === undefined) throw new Error('droid refused to list its commands');
  return parseDroidCommands(commands, skills);
};
export type DroidCommandCatalogueOptions = { bridge?: FactoryCatalogue; command?: string | (() => string); lister?: DroidCommandLister; now?: () => number };
export type DroidCommandCatalogue = { get(cwd?: string): Promise<DroidSlashCommand[]>; forget(): void };
export function createDroidCommandCatalogue(options: DroidCommandCatalogueOptions = {}): DroidCommandCatalogue {
  const { command = 'droid', lister = options.bridge?.commands.bind(options.bridge) ?? listDroidCommands, now = Date.now } = options;
  const cached = new Map<string, { commands: DroidSlashCommand[]; expiresAt: number }>();
  const pending = new Map<string, Promise<DroidSlashCommand[]>>();
  let generation = 0;
  return {
    get(cwd = homedir()) {
      const hit = cached.get(cwd);
      if (hit && now() < hit.expiresAt) return Promise.resolve(hit.commands);
      const running = pending.get(cwd);
      if (running) return running;
      const started = generation;
      const load = lister(typeof command === 'function' ? command() : command, cwd)
        .then((commands) => {
          if (started === generation) {
            for (const [key, entry] of cached) if (now() >= entry.expiresAt) cached.delete(key);
            cached.set(cwd, { commands, expiresAt: now() + DROID_COMMANDS_TTL_MS });
          }
          return commands;
        })
        .catch(() => [] as DroidSlashCommand[])
        .finally(() => {
          if (pending.get(cwd) === load) pending.delete(cwd);
        });
      return pending.set(cwd, load), load;
    },
    forget() {
      void (cached.clear(), pending.clear(), generation++);
    },
  };
}
