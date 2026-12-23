import { execFile } from 'node:child_process';
import { Engine, execute } from '../rust-engine.js';
import { constants, createWriteStream } from 'node:fs';
import { access, mkdir, mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ghRunner, latestGitHubRelease, type GhRunner } from '../github-releases.js';
const DROIDPROXY_REPO = 'nikships/droidproxy';
export const DROIDPROXY_BUNDLE_ID = 'com.droidproxy.app';
export const APP_NAME = 'DroidProxy.app';
const ZIP = 'DroidProxy-arm64.zip';
const policy = new Engine('usage');
function check<T>(op: string, payload: unknown): T {
  try {
    return policy.call<T>(`install.${op}`, payload);
  } catch (e) {
    throw new InstallError((e as Error).message);
  }
}
export type RunResult = { code: number; stdout: string; stderr: string };
export type Runner = (cmd: string, args: string[], opts?: { timeoutMs?: number }) => Promise<RunResult>;
export const runCommand: Runner = (cmd, args, opts = {}) =>
  new Promise((resolve) => {
    execFile(cmd, args, { encoding: 'utf8', timeout: opts.timeoutMs ?? 60_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code as number) : 1) : 0;
      resolve({ code, stdout: stdout ?? '', stderr: stderr ?? (err ? String(err.message) : '') });
    });
  });
export type Release = { version: string; zip: string; sha256: string };
export type AppDirs = { system: string; user: string };
export class InstallError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InstallError';
  }
}
export async function latestRelease(gh: GhRunner = ghRunner): Promise<Release> {
  let json: { tag_name?: unknown; assets?: { name?: unknown; browser_download_url?: unknown }[] };
  try {
    json = await latestGitHubRelease(DROIDPROXY_REPO, gh);
  } catch (err) {
    throw new InstallError(`Couldn't read DroidProxy's newest release with gh (${(err as Error)?.message ?? err})`);
  }
  return check<Release>('release', json);
}
async function download(fetchImpl: typeof fetch, url: string, timeoutMs: number): Promise<Response> {
  let at = url;
  for (let hop = 0; hop < 5; hop++) {
    at = check<string>('trusted', { url: at });
    let res: Response;
    try {
      res = await fetchImpl(at, { redirect: 'manual', headers: { 'user-agent': 'droid-office' }, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      throw new InstallError(`Couldn't download DroidProxy (${(err as Error)?.message ?? err})`);
    }
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      if (!next) throw new InstallError(`GitHub answered ${res.status} with nowhere to go`);
      at = new URL(next, at).href;
      continue;
    }
    if (!res.ok || !res.body) throw new InstallError(`GitHub answered ${res.status} for ${path.basename(new URL(url).pathname)}`);
    return res;
  }
  throw new InstallError('GitHub redirected the download too many times');
}
export function parseSha(text: string): string | undefined {
  return check<string | null>('sha', { sha: text }) ?? undefined;
}
const bundleCache = new WeakMap<Runner, Map<string, { stamp: string; value: { id: string; version: string | null } | undefined }>>();
export async function readBundle(run: Runner, app: string): Promise<{ id: string; version: string | null } | undefined> {
  const plist = path.join(app, 'Contents', 'Info.plist');
  let stamp = '';
  try {
    const info = await stat(plist);
    stamp = `${info.ino}:${info.size}:${info.mtimeMs}`;
  } catch {
    return bundleCache.get(run)?.delete(plist), undefined;
  }
  let perRunner = bundleCache.get(run);
  if (!perRunner) void ((perRunner = new Map()), bundleCache.set(run, perRunner));
  const hit = perRunner.get(plist);
  if (hit?.stamp === stamp) return hit.value;
  const r = await run('plutil', ['-convert', 'json', '-o', '-', plist], { timeoutMs: 10_000 });
  if (r.code !== 0) return undefined;
  try {
    const j = JSON.parse(r.stdout) as Record<string, unknown>;
    if (typeof j.CFBundleIdentifier !== 'string') return undefined;
    const value = { id: j.CFBundleIdentifier, version: typeof j.CFBundleShortVersionString === 'string' ? j.CFBundleShortVersionString : null };
    return perRunner.set(plist, { stamp, value }), value;
  } catch {
    return undefined;
  }
}
async function verifyApp(run: Runner, app: string): Promise<string | undefined> {
  const bundle = await readBundle(run, app);
  try {
    check('verify', { stage: 'bundle', id: bundle?.id });
    check('verify', { stage: 'signature', ...(await run('codesign', ['--verify', '--deep', '--strict', app], { timeoutMs: 120_000 })) });
    check('verify', { stage: 'team', ...(await run('codesign', ['-dv', app], { timeoutMs: 30_000 })) });
    check('verify', { stage: 'notary', ...(await run('spctl', ['-a', '-t', 'exec', '-vv', app], { timeoutMs: 60_000 })) });
  } catch (err) {
    return (err as Error).message;
  }
}
async function writable(dir: string): Promise<boolean> {
  try {
    return await access(dir, constants.W_OK), (await stat(dir)).isDirectory();
  } catch {
    return false;
  }
}
async function targetDir(dirs: AppDirs, current: string | null): Promise<string> {
  const here = current ? path.dirname(current) : undefined;
  return here && (await writable(here)) ? here : (await writable(dirs.system)) ? dirs.system : (await mkdir(dirs.user, { recursive: true }), dirs.user);
}
export type InstallOptions = { fetchImpl?: typeof fetch; gh?: GhRunner; run?: Runner; dirs: AppDirs; current: string | null; release?: Release; tmp?: string; progress?(p: number): void };
export async function installProxy(opts: InstallOptions): Promise<{ path: string; version: string }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const run = opts.run ?? runCommand;
  const release = opts.release ?? (await latestRelease(opts.gh));
  const work = await mkdtemp(path.join(opts.tmp ?? tmpdir(), 'droidproxy-'));
  try {
    const shaText = await (await download(fetchImpl, release.sha256, 30_000)).text();
    const want = parseSha(shaText);
    if (!want) throw new InstallError(`DroidProxy ${release.version}'s published SHA-256 can't be read`);
    const zip = path.join(work, ZIP);
    const res = await download(fetchImpl, release.zip, 10 * 60_000);
    const total = Number(res.headers.get('content-length')) || 0;
    let got = 0;
    let shown = -1;
    const body = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream<Uint8Array>);
    const tally = async function* (src: AsyncIterable<Buffer>) {
      for await (const chunk of src) {
        got += chunk.length;
        const step = total ? Math.floor(Math.min(1, got / total) * 50) : -1;
        if (step !== shown && total) void ((shown = step), opts.progress?.(step / 50));
        yield chunk;
      }
    };
    try {
      await pipeline(body, tally, createWriteStream(zip));
    } catch (err) {
      throw new InstallError(`The DroidProxy download broke off (${(err as Error)?.message ?? err})`);
    }
    if (!(await execute<boolean>('usage', {}, 'install.digest', { path: zip, expected: want }))) throw new InstallError(`The DroidProxy download doesn't match its published SHA-256: the office deleted it`);
    const unpacked = path.join(work, 'app');
    const ditto = await run('ditto', ['-x', '-k', zip, unpacked], { timeoutMs: 120_000 });
    if (ditto.code !== 0) throw new InstallError(`The DroidProxy download wouldn't unpack (ditto: ${ditto.stderr.trim().slice(0, 200) || ditto.code})`);
    const staged = path.join(unpacked, APP_NAME);
    const bad = await verifyApp(run, staged);
    if (bad) throw new InstallError(`${bad}: the office deleted it`);
    const dir = await targetDir(opts.dirs, opts.current);
    const dest = path.join(dir, APP_NAME);
    const next = path.join(dir, `.${APP_NAME}.new-${process.pid}-${Date.now()}`);
    const copy = await run('ditto', [staged, next], { timeoutMs: 120_000 });
    if (copy.code !== 0) {
      await rm(next, { recursive: true, force: true });
      throw new InstallError(`Couldn't copy DroidProxy into ${dir} (ditto: ${copy.stderr.trim().slice(0, 200) || copy.code})`);
    }
    await run('osascript', ['-e', `quit app id "${DROIDPROXY_BUNDLE_ID}"`], { timeoutMs: 20_000 });
    const old = path.join(dir, `.${APP_NAME}.old-${process.pid}-${Date.now()}`);
    let moved = false;
    try {
      try {
        void (await rename(dest, old), (moved = true));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
      await rename(next, dest);
    } catch (err) {
      if (moved) await rename(old, dest).catch(() => {});
      await rm(next, { recursive: true, force: true });
      throw new InstallError(`Couldn't put DroidProxy in ${dir} (${(err as Error)?.message ?? err})`);
    }
    return await rm(old, { recursive: true, force: true }), { path: dest, version: release.version };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
