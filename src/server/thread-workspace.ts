import { homedir } from 'node:os';
import { Engine, execute } from './rust-engine.js';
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

type Anchor = { path: string; real: string; stamp: string };
const ANCHOR_FILES = 64;
const ANCHOR_CACHE_BYTES = 32 * 1024 * 1024;
export class WorkspaceTexts {
  private cache = new Map<string, { stamp: string; text: string | undefined }>();
  private bytes = 0;
  async read(cwd: string, paths: readonly string[]): Promise<{ key: string; text: (filePath: string) => string | undefined }> {
    const entries = await task<Anchor[]>('ws.anchors', { cwd, paths });
    const texts = new Map<string, string>();
    const stamps = entries.map(({ path, stamp }) => `${path}@${stamp}`).sort();
    await Promise.all(
      entries.map(async ({ path, real, stamp }) => {
        const hit = this.cache.get(real);
        const text = hit?.stamp === stamp ? hit.text : ((await task<string | null>('ws.anchor', { cwd, path })) ?? undefined);
        if (hit?.stamp !== stamp) this.remember(real, stamp, text);
        if (text !== undefined) texts.set(path, text);
      }),
    );
    return { key: stamps.join('|'), text: (filePath) => texts.get(filePath.trim()) };
  }
  private remember(abs: string, stamp: string, text: string | undefined): void {
    const old = this.cache.get(abs);
    if (old) void ((this.bytes -= old.text?.length ?? 0), this.cache.delete(abs));
    void (this.cache.set(abs, { stamp, text }), (this.bytes += text?.length ?? 0));
    while (this.bytes > ANCHOR_CACHE_BYTES || this.cache.size > ANCHOR_FILES * 4) {
      const [oldest, value] = this.cache.entries().next().value ?? [];
      if (!oldest || !value) break;
      void (this.cache.delete(oldest), (this.bytes -= value.text?.length ?? 0));
    }
  }
}

type Options = { now?: () => number; cacheTtlMs?: number; gitFiles?: (cwd: string) => Promise<string[] | undefined> };
export class ThreadWorkspace {
  private cache = new Map<string, { at: number; entry: ThreadFilesResult }>();
  private inflight = new Map<string, Promise<ThreadFilesResult>>();
  constructor(private opts: Options = {}) {}
  async listFiles(cwd: string, query = ''): Promise<ThreadFilesResult | ThreadWorkspaceFailure> {
    const root = await task<string | null>('ws.root', { cwd });
    if (!root) return { status: 404, error: 'Workspace folder is unavailable.' };
    const entry = await this.scanCached(root);
    return task('ws.rank', { entry, query });
  }
  async readPreview(cwd: string, path: string, opts: { allowOutside?: boolean } = {}): Promise<ThreadFilePreview | ThreadWorkspaceFailure> {
    return task('ws.read', { cwd, path, home: homedir(), allowOutside: opts.allowOutside });
  }
  async readImage(cwd: string, path: string, opts: { allowOutside?: boolean } = {}): Promise<ThreadWorkspaceImage | ThreadWorkspaceFailure> {
    const result = await task<{ type: string; body: string } | ThreadWorkspaceFailure>('ws.image', { cwd, path, home: homedir(), allowOutside: opts.allowOutside });
    return 'error' in result ? result : { type: result.type, body: Buffer.from(result.body, 'base64') };
  }
  private scanCached(root: string): Promise<ThreadFilesResult> {
    const now = this.opts.now ?? Date.now;
    const hit = this.cache.get(root);
    if (hit && now() - hit.at < (this.opts.cacheTtlMs ?? 5000)) return Promise.resolve(hit.entry);
    let pending = this.inflight.get(root);
    if (!pending) {
      pending = this.scan(root).finally(() => this.inflight.delete(root));
      this.inflight.set(root, pending);
    }
    return pending;
  }
  private async scan(cwd: string): Promise<ThreadFilesResult> {
    const entry = await task<ThreadFilesResult>('ws.scan', { cwd, override: !!this.opts.gitFiles, files: await this.opts.gitFiles?.(cwd) });
    if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(cwd, { at: (this.opts.now ?? Date.now)(), entry });
    return entry;
  }
}
