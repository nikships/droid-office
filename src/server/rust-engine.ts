// The shared event loop keeps references to live sockets, SDK objects and
// callbacks. Pass only protocol data to the independent Rust services.
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

type Service = { voiceMedia(): { frame(payload: string, bytes?: Buffer): Promise<string> }; call(action: string, payload: string): string; callBytes(action: string, payload: string, bytes?: Buffer): { meta: string; bytes: Buffer } };
type Bindings = {
  executeBytes(name: string, action: string, payload: string): Promise<{ meta: string; bytes: Buffer }>;
  SessionIndex: new (init: string) => { query(action: string, payload: string): Promise<string> };
  Service: new (name: string, init: string) => Service;
  execute(name: string, init: string, action: string, payload: string): Promise<string>;
};
const helpers = dirname(process.execPath);
const here = fileURLToPath(import.meta.url);
const packaged = basename(helpers) === 'Helpers' && basename(dirname(helpers)) === 'Contents';
const folder = packaged ? helpers : resolve(dirname(here), here.endsWith('.ts') ? '../../native/engine/build' : '../../../native/engine/build');
const bindings = createRequire(import.meta.url)(join(folder, 'office-engine.node')) as Bindings;
export function native<T>(): T {
  return bindings as T;
}
const encode = (data: unknown) => JSON.stringify(data ?? null);

export class Engine {
  private readonly service: Service;
  constructor(name: string, init?: unknown) {
    this.service = new bindings.Service(name, encode(init));
  }
  voiceMedia() {
    return this.service.voiceMedia();
  }
  callBytes<T>(action: string, payload: unknown, bytes?: Buffer): { meta: T; bytes: Buffer } {
    const result = this.service.callBytes(action, encode(payload), bytes);
    return { meta: JSON.parse(result.meta) as T, bytes: result.bytes };
  }
  call<T>(action: string, payload?: unknown): T {
    return JSON.parse(this.service.call(action, encode(payload))) as T;
  }
}

export async function execute<T>(name: string, init: unknown, action: string, payload?: unknown): Promise<T> {
  return JSON.parse(await bindings.execute(name, encode(init), action, encode(payload))) as T;
}

export class SessionIndex {
  private readonly index: InstanceType<Bindings['SessionIndex']>;
  constructor(init: unknown) {
    this.index = new bindings.SessionIndex(encode(init));
  }
  async query<T>(action: string, payload: unknown): Promise<T> {
    return JSON.parse(await this.index.query(action, encode(payload))) as T;
  }
}

export async function executeBytes<T>(name: string, action: string, payload: unknown): Promise<{ meta: T; bytes: Buffer }> {
  const result = await bindings.executeBytes(name, action, encode(payload));
  return { meta: JSON.parse(result.meta) as T, bytes: result.bytes };
}
