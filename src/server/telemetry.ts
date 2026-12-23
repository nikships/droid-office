import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ClientMsg, ServerMsg, TelemetryClientEvent, TelemetryState, WorkerInfo } from '../shared/protocol.js';
import type { Client } from './server-runtime/client.js';
import { observeDiagnostics } from './telemetry/diagnostics.js';
import { type Correlation, type EventInput, type Surface, TelemetryStore, telemetryStatus } from './telemetry/store.js';

type Context = Correlation & { by: 'owner' | 'guest' | 'agent' | 'mcp'; surface?: Surface };
type Action = { keys: Correlation & { surface: Surface }; before?: unknown };
type Options = {
  dataDir: string;
  override?: boolean;
  version: string;
  changed(state: TelemetryState): void;
  clients(): number;
  workers(): WorkerInfo[];
};
const source = (c: Client) => ({ cid: c.id, floor: c.floor ?? undefined, surface: c.surface ?? 'office', guest: !!c.guest });
const workerState = ({ id, kind, name, status, lead, sessionId, exitCode }: WorkerInfo) => ({ id, kind, name, status, lead, sessionId, exitCode });

export class Telemetry {
  private readonly context = new AsyncLocalStorage<Context>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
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
        telemetry.store.prepare();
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
  private enable(event: string) {
    this.state.on = true;
    this.state.error = undefined;
    this.store.mark(event);
    this.detach = observeDiagnostics(
      this.store,
      () => ({ clients: this.options.clients(), statuses: this.options.workers().map((w) => w.status) }),
      (input) => this.record(input),
    );
  }
  private disable(event: string) {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.store.event('disable', event);
    this.state.on = false;
    this.detach?.();
    this.detach = undefined;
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
    const action = this.store.control(msg);
    if (action === 'open') {
      await promisify(execFile)(process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open', [this.state.path], { timeout: 5000 });
      return;
    }
    if (action === 'noop') return;
    if (action === 'delete') {
      if (this.enabled) {
        await this.store.set(false, by);
        this.disable('off');
      }
      await this.store.clear();
      return;
    }
    if (action === 'on') this.store.prepare();
    await this.store.set(action === 'on', by);
    if (action === 'on') {
      this.enable('on');
      this.store.event('enable', this.options.workers().map(workerState));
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
    const { cid, aid, rid, worker, floor, sessionId } = ctx;
    this.store.record({ cid, aid, rid, worker, floor, sessionId, ...input });
  }
  batch(c: Client, events: TelemetryClientEvent[]) {
    if (!this.enabled || !Array.isArray(events)) return;
    this.store.event('batch', { client: source(c), events: events.slice(0, 128) });
  }
  session(c: Client, event: 'open' | 'reconnect' | 'close', closeCode?: number, reason?: string) {
    if (!this.enabled) return;
    this.store.event('session', { client: { ...source(c), phone: !!c.phoneSizes, openedAt: c.openedAt, linkId: c.guest?.linkId, label: c.guest?.label }, event, closeCode, reason });
  }
  action(c: Client, msg: ClientMsg, handle: (finish?: (error?: string, worker?: string) => void) => void) {
    if (!this.enabled) return handle();
    const start = performance.now();
    const action = this.store.event<Action | null>('begin', { client: source(c), msg });
    if (!action) return handle();
    let settled = false;
    const finish = (error?: string, worker?: string) => {
      if (settled || !this.enabled) return;
      settled = true;
      const key = this.store.event<string | null>('finish', { action, msg, error, worker, start, durationMs: performance.now() - start });
      if (!key) return;
      clearTimeout(this.timers.get(key));
      this.timers.set(
        key,
        setTimeout(() => {
          this.timers.delete(key);
          this.store.event('end', key);
        }, 750).unref(),
      );
    };
    this.run({ ...action.keys, by: c.guest ? 'guest' : 'owner' }, () => handle(finish));
  }
  out(c: Client, msg: ServerMsg) {
    // Don't serialize terminal screens or thread snapshots on the hot path.
    if (!this.enabled || (msg.t !== 'action.result' && msg.t !== 'toast')) return;
    this.store.event('out', { client: source(c), msg, ctx: this.context.getStore() });
  }
  worker(floor: string | undefined, info: WorkerInfo | string) {
    if (!this.enabled) return;
    this.store.event('worker', { floor, info: typeof info === 'string' ? info : workerState(info), ctx: this.context.getStore() });
  }
}
