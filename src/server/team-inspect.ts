import path from 'node:path';
import type { WorkerInfo } from '../shared/protocol.js';
import { execute } from './rust-engine.js';
export type DiffWorkerRef = { id: string; name: string; worktree?: { path: string; branch: string; base?: string; from?: string }; dismissed?: boolean };
type WorkerDiff = { worker: string; base: string; commits?: number; stat: string; diff: string; truncated: boolean };
export const inspectGit = (cwd: string, args: string[], limit = 48_000) => execute<{ text: string; truncated: boolean }>('workers', { kind: 'team' }, 'git.inspect', { cwd, args, limit });

export function workerDiff(dir: string, worker: DiffWorkerRef, base?: string, commits?: number) {
  const cwd = worker.worktree ? path.resolve(dir, worker.worktree.path) : dir;
  const { id, name, worktree, dismissed } = worker;
  return execute<WorkerDiff>('workers', { kind: 'team' }, 'git.diff', { dir, cwd, worker: { id, name, worktree, dismissed }, base, commits });
}

export async function pushedSha(dir: string, worker: WorkerInfo): Promise<string | undefined> {
  if (!worker.worktree) return undefined;
  return (await execute<string | null>('workers', { kind: 'team' }, 'git.pushed', { cwd: path.resolve(dir, worker.worktree.path), base: worker.worktree.base })) ?? undefined;
}
