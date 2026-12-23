import { Engine, execute } from '../rust-engine.js';
import { homedir } from 'node:os';
import path from 'node:path';
import type { ClientMsg } from '../../shared/protocol.js';
import {
  cannotRun,
  emptySubscriptionsState,
  isSubscriptionProvider,
  modelAvailability,
  providerName,
  type ModelAvailability,
  type ModelUsage,
  type ProxyState,
  type SubscriptionProvider,
  type SubscriptionProviderKey,
  type SubscriptionsState,
  type UsagePace,
} from '../../shared/subscriptions.js';
import { ControlError, controlClient } from './control.js';
import { hireRefusal } from './map.js';
import { UsagePaceTracker } from './pace.js';
import type { GhRunner } from '../github-releases.js';
import { APP_NAME, DROIDPROXY_BUNDLE_ID, InstallError, installProxy, latestRelease, readBundle, runCommand, type AppDirs, type Runner } from './proxy-install.js';
export type SubscriptionsMsg = Extract<
  ClientMsg,
  { t: 'subscriptions.proxy' | 'subscriptions.connect' | 'subscriptions.connectCancel' | 'subscriptions.disconnect' | 'subscriptions.provider' | 'subscriptions.models' | 'subscriptions.refresh' }
>;
export type SubscriptionsTimers = { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void; setInterval?(fn: () => void, ms: number): unknown; clearInterval?(handle: unknown): void };
export type SubscriptionsOptions = {
  dataDir: string;
  broadcast(state: SubscriptionsState): void;
  toast(text: string, level?: 'info' | 'warn' | 'error'): void;
  modelsChanged(): void;
  busyModels?(): string[];
  fetchImpl?: typeof fetch;
  gh?: GhRunner;
  home?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  run?: Runner;
  appDirs?: AppDirs;
  tmp?: string;
  now?: () => number;
  timers?: SubscriptionsTimers;
};
export type Subscriptions = {
  state(): SubscriptionsState;
  message(who: string, msg: SubscriptionsMsg): void;
  availability(model: string | undefined): ModelAvailability | undefined;
  usage(model: string | undefined, at: number): ModelUsage | undefined;
  gate(model: string | undefined): string | undefined;
  recheck(minAgeMs?: number): Promise<void>;
  busy(): boolean;
  stop(): void;
};
const RECHECK_MIN_MS = 15_000;
const RELEASE_EVERY_MS = 6 * 60 * 60_000;
const START_WAIT_MS = 30_000;
const OBSERVE_MS = 10_000;
const message = (err: unknown) => (err instanceof ControlError || err instanceof InstallError ? err.message : String((err as Error)?.message ?? err));
type PollPatch = { proxy: Partial<ProxyState>; state: Partial<SubscriptionsState>; started?: boolean; sample?: 'clear' | 'read'; apply?: boolean };
export function mountSubscriptions(opts: SubscriptionsOptions): Subscriptions {
  const now = opts.now ?? Date.now;
  const timers: SubscriptionsTimers = opts.timers ?? { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout) };
  const home = opts.home ?? homedir();
  const run = opts.run ?? runCommand;
  const dirs: AppDirs = opts.appDirs ?? { system: '/Applications', user: path.join(home, 'Applications') };
  const control = controlClient({ home, fetchImpl: opts.fetchImpl });
  const supported = (opts.platform ?? process.platform) === 'darwin' && (opts.arch ?? process.arch) === 'arm64';
  const state: SubscriptionsState = emptySubscriptionsState();
  const pace = new UsagePaceTracker(path.join(opts.dataDir, 'usage-pace.json'));
  const providerPaceCache = new Map<SubscriptionProviderKey, { provider: SubscriptionProvider; at: number; rev: number; pace: UsagePace | undefined }>();
  const engine = new Engine('usage');
  const canSamplePace = () => engine.call<boolean>('poll.sampling', { phase: state.proxy.phase, checkedAt: state.checkedAt, at: now() });
  const readBusyModels = (): string[] => {
    try {
      return canSamplePace() ? (opts.busyModels?.() ?? []) : [];
    } catch {
      return [];
    }
  };
  const observeBusy = () => {
    const busy = readBusyModels().flatMap((model) => {
      const provider = state.modelProviders?.[model];
      return provider ? [{ provider, model }] : [];
    });
    pace.observe(busy, now());
  };
  const startInterval =
    timers.setInterval ??
    ((fn, ms) => {
      const t = setInterval(fn, ms);
      return t.unref(), t;
    });
  const stopInterval = timers.clearInterval ?? ((h) => clearInterval(h as NodeJS.Timeout));
  const observeTimer = supported && opts.busyModels ? startInterval(observeBusy, OBSERVE_MS) : undefined;
  if (supported) state.proxy = { phase: 'missing', version: null, latest: null, path: null, error: null };
  let droidHasModels = false;
  let startingSince: number | null = null;
  let lastStartAt = Number.NEGATIVE_INFINITY;
  let installing: Promise<string | undefined> | null = null;
  let applying: Promise<void> | null = null;
  const connects = new Set<SubscriptionProviderKey>();
  let inflight: Promise<void> | null = null;
  let calling = 0;
  let pollTimer: unknown;
  let releaseTimer: unknown;
  let stopped = false;
  const sleep = (ms: number) => new Promise<void>((r) => timers.setTimeout(r, ms));
  const call = async <T>(fn: () => Promise<T>): Promise<T> => {
    calling++;
    try {
      return await fn();
    } finally {
      calling--;
    }
  };
  const fresh = () => engine.call<boolean>('poll.fresh', { at: now() });
  const view = (): SubscriptionsState => (fresh() ? state : { ...state, availability: {} });
  const publish = () => {
    if (!stopped) opts.broadcast(view());
  };
  const setProxy = (patch: Partial<ProxyState>) => {
    const next: ProxyState = { ...state.proxy, ...patch };
    if (patch.progress === undefined && 'progress' in patch) delete next.progress;
    state.proxy = next;
  };
  const fail = (text: string, level: 'warn' | 'error' = 'error') => void (setProxy({ error: text }), engine.call('poll.error', { look: false }), publish(), opts.toast(text, level));
  const findApp = async (): Promise<{ path: string; version: string | null } | undefined> => {
    for (const dir of [dirs.system, dirs.user]) {
      const p = path.join(dir, APP_NAME);
      const b = await readBundle(run, p);
      if (b?.id === DROIDPROXY_BUNDLE_ID) return { path: p, version: b.version };
    }
    return undefined;
  };
  const lookOnce = async () => {
    observeBusy();
    const names = await execute<Record<string, string>>('usage', {}, 'poll.settings', { home });
    droidHasModels = Object.keys(names).length > 0;
    const app = await findApp();
    const due = engine.call<boolean>('poll.begin', { at: now(), names, installed: !!app });
    const results: Record<string, unknown> = {};
    if (app) {
      setProxy({ path: app.path, version: app.version });
      const [status, models, usage] = await Promise.allSettled([control.status(), control.models(), due ? control.usage() : Promise.resolve(undefined)]);
      if (status.status === 'fulfilled') results.status = status.value;
      else {
        results.kind = status.reason instanceof ControlError ? status.reason.kind : undefined;
        results.error = message(status.reason);
      }
      if (models.status === 'fulfilled') results.models = models.value;
      if (usage.status === 'fulfilled') results.usage = usage.value;
      else if (usage.reason instanceof ControlError) results.usageError = usage.reason.kind;
    }
    const patch = engine.call<PollPatch>('poll.end', { ...results, at: now(), due, installed: !!app, installing: !!installing, phase: state.proxy.phase, since: startingSince });
    Object.assign(state, patch.state);
    setProxy(patch.proxy);
    if (patch.started) startingSince = null;
    if (patch.sample === 'read') observeBusy();
    if (patch.sample) pace.sample(patch.sample === 'read' ? state.providers : [], now());
    if (patch.apply && !applying) void applyModels(false);
  };
  const connectInFlight = () => connects.size > 0 || state.providers.some((p) => p.connecting && !p.connecting.error);
  const schedule = () => {
    void (timers.clearTimeout(pollTimer), (pollTimer = undefined));
    if (stopped || !supported || installing) return;
    const ms = engine.call<number>('poll.delay', { phase: state.proxy.phase, connecting: connectInFlight() });
    pollTimer = timers.setTimeout(() => void look(), ms);
  };
  const look = async (): Promise<void> => {
    if (!supported || stopped) return;
    while (inflight) await inflight;
    inflight = (async () => {
      try {
        await lookOnce();
      } catch (err) {
        void (setProxy({ error: message(err) }), engine.call('poll.error', { look: true }));
      }
    })();
    try {
      await inflight;
    } finally {
      inflight = null;
    }
    void (publish(), schedule());
  };
  const checkRelease = async () => {
    timers.clearTimeout(releaseTimer);
    if (stopped) return;
    releaseTimer = timers.setTimeout(() => void checkRelease(), RELEASE_EVERY_MS);
    try {
      const r = await latestRelease(opts.gh);
      if (r.version !== state.proxy.latest) void (setProxy({ latest: r.version }), publish());
    } catch {
      // GitHub can't be reached: the newest release stays what it was
    }
  };
  const applyModels = (asked: boolean): Promise<void> => {
    if (applying) return applying;
    applying = (async () => {
      engine.call('poll.applied', { at: now() });
      try {
        const r = await control.factoryModels();
        opts.modelsChanged();
        if (asked) opts.toast(`DroidProxy put ${typeof r.installed === 'number' ? r.installed : 'its'} models in Droid`, 'info');
      } catch (err) {
        if (asked) fail(`Couldn't put DroidProxy's models in Droid: ${message(err)}`);
      } finally {
        applying = null;
      }
      await look();
    })();
    return applying;
  };
  const start = async (): Promise<string | undefined> => {
    const app = state.proxy.path;
    if (!app) return "DroidProxy isn't installed";
    void ((lastStartAt = now()), (startingSince = now()), setProxy({ phase: 'starting', error: null }), publish());
    const r = await run('open', ['-g', '-a', app, '--args', '--launched-by', 'droid-office'], { timeoutMs: 20_000 });
    if (r.code !== 0) {
      startingSince = null;
      const why = `Couldn't start DroidProxy (${r.stderr.trim().slice(0, 200) || `open exited ${r.code}`})`;
      return setProxy({ phase: 'stopped' }), fail(why), why;
    }
    return schedule(), undefined;
  };
  const startForHire = () => {
    if (installing || startingSince !== null || now() - lastStartAt < START_WAIT_MS) return;
    void start();
  };
  const install = (): Promise<string | undefined> => {
    if (installing) return installing;
    if (!supported) return Promise.resolve('Subscriptions need DroidProxy, which runs only on a Mac with Apple silicon');
    const task = (async (): Promise<string | undefined> => {
      void (setProxy({ phase: 'installing', progress: 0, error: null }), publish());
      try {
        const r = await installProxy({ fetchImpl: opts.fetchImpl, gh: opts.gh, run, dirs, current: state.proxy.path, tmp: opts.tmp, progress: (p) => void (setProxy({ progress: p }), publish()) });
        return setProxy({ path: r.path, version: r.version, latest: state.proxy.latest ?? r.version, progress: undefined }), opts.toast(`DroidProxy ${r.version} is installed`, 'info'), (installing = null), await start();
      } catch (err) {
        void ((installing = null), setProxy({ progress: undefined }));
        const why = `Couldn't install DroidProxy: ${message(err)}`;
        return fail(why), why;
      } finally {
        void ((installing = null), await look());
      }
    })();
    return (installing = task), task;
  };
  const untilRunning = async (ms: number): Promise<boolean> => {
    const deadline = now() + ms;
    for (;;) {
      await look();
      if (state.proxy.phase === 'running') return true;
      if (stopped || state.proxy.phase === 'outdated' || state.proxy.phase === 'missing' || now() >= deadline) return false;
      await sleep(1000);
    }
  };
  const ensureRunning = async (): Promise<string | undefined> => {
    await look();
    if (state.proxy.phase === 'running') return undefined;
    if (!state.proxy.path || state.proxy.phase === 'missing' || state.proxy.phase === 'outdated' || state.proxy.phase === 'installing') {
      const err = await install();
      if (err) return err;
    } else if (state.proxy.phase === 'stopped') {
      const err = await start();
      if (err) return err;
    }
    return (await untilRunning(START_WAIT_MS)) ? undefined : state.proxy.phase === 'outdated' ? tooOld() : "DroidProxy didn't start: open it from Applications to see why";
  };
  const tooOld = () => `DroidProxy${state.proxy.version ? ` ${state.proxy.version}` : ''} is too old for the office to drive: update it in Subscriptions`;
  const notDriveable = (): string | undefined => {
    switch (state.proxy.phase) {
      case 'running':
        return undefined;
      case 'outdated':
        return tooOld();
      case 'missing':
        return "DroidProxy isn't installed";
      case 'unsupported':
        return 'Subscriptions need DroidProxy, which runs only on a Mac with Apple silicon';
      case 'installing':
        return 'DroidProxy is being installed: try again in a moment';
      default:
        return "DroidProxy isn't running: start it first";
    }
  };
  const setConnecting = (key: SubscriptionProviderKey, c: SubscriptionsState['providers'][number]['connecting']) => void (state.providers = state.providers.map((p) => (p.key === key ? { ...p, ...(c ? { connecting: c } : {}) } : p)));
  const connect = async (key: SubscriptionProviderKey) => {
    if (connects.has(key)) return;
    void (connects.add(key), schedule());
    try {
      const err = await ensureRunning();
      if (err) {
        fail(`Couldn't connect ${providerName(key)}: ${err}`);
        return;
      }
      const r = await call(() => control.connect(key));
      const c = r.connecting;
      if (c) setConnecting(key, { since: c.started_at ? Date.parse(c.started_at) || now() : now(), ...(c.user_code ? { code: c.user_code } : {}), ...(c.verification_uri ? { url: c.verification_uri } : {}) });
      publish();
    } catch (err) {
      fail(`Couldn't connect ${providerName(key)}: ${message(err)}`);
    } finally {
      void (connects.delete(key), await look());
    }
  };
  const act = async (what: string, fn: () => Promise<unknown>) => {
    const why = notDriveable();
    if (why) {
      fail(`Couldn't ${what}: ${why}`, 'warn');
      return;
    }
    try {
      await call(fn);
    } catch (err) {
      fail(`Couldn't ${what}: ${message(err)}`);
    }
    await look();
  };
  const handle = async (msg: SubscriptionsMsg) => {
    if (!supported) return;
    switch (msg.t) {
      case 'subscriptions.proxy':
        if (msg.action === 'install') await install();
        else if (msg.action === 'start') {
          if (state.proxy.phase === 'running' || state.proxy.phase === 'outdated') return;
          const err = await start();
          if (!err) await untilRunning(START_WAIT_MS);
        } else if (state.proxy.phase === 'running') await act('open DroidProxy', () => control.open());
        else if (state.proxy.path) {
          const r = await run('open', ['-a', state.proxy.path], { timeoutMs: 20_000 });
          if (r.code !== 0) fail(`Couldn't open DroidProxy (${r.stderr.trim().slice(0, 200) || `open exited ${r.code}`})`);
          await look();
        } else fail("Couldn't open DroidProxy: it isn't installed", 'warn');
        return;
      case 'subscriptions.connect':
        if (isSubscriptionProvider(msg.provider)) await connect(msg.provider);
        return;
      case 'subscriptions.connectCancel':
        if (isSubscriptionProvider(msg.provider)) await act(`stop connecting ${providerName(msg.provider)}`, () => control.cancelConnect(msg.provider));
        return;
      case 'subscriptions.disconnect':
        if (isSubscriptionProvider(msg.provider) && typeof msg.account === 'string' && msg.account) await act(`remove the ${providerName(msg.provider)} account`, () => control.removeAccount(msg.provider, msg.account));
        return;
      case 'subscriptions.provider':
        if (isSubscriptionProvider(msg.provider) && typeof msg.enabled === 'boolean') await act(`switch ${providerName(msg.provider)} ${msg.enabled ? 'on' : 'off'}`, () => control.setProvider(msg.provider, msg.enabled));
        return;
      case 'subscriptions.models': {
        const why = notDriveable();
        if (why) fail(`Couldn't put DroidProxy's models in Droid: ${why}`, 'warn');
        else await applyModels(true);
        return;
      }
      case 'subscriptions.refresh':
        if (state.proxy.latest === null) void checkRelease();
        await look();
        return;
    }
  };
  const availability = (model: string | undefined): ModelAvailability | undefined => modelAvailability(view(), model);
  if (supported)
    timers.setTimeout(
      () =>
        void (void checkRelease(),
        void (async () => {
          await look();
          if (state.proxy.phase === 'stopped' && droidHasModels) await start();
        })()),
      0,
    );
  return {
    state: view,
    message: (_who, msg) => void void handle(msg).catch((err) => fail(message(err))),
    availability,
    usage: (model, at) => {
      const key = model ? state.modelProviders?.[model] : undefined;
      const provider = state.providers.find((p) => p.key === key);
      if (!provider) return undefined;
      const u = engine.call<ModelUsage | null>('usage', { provider, model, at }) ?? undefined;
      if (!u?.windows.length) return u;
      const own = pace.estimate(provider, model, at);
      const cached = providerPaceCache.get(provider.key);
      let all: UsagePace | undefined;
      if (cached && cached.provider === provider && cached.at === at && cached.rev === pace.revision) all = cached.pace;
      else void ((all = pace.estimate(provider, undefined, at)), providerPaceCache.set(provider.key, { provider, at, rev: pace.revision, pace: all }));
      return { ...u, ...(own ? { pace: own } : {}), ...(all ? { providerPace: all } : {}) };
    },
    async recheck(minAgeMs = RECHECK_MIN_MS) {
      if (!supported || stopped || installing) return;
      if (!engine.call<boolean>('poll.recheck', { phase: state.proxy.phase, checkedAt: state.checkedAt, min: minAgeMs, at: now() })) return;
      await look();
    },
    gate(model) {
      const a = availability(model);
      if (!a || !model) return undefined;
      if (cannotRun(a)) return `${hireRefusal(engine.call<string>('poll.name', { id: model }), a, now())} Pick another model.`;
      if (a.state === 'proxy-down' && a.installed) startForHire();
      return undefined;
    },
    busy: () => inflight !== null || applying !== null || installing !== null || calling > 0,
    stop() {
      void ((stopped = true), timers.clearTimeout(pollTimer), timers.clearTimeout(releaseTimer));
      if (observeTimer !== undefined) stopInterval(observeTimer);
    },
  };
}
