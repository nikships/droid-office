import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import type { WorktreeState } from '../../shared/protocol.js';

/** Where the office keeps its workers' worktrees, relative to the project. */
export const WORKTREES_DIR = path.join('.droid-office', 'worktrees');
/** Their branches are office/<worker>-<id>. */
export const BRANCH_PREFIX = 'office/';
/** A fetch this recent is fresh enough for the next worktree: a burst of hires shares one. */
/** What the office writes into a worker's workspace (see WorkerInfo.repos), besides the worktrees. */
export const WORKSPACE_FILES = new Set(['AGENTS.md']);

/**
 * Where a worker works: its worktree, or for a worker across repositories the workspace folder its
 * worktrees are in. Relative to its floor's dir; undefined for the floor's own checkout.
 */
export function workspaceOf(info: { worktree?: { path: string }; repos?: unknown[] }): string | undefined {
  if (!info.worktree) return undefined;
  return info.repos?.length ? path.dirname(info.worktree.path) : info.worktree.path;
}

/** Why deleting this would lose something ("2 uncommitted changes, 1 unpushed commit"), or '' when it wouldn't. */
export function describeWork(s: WorktreeState): string {
  if (s.error) return `could not check it (${s.error})`;
  const parts: string[] = [];
  if (s.dirty) parts.push(`${s.dirty} uncommitted change${s.dirty === 1 ? '' : 's'}`);
  if (s.unpushed) parts.push(`${s.unpushed} unpushed commit${s.unpushed === 1 ? '' : 's'}`);
  return parts.join(', ');
}

/** The last line git printed, which is the one that says what's wrong. */
export function gitError(err: unknown): string {
  const e = err as { stderr?: string; message?: string };
  return (
    String(e.stderr || e.message || err)
      .trim()
      .split('\n')
      .filter(Boolean)
      .pop() ?? 'git failed'
  );
}

/**
 * Why git refused a checkout or merge, and the files it named: its last line is only "Aborting".
 */
export function gitRefusal(err: unknown): string {
  const lines = String((err as { stderr?: string }).stderr ?? '').split('\n');
  const i = lines.findIndex((l) => /^(error|fatal):/.test(l));
  if (i < 0) return gitError(err);
  const why = lines[i].replace(/^(error|fatal):\s*/, '').replace(/:$/, '');
  const files = lines
    .slice(i + 1)
    .filter((l) => l.startsWith('\t'))
    .map((l) => l.trim());
  if (!files.length) return why;
  return `${why}: ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}`;
}

export function real(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

export function within(root: string, p: string): boolean {
  const rel = path.relative(root, p);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function resolveGitDirs(dir: string): { gitDir: string; commonDir: string } | undefined {
  try {
    const dotGit = path.join(dir, '.git');
    const st = statSync(dotGit);
    if (st.isDirectory()) return { gitDir: dotGit, commonDir: dotGit };
    if (!st.isFile()) return undefined;
    const match = /^gitdir:\s*(.+)$/.exec(readFileSync(dotGit, 'utf8').trim());
    if (!match) return undefined;
    const gitDir = path.resolve(dir, match[1]);
    const commonFile = path.join(gitDir, 'commondir');
    const commonDir = existsSync(commonFile) ? path.resolve(gitDir, readFileSync(commonFile, 'utf8').trim()) : gitDir;
    return { gitDir, commonDir };
  } catch {
    return undefined;
  }
}
