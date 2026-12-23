import { Engine } from '../rust-engine.js';
import path from 'node:path';
import type { WorktreeState } from '../../shared/protocol.js';
export const WORKTREES_DIR = path.join('.droid-office', 'worktrees');
export const BRANCH_PREFIX = 'office/';
export const WORKSPACE_FILES = new Set(['AGENTS.md']);
export const workspaceOf = (info: { worktree?: { path: string }; repos?: unknown[] }): string | undefined => (!info.worktree ? undefined : info.repos?.length ? path.dirname(info.worktree.path) : info.worktree.path);
const checkout = new Engine('checkout');
export function describeWork(s: WorktreeState): string {
  return checkout.call('describe', s);
}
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
