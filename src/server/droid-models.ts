import type { FactoryCatalogue } from './factory/sdk/catalogue.js';
import { Engine } from './rust-engine.js';
import { homedir } from 'node:os';
import path from 'node:path';
import type { AgentEffort } from '../shared/protocol.js';
import { askDroid, DROID_LIST } from './droid-rpc.js';
import type { LabelEffort } from '../shared/worker-labels.js';
export const DROID_SETTINGS_PATH = path.join(homedir(), '.factory', 'settings.json');
const DROID_CATALOGUE_TTL_MS = 60_000;
export type DroidModelOption = {
  id: string;
  displayName: string;
  custom?: true;
  disabled?: true;
  disabledReason?: string;
  legacy?: true;
  defaultReasoningEffort?: AgentEffort;
  supportedReasoningEfforts?: AgentEffort[];
  labelReasoningEfforts?: LabelEffort[];
  provider?: string;
  tokenMultiplier?: number;
  noImages?: true;
  promo?: string;
};
export type DroidModelCatalogue = { models: DroidModelOption[]; disabledModels?: DroidModelOption[]; defaultModel?: string; defaultReasoningEffort?: AgentEffort };
const catalog = new Engine('catalog');
export function oneLine(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const flat = value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  return flat ? flat.slice(0, max) : undefined;
}
export function readDroidModels(settingsPath: string = DROID_SETTINGS_PATH): DroidModelCatalogue {
  return catalog.call('settings', { path: settingsPath });
}
export function parseDroidModelList(list: unknown[], includeDisabled = false): DroidModelOption[] {
  return catalog.call('models', { list, includeDisabled });
}
export type DroidModelLister = (command: string, cwd: string) => Promise<unknown[]>;
export const listDroidModels: DroidModelLister = async (command, cwd) => {
  const [result] = await askDroid(command, cwd, [DROID_LIST.models]);
  const models = (result as { models?: unknown } | undefined)?.models;
  if (!Array.isArray(models)) throw new Error('droid refused to list its models');
  return models;
};
export type DroidCatalogueOptions = { bridge?: FactoryCatalogue; command?: string | (() => string); cwd?: string; settingsPath?: string; lister?: DroidModelLister; now?: () => number };
export type DroidCatalogue = { get(): Promise<DroidModelCatalogue>; peek(): DroidModelCatalogue | undefined; forget(): void };
export function createDroidModelCatalogue(options: DroidCatalogueOptions = {}): DroidCatalogue {
  const { command = 'droid', cwd = homedir(), settingsPath = DROID_SETTINGS_PATH, lister = listDroidModels, now = Date.now } = options;
  let cached: { catalogue: DroidModelCatalogue; expiresAt: number } | undefined;
  let pending: Promise<DroidModelCatalogue> | undefined;
  const load = async (): Promise<DroidModelCatalogue> => {
    // A same-size rewrite can share the previous mtime. Bound stale settings by the catalogue TTL too.
    const settings = catalog.call<DroidModelCatalogue>('settings', { path: settingsPath, refresh: true });
    let list: unknown[];
    try {
      const droid = typeof command === 'function' ? command() : command;
      if (options.bridge) return await options.bridge.models(droid, cwd, settings);
      list = await lister(droid, cwd);
    } catch {
      return settings;
    }
    return catalog.call('merge', { settings, list });
  };
  return {
    peek: () => cached?.catalogue,
    get() {
      if (cached && now() < cached.expiresAt) return Promise.resolve(cached.catalogue);
      return pending
        ? pending
        : ((pending = load()
            .then((catalogue) => ((cached = { catalogue, expiresAt: now() + DROID_CATALOGUE_TTL_MS }), catalogue))
            .finally(() => void (pending = undefined))),
          pending);
    },
    forget() {
      cached = undefined;
    },
  };
}
