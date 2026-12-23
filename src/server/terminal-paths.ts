import { homedir, hostname } from 'node:os';
import { terminalPathRef, type WorkspacePathRef } from '../shared/path-links.js';
import { Engine, execute } from './rust-engine.js';

export type TerminalPathContext = { cwd: string; root: string; pid?: number };
export type ResolvedTerminalPath = WorkspacePathRef & { path: string };
type Index = Record<string, string | null>;
type Results = (ResolvedTerminalPath | null)[];
const task = <T>(action: string, payload: unknown) => execute<T>('building', {}, action, payload);

const liveCwdCache = new Map<number, { at: number; pending: Promise<string | undefined> }>();
export async function liveTerminalCwd(pid: number | undefined): Promise<string | undefined> {
  if (!pid || !Number.isSafeInteger(pid) || pid < 1) return undefined;
  const now = Date.now();
  const hit = liveCwdCache.get(pid);
  if (hit && now - hit.at < 2000) return hit.pending;
  const pending = task<string | null>('term.live', { pid }).then((value) => value ?? undefined);
  if (liveCwdCache.size >= 128) liveCwdCache.delete(liveCwdCache.keys().next().value!);
  liveCwdCache.set(pid, { at: now, pending });
  return pending;
}

export class TerminalPaths {
  private readonly tracked = new Map<string, { at: number; index: Promise<Index> }>();
  constructor(
    private readonly gitFiles?: (cwd: string) => Promise<string[]>,
    private readonly liveCwd = liveTerminalCwd,
    private readonly home = homedir(),
  ) {}
  private files(cwd: string): Promise<Index> {
    const hit = this.tracked.get(cwd);
    if (hit && Date.now() - hit.at < 5000) return hit.index;
    const index = (async () => task<Index>('term.index', { cwd, files: await this.gitFiles?.(cwd).catch(() => []) }))();
    if (this.tracked.size >= 64) this.tracked.delete(this.tracked.keys().next().value!);
    this.tracked.set(cwd, { at: Date.now(), index });
    return index;
  }
  async resolve(context: TerminalPathContext, candidates: string[], { allowOutside = false, cwdHint }: { allowOutside?: boolean; cwdHint?: unknown } = {}): Promise<Results> {
    const refs = candidates.map(terminalPathRef);
    const request = { ...context, refs, live: await this.liveCwd(context.pid), home: this.home, hostname: hostname(), allowOutside, cwdHint };
    const result = await task<Results | { roots: string[] }>('term.resolve', request);
    if (Array.isArray(result)) return result;
    const indices = await Promise.all(
      result.roots.map(async (root) => {
        const index = await this.files(root);
        return Object.fromEntries(refs.flatMap((ref) => (ref && Object.hasOwn(index, ref.path) ? [[ref.path, index[ref.path]]] : [])));
      }),
    );
    const checked = await task<Results | { roots: string[] }>('term.resolve', { ...request, indices, roots: result.roots });
    return Array.isArray(checked) ? checked : candidates.map(() => null);
  }
}

export const REVEAL_ONLY_EXTENSIONS: ReadonlySet<string> = new Set(new Engine('building').call<string[]>('term.extensions'));
export async function revealOnly(file: string): Promise<boolean> {
  return task('term.reveal', { file });
}
export async function openTerminalFile(file: string, run?: (args: string[]) => Promise<unknown>): Promise<{ revealed: boolean }> {
  if (!run) return task('term.open', { file });
  const revealed = await revealOnly(file);
  await run(revealed ? ['-R', '--', file] : ['--', file]);
  return { revealed };
}
