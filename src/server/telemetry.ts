import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { promisify } from 'node:util';
import type { ClientMsg, ServerMsg, TelemetryClientEvent, TelemetryState, WorkerInfo } from '../shared/protocol.js';
import type { Client } from './server-runtime/client.js';
import { observeDiagnostics } from './telemetry/diagnostics.js';
import { type Correlation, type EventInput, type Surface, TelemetryStore, telemetryStatus } from './telemetry/store.js';

type Context = Correlation & { by: 'owner' | 'guest' | 'agent' | 'mcp'; surface?: Surface };
type Burst = { input: EventInput; start: number; timer?: NodeJS.Timeout };
type Options = {
  dataDir: string;
  override?: boolean;
  version: string;
  changed(state: TelemetryState): void;
  clients(): number;
  workers(): WorkerInfo[];
};
const source = (c: Client) => ({ cid: c.id, floor: c.floor ?? undefined, surface: c.surface ?? 'office' });
const id = (value: unknown) => (typeof value === 'string' && value ? value.slice(0, 64) : undefined);
const browserEvents = new Set<TelemetryClientEvent['type']>(['ui.click', 'ui.key', 'ui.view', 'ui.error', 'perf.sample']);
export class Telemetry {
  private readonly context = new AsyncLocalStorage<Context>();
  private readonly bursts = new Map<string, Burst>();
  private readonly workers = new Map<string, WorkerInfo>();
  private readonly store: TelemetryStore;
  private detach?: () => void;
  private notify?: NodeJS.Timeout;
  private changing?: Promise<void>;
  private constructor(
    private options: Options,
    readonly state: TelemetryState,
  ) {
    this.store = new TelemetryStore(state, options.version, () => {
      if (this.enabled) this.notify ??= setTimeout(() => this.publish(), 2000).unref();
    });
  }
  static async start(options: Options) {
    const state = await telemetryStatus(options.dataDir, options.override);
    const telemetry = new Telemetry(options, state);
    if (state.on) {
      try {
        await telemetry.prepare();
        telemetry.enable('start');
      } catch (err) {
        state.on = false;
        state.error = (err as Error).message;
      }
    }
    return telemetry;
  }
  get enabled() {
    return this.state.on;
  }
  private publish() {
    clearTimeout(this.notify);
    this.notify = undefined;
    this.options.changed(this.state);
  }
  private async prepare() {
    await this.store.secrets.load(this.options.dataDir);
    await mkdir(this.state.path, { recursive: true, mode: 0o700 });
  }
  private enable(event: string) {
    this.state.on = true;
    this.state.error = undefined;
    this.store.mark(event);
    this.detach = observeDiagnostics(
      this.store,
      () => ({ clients: this.options.clients(), workers: this.options.workers().filter((w) => w.status !== 'exited' && w.status !== 'offline').length }),
      (input) => this.record(input),
    );
  }
  private disable(event: string) {
    for (const key of this.bursts.keys()) this.endBurst(key);
    this.store.mark(event);
    this.state.on = false;
    this.detach?.();
    this.detach = undefined;
    this.workers.clear();
    clearTimeout(this.notify);
    this.notify = undefined;
  }
  async control(msg: Extract<ClientMsg, { t: 'telemetry.set' | 'telemetry.open' | 'telemetry.delete' }>, by: string) {
    if (this.changing) throw new Error('Wait for the previous telemetry change to finish.');
    this.changing = this.change(msg, by);
    try {
      await this.changing;
    } finally {
      this.changing = undefined;
      this.publish();
    }
  }
  private async change(msg: Extract<ClientMsg, { t: 'telemetry.set' | 'telemetry.open' | 'telemetry.delete' }>, by: string) {
    if (msg.t === 'telemetry.open') {
      await promisify(execFile)(process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open', [this.state.path], { timeout: 5000 });
      return;
    }
    if (this.state.locked && (msg.t === 'telemetry.set' || this.enabled)) throw new Error('DROID_OFFICE_TELEMETRY controls recording.');
    if (msg.t === 'telemetry.delete') {
      if (this.enabled) {
        await this.store.set(false, by);
        this.disable('off');
      }
      await this.store.clear();
      return;
    }
    if (typeof msg.on !== 'boolean') throw new Error('Choose on or off.');
    if (msg.on === this.enabled) return;
    if (msg.on) await this.prepare();
    await this.store.set(msg.on, by);
    if (msg.on) {
      this.enable('on');
      for (const worker of this.options.workers()) this.workers.set(worker.id, { ...worker });
    } else this.disable('off');
    await this.store.flush();
  }
  async stop() {
    await this.changing?.catch(() => {});
    if (this.enabled) this.disable('stop');
    await this.store.flush();
  }
  run<T>(context: Context, fn: () => T): T {
    return this.enabled ? this.context.run(context, fn) : fn();
  }
  record(input: EventInput) {
    if (!this.enabled) return;
    const ctx = this.context.getStore();
    if (!ctx) return this.store.record(input);
    const { cid, aid, rid, worker, floor } = ctx;
    this.store.record({ cid, aid, rid, worker, floor, ...input });
  }
  batch(c: Client, events: TelemetryClientEvent[]) {
    if (!this.enabled || c.guest || !Array.isArray(events)) return;
    for (const e of events.slice(0, 128)) {
      if (!e || !browserEvents.has(e.type) || !e.d || typeof e.d !== 'object' || Array.isArray(e.d)) continue;
      this.record({ ...source(c), src: 'ui', type: e.type, aid: id(e.aid), d: e.d });
    }
  }
  session(c: Client, event: 'open' | 'reconnect' | 'close', closeCode?: number, reason?: string) {
    if (!this.enabled) return;
    this.record({
      ...source(c),
      src: 'ws',
      type: 'ws.session',
      d: { event, device: c.phoneSizes ? 'phone' : 'browser', linkId: c.guest?.linkId, label: c.guest?.label, closeCode, reason, lifetimeMs: event === 'close' ? Date.now() - c.openedAt! : undefined },
    });
  }
  action(c: Client, msg: ClientMsg, handle: (finish?: (error?: string, worker?: string) => void) => void) {
    if (!this.enabled || msg.t === 'ping' || msg.t === 'telemetry.batch' || msg.t === 'telemetry.delete' || msg.t === 'telemetry.set' || msg.t === 'telemetry.open') return handle();
    const start = performance.now();
    const keys = { ...source(c), aid: id(msg.aid), rid: id(msg.requestId), worker: 'workerId' in msg ? id(msg.workerId) : undefined };
    if (msg.t === 'factory.connect' || msg.t === 'gemini.connect' || msg.t === 'benchmarks.connect') this.store.secrets.remember(msg.key);
    if (msg.t === 'jira.connect') this.store.secrets.remember(msg.token);
    if (msg.t === 'workerLabels.set' || msg.t === 'workerLabels.test') this.store.secrets.remember(msg.settings?.apiKey);
    let settled = false;
    const finish = (error?: string, worker?: string) => {
      if (settled || !this.enabled) return;
      settled = true;
      if (msg.t === 'term.input' || msg.t === 'shell.input') return this.input(keys, msg, start, error);
      this.record({ ...keys, worker: worker ?? keys.worker, src: 'ws', type: 'ws.action', d: { t: msg.t, message: msg, durationMs: performance.now() - start, ok: !error, error } });
    };
    this.run({ ...keys, by: c.guest ? 'guest' : 'owner' }, () => handle(finish));
  }
  private input(keys: Correlation & { surface: Surface }, msg: Extract<ClientMsg, { t: 'term.input' | 'shell.input' }>, now: number, error?: string) {
    if (typeof msg.data !== 'string') return;
    const key = `${keys.cid}:${keys.floor}:${msg.t}:${keys.worker}`;
    let burst = this.bursts.get(key);
    if (burst && (now - burst.start >= 5000 || burst.input.d.error !== error || String(burst.input.d.data).length >= 65536)) {
      this.endBurst(key);
      burst = undefined;
    }
    if (!burst) {
      burst = { start: now, input: { ...keys, src: 'ws', type: 'ws.input', d: { t: msg.t, count: 0, data: '', ok: !error, error } } };
      this.bursts.set(key, burst);
    }
    const { d } = burst.input;
    d.count = Number(d.count) + 1;
    d.data = String(d.data) + msg.data;
    d.durationMs = now - burst.start;
    clearTimeout(burst.timer);
    burst.timer = setTimeout(() => this.endBurst(key), 750).unref();
  }
  private endBurst(key: string) {
    const burst = this.bursts.get(key)!;
    this.bursts.delete(key);
    clearTimeout(burst.timer);
    this.store.record(burst.input);
  }
  out(c: Client, msg: ServerMsg) {
    if (!this.enabled || (msg.t !== 'action.result' && !(msg.t === 'toast' && msg.level !== 'info'))) return;
    this.record({ ...source(c), src: 'ws', type: 'ws.out', worker: msg.workerId, rid: msg.t === 'action.result' ? msg.requestId : undefined, d: msg });
  }
  worker(floor: string | undefined, info: WorkerInfo | string) {
    if (!this.enabled) return;
    const worker = typeof info === 'string' ? info : info.id;
    const before = this.workers.get(worker);
    const ctx = this.context.getStore();
    const w = typeof info === 'string' ? before : info;
    if (!w) return;
    const from = before?.status;
    const to = typeof info === 'string' ? undefined : info.status;
    if (!to) this.workers.delete(worker);
    else this.workers.set(worker, { ...w });
    if (from === to) return;
    const event = !to ? 'dismissed' : !from ? (w.sessionId ? 'resumed' : 'spawned') : to === 'starting' ? 'resumed' : to === 'done' ? 'turn_done' : to === 'exited' || to === 'needs_input' ? to : 'status';
    const d = { event, from, to, by: ctx?.by ?? 'agent', name: w.name, kind: w.kind, model: w.activeModel ?? w.model, effort: w.activeEffort ?? w.effort, lead: w.lead, sessionId: w.sessionId, prompt: w.prompt, exitCode: w.exitCode };
    this.record({ src: 'server', surface: ctx?.surface ?? 'agent', type: 'worker.lifecycle', worker, floor, d });
    if (to) this.record({ src: 'ws', surface: 'office', type: 'ws.out', worker, floor, d: { t: 'worker.update', worker: { ...w } } });
  }
  hook(worker: WorkerInfo, floor: string | undefined, hook: string, payload: unknown) {
    this.record({
      src: 'server',
      surface: 'agent',
      type: 'worker.lifecycle',
      worker: worker.id,
      floor,
      d: { event: 'hook', by: 'agent', hook, payload, sessionId: worker.sessionId, model: worker.activeModel ?? worker.model, effort: worker.activeEffort ?? worker.effort, lead: worker.lead },
    });
  }
}
