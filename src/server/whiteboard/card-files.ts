import { Engine } from '../rust-engine.js';
import { existsSync, mkdirSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const OFFICE = '.droid-office';
const CARDS = 'cards';
const files = new Engine('store');
export function cardFolderName(workerId: string): string {
  return files.call('files.folder', workerId);
}
export const cardsRoot = (cwd: string): string => path.join(cwd, OFFICE, CARDS);
export const cardFolder = (cwd: string, workerId: string): string => path.join(cardsRoot(cwd), cardFolderName(workerId));
export function ensureCardFolder(cwd: string, workerId: string): string {
  const folder = cardFolder(cwd, workerId);
  if (!existsSync(cwd)) return folder;
  try {
    mkdirSync(folder, { recursive: true });
    const ignore = path.join(cardsRoot(cwd), '.gitignore');
    if (!existsSync(ignore)) writeFileSync(ignore, '*\n', { flag: 'wx' });
  } catch {
    // a read-only or vanished folder: nothing more to do here
  }
  return folder;
}
export function isCardRelPath(rel: string): boolean {
  return files.call('files.isCard', rel);
}
export function cardRootOf(file: string, bases: readonly string[]): { base: string; worker: string; real: string } | undefined {
  return files.call<{ base: string; worker: string; real: string } | null>('files.root', { file: path.resolve(file), bases: bases.map((b) => path.resolve(b)) }) ?? undefined;
}
export const isCardFilePath = (file: string, bases: readonly string[]): boolean => cardRootOf(file, bases) !== undefined;
export type OfficePlace = { in: 'work' } | { in: 'state'; sub: string | undefined; rest: string[] } | { in: 'unknown' };
export function officePlace(parts: readonly string[]): OfficePlace {
  const place = files.call<OfficePlace>('files.place', parts);
  return place.in === 'state' ? { ...place, sub: place.sub ?? undefined } : place;
}
export function cardFolderAt(place: OfficePlace): string | undefined {
  if (place.in !== 'state' || place.sub !== CARDS || place.rest.length < 2) return undefined;
  const id = place.rest[0];
  return id && !id.startsWith('.') && place.rest.every((p) => p !== '..') ? id : undefined;
}
export function floorCardBases(floorDir: string, extra: readonly string[] = []): string[] {
  const out = [floorDir];
  const trees = path.join(floorDir, OFFICE, 'worktrees');
  try {
    for (const entry of readdirSync(trees, { withFileTypes: true })) if (entry.isDirectory()) out.push(path.join(trees, entry.name));
  } catch {
    // no worktrees yet
  }
  for (const e of extra) if (!out.includes(e)) out.push(e);
  return out;
}
export function clearCardFolders(cwd: string): void {
  rmSync(cardsRoot(cwd), { recursive: true, force: true });
  try {
    rmdirSync(path.join(cwd, OFFICE));
  } catch {
    // something else is in it, or it's gone: it stays as it is
  }
}
