import { type Author, KB, MB, OWNER, STICKY_COLORS, type StickyColor } from './model.js';

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** Card, mark and message ids: 1-64 letters, digits, `_` or `-`, starting with a letter or digit. */
function isPieceId(v: unknown): v is string {
  return typeof v === 'string' && ID.test(v);
}

export function isAuthor(v: unknown): v is Author {
  if (!isObject(v)) return false;
  if (v.kind === 'owner') return true;
  return v.kind === 'worker' && isPieceId(v.id) && v.id !== OWNER && typeof v.name === 'string' && v.name.length > 0 && v.name.length <= 100 && typeof v.color === 'string' && v.color.length <= 32;
}

export function copyAuthor(a: Author): Author {
  return a.kind === 'owner' ? { kind: 'owner' } : { kind: 'worker', id: a.id, name: a.name, color: a.color };
}

export function isObject(v: unknown): v is Record<string, any> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export class OpFail extends Error {}

export function fail(reason: string): never {
  throw new OpFail(reason);
}

export function text(v: unknown, what: string, max: number, opts: { empty?: boolean } = {}): string {
  if (typeof v !== 'string') fail(`${what} must be a string`);
  if (!opts.empty && v.trim() === '') fail(`${what} can't be empty`);
  if (v.length > max) fail(`${what} is ${v.length} characters; the limit is ${max}`);
  return v;
}

export function pieceId(v: unknown, what: string): string {
  if (!isPieceId(v)) fail(`${what} must be an id of 1-64 letters, digits, "_" or "-"`);
  return v;
}

export function bytes(n: number): string {
  if (n >= MB) return `${Math.round((n / MB) * 10) / 10} MB`;
  if (n >= KB) return `${Math.round((n / KB) * 10) / 10} KB`;
  return `${n} bytes`;
}

export function stickyColor(v: unknown): StickyColor {
  if (typeof v !== 'string' || !Object.hasOwn(STICKY_COLORS, v)) fail(`color must be one of ${Object.keys(STICKY_COLORS).join(', ')}`);
  return v as StickyColor;
}
