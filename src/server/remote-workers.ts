import { Engine } from './rust-engine.js';
import type { WorkerInfo } from '../shared/protocol.js';
import type { RemoteMcpGrokBot, RemoteMcpKey, RemoteMcpWebhookDelivery } from '../shared/remote-mcp.js';
import type { GrokBotCredentials } from './grok-webhook.js';
import { restoreStoredImages, type StoredImageMeta } from './office-images.js';
export const MAX_KEYS = 10;
export const GROK_BOTS_FILE = 'remote-grok-bots.json';
type Reported = { status: 'idle' | 'working' | 'done'; activity?: string };
export type RemoteMessage = { id: string; at: number; text: string; floor?: string; images?: StoredImageMeta[] };
export type RemoteKeyId = 'main' | (string & {});
export type RemoteKey = Omit<RemoteMcpKey, 'connection'>;
export type GrokBotInput = { webhookUrl: string; webhookToken?: string };
export class RemoteWorkers {
  private readonly engine: Engine;
  constructor(
    readonly dataDir: string,
    private readonly changed: () => void = () => {},
  ) {
    this.engine = new Engine('remote', { dataDir });
  }
  private call<T>(action: string, payload?: unknown): T {
    const { changed, value } = this.engine.call<{ changed: boolean; value: T }>(action, payload);
    if (changed) this.changed();
    return value;
  }
  list() {
    return this.call<{ id: string; name: string; createdAt: number; lastUsedAt?: number; keys: RemoteKey[]; grokBot?: RemoteMcpGrokBot; unread: number }[]>('list');
  }
  isGrokBot(id: string): boolean {
    return this.call('isGrokBot', { id });
  }
  hasGrokBots(): boolean {
    return this.call('hasGrokBots');
  }
  grokWebhook(id: string): GrokBotCredentials | undefined {
    return this.call<GrokBotCredentials | null>('webhook', { id }) ?? undefined;
  }
  recordDelivery(id: string, delivery: RemoteMcpWebhookDelivery) {
    this.call('delivery', { id, delivery });
  }
  token(id: string, key: RemoteKeyId = 'main'): string | undefined {
    return this.call<string | null>('token', { id, key }) ?? undefined;
  }
  workers(): WorkerInfo[] {
    return this.call('workers');
  }
  lastUsedAt(id: string): number | undefined {
    return this.call<number | null>('lastUsedAt', { id }) ?? undefined;
  }
  report(id: string, status: Reported['status'], activity?: string) {
    this.call('report', { id, status, activity });
  }
  identity(id: string): WorkerInfo | undefined {
    return this.call<WorkerInfo | null>('identity', { id }) ?? undefined;
  }
  resolve(token: string): { id: string; key: RemoteKeyId } | undefined {
    return this.call<{ id: string; key: RemoteKeyId } | null>('resolve', { token }) ?? undefined;
  }
  touch(id: string, key: RemoteKeyId, now = Date.now()) {
    this.call('touch', { id, key, now });
  }
  addKey(id: string, name: string): { key: RemoteKey; token: string } {
    return this.call('addKey', { id, name, now: Date.now() });
  }
  revokeKey(id: string, key: string) {
    this.call('revokeKey', { id, key });
  }
  add(name: string, grokBot?: GrokBotInput): { worker: WorkerInfo; token: string } {
    return this.call('add', { name, grokBot, now: Date.now() });
  }
  setGrokBot(id: string, grokBot: GrokBotInput | null) {
    this.call('setGrokBot', { id, grokBot });
  }
  rotate(id: string): string {
    return this.call('rotate', { id });
  }
  remove(id: string) {
    this.call('remove', { id });
  }
  enqueueMessage(id: string, text: string, floor?: string, images?: readonly StoredImageMeta[]): { message?: RemoteMessage; error?: string } {
    try {
      return this.call('enqueue', { id, text, floor, images: restoreStoredImages(images), now: Date.now() });
    } catch {
      return { error: 'Could not save the remote message; it was not delivered' };
    }
  }
  enqueue(id: string, text: string, floor?: string): string | undefined {
    return this.enqueueMessage(id, text, floor).error;
  }
  inbox(id: string, ack: readonly string[] = [], limit = 50, onlyIds?: ReadonlySet<string>): { messages: (RemoteMessage & { acked?: boolean })[]; remaining: number } {
    return this.call('inbox', { id, ack, limit, only: onlyIds && [...onlyIds] });
  }
}
