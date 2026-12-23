import { Engine } from '../rust-engine.js';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { PRESENT_PLACEMENTS, type ServerMsg, type ClientMsg, type PresentPlacement } from '../../shared/protocol.js';
import { findCard } from '../../shared/whiteboard.js';
import type { Floor } from '../floor.js';
import type { Subagents } from '../subagents.js';
import type { Client, SendTo } from './client.js';
export const PRESENT_CARD_COOLDOWN_MS = 30_000;
export const PRESENT_FLOOR_COOLDOWN_MS = 10_000;
export const PRESENT_RECEIPT_MS = 1_500;
export type PresentCaller = { id: string; name: string; color: string };
type NotSent = { status: 'off' } | { status: 'no_companion' } | { status: 'suppressed'; scope: 'card' | 'floor' };
export type PresentResult = { status: 'sent'; placement: PresentPlacement } | NotSent;
type Receipt = Extract<ClientMsg, { t: 'whiteboard.receipt' }>;
export type WhiteboardPresenter = {
  present(floor: { id: string; name: string }, card: string, caller: PresentCaller): Promise<PresentResult>;
  receive(client: Client, msg: Receipt): void;
  queuePending(floor: { id: string; name: string }, card: string, caller: PresentCaller): void;
  flushPending(floorId: string, card: string): NotSent | { status: 'sent' } | undefined;
  dropPending(floorId: string, card: string): boolean;
  clearPending(): void;
  dropFloor(floorId: string): void;
};
export function createWhiteboardPresenter({
  subagents,
  clients,
  sendTo,
  hasCard,
  now = Date.now,
}: {
  subagents: Pick<Subagents, 'settings'>;
  clients: ReadonlyMap<string, Client>;
  sendTo: SendTo;
  hasCard?: (floorId: string, card: string) => boolean;
  now?: () => number;
}): WhiteboardPresenter {
  const policy = new Engine('canvas', { placements: PRESENT_PLACEMENTS, cardMs: PRESENT_CARD_COOLDOWN_MS, floorMs: PRESENT_FLOOR_COOLDOWN_MS });
  // Distinguish replacement connections even when their public IDs match.
  const tokens = new WeakMap<Client, number>();
  let serial = 0;
  function tab(c: Client) {
    if (!tokens.has(c)) tokens.set(c, ++serial);
    return { token: tokens.get(c), dashboard: !!c.dashboard, guest: !!c.guest, phone: !!c.phoneSizes, open: c.ws.readyState === WebSocket.OPEN, floor: c.floor };
  }
  const receipts = new Map<string, (placement: PresentPlacement) => void>();
  function collect(receipt: string) {
    return new Promise<PresentPlacement>((resolve) => {
      const timer = setTimeout(() => finish(policy.call<PresentPlacement>('present.timeout', { receipt })), PRESENT_RECEIPT_MS);
      const finish = (placement: PresentPlacement) => {
        clearTimeout(timer);
        receipts.delete(receipt);
        resolve(placement);
      };
      receipts.set(receipt, finish);
    });
  }
  function dispatch(floor: string, card: string, caller: PresentCaller, receipt?: string): NotSent | { status: 'sent'; placement?: Promise<PresentPlacement> } {
    const connections = [...clients.values()];
    const result = policy.call<NotSent | { status: 'sent'; recipients: number[]; msg: Extract<ServerMsg, { t: 'whiteboard.present' }> }>('present.dispatch', {
      floor,
      card,
      caller: { id: caller.id, name: caller.name, color: caller.color },
      enabled: subagents.settings.presentCards,
      now: now(),
      receipt,
      clients: connections.map(tab),
    });
    if (result.status !== 'sent') return result;
    const placement = receipt && collect(receipt);
    for (const i of result.recipients) sendTo(connections[i], result.msg);
    return placement ? { status: 'sent', placement } : { status: 'sent' };
  }
  return {
    async present(floor, card, caller) {
      const out = dispatch(floor.id, card, caller, randomUUID());
      return out.status === 'sent' ? { status: 'sent', placement: (await out.placement) ?? 'unknown' } : out;
    },
    receive(client, msg) {
      const finish = receipts.get(msg.receipt);
      if (!finish || clients.get(client.id) !== client) return;
      const placement = policy.call<PresentPlacement | null>('present.receive', { receipt: msg.receipt, placement: msg.placement, client: tab(client) });
      if (placement) finish(placement);
    },
    queuePending: (floor, card, caller) => void policy.call('present.queue', { floor: floor.id, card, caller: { id: caller.id, name: caller.name, color: caller.color } }),
    flushPending(floor, card) {
      const caller = policy.call<PresentCaller | null>('present.take', { floor, card });
      if (!caller || (hasCard && !hasCard(floor, card))) return;
      return dispatch(floor, card, caller);
    },
    dropPending: (floor, card) => policy.call<boolean>('present.drop', { floor, card }),
    clearPending: () => void policy.call('present.clear'),
    dropFloor: (floor) => void policy.call('present.dropFloor', { floor }),
  };
}
export const floorHasCard = (floors: ReadonlyMap<string, Floor>, floorId: string, card: string): boolean => Boolean(floors.get(floorId) && findCard(floors.get(floorId)!.whiteboard.board, card));
