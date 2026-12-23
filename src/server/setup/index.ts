import os from 'node:os';
import type { ClientMsg } from '../../shared/protocol.js';
import { emptySetupState, type SetupState } from '../../shared/setup.js';
import { childEnv, defaultShell } from '../workers.js';
import { droidVersion, installDroid, latestDroid, type Runner, runCommand } from './droid-install.js';
import { type DoctorAuth, doctorAuth, type SignIn, startSignIn } from './droid-signin.js';
import { Engine, execute } from '../rust-engine.js';
export type SetupMsg = Extract<ClientMsg, { t: 'setup.check' | 'setup.droid.install' | 'setup.droid.signIn' | 'setup.droid.signInCancel' | 'setup.onboarded' }>;
export type SetupOptions = {
  dataDir: string;
  agentCmd: string;
  broadcast(state: SetupState): void;
  toast(text: string, level?: 'info' | 'warn' | 'error'): void;
  agentChanged(path: string): void;
  fetchImpl?: typeof fetch;
  home?: string;
  platform?: string;
  arch?: string;
  run?: Runner;
  findAgent?: (cmd: string) => Promise<string | null>;
  env?: () => Record<string, string>;
  timing?: Partial<SetupTiming>;
};
export type SetupTiming = { latestMs: number; checkMs: number; signInPollMs: number; signInRecognizeMs: number; signInTimeoutMs: number };
const TIMING: SetupTiming = { latestMs: 6 * 3600_000, checkMs: 30 * 60_000, signInPollMs: 3000, signInRecognizeMs: 20_000, signInTimeoutMs: 15 * 60_000 };
export type Setup = { state(): SetupState; message(who: string, msg: SetupMsg): void; stop(): void };
export function readSetupFile(dataDir: string): { onboarded: boolean; at?: number } | null {
  return new Engine('setup').call('setup.read', dataDir);
}
export function agentFinder(home: string, platform: string): (cmd: string) => Promise<string | null> {
  return (cmd) => execute('setup', {}, 'cli.find', { home, platform, cmd, path: process.env.PATH, shell: defaultShell() });
}
type Effects = { view?: SetupState; toast?: string; error?: string; agentChanged?: string; login?: string; install?: boolean; version?: string | null };
export function mountSetup(opts: SetupOptions): Setup {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const home = opts.home ?? os.homedir();
  const platform = opts.platform ?? process.platform;
  const arch = opts.arch ?? process.arch;
  const run = opts.run ?? runCommand;
  const env = opts.env ?? childEnv;
  const timing = { ...TIMING, ...opts.timing };
  const find = opts.findAgent ?? agentFinder(home, platform);
  const setup = new Engine('setup', { mode: 'setup', dataDir: opts.dataDir, agentCmd: opts.agentCmd, platform, arch, defaults: emptySetupState() });
  let stopped = false;
  let installed: string | null = null;
  let checking: Promise<void> | null = null;
  let again = false;
  let signIn: SignIn | null = null;
  let install: AbortController | null = null;
  let login: AbortController | null = null;
  const lifetime = new AbortController();
  const apply = (action: string, data: object = {}): Effects => {
    if (stopped) return {};
    const result = setup.call<Effects>(`setup.${action}`, { at: Date.now(), ...data });
    if (result.agentChanged) opts.agentChanged(result.agentChanged);
    if (result.toast) opts.toast(result.toast);
    if (result.error) opts.toast(result.error, 'error');
    if (result.view) opts.broadcast(result.view);
    return result;
  };
  const look = async (first: boolean) => {
    const file = (installed && (await find(installed))) || (await find(opts.agentCmd));
    if (stopped) return;
    apply('path', { file, first });
    if (!file) return;
    const [version, auth] = await Promise.all([droidVersion(file, run, env()), doctorAuth(file, run, env())]);
    apply('probe', { version, auth });
  };
  const check = (first = false) => {
    if (checking) {
      again = true;
      return checking;
    }
    checking = (async () => {
      let error: string | undefined;
      try {
        do {
          again = false;
          await look(first);
        } while (again && !stopped);
      } catch (err) {
        error = (err as Error).message;
      } finally {
        checking = null;
        apply('checked', { error });
      }
    })();
    return checking;
  };
  const lookLatest = async (signal = lifetime.signal) => {
    const latest = await latestDroid(fetchImpl, signal);
    apply('latest', { latest });
    return latest;
  };
  const doInstall = async () => {
    const plan = apply('install');
    if (!plan.install || stopped) return;
    install = new AbortController();
    let auth: DoctorAuth | undefined;
    let error: string | undefined;
    try {
      const version = plan.version ?? (await lookLatest(install.signal));
      if (!version) throw new Error("Couldn't find out Droid's newest release. Check the connection and try again.");
      const file = await installDroid({ version, home, platform, arch, fetchImpl, run, signal: install.signal, onProgress: (fraction) => apply('progress', { fraction }) });
      if (stopped) return;
      installed = file;
      apply('installed', { file, version: (await droidVersion(file, run, env())) ?? version });
      if (stopped) return;
      auth = await doctorAuth(file, run, env());
      if (checking && !stopped) void check();
    } catch (err) {
      error = (err as Error).message;
    } finally {
      install = null;
      apply('installDone', { auth, error });
    }
  };
  const doSignIn = async () => {
    const droid = apply('login').login;
    if (!droid || stopped) return;
    const attempt = new AbortController();
    login = attempt;
    try {
      let last = await doctorAuth(droid, run, env());
      if (stopped || attempt.signal.aborted) return;
      if (last.signedIn) {
        apply('loginDone', { auth: last, quiet: true });
        return;
      }
      signIn = startSignIn({
        droid,
        env: env(),
        pollMs: timing.signInPollMs,
        recognizeMs: timing.signInRecognizeMs,
        timeoutMs: timing.signInTimeoutMs,
        signedIn: async () => ((last = await doctorAuth(droid, run, env())), last.signedIn),
        onCode: (code, url) => apply('code', { code, url }),
      });
      const result = await signIn.done;
      apply('loginDone', result.ok ? { auth: last } : result);
    } catch (err) {
      apply('loginDone', { error: (err as Error).message });
    } finally {
      if (login === attempt) {
        login = null;
        signIn = null;
      }
    }
  };
  void check(true);
  void lookLatest();
  const timers = [setInterval(() => void lookLatest(), timing.latestMs), setInterval(() => void check(), timing.checkMs)];
  for (const timer of timers) timer.unref();
  return {
    state: () => setup.call('setup.state'),
    message: (_who, msg) => {
      if (stopped) return;
      switch (msg.t) {
        case 'setup.check':
          apply('check');
          void check();
          void lookLatest();
          break;
        case 'setup.droid.install':
          void doInstall();
          break;
        case 'setup.droid.signIn':
          void doSignIn();
          break;
        case 'setup.droid.signInCancel':
          if (signIn) signIn.cancel();
          else if (login) {
            login.abort();
            login = null;
            apply('loginDone', { cancelled: true });
          }
          break;
        case 'setup.onboarded':
          apply('onboarded', { done: msg.done });
          break;
      }
    },
    stop: () => {
      stopped = true;
      for (const timer of timers) clearInterval(timer);
      lifetime.abort();
      signIn?.cancel();
      install?.abort();
    },
  };
}
