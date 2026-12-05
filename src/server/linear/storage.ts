import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { AUTOPILOT_MAX, DEFAULT_AUTOPILOT, LINEAR_PICKUPS, linearKey, type LinearAutopilot, type LinearFloorSetup, type LinearPickup } from '../../shared/linear.js';
import type { LinearLink, SavedConnection, SavedFloor } from './mapping.js';

/** Writes JSON readable only by the office's user, whole: a temp file renamed into place. */
export function writePrivate(file: string, data: unknown) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

export function readJson(file: string): unknown {
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

export const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);

export function restoreConnection(file: string): SavedConnection | undefined {
  const s = readJson(file) as Partial<SavedConnection> | undefined;
  const key = linearKey(s?.key);
  if (!s || !key || typeof s.viewerId !== 'string') return undefined;
  return {
    key,
    viewerId: s.viewerId,
    workspace: str(s.workspace, 'Linear'),
    urlKey: str(s.urlKey),
    name: str(s.name),
    email: str(s.email),
    teams: Array.isArray(s.teams) ? s.teams : [],
    by: str(s.by, '?'),
    at: typeof s.at === 'number' ? s.at : Date.now(),
  };
}

export interface RestoredFloorState {
  setup?: LinearFloorSetup;
  autopilot: LinearAutopilot;
  links: LinearLink[];
  skipped: Record<string, number>;
  off: boolean;
}

export function restoreFloorState(file: string): RestoredFloorState {
  const out: RestoredFloorState = {
    autopilot: { ...DEFAULT_AUTOPILOT },
    links: [],
    skipped: {},
    off: false,
  };
  const s = readJson(file) as SavedFloor | undefined;
  if (!s || typeof s !== 'object') return out;
  out.off = s.off === true;
  const t = s.setup?.team;
  if (t && typeof t.id === 'string' && typeof t.key === 'string') {
    out.setup = {
      team: { id: t.id, key: t.key, name: str(t.name, t.key) },
      ...(s.setup?.project?.id ? { project: { id: s.setup.project.id, name: str(s.setup.project.name) } } : {}),
      by: str(s.setup?.by, '?'),
      at: Number(s.setup?.at) || Date.now(),
    };
  }
  const a = s.autopilot;
  if (a && typeof a === 'object') {
    const pickup = Array.isArray(a.pickup) ? LINEAR_PICKUPS.filter((p) => (a.pickup as LinearPickup[]).includes(p)) : DEFAULT_AUTOPILOT.pickup;
    out.autopilot = {
      on: a.on === true && !!out.setup,
      pickup: pickup.length ? pickup : DEFAULT_AUTOPILOT.pickup,
      max: Math.max(1, Math.min(AUTOPILOT_MAX, Number(a.max) || DEFAULT_AUTOPILOT.max)),
      existing: a.existing === true,
      since: Number(a.since) || 0,
      ...(typeof a.model === 'string' && a.model ? { model: a.model } : {}),
      by: str(a.by),
      at: Number(a.at) || 0,
    };
  }
  if (Array.isArray(s.links)) out.links = s.links.filter((l) => l && typeof l.issueId === 'string' && typeof l.workerId === 'string' && ['started', 'review', 'completed'].includes(l.stage));
  if (s.skipped && typeof s.skipped === 'object') out.skipped = { ...s.skipped };
  return out;
}
