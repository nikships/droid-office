import { Engine } from './rust-engine.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { PROMPT_IMAGE_ID, PROMPT_IMAGES_MAX } from '../shared/drops.js';
import type { WorkerInfo } from '../shared/protocol.js';
import { validateGrokWebhookUrl, type RemoteMcpGrokBot, type RemoteMcpKey, type RemoteMcpWebhookDelivery } from '../shared/remote-mcp.js';
import type { GrokBotCredentials } from './grok-webhook.js';
import { restoreStoredImages, type StoredImageMeta } from './office-images.js';
export const MAX_KEYS = 10;
export const GROK_BOTS_FILE = 'remote-grok-bots.json';
const storedImageSchema = z.object({
  id: z.string().regex(PROMPT_IMAGE_ID),
  name: z.string().min(1).max(256),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']),
  bytes: z.number().int().positive(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  cardId: z.string().max(64).optional(),
  ref: z.string().max(256).optional(),
  kind: z.enum(['attachment', 'content', 'picture', 'render', 'thread']).optional(),
});
const messageSchema = z.object({ id: z.string(), at: z.number(), text: z.string().max(24_000), floor: z.string().optional(), images: z.array(storedImageSchema).max(PROMPT_IMAGES_MAX).optional() });
const tokenSchema = z.string().regex(/^[a-f0-9]{64}$/);
const keySchema = z.object({ id: z.string(), name: z.string().min(1).max(60), token: tokenSchema, createdAt: z.number(), lastUsedAt: z.number().optional() });
const grokBotSchema = z.object({ webhookUrl: z.string().min(1).max(2000), webhookToken: z.string().min(1).max(1000) });
const savedSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(60),
  createdAt: z.number(),
  token: tokenSchema,
  lastUsedAt: z.number().optional(),
  keys: z.array(keySchema).max(MAX_KEYS).optional(),
  grokBot: grokBotSchema.optional(),
  inbox: z.array(messageSchema).max(500),
});
type SavedRemote = z.infer<typeof savedSchema>;
type Reported = { status: 'idle' | 'working' | 'done'; activity?: string };
export type RemoteMessage = z.infer<typeof messageSchema>;
export type RemoteKeyId = 'main' | (string & {});
export type RemoteKey = Omit<RemoteMcpKey, 'connection'>;
export type GrokBotInput = { webhookUrl: string; webhookToken?: string };
function parseWebhookToken(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > 1000 || /[\r\n]/.test(trimmed)) throw new Error('Invalid webhook bearer token');
  return trimmed;
}
function parseGrokBot(input: GrokBotInput, existingToken?: string): GrokBotCredentials {
  const checked = validateGrokWebhookUrl(input.webhookUrl);
  if ('error' in checked) throw new Error(checked.error);
  const token = parseWebhookToken(input.webhookToken) ?? existingToken;
  if (!token) throw new Error('Enter the Grok Bot webhook bearer token');
  return { webhookUrl: checked.url, webhookToken: token };
}
export class RemoteWorkers {
  private readonly engine: Engine;
  constructor(
    readonly dataDir: string,
    private readonly changed: () => void = () => {},
  ) {
    const file = path.join(dataDir, 'remote-workers.json');
    const grokFile = path.join(dataDir, GROK_BOTS_FILE);
    let records: SavedRemote[];
    try {
      records = z.array(savedSchema).parse(JSON.parse(readFileSync(file, 'utf8')));
      if (new Set(records.map((r) => r.id)).size !== records.length) throw new Error('Duplicate remote worker identity');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Cannot read remote-workers.json; remote identities were not reset', { cause: err });
      records = [];
    }
    try {
      const sidecar = z.record(z.string(), grokBotSchema).parse(JSON.parse(readFileSync(grokFile, 'utf8')));
      records = records.map((r) => (!r.grokBot && sidecar[r.id] ? { ...r, grokBot: sidecar[r.id] } : r));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`Cannot read ${GROK_BOTS_FILE}; Grok Bot webhooks were not reset`, { cause: err });
    }
    this.engine = new Engine('workers', { kind: 'remote', dataDir, records });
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
    return this.call('add', { name, grokBot: grokBot ? parseGrokBot(grokBot) : undefined, now: Date.now() });
  }
  setGrokBot(id: string, grokBot: GrokBotInput | null) {
    if (!this.identity(id)) throw new Error('Remote worker was revoked');
    this.call('setGrokBot', { id, grokBot: grokBot === null ? null : parseGrokBot(grokBot, this.grokWebhook(id)?.webhookToken) });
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
