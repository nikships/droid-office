import { Engine, native } from './rust-engine.js';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type { Browser, BrowserContext, BrowserContextOptions } from 'playwright-core';
const browserEngine = new Engine('whiteboard');
export type BrowsersPathEnv = { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; home?: string };
export function browsersPath({ platform = process.platform, env = process.env, home = os.homedir() }: BrowsersPathEnv = {}): string {
  const override = env.DROID_OFFICE_BROWSERS_PATH?.trim();
  if (override) return path.resolve(override.startsWith('~') ? path.join(home, override.slice(1)) : override);
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA?.trim() || path.win32.join(home, 'AppData', 'Local');
    return path.win32.join(local, 'droid-office', 'browsers');
  }
  if (platform === 'darwin') return path.posix.join(home, 'Library', 'Caches', 'droid-office', 'browsers');
  const xdg = env.XDG_CACHE_HOME?.trim();
  return path.posix.join(xdg && path.posix.isAbsolute(xdg) ? xdg : path.posix.join(home, '.cache'), 'droid-office', 'browsers');
}
const require = createRequire(import.meta.url);
const packageDir = () => path.dirname(require.resolve('playwright-core/package.json'));
const playwrightCli = () => path.join(packageDir(), 'cli.js');
export type Pinned = { revision: string; version: string };
export function pinnedBrowser(): Pinned {
  return browserEngine.call('install.pinned', { package: packageDir() });
}
export const revisionDir = (folder: string, revision: string): string => browserEngine.call('install.revision', { folder, revision });
export type BrowserErrorKind = 'not-installed' | 'download-failed' | 'missing-libraries' | 'sandbox-blocked' | 'sandbox-root' | 'other';
export type BrowserFailure = { kind: BrowserErrorKind; summary: string; fix: string; detail: string; at: number };
export class BrowserError extends Error {
  readonly kind: BrowserErrorKind;
  readonly summary: string;
  readonly fix: string;
  readonly detail: string;
  constructor(f: Omit<BrowserFailure, 'at'>) {
    super(f.kind === 'other' ? f.detail : [f.summary, f.fix].filter(Boolean).join('\n\n'));
    void ((this.name = 'BrowserError'), (this.kind = f.kind), (this.summary = f.summary), (this.fix = f.fix), (this.detail = f.detail));
  }
}
export const installCommand = (): string => browserEngine.call('install.command');
export const installDepsCommand = (node = process.execPath, cli = playwrightCli()): string => `sudo "${node}" "${cli}" install-deps chromium`;
export type Classify = { platform?: NodeJS.Platform; depsCommand?: string };
export function classifyLaunchError(message: string, { platform = process.platform, depsCommand }: Classify = {}): Omit<BrowserFailure, 'at'> {
  return browserEngine.call('install.launchError', { detail: message, platform, depsCommand: depsCommand ?? installDepsCommand() });
}
export function classifyInstallError(output: string): Omit<BrowserFailure, 'at'> {
  return browserEngine.call('install.installError', { detail: output });
}
export type BrowserStatus = { installed: boolean; revision: string; version: string; path: string; executable: string | null; installing: boolean; lastError: BrowserFailure | null };
let lastError: BrowserFailure | null = null;
const fail = (f: Omit<BrowserFailure, 'at'>): BrowserError => ((lastError = { ...f, at: Date.now() }), new BrowserError(f));
export function browserStatus(): BrowserStatus {
  const folder = browsersPath();
  let pinned: Pinned = { revision: '', version: '' };
  try {
    pinned = pinnedBrowser();
  } catch (err) {
    lastError ??= { kind: 'other', summary: "Chromium's version couldn't be read.", fix: '', detail: (err as Error).message, at: Date.now() };
  }
  const location = browserEngine.call<Pick<BrowserStatus, 'installed' | 'executable'>>('install.locate', { folder, revision: pinned.revision });
  return { ...location, ...pinned, path: folder, installing: installing !== null, lastError };
}
export type InstallProgress = { phase: 'starting' | 'downloading' | 'done'; percent?: number; message: string };
export type EnsureOptions = { onProgress?: (p: InstallProgress) => void; install?: (folder: string, emit: (p: InstallProgress) => void) => Promise<void> };
let installing: { done: Promise<BrowserStatus>; listeners: Set<(p: InstallProgress) => void>; last: InstallProgress } | null = null;
export function parseProgress(line: string, what = 'Chromium'): InstallProgress | null {
  return browserEngine.call('install.progress', { line, what });
}
type Installer = { installChromium(payload: string, notify: (err: Error | null, result: string) => void): unknown };
const runInstall = (folder: string, emit: (p: InstallProgress) => void): Promise<void> =>
  new Promise((resolve, reject) => {
    native<Installer>().installChromium(JSON.stringify({ node: process.execPath, cli: playwrightCli(), folder }), (err, json) => {
      if (err) return reject(err);
      const event = JSON.parse(json) as InstallProgress | null;
      if (event) emit(event);
      else resolve();
    });
  });
export function ensureBrowser({ onProgress, install = runInstall }: EnsureOptions = {}): Promise<BrowserStatus> {
  const status = browserStatus();
  if (status.installed) return Promise.resolve(status);
  if (installing) {
    if (onProgress) void (installing.listeners.add(onProgress), onProgress(installing.last));
    return installing.done;
  }
  const listeners = new Set<(p: InstallProgress) => void>();
  if (onProgress) listeners.add(onProgress);
  const state = { done: Promise.resolve(status), listeners, last: { phase: 'starting', message: 'Starting the Chromium download' } as InstallProgress };
  const emit = (p: InstallProgress) => {
    state.last = p;
    for (const fn of listeners)
      try {
        fn(p);
      } catch {}
  };
  state.done = (async () => {
    emit(state.last);
    try {
      await install(status.path, emit);
    } catch (err) {
      throw fail(classifyInstallError((err as Error).message));
    }
    const after = { ...browserStatus(), installing: false };
    if (!after.installed) throw fail(classifyInstallError(`the download finished, but ${revisionDir(after.path, after.revision)} is incomplete`));
    return (lastError = null), emit({ phase: 'done', percent: 100, message: 'Chromium is installed' }), after;
  })().finally(() => void (installing = null));
  return (installing = state), state.done.catch(() => {}), state.done;
}
export function warmBrowser(onProgress?: (p: InstallProgress) => void): void {
  if (browserStatus().installed) return;
  ensureBrowser({ onProgress }).catch(() => {});
}
let browser: Promise<Browser> | null = null;
export function launchBrowser(): Promise<Browser> {
  if (browser) return browser;
  const started = (async () => {
    const status = browserStatus();
    if (!status.installed || !status.executable) throw fail(classifyLaunchError(`Executable doesn't exist in ${status.path} (chromium-headless-shell ${status.revision} is not downloaded)`));
    let playwright: typeof import('playwright-core');
    try {
      playwright = await import('playwright-core');
    } catch (err) {
      throw fail({ kind: 'other', summary: "Playwright couldn't be loaded.", fix: '', detail: (err as Error).message });
    }
    try {
      const b = await playwright.chromium.launch({ headless: true, chromiumSandbox: true, executablePath: status.executable, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
      return (
        (lastError = null),
        b.once('disconnected', () => {
          if (browser === started) browser = null;
        }),
        b
      );
    } catch (err) {
      throw fail(classifyLaunchError((err as Error).message));
    }
  })();
  return (
    (browser = started),
    started.catch(() => {
      if (browser === started) browser = null;
    }),
    started
  );
}
export async function closeBrowser(): Promise<void> {
  const running = browser;
  browser = null;
  if (!running) return;
  try {
    await (await running).close();
  } catch {}
}
export type IsolatedContextOptions = Omit<BrowserContextOptions, 'permissions' | 'serviceWorkers' | 'acceptDownloads' | 'storageState' | 'recordVideo' | 'recordHar'>;
export const newIsolatedContext = (b: Browser, options: IsolatedContextOptions = {}): Promise<BrowserContext> => b.newContext({ ...options, permissions: [], serviceWorkers: 'block', acceptDownloads: false });
export function apparmorProfile(folder = browsersPath()): string {
  return browserEngine.call('install.profile', { folder });
}
const BROWSER_HELP = `Usage: droid-office browser <command>

The Chromium the Whiteboard renders cards with.

Commands:
  install           Download it into the shared folder (about 100 MB, no admin rights)
  status [--json]   Say whether it is installed
  path              Print the shared folder (env DROID_OFFICE_BROWSERS_PATH moves it)
  apparmor-profile  Print the AppArmor profile Ubuntu 23.10+ needs for its sandbox
`;
export async function browserCommand(args: string[], out: (s: string) => void = (s) => process.stdout.write(s)): Promise<number> {
  const [cmd, ...rest] = args;
  switch (cmd) {
    case 'install': {
      let last = -1;
      try {
        const s = await ensureBrowser({
          onProgress: (p) => {
            const step = p.percent === undefined ? -1 : Math.floor(p.percent / 10);
            if (p.percent === undefined ? p.phase !== 'done' : step !== last) out(`${p.message}\n`);
            last = step;
          },
        });
        return out(`Chromium ${s.version} is installed in ${s.path}\n`), 0;
      } catch (err) {
        process.stderr.write(`droid-office: ${(err as Error).message}\n`);
        if (err instanceof BrowserError && err.kind !== 'other') process.stderr.write(`\n${err.detail.split('\n').slice(-6).join('\n')}\n`);
        return 1;
      }
    }
    case 'status': {
      const s = browserStatus();
      return out(rest.includes('--json') ? `${JSON.stringify(s)}\n` : `${s.installed ? 'installed' : 'not installed'}: Chromium ${s.version} (revision ${s.revision}) in ${s.path}\n`), 0;
    }
    case 'path':
      out(`${browsersPath()}\n`);
      return 0;
    case 'apparmor-profile':
      out(`${apparmorProfile()}\n`);
      return 0;
    case '-h':
    case '--help':
    case undefined:
      out(BROWSER_HELP);
      return cmd === undefined ? 2 : 0;
    default:
      process.stderr.write(`droid-office: unknown browser command "${cmd}"\n\n${BROWSER_HELP}`);
      return 2;
  }
}
