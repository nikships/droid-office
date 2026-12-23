import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { TelemetryClientEvent, TelemetryState } from '../../shared/protocol.js';
import { telemetryOverride } from '../config.js';
import { Engine, execute } from '../rust-engine.js';

export type Surface = 'office' | 'dashboard' | 'mac-companion' | 'android' | 'agent' | 'guest';
export type Correlation = { cid?: string; aid?: string; rid?: string; worker?: string; floor?: string; sessionId?: string };
export type EventInput = Correlation & {
  src: 'server' | 'mcp' | 'ws' | 'ui' | 'desktop';
  surface: Surface;
  type: TelemetryClientEvent['type'] | 'mcp.request' | 'mcp.tool_call' | 'ws.action' | 'ws.input' | 'ws.out' | 'ws.session' | 'worker.lifecycle' | 'server.error' | 'desktop.error' | 'telemetry.meta';
  d: Record<string, unknown>;
};
export type TelemetryEvent = EventInput & { v: 1; id: string; at: string; boot: string; ms: number };
type Limits = { segmentBytes: number; maxBytes: number; days: number };
type Query = { command: string; worker?: string; aid?: string; session?: string; type?: string; until?: number };
type Progress = { pending?: boolean; bytes?: number; oldest?: string; error?: string };

export async function telemetryStatus(dataDir: string, override = telemetryOverride()): Promise<TelemetryState> {
  return execute('telemetry', { dataDir }, 'status', { override });
}
export async function* readTelemetry(dataDir: string, since = 0, query?: Query): AsyncGenerator<TelemetryEvent> {
  const reader = new Engine('telemetry', { dataDir, filter: { since, ...query } });
  while (true) {
    const event = reader.call<TelemetryEvent | null>('next');
    if (!event) return;
    yield event;
  }
}

// Diagnostic callbacks can carry cyclic objects and BigInts. Normalize only
// the JS-specific shapes here. Native code scrubs the complete recorded row.
function wireValue(value: unknown): unknown {
  const ancestors: object[] = [];
  return JSON.parse(
    JSON.stringify(value, function (_key, v: unknown) {
      if (v && typeof v === 'object') {
        while (ancestors.length && ancestors.at(-1) !== this) ancestors.pop();
        if (ancestors.includes(v)) return '[circular]';
        ancestors.push(v);
      }
      return typeof v === 'bigint' ? String(v) : v;
    }),
  );
}
export class TelemetryStore {
  readonly boot: string;
  private readonly service: Engine;
  private timer?: NodeJS.Timeout;
  private writing?: Promise<void>;
  constructor(
    readonly state: TelemetryState,
    version: string,
    private readonly changed: () => void,
    limits?: Limits,
  ) {
    this.service = new Engine('telemetry', { dataDir: path.dirname(state.path), version, limits, on: state.on, locked: state.locked });
    this.boot = this.service.call('boot');
  }
  get depth() {
    return this.service.call<{ depth: number }>('stats').depth;
  }
  get dropped() {
    return this.service.call<{ dropped: number }>('stats').dropped;
  }
  control(msg: unknown) {
    return this.service.call<'open' | 'delete' | 'noop' | 'on' | 'off'>('control', msg);
  }
  prepare() {
    this.service.call('prepare');
  }
  async set(on: boolean, by: string) {
    this.service.call('set', { on, by });
  }
  event<T = void>(action: string, payload: unknown): T | undefined {
    if (!this.state.on) return;
    try {
      const result = this.service.call<T>(action, action === 'record' ? wireValue(payload) : payload);
      this.timer ??= setTimeout(() => void this.flush(), 250).unref();
      return result;
    } catch {
      // Recording must never change the outcome of a command or console call.
      this.service.call('drop');
    }
  }
  record(input: EventInput) {
    this.event('record', input);
  }
  mark(event: string) {
    this.event('mark', event);
  }
  fatal(input: EventInput) {
    try {
      this.service.call('fatal', wireValue(input));
    } catch {
      /* Never interfere with the original exception. */
    }
  }
  private update(result: Progress) {
    this.state.error = result.error;
    if (result.bytes !== undefined) {
      this.state.bytes = result.bytes;
      this.state.oldest = result.oldest;
    }
  }
  private async wait(result: Progress) {
    while (result.pending) {
      await delay(5);
      result = this.service.call<Progress>('poll');
    }
    this.update(result);
  }
  async flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    while (this.writing) await this.writing;
    const progress = this.service.call<Progress | null>('flush');
    if (!progress) return;
    this.writing = this.wait(progress).finally(() => {
      this.writing = undefined;
      this.changed();
    });
    await this.writing;
  }
  async clear() {
    clearTimeout(this.timer);
    this.timer = undefined;
    await this.writing;
    this.update(this.service.call('clear'));
  }
}
