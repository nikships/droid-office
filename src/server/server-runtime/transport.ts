import { Engine } from '../rust-engine.js';
import { WebSocket } from 'ws';
import type { Floor } from '../floor.js';
import type { DevicesStore } from '../devices.js';
import type { WorkerManager } from '../workers.js';
import type { ServerMsg } from '../../shared/protocol.js';
import { guestOutbound, type GuestNamed, type GuestSendContext } from '../guest-policy.js';
import type { Client } from './client.js';
import { guestWorld } from './guest-gate.js';
const SLOW_CLIENT_BYTES = 8 * 1024 * 1024;
function observation(c: Client) {
  return { id: c.id, open: c.ws.readyState === WebSocket.OPEN, queued: c.ws.bufferedAmount, floor: c.floor, guest: !!c.guest };
}
type Recipients = { send: number[]; stale: number[]; dropped: boolean };
export function createClientTransport({ clients, floors, sent }: { clients: Map<string, Client>; floors: Map<string, Floor>; sent?(client: Client, message: ServerMsg): void }) {
  const protocol = new Engine('dispatch');
  const world = guestWorld(floors);
  const frameFor = (c: Client, msg: ServerMsg, ctx: Omit<GuestSendContext, 'here'>, shared: () => string): string | undefined => {
    if (!c.guest) return shared();
    const out = guestOutbound(c.guest, msg, { ...ctx, here: c.floor }, world);
    return out && JSON.stringify(out);
  };
  const sendFrame = (c: Client, frame: string) => c.ws.send(frame, { compress: frame.length >= 256 || Buffer.byteLength(frame) >= 256 });
  const sendTo = (c: Client, msg: ServerMsg) => {
    if (c.ws.readyState !== WebSocket.OPEN) return;
    const json = frameFor(c, msg, { via: 'direct' }, () => JSON.stringify(msg));
    if (json) void (sendFrame(c, json), sent?.(c, msg));
  };
  const fanout = (msg: ServerMsg, ctx: Omit<GuestSendContext, 'here'>, droppable: boolean, except?: string): boolean => {
    let json: string | undefined;
    const shared = () => (json ??= JSON.stringify(msg));
    const all = [...clients.values()];
    const { send, dropped } = protocol.call<Recipients>('delivery', { via: ctx.via, floor: ctx.floor, except, droppable, clients: all.map(observation) });
    for (const i of send) {
      const c = all[i];
      const frame = frameFor(c, msg, ctx, shared);
      if (frame) void (sendFrame(c, frame), sent?.(c, msg));
    }
    return dropped;
  };
  const broadcast = (msg: ServerMsg, except?: string, droppable = false, about?: readonly GuestNamed[]): boolean => fanout(msg, { via: 'all', ...(about ? { about } : {}) }, droppable, except);
  const toFloor = (floor: Floor, msg: ServerMsg, droppable = false, about?: readonly GuestNamed[]): boolean => fanout(msg, { via: 'floor', floor: floor.id, ...(about ? { about } : {}) }, droppable);
  const termEvent = (event: Extract<ServerMsg, { t: 'term.data' | 'term.geometry' }>, connectionIds: string[]) => {
    const all = connectionIds.map((id) => clients.get(id)).filter((c): c is Client => !!c);
    if (!all.length) return;
    const { send, stale } = protocol.call<Recipients>('delivery', { via: 'terminal', clients: all.map((c) => ({ ...observation(c), stale: c.stale.has(event.workerId) })) });
    for (const i of stale) all[i].stale.add(event.workerId);
    if (send.length) {
      const json = JSON.stringify(event);
      for (const i of send) sendFrame(all[i], json);
    }
  };
  const termData = (workerId: string, data: string, ids: string[]) => termEvent({ t: 'term.data', workerId, data }, ids);
  const termGeometry = (workerId: string, cols: number, rows: number, ids: string[]) => termEvent({ t: 'term.geometry', workerId, cols, rows }, ids);
  const offFloorThrottle = new Map<string, { lastAt: number; timer?: ReturnType<typeof setTimeout> }>();
  const clearOffFloorThrottle = (workerId: string) => void (clearTimeout(offFloorThrottle.get(workerId)?.timer), offFloorThrottle.delete(workerId));
  const flushOffFloorScreen = (floor: Floor, workerId: string) => {
    if (floors.get(floor.id) !== floor || floor.workers.get(workerId)?.status !== 'needs_input') return;
    const frame = floor.workers.fullScreen(workerId);
    if (!frame) return;
    const msg = { t: 'screen', workerId, ...frame, full: true } satisfies ServerMsg;
    let json: string | undefined;
    const shared = () => (json ??= JSON.stringify(msg));
    const all = [...clients.values()];
    const { send } = protocol.call<Recipients>('delivery', { via: 'away', floor: floor.id, droppable: true, clients: all.map(observation) });
    for (const i of send) {
      const c = all[i];
      const out = frameFor(c, msg, { via: 'floor', floor: floor.id }, shared);
      if (out) c.ws.send(out);
    }
  };
  const broadcastOffFloorScreen = (floor: Floor, workerId: string) => {
    const now = Date.now();
    const entry = offFloorThrottle.get(workerId);
    const elapsed = entry ? now - entry.lastAt : Infinity;
    if (elapsed >= 50) return clearTimeout(entry?.timer), offFloorThrottle.set(workerId, { lastAt: now }), flushOffFloorScreen(floor, workerId);
    if (entry?.timer) return;
    const timer = setTimeout(() => {
      const cur = offFloorThrottle.get(workerId);
      if (cur) void ((cur.timer = undefined), (cur.lastAt = Date.now()));
      flushOffFloorScreen(floor, workerId);
    }, 50 - elapsed);
    void (timer.unref(), offFloorThrottle.set(workerId, { lastAt: entry?.lastAt ?? now, timer }));
  };
  return {
    sendTo,
    broadcast,
    toFloor,
    termData,
    termGeometry,
    clearOffFloorThrottle,
    broadcastOffFloorScreen,
    clearOffFloorScreens() {
      for (const e of offFloorThrottle.values()) clearTimeout(e.timer);
      offFloorThrottle.clear();
    },
    startTimers(attachTerminal: (wid: string, c: Client) => ReturnType<WorkerManager['attach']>, devices: DevicesStore) {
      const resync = setInterval(() => {
        for (const c of clients.values()) {
          if (!c.stale.size || c.ws.bufferedAmount > SLOW_CLIENT_BYTES / 8) continue;
          for (const wid of c.stale) {
            const snap = c.attached.has(wid) ? attachTerminal(wid, c) : undefined;
            if (snap) sendTo(c, { t: 'term.snapshot', workerId: wid, ...snap });
            c.stale.delete(wid);
            if (c.ws.bufferedAmount > SLOW_CLIENT_BYTES / 8) break;
          }
        }
      }, 1000);
      const heartbeat = setInterval(() => {
        for (const c of clients.values()) {
          if (!c.isAlive) {
            c.ws.terminate();
            continue;
          }
          void ((c.isAlive = false), c.ws.ping());
          if (c.device) devices.seen(c.device);
        }
      }, 20_000);
      return () => (clearInterval(heartbeat), clearInterval(resync));
    },
  };
}
