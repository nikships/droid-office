import { Engine } from './rust-engine.js';
import path from 'node:path';
import { CLOUD_SCREEN_COLS, CLOUD_SCREEN_ROWS, type CloudScreenFrame } from '../shared/cloud-screen.js';
import type { CloudTurn, CloudWorker } from '../shared/factory-cloud.js';
import type { AgentEffort, WorkerInfo, WorkerStatus } from '../shared/protocol.js';

import { DESK_BY_ID } from '../shared/layout.js';
import { DropStore } from './drops.js';
export type CloudSeating = { deskTaken(deskId: string): boolean; names(): Iterable<string>; liveNamesElsewhere?(): Iterable<string>; allNamesElsewhere?(): Iterable<string>; pool: { names: readonly string[]; colors: readonly string[] } };
export type CloudEvents = { update(info: WorkerInfo): void; remove(workerId: string): void; screen?(workerId: string, frame: CloudScreenFrame): void; watches?(clientId: string): boolean };
export type NewCloudWorker = { deskId: string; by: string; sessionId: string; cloud: CloudWorker; prompt?: string; model?: string; effort?: AgentEffort; task?: WorkerInfo['task'] };
type Seen = { count: number; updatedAt: number };
export class CloudWorkers {
  private readonly engine: Engine;
  // Retain the object references used by the floor and the stream callbacks.
  // Authoritative worker, subscriber and pending request state lives in Rust.
  private readonly views = new Map<string, WorkerInfo>();
  readonly drops: DropStore;
  constructor(
    readonly dataDir: string,
    private seating: CloudSeating,
    private events: CloudEvents,
  ) {
    this.drops = new DropStore(dataDir);
    this.engine = new Engine('factory', { cloudFile: path.join(dataDir, 'cloud-workers.json'), desks: [...DESK_BY_ID.values()].map(({ id, beanbag }) => ({ id, beanbag })), cols: CLOUD_SCREEN_COLS, rows: CLOUD_SCREEN_ROWS });
    for (const info of this.engine.call<WorkerInfo[]>('cloud.list')) this.views.set(info.id, info);
  }
  private project(update: WorkerInfo) {
    const prior = this.views.get(update.id);
    if (prior) {
      for (const key of Object.keys(prior)) if (!Object.hasOwn(update, key)) Reflect.deleteProperty(prior, key);
      Object.assign(prior, update);
    } else this.views.set(update.id, update);
    this.events.update({ ...update });
    return prior ?? update;
  }
  apply<T = unknown>(id: string, op: string, data: Record<string, unknown> = {}): T | undefined {
    const reply = this.engine.call<{ result: T; update?: WorkerInfo } | null>(`cloud.${op}`, { ...data, id, wall: Date.now() });
    if (reply?.update) this.project(reply.update);
    return reply?.result ?? undefined;
  }
  list() {
    return [...this.views.values()];
  }
  get hiring() {
    return this.engine.call<boolean>('cloud.hiring');
  }
  stop() {
    this.engine.call('cloud.stop');
    this.views.clear();
  }
  get(id: string) {
    return this.views.get(id);
  }
  turn(id: string) {
    return this.engine.call<CloudTurn | null>('cloud.turn', { id }) ?? undefined;
  }
  deskTaken(desk: string) {
    return this.engine.call<boolean>('cloud.taken', { desk });
  }
  names() {
    return this.list().map((w) => w.name);
  }
  private reserve(desk: string, hold: boolean) {
    const occupied = DESK_BY_ID.has(desk) && !this.deskTaken(desk) && this.seating.deskTaken(desk);
    return this.engine.call<string | null>('cloud.reserve', { desk, hold, occupied }) ?? undefined;
  }
  seatRefusal(desk: string) {
    return this.reserve(desk, false);
  }
  hold(desk: string) {
    return this.reserve(desk, true);
  }
  release(desk: string) {
    this.engine.call('cloud.release', { desk });
  }
  add(worker: NewCloudWorker) {
    return this.project(
      this.engine.call<WorkerInfo>('cloud.add', {
        worker,
        wall: Date.now(),
        pool: this.seating.pool,
        here: [...this.seating.names()],
        live: [...(this.seating.liveNamesElsewhere?.() ?? [])],
        elsewhere: [...(this.seating.allNamesElsewhere?.() ?? [])],
      }),
    );
  }
  update(id: string, fn: (info: WorkerInfo, w: { turn: CloudTurn; seen?: Seen }) => void) {
    const info = this.get(id);
    if (!info) return;
    const w = { turn: this.turn(id) ?? {}, seen: this.seen(id) };
    fn(info, w);
    this.apply(id, 'update', { info, ...w });
    return info;
  }
  polled(id: string, seen: Seen | undefined, turn: CloudTurn, at: number) {
    this.apply(id, 'polled', { seen, turn, now: at });
  }
  polledAt(id: string) {
    return this.engine.call<number | null>('cloud.polledAt', { id }) ?? 0;
  }
  seen(id: string) {
    return this.engine.call<Seen | null>('cloud.seen', { id }) ?? undefined;
  }
  setScreen(id: string, frame: CloudScreenFrame) {
    if (this.engine.call<boolean>('cloud.screen', { id, frame })) this.events.screen?.(id, frame);
  }
  fullScreens() {
    return this.engine.call<{ workerId: string; frame: CloudScreenFrame }[]>('cloud.screens');
  }
  setStatus(id: string, status: WorkerStatus) {
    this.apply(id, 'status', { status });
  }
  remove(id: string) {
    const info = this.engine.call<WorkerInfo | null>('cloud.remove', { id });
    if (!info) return;
    this.views.delete(id);
    this.drops.remove(id);
    this.events.remove(id);
    return info;
  }
  attach(id: string, client: string, watch = this.events.watches?.(client) ?? true) {
    return this.apply<boolean>(id, 'attach', { client, watch }) ?? false;
  }
  detach(id: string, client: string) {
    this.apply(id, 'detach', { client });
  }
  detachAll(client: string) {
    for (const info of this.engine.call<WorkerInfo[]>('cloud.detachAll', { client })) this.project(info);
  }
  busy(now: number) {
    return this.engine.call<boolean>('cloud.busy', { now });
  }
  waiting(id: string) {
    return this.engine.call<boolean>('cloud.waiting', { id });
  }
  recheck(id: string) {
    this.engine.call('cloud.recheck', { id });
  }
  paint() {
    return this.engine.call<string[]>('cloud.paint');
  }
}
