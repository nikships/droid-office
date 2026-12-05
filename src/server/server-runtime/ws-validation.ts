import { DROID_MODEL_MAX } from '../agents.js';
import { streetBelow } from '../../shared/layout.js';
import { MAX_FLOORS } from '../../shared/floors.js';
import { num } from './validation.js';

export const CLEANUPS = new Set(['keep', 'worktree', 'all']);

/** The longest model id Droid takes, so an overlong one fails validation instead of being clipped. */
export const MODEL_MAX = DROID_MODEL_MAX;
/** The longest worktree setup command a floor can be given in Settings. */
export const SETUP_MAX = 2000;
/** Where someone going to another floor says they arrive (see `floor.go`): on the grounds, or nowhere (the elevator). */
export function arrivalSpot(at: unknown): { x: number; y: number; z: number; rotY: number } | undefined {
  if (!at || typeof at !== 'object') return undefined;
  const a = at as Record<string, unknown>;
  const clamp = (v: unknown, lo: number, hi: number) => Math.min(hi, Math.max(lo, num(v)));
  // Down on the street from a floor high up, the street is a long way down.
  return { x: clamp(a.x, -60, 60), y: clamp(a.y, streetBelow(MAX_FLOORS - 1), 10), z: clamp(a.z, -60, 60), rotY: num(a.rotY) };
}
/** The spot someone coming back in says they were standing in (see Net.connect), if they say. */
export function spotFrom(q: URLSearchParams): ReturnType<typeof arrivalSpot> {
  const n = (k: string) => (q.get(k) ? Number(q.get(k)) : NaN);
  const [x, y, z, rotY] = ['x', 'y', 'z', 'rotY'].map(n);
  return Number.isFinite(x) && Number.isFinite(z) ? arrivalSpot({ x, y, z, rotY }) : undefined;
}
export const issueNumber = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : undefined);
export const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
