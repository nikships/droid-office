import { Engine } from '../rust-engine.js';
import { emptyFactoryState, type FactoryConnection, type FactoryFeatureId, type FactoryState } from '../../shared/factory.js';
import { FactoryError, type FactoryApi } from './api.js';
import { HttpError, badRequest, httpErrorOf, keyRejected, matchPath, notConnected, type FactoryFeature, type FactoryRoute, type FeatureHost } from './feature.js';
const TICK_MS = 1000;

const BROADCAST_MS = 250;
export const HEARTBEAT_MS = 60_000;
export const MAX_BACKOFF_MS = 15 * 60_000;

const BODY_MAX = 256 * 1024;
export type FactoryLink = { connection(): FactoryConnection; client(): FactoryApi | undefined; rejected(err: FactoryError): void };
export type RegistryOptions = { link: FactoryLink; broadcast(state: FactoryState): void; toast(text: string, level?: 'info' | 'warn' | 'error'): void; now?: () => number; broadcastMs?: number };
export type FactoryHttpReply = { status: number; body: unknown };
type Run = { feature: FactoryFeature; pending?: Promise<void> };
export const sameness = (state: FactoryState): string => JSON.stringify(state, (key, value) => (key === 'fetchedAt' ? !!value : value));
export class FactoryRegistry {
  private runs = new Map<FactoryFeatureId, Run>();
  private readonly engine = new Engine('factory');
  private timer?: ReturnType<typeof setInterval>;
  private flushTimer?: ReturnType<typeof setTimeout>;
  private now: () => number;
  constructor(private opts: RegistryOptions) {
    this.now = opts.now ?? Date.now;
  }
  register<K extends FactoryFeatureId>(make: (host: FeatureHost) => FactoryFeature<K>): FactoryFeature<K> {
    let feature: FactoryFeature<K> | undefined;
    feature = make({ changed: () => this.changed(), pollSoon: () => feature && this.refresh(feature.key), api: () => this.opts.link.client(), toast: (text, level) => this.opts.toast(text, level) });
    this.engine.call('registry.register', { key: feature.key, interval: feature.interval, fast: feature.fastInterval });
    this.runs.set(feature.key, { feature });
    return feature;
  }
  feature = <K extends FactoryFeatureId>(key: K): FactoryFeature<K> | undefined => this.runs.get(key)?.feature as FactoryFeature<K> | undefined;
  state(): FactoryState {
    const state = emptyFactoryState();
    state.connection = this.opts.link.connection();
    for (const [key, run] of this.runs) (state as unknown as Record<string, unknown>)[key] = run.feature.state();
    return state;
  }
  changed() {
    if (!this.flushTimer) (this.flushTimer = setTimeout(() => this.flush(), this.opts.broadcastMs ?? BROADCAST_MS)).unref?.();
  }
  flush() {
    if (this.flushTimer) void (clearTimeout(this.flushTimer), (this.flushTimer = undefined));
    const state = this.state();
    const same = sameness(state);
    const now = this.now();
    if (this.engine.call<boolean>('registry.publish', { same, now })) this.opts.broadcast(state);
  }
  start() {
    if (this.timer) return;
    void (this.connectionChanged(), (this.timer = setInterval(() => void this.tick(), TICK_MS)).unref?.());
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.timer = this.flushTimer = undefined;
  }
  connectionChanged(replaced = false) {
    const { fresh, reset } = this.engine.call<{ fresh: boolean; reset: boolean }>('registry.connect', { replaced, active: !!this.opts.link.client(), connected: this.opts.link.connection().connected, now: this.now() });
    if (reset) for (const run of this.runs.values()) run.feature.reset();
    this.changed();
    if (fresh) void this.tick();
  }
  keyReplaced() {
    this.connectionChanged(true);
  }
  refresh(key?: FactoryFeatureId) {
    this.engine.call('registry.force', { key });
    void this.tick();
  }
  async recheck(key: FactoryFeatureId): Promise<void> {
    const run = this.runs.get(key);
    if (!run || !this.engine.call<boolean>('registry.recheck', { key, now: this.now() })) return;
    if (run.pending) return run.pending;
    const api = this.opts.link.client();
    if (api) await this.startPoll(run, api);
  }
  watch(client: string, key: FactoryFeatureId, on: boolean) {
    this.engine.call('registry.watch', { client, key, on });
    if (on) void this.tick();
  }
  drop = (client: string): void => this.engine.call('registry.drop', { client });
  watched = (key: FactoryFeatureId): boolean => this.engine.call('registry.watched', { key });
  intervalOf = (key: FactoryFeatureId): number => this.engine.call('registry.interval', { key, busy: this.runs.get(key)?.feature.busy?.() });
  async tick(): Promise<void> {
    const now = this.now();
    if (!this.flushTimer && this.engine.call<boolean>('registry.heartbeat', { now })) this.flush();
    const api = this.opts.link.client();
    if (!api) return;
    const started: Promise<void>[] = [];
    for (const [key, run] of this.runs) if (!run.pending && this.engine.call<boolean>('registry.due', { key, now, busy: run.feature.busy?.() })) started.push(this.startPoll(run, api));
    await Promise.all(started);
  }
  private startPoll(run: Run, api: FactoryApi): Promise<void> {
    if (run.pending) return run.pending;
    const key = run.feature.key;
    this.engine.call('registry.start', { key });
    const pending = this.poll(run, api).finally(() => {
      if (run.pending === pending) run.pending = undefined;
      if (this.engine.call<boolean>('registry.forced', { key })) void this.tick();
    });
    run.pending = pending;
    return pending;
  }
  private async poll({ feature }: Run, api: FactoryApi) {
    let error: unknown;
    try {
      await feature.poll(api);
    } catch (err) {
      error = err;
    }
    const failed = error instanceof FactoryError ? error : undefined;
    const result = this.engine.call<string>('registry.finish', {
      key: feature.key,
      now: this.now(),
      connected: this.opts.link.connection().connected,
      busy: feature.busy?.(),
      failed: error !== undefined,
      status: failed?.status,
      retry: failed?.retryAfter,
    });
    if (result === 'reset') feature.reset();
    if (result !== 'current' || error === undefined) return;
    feature.failed(error instanceof Error ? error : new Error(String(error)));
    if (failed?.status === 401) this.opts.link.rejected(failed);
  }
  async http(method: string, rest: string, query: URLSearchParams, body: (limit: number) => Promise<string>, opts: { trusted: boolean; by?: string }): Promise<FactoryHttpReply> {
    const [, key = '', ...tail] = rest.split('/');
    const run = this.runs.get(key as FactoryFeatureId);
    if (!run) return { status: 404, body: { error: 'No such Factory feature' } };
    const path = tail.length ? `/${tail.join('/')}` : '';
    let params: Record<string, string> | undefined;
    let route: FactoryRoute | undefined;
    let pathMatched = false;
    for (const r of run.feature.routes ?? []) {
      const p = matchPath(r.path, path);
      if (!p) continue;
      pathMatched = true;
      if (r.method === method) {
        void ((route = r), (params = p));
        break;
      }
    }
    if (!route || !params) return pathMatched ? { status: 405, body: { error: 'Method not allowed' } } : { status: 404, body: { error: 'Not found' } };
    if (method !== 'GET' && !opts.trusted) return { status: 403, body: { error: 'Use Factory from the office itself' } };
    try {
      const conn = this.opts.link.connection();
      const api = this.opts.link.client();
      if (!conn.connected) throw notConnected();
      if (!api) throw keyRejected(conn.rejected ?? 'it answered 401');
      let parsed: unknown;
      let read = false;
      const answer = await route.handle({
        method,
        path,
        params,
        query,
        api,
        by: opts.by || 'Someone',
        json: async <T>() => {
          if (!read) {
            read = true;
            const text = await body(BODY_MAX).catch(() => {
              throw new HttpError(413, 'That request is too big');
            });
            try {
              parsed = text.trim() ? JSON.parse(text) : {};
            } catch {
              throw badRequest('Send JSON');
            }
          }
          return parsed as T;
        },
      });
      return { status: 200, body: answer ?? {} };
    } catch (err) {
      if (err instanceof FactoryError && err.status === 401) this.opts.link.rejected(err);
      const { status, error } = httpErrorOf(err);
      return { status, body: { error } };
    }
  }
}
