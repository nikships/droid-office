import type { ClientMsg } from '../../shared/protocol.js';
import type { Floor } from '../floor.js';
import type { Client } from './client.js';

export type MessageHandler = (c: Client, msg: ClientMsg) => void;

/** A single dispatch's receipts, refusal and guest audit bookkeeping. */
export interface WsAction {
  c: Client;
  who: string;
  requestId?: string;
  here(): Floor | undefined;
  done(error?: string, workerId?: string, note?: string, code?: string): void;
  refuse(error: string | undefined): void;
  stop(error: string): void;
  defer(): void;
  unanswered(): void;
  auditOutcome(): (error?: string) => void;
}

export type WsDomain = (action: WsAction, msg: ClientMsg) => void;
