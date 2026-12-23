import { homedir } from 'node:os';
import { ThreadCursor } from './thread-reader.js';
import { Engine, execute, executeBytes } from './rust-engine.js';
export type ThreadFilesResult = { files: string[]; dirs: string[]; truncated: boolean };
export type ThreadFilePreview = { path: string; text: string; totalLines: number; truncated: boolean };
export type ThreadWorkspaceImage = { type: string; body: Buffer };
export type ThreadWorkspaceFailure = { status: number; error: string; binary?: boolean };
const policy = new Engine('building');
const task = <T>(action: string, payload: unknown) => execute<T>('building', {}, action, payload);

export function isEnvSecretPath(path: string): boolean {
  return policy.call('ws.secret', { path });
}
export function isPrivateMachinePath(path: string): boolean {
  return policy.call('ws.private', { path });
}

export class WorkspaceTexts {
  private readonly cache = new ThreadCursor();
  async read(cwd: string, paths: readonly string[]): Promise<{ key: string; text: (filePath: string) => string | undefined }> {
    const { key, texts } = await this.cache.read<{ key: string; texts: Record<string, string> }>('ws.texts', { cwd, paths });
    return {
      key,
      text: (filePath) => {
        const name = filePath.trim();
        return Object.hasOwn(texts, name) ? texts[name] : undefined;
      },
    };
  }
}
type Options = { now?: () => number; cacheTtlMs?: number; gitFiles?: (cwd: string) => Promise<string[] | undefined> };
export class ThreadWorkspace {
  private cache = new ThreadCursor();
  private inflight = new Map<string, Promise<ThreadFilesResult>>();
  constructor(private opts: Options = {}) {}
  async listFiles(cwd: string, query = ''): Promise<ThreadFilesResult | ThreadWorkspaceFailure> {
    const root = await task<string | null>('ws.root', { cwd });
    if (!root) return { status: 404, error: 'Workspace folder is unavailable.' };
    const payload = { cwd: root, now: (this.opts.now ?? Date.now)(), ttl: this.opts.cacheTtlMs, query };
    const entry = await this.cache.read<ThreadFilesResult | null>('ws.list', { ...payload, needOverride: !!this.opts.gitFiles });
    if (entry) return entry;
    const key = JSON.stringify([root, query]);
    let pending = this.inflight.get(key);
    if (!pending) {
      pending = (async () => this.cache.read<ThreadFilesResult>('ws.list', { ...payload, override: true, files: await this.opts.gitFiles?.(root) }))().finally(() => this.inflight.delete(key));
      this.inflight.set(key, pending);
    }
    return pending;
  }
  async readPreview(cwd: string, path: string, opts: { allowOutside?: boolean } = {}): Promise<ThreadFilePreview | ThreadWorkspaceFailure> {
    return task('ws.read', { cwd, path, home: homedir(), allowOutside: opts.allowOutside });
  }
  async readImage(cwd: string, path: string, opts: { allowOutside?: boolean } = {}): Promise<ThreadWorkspaceImage | ThreadWorkspaceFailure> {
    const { meta, bytes } = await executeBytes<{ type: string } | ThreadWorkspaceFailure>('thread', 'workspaceImage', { cwd, path, home: homedir(), allowOutside: opts.allowOutside });
    return 'error' in meta ? meta : { type: meta.type, body: bytes };
  }
}
