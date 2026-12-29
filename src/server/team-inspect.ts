import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { WorkerInfo } from '../shared/protocol.js';
export type DiffWorkerRef = { id: string; name: string; worktree?: { path: string; branch: string; base?: string; from?: string }; dismissed?: boolean };
export type DiffOptions = { base?: string; commits?: number; files?: string[]; cursor?: string };
const OUTPUT_MAX = 48_000;
const SHA = /^[0-9a-f]{40,64}$/;
export const inspectGit = (cwd: string, args: string[], limit = OUTPUT_MAX, { env, input }: { env?: NodeJS.ProcessEnv; input?: string } = {}): Promise<{ data: Buffer; text: string; truncated: boolean }> =>
  new Promise((resolve, reject) => {
    const child = spawn('git', args, { cwd, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
    child.stdin.on('error', () => {}).end(input);
    const chunks: Buffer[] = [];
    let bytes = 0;
    let truncated = false;
    const timer = setTimeout(() => child.kill(), 10_000);
    child.stdout.on('data', (data: Buffer) => {
      const left = Math.max(0, limit - bytes);
      void (chunks.push(data.subarray(0, left)), (bytes += Math.min(data.length, left)));
      if (data.length > left) void ((truncated = true), child.kill());
    });
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 && !truncated) reject(new Error('Git could not read this worker’s repository or revision.'));
      else {
        const data = Buffer.concat(chunks);
        resolve({ data, text: data.toString('utf8'), truncated });
      }
    });
  });
const resolveCommit = async (cwd: string, ref: string) => (await inspectGit(cwd, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], 1024)).text.trim();
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex').slice(0, 16);
/** Adds untracked files to a copy of the index, so one `git diff` covers them and the worker's own index stays as it was. */
async function indexUntracked(cwd: string, scratch: string, files: string[]) {
  const [untracked, index, empty] = await Promise.all([
    inspectGit(cwd, ['--literal-pathspecs', 'ls-files', '--others', '--exclude-standard', '-z', '--', ...files], Infinity),
    inspectGit(cwd, ['rev-parse', '--git-path', 'index'], 4096),
    inspectGit(cwd, ['hash-object', '--stdin'], 1024),
  ]);
  // Git lists a nested repository as a folder, which has no contents to diff.
  const names = untracked.text.split('\0').filter((name) => name && !name.endsWith('/'));
  if (!names.length) return undefined;
  const env = { GIT_INDEX_FILE: path.join(scratch, 'index') };
  await copyFile(path.resolve(cwd, index.text.trim()), env.GIT_INDEX_FILE);
  // Unlike `git add -N`, this still works when a listed file disappears first.
  await inspectGit(cwd, ['update-index', '-z', '--index-info'], 1024, { env, input: names.map((name) => `100644 ${empty.text.trim()}\t${name}\0`).join('') });
  return env;
}
export async function workerDiff(dir: string, worker: DiffWorkerRef, { base, commits, files = [], cursor }: DiffOptions = {}) {
  let cwd = worker.worktree ? path.resolve(dir, worker.worktree.path) : dir;
  let tip = 'HEAD';
  if (worker.dismissed) {
    if (!worker.worktree) throw new Error(`${worker.name} was already sent home and had no isolated worktree or branch to diff.`);
    if (!existsSync(cwd)) {
      const branch = worker.worktree.branch;
      tip = branch && !branch.startsWith('-') && !/\s/.test(branch) ? await resolveCommit(dir, `refs/heads/${branch}`).catch(() => '') : '';
      if (!SHA.test(tip)) throw new Error(`${worker.name} was sent home and its worktree and branch (${branch || 'unknown'}) were removed.`);
      cwd = dir;
    }
  }
  const revision = commits === undefined ? (base ?? worker.worktree?.base ?? tip) : `${tip}~${commits}`;
  if (!revision || revision.startsWith('-') || revision.length > 200 || /\s/.test(revision)) throw new Error('Use a branch, tag or commit without spaces or a leading dash.');
  const sha = await resolveCommit(cwd, revision);
  if (!SHA.test(sha)) throw new Error('The base does not resolve to a commit.');
  const [, start, seen] = cursor === undefined ? ['', '0', ''] : (/^(\d{1,9})-([0-9a-f]{16})$/.exec(cursor) ?? []);
  if (start === undefined) throw new Error('cursor takes the nextCursor from an earlier worker_diff.');
  const offset = Number(start);
  const workingTree = commits === undefined && tip === 'HEAD';
  const diffArgs = (...format: string[]) => ['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--no-color', ...format, sha, ...(workingTree ? [] : [tip]), '--', ...files];
  const scratch = await mkdtemp(path.join(tmpdir(), 'droid-office-diff-'));
  try {
    const env = workingTree ? await indexUntracked(cwd, scratch, files) : undefined;
    let end = offset + OUTPUT_MAX;
    const [stat, { data }, branch] = await Promise.all([
      cursor === undefined ? inspectGit(cwd, diffArgs('--stat=300', '--stat-graph-width=20'), 8000, { env }) : undefined,
      inspectGit(cwd, diffArgs(), end + 1, { env }),
      worker.worktree ? undefined : inspectGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'], 1024),
    ]);
    if (cursor !== undefined && digest(data.subarray(0, offset)) !== seen) throw new Error('The part of this diff you already read has changed, or files, base or commits differ from that call. Start again without cursor.');
    const truncated = data.length > end;
    if (truncated) {
      const line = data.lastIndexOf(10, end - 1) + 1;
      if (line > offset) end = line;
      // A longer line is split, but never inside a UTF-8 character.
      else for (let i = 0; i < 3 && (data[end] & 0xc0) === 0x80; i++) end--;
    }
    const notes = [
      ...(branch ? [`${worker.name} has no worktree of its own. This is the shared checkout on ${branch.text.trim()}, so it can include changes by others.`] : []),
      ...(revision === tip ? ['This compares with the latest commit, so committed work is not shown. Use commits or base to see it.'] : []),
      ...(stat?.truncated ? ['The stat is cut off. The diff still covers every file.'] : []),
      ...(data.length ? [] : [files.length ? 'No changes in these files. Paths are relative to the repository root.' : 'No changes.']),
    ];
    return {
      worker: worker.id,
      base: sha,
      ...(commits === undefined ? {} : { commits }),
      stat: stat?.text ?? '',
      diff: data.toString('utf8', offset, end),
      truncated,
      ...(truncated ? { nextCursor: `${end}-${digest(data.subarray(0, end))}` } : {}),
      ...(notes.length ? { note: notes.join(' ') } : {}),
    };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
export async function pushedSha(dir: string, worker: WorkerInfo): Promise<string | undefined> {
  if (!worker.worktree) return undefined;
  try {
    const cwd = path.resolve(dir, worker.worktree.path);
    const [result, head] = await Promise.all([inspectGit(cwd, ['rev-parse', '--verify', '@{upstream}'], 1024), inspectGit(cwd, ['rev-parse', '--verify', 'HEAD'], 1024)]);
    const sha = result.text.trim();
    return SHA.test(sha) && sha === head.text.trim() && sha !== worker.worktree.base ? sha : undefined;
  } catch {
    return undefined;
  }
}
