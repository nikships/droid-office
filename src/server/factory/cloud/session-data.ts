import type { WorkerInfo } from '../../../shared/protocol.js';
import type { CloudFloor, CloudOptions } from './types.js';

/** Newest messages read for what it's doing now, and enough of them to fill its laptop's screen. */
export const TAIL = 20;
/** The most pictures one message carries, as the office's prompts take. */
export const MAX_IMAGES = 10;
export const PROMPT_MAX = 20_000;
export const MODEL_MAX = 256;

export const clip = (s: string, n: number) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

/** Picture ids from a request: the staged ones (see DropStore.stage), at most a prompt's worth. */
export function imageIds(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string' && /^[0-9a-f]{16}$/.test(x)).slice(0, MAX_IMAGES) : [];
}

export function reportModel(opts: CloudOptions, floor: CloudFloor, info: WorkerInfo, value: unknown): void {
  if (typeof value !== 'string' || !value.trim()) return;
  const model = value.trim().slice(0, MODEL_MAX);
  let warn = false;
  const updated = floor.cloud.update(info.id, (i) => {
    i.activeModel = model;
    if (i.model && i.model !== model && i.cloud && !i.cloud.modelMismatchWarned) {
      i.cloud = { ...i.cloud, modelMismatchWarned: true };
      warn = true;
    }
  });
  if (warn && updated) {
    const name = (id: string) => clip(opts.modelName?.(id) || id, 120);
    opts.toast(floor.id, `☁ Factory runs ${updated.name} on ${name(model)}, not ${name(updated.model!)}`, 'warn');
  }
}
