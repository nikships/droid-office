// Card folders (docs/whiteboard.md, "Card files"): where agents write the files their Whiteboard cards
// follow. Each worker gets `<working folder>/.droid-office/cards/<worker id>/`, which the office makes
// before the worker starts, with `.droid-office/cards/.gitignore` so git never sees what's in it.

import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const OFFICE = '.droid-office';
const CARDS = 'cards';

/** A worker id as one folder name: ids are plain already, but a path must never come from one. */
export function cardFolderName(workerId: string): string {
  const safe = workerId.replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '');
  return safe || 'worker';
}

/** `<cwd>/.droid-office/cards`, the folder that holds every worker's card folder there. */
export function cardsRoot(cwd: string): string {
  return path.join(cwd, OFFICE, CARDS);
}

/** A worker's card folder in its working folder. */
export function cardFolder(cwd: string, workerId: string): string {
  return path.join(cardsRoot(cwd), cardFolderName(workerId));
}

/**
 * Makes the worker's card folder and `.droid-office/cards/.gitignore` (`*`) when they're missing, and
 * returns the folder. Never throws: a worker whose folder can't be made still starts, and its first
 * card file write says why.
 */
export function ensureCardFolder(cwd: string, workerId: string): string {
  const folder = cardFolder(cwd, workerId);
  // A working folder that isn't there yet (a worktree git hasn't made) must stay empty for git.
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

/** Whether a path relative to a working folder is inside a card folder: `.droid-office/cards/<id>/…`. */
export function isCardRelPath(rel: string): boolean {
  const parts = rel.split(/[\\/]/).filter((p) => p && p !== '.');
  return parts.length >= 4 && parts[0] === OFFICE && parts[1] === CARDS && !parts[2].startsWith('.') && parts.slice(2).every((p) => p !== '..');
}

/** The card root a path is in, relative to one of `bases`: `{ base, worker }`, or undefined. */
export function cardRootOf(file: string, bases: readonly string[]): { base: string; worker: string } | undefined {
  const variants = (p: string) => {
    const abs = path.resolve(p);
    let real: string | undefined;
    try {
      real = realpathSync(abs);
    } catch {
      // not there yet: compare as written
    }
    return real && real !== abs ? [abs, real] : [abs];
  };
  const targets = variants(file);
  for (const base of bases) {
    for (const b of variants(base)) {
      for (const t of targets) {
        const rel = path.relative(b, t);
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
        if (isCardRelPath(rel)) return { base, worker: rel.split(path.sep)[2] };
      }
    }
  }
  return undefined;
}

/**
 * Whether `file` is in a card folder directly under one of `bases` (a floor checkout, a worktree, a
 * multi-repo workspace or the Orchestrator's folder), never a `cards` folder elsewhere in a path.
 */
export function isCardFilePath(file: string, bases: readonly string[]): boolean {
  return cardRootOf(file, bases) !== undefined;
}

/**
 * The working folders on a floor whose card folders count: the checkout itself and every folder in
 * its `.droid-office/worktrees/` (single worktrees and multi-repo workspaces), plus `extra`.
 */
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

/** Takes the office-made card tree out of a workspace being cleared, and its `.droid-office/` if that's then empty. */
export function clearCardFolders(cwd: string): void {
  rmSync(cardsRoot(cwd), { recursive: true, force: true });
  try {
    rmdirSync(path.join(cwd, OFFICE));
  } catch {
    // something else is in it, or it's gone: it stays as it is
  }
}
