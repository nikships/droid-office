import { realpathSync } from 'node:fs';
import path from 'node:path';
import type { WorkerInfo } from '../shared/protocol.js';
import { execute } from './rust-engine.js';

export const workerCwd = (dir: string, worker: WorkerInfo) => (worker.worktree ? path.resolve(dir, worker.worktree.path) : dir);
export const canonicalPath = (cwd: string): string => realpathSync(cwd);
export const currentBranch = (cwd: string) => execute<string>('workers', { kind: 'team' }, 'git.branch', { cwd });
export async function workerBranch(dir: string, worker: WorkerInfo): Promise<string> {
  if (!worker.worktree) throw new Error(`${worker.name} has no isolated worktree branch.`);
  return currentBranch(workerCwd(dir, worker));
}

export function handoffStart(dir: string, cwd: string, worker?: WorkerInfo) {
  return execute<{ worker?: string; name: string; branch: string; commit: string }>('workers', { kind: 'team' }, 'git.handoff', { dir, cwd, worker: worker?.id, name: worker?.name, branch: worker?.worktree?.branch });
}

export async function verifyPushed(dir: string, worker: WorkerInfo, branch: string) {
  await execute('workers', { kind: 'team' }, 'git.verify', { cwd: workerCwd(dir, worker), branch });
}

export type ConflictFile = { path: string; stages: { stage: number; mode: string; sha: string }[]; hunks: { header: string; ours: string; theirs: string }[]; truncated: boolean };
export type IntegrationOptions = { target: string; mode: 'merge' | 'cherry-pick'; commits?: string[]; lead?: string; workers?: WorkerInfo[] };
type IntegrationResult = {
  status: 'ok' | 'blocked' | 'failed' | 'partial';
  summary: string;
  remaining?: string[];
  source: string;
  sourceSha: string;
  target: string;
  before: string;
  head: string;
  mode: IntegrationOptions['mode'];
  artifacts?: { mergeCommit?: string; commits: string[]; files: string[] };
  commits?: { sha: string; subject: string }[];
  stat?: string;
  conflicts?: ConflictFile[];
  worktree?: string;
  temporaryWorktree?: boolean;
};
export async function integrateWorker(dir: string, worker: WorkerInfo, options: IntegrationOptions) {
  if (!worker.worktree) throw new Error(`${worker.name} has no isolated worktree branch.`);
  return execute<IntegrationResult>('workers', { kind: 'team' }, 'git.integrate', {
    dir,
    cwd: workerCwd(dir, worker),
    base: worker.worktree.base,
    target: options.target,
    mode: options.mode,
    commits: options.commits,
    lead: options.lead,
    workers: options.workers?.map((w) => ({ id: w.id, name: w.name, status: w.status, cwd: w.worktree ? workerCwd(dir, w) : undefined })),
  });
}
