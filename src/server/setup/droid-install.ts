import { Engine, execute, native } from '../rust-engine.js';
export type RunResult = { code: number; stdout: string; stderr: string };
export type Runner = (cmd: string, args: string[], opts?: { timeout?: number; env?: Record<string, string> }) => Promise<RunResult>;
export type InstallOptions = { version: string; home: string; platform: string; arch: string; fetchImpl: typeof fetch; run: Runner; cpuinfo?: () => Promise<string>; onProgress?(fraction: number): void; signal?: AbortSignal };
const setup = new Engine('setup');
export const FACTORY_TEAM = setup.call<string>('install.team');
export const runCommand: Runner = (cmd, args, opts = {}) => execute('setup', {}, 'cli.run', { cmd, args, ...opts });
export const canInstall = (platform: string, arch: string): boolean => setup.call('cli.supported', { platform, arch });
type Target = { os: string; arch: string };
export async function droidTarget(o: { platform: string; arch: string; run: Runner; cpuinfo?: () => Promise<string> }): Promise<Target> {
  const { platform, arch } = o;
  let info: string | undefined;
  if (arch === 'x64' && platform === 'darwin') info = (await o.run('sysctl', ['-a'], { timeout: 10000 })).stdout;
  if (arch === 'x64' && platform === 'linux' && o.cpuinfo) info = await o.cpuinfo().catch(() => '');
  return execute('setup', {}, 'cli.target', { platform, arch, info });
}
export const droidUrl = (version: string, target: Target): string => setup.call('install.url', { version, target });
export const cleanVersion = (text: string): string | null => setup.call('cli.version', text);
export async function droidVersion(file: string, run: Runner, env?: Record<string, string>): Promise<string | null> {
  const r = await run(file, ['--version'], { timeout: 20000, env });
  return r.code === 0 ? cleanVersion(r.stdout) : null;
}
type Bindings = { SetupDownload: new (payload: string, notify: (data: string) => void) => { cancel(): void } };
function download<T>(params: object, signal?: AbortSignal, onProgress?: (f: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const abort = () => job.cancel();
    const job = new (native<Bindings>().SetupDownload)(JSON.stringify(params), (data) => {
      const reply = JSON.parse(data) as { progress?: number; result: T; error?: string };
      if (reply.progress !== undefined) {
        onProgress?.(reply.progress);
        return;
      }
      signal?.removeEventListener('abort', abort);
      if (reply.error) reject(new Error(signal?.aborted ? 'The Droid install was stopped.' : reply.error));
      else resolve(reply.result);
    });
    signal?.addEventListener('abort', abort, { once: true });
  });
}
export async function latestDroid(fetchImpl: typeof fetch, signal?: AbortSignal): Promise<string | null> {
  try {
    if (fetchImpl === fetch) return await download({ latest: true }, signal);
    const res = await httpsGet(setup.call('install.latest'), fetchImpl, signal ?? AbortSignal.timeout(15000));
    return res.ok ? cleanVersion(await res.text()) : null;
  } catch {
    return null;
  }
}
// Injected transports share the native redirect, checksum, signature and publication logic.
export async function httpsGet(url: string, fetchImpl: typeof fetch, signal?: AbortSignal): Promise<Response> {
  let at = setup.call<string>('install.https', { at: url });
  for (let hop = 0; ; hop++) {
    const response = await fetchImpl(at, { redirect: 'manual', signal });
    const location = response.headers.get('location');
    if (response.status < 300 || response.status >= 400 || !location) return response;
    at = setup.call('install.https', { at, location, hop });
  }
}
export async function installDroid(o: InstallOptions): Promise<string> {
  const params = { version: o.version, home: o.home, target: await droidTarget(o) };
  if (o.fetchImpl === fetch && o.run === runCommand) return download(params, o.signal, o.onProgress);
  const tx = new Engine('setup');
  try {
    o.signal?.throwIfAborted();
    const url = tx.call<string>('install.start', params);
    const sha = await httpsGet(`${url}.sha256`, o.fetchImpl, o.signal);
    tx.call('install.checksum', { status: sha.status, body: await sha.text() });
    const res = await httpsGet(url, o.fetchImpl, o.signal);
    tx.call('install.begin', { status: res.body ? res.status : 0, total: Number(res.headers.get('content-length')) });
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      o.signal?.throwIfAborted();
      const progress = tx.call<number | null>('install.write', Buffer.from(chunk).toString('base64'));
      if (progress !== null) o.onProgress?.(progress);
    }
    let args = tx.call<string[] | null>('install.finish');
    o.onProgress?.(1);
    while (args) {
      o.signal?.throwIfAborted();
      args = tx.call('install.signature', await o.run('codesign', args, { timeout: 60000 }));
    }
    o.signal?.throwIfAborted();
    return tx.call('install.commit');
  } catch (error) {
    if (o.signal?.aborted || (error as Error).name === 'AbortError') throw new Error('The Droid install was stopped.');
    throw error;
  } finally {
    tx.call('install.cancel');
  }
}
