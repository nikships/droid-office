import { Engine } from './rust-engine.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DROP_MAX_BYTES, PROMPT_IMAGE_ID, PROMPT_IMAGES_MAX } from '../shared/drops.js';
import type { Card, FileRef } from '../shared/whiteboard.js';
import type { ThreadEntry, ThreadImage } from '../shared/worker-thread.js';
import { dropName, type DropStore } from './drops.js';
import { sendResponse } from './office-mcp/node-http.js';
import { DROP_IMAGE_ID } from './thread-images.js';
import type { WhiteboardStore } from './whiteboard.js';
import { cardFolderName } from './whiteboard/card-files.js';
import type { CardOut } from './whiteboard-agent.js';
export const OFFICE_IMAGES_PATH = '/office/images';
const limits = { limit: DROP_MAX_BYTES, maxImages: PROMPT_IMAGES_MAX };
const policy = new Engine('images', limits);
const OFFICE_MCP_WORKER_HEADER = 'x-droid-office-worker-id';
export const UPLOAD_WIRE_MAX = Math.ceil((DROP_MAX_BYTES * 4) / 3) + 128 * 1024;
export type OfficeImageKind = 'attachment' | 'content' | 'picture' | 'render' | 'thread';
export type StoredImageMeta = { id: string; name: string; mimeType: ThreadImage['type']; bytes: number; width?: number; height?: number; cardId?: string; ref?: string; kind?: OfficeImageKind };
export type OfficeImageRef = StoredImageMeta & { url?: string };
export type StoredOfficeImage = StoredImageMeta & { body: Buffer; ext: string; file: string };
export type OfficeImageStoreOptions = { origin?: () => string | undefined; maxCount?: number; maxBytes?: number };
function normalizeOrigin(origin: string | undefined): string | undefined {
  const trimmed = origin?.trim().replace(/\/+$/, '');
  return trimmed ? trimmed : undefined;
}
// Share Unicode filename normalization with drops. The native store verifies
// the resulting stem and chooses an extension from the image signature.
function imageStem(raw?: string): string | undefined {
  const name = raw?.trim();
  return name ? dropName(name, 'image/png').replace(/\.[^.]*$/, '') || 'image' : undefined;
}
function safeHeaderFilename(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length && out.length < 200; i++) {
    const code = raw.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f && code !== 0x22 && code !== 0x5c) out += raw[i];
  }
  return out || 'image';
}
export function withImageOrigin(list: readonly StoredImageMeta[] | undefined, origin?: string): OfficeImageRef[] | undefined {
  if (!list?.length) return undefined;
  const base = normalizeOrigin(origin);
  return list.map((img): OfficeImageRef => {
    const { url: _stale, ...rest } = img as OfficeImageRef;
    const validId = PROMPT_IMAGE_ID.test(rest.id);
    return { ...rest, ...(base && validId ? { url: `${base}${OFFICE_IMAGES_PATH}/${rest.id}` } : {}) };
  });
}
export class OfficeImageStore {
  private readonly state: Engine;
  private originFn?: () => string | undefined;
  constructor(dataDir: string, opts: OfficeImageStoreOptions = {}) {
    this.state = new Engine('images', { ...limits, dataDir, maxCount: opts.maxCount, maxBytes: opts.maxBytes });
    this.originFn = opts.origin;
  }
  setOrigin(origin: (() => string | undefined) | undefined): void {
    this.originFn = origin;
  }
  origin(): string | undefined {
    return normalizeOrigin(this.originFn?.());
  }
  urlFor(id: string, originOverride?: string): string | undefined {
    if (!PROMPT_IMAGE_ID.test(id)) return undefined;
    const base = normalizeOrigin(originOverride) ?? this.origin();
    return base ? `${base}${OFFICE_IMAGES_PATH}/${id}` : undefined;
  }
  withUrl(meta: StoredImageMeta, originOverride?: string): OfficeImageRef {
    const { url: _stale, ...rest } = meta as OfficeImageRef;
    const url = this.urlFor(rest.id, originOverride);
    return { ...rest, ...(url ? { url } : {}) };
  }
  withUrls(list: readonly StoredImageMeta[] | undefined, originOverride?: string): OfficeImageRef[] | undefined {
    return !list?.length ? undefined : list.map((item) => this.withUrl(item, originOverride));
  }
  put(body: Buffer, rawName?: string, extra?: Pick<StoredImageMeta, 'cardId' | 'ref' | 'kind'>): { ok: true; image: StoredImageMeta } | { ok: false; status: number; error: string; code: string } {
    return this.state.callBytes<ReturnType<OfficeImageStore['put']>>('put', { ...extra, stem: imageStem(rawName) }, body).meta;
  }
  get(id: string): StoredOfficeImage | undefined {
    const { meta, bytes } = this.state.callBytes<Omit<StoredOfficeImage, 'body'> | null>('get', id);
    return meta ? { ...meta, body: bytes } : undefined;
  }
  has(id: string): boolean {
    return this.state.call('has', id);
  }
  collectCardImages(whiteboard: WhiteboardStore, card: CardOut | Card, opts?: { pngTiles?: readonly string[]; pngRev?: number }): StoredImageMeta[] {
    const out: StoredImageMeta[] = [];
    const seen = new Set<string>();
    const addBlob = (hash: string, rawName: string, kind: OfficeImageKind, ref: string) => {
      const bytes = whiteboard.readBlob(hash);
      if (!bytes) return;
      const stored = this.put(bytes, rawName, { cardId: card.id, kind, ref });
      if (!stored.ok) return;
      const dedupeKey = `${stored.image.id}:${kind}:${ref}`;
      if (seen.has(dedupeKey)) return;
      void (seen.add(dedupeKey), out.push(stored.image));
    };
    if (card.content) for (const [relPath, fileRef] of Object.entries(card.content.files as Record<string, FileRef>)) addBlob(fileRef.hash, path.basename(relPath) || 'image', 'content', relPath);
    for (const pic of card.pictures) addBlob(pic.file.hash, `${card.id}-${pic.id}`, 'picture', pic.id);
    if (opts?.pngTiles?.length)
      opts.pngTiles.forEach((base64, idx) => {
        const bytes = Buffer.from(base64, 'base64');
        const ref = `tile-${idx + 1}`;
        const stored = this.put(bytes, `${card.id}-rev${opts.pngRev ?? 0}-${ref}.png`, { cardId: card.id, kind: 'render', ref });
        if (!stored.ok) return;
        const dedupeKey = `${stored.image.id}:render:${ref}`;
        if (seen.has(dedupeKey)) return;
        void (seen.add(dedupeKey), out.push(stored.image));
      });
    return out;
  }
  async collectThreadImages(entries: readonly ThreadEntry[], loader: { dropPicture(name: string): { body: Buffer } | undefined; sessionPicture(imageId: string): Promise<{ body: Buffer } | undefined> }): Promise<StoredImageMeta[]> {
    const out: StoredImageMeta[] = [];
    const seen = new Set<string>();
    for (const entry of entries) {
      if (!entry.images?.length) continue;
      for (const img of entry.images) {
        if (out.length >= PROMPT_IMAGES_MAX || seen.has(img.id)) continue;
        seen.add(img.id);
        const drop = DROP_IMAGE_ID.exec(img.id)?.[1];
        const loaded = drop ? loader.dropPicture(drop) : await loader.sessionPicture(img.id);
        if (!loaded) continue;
        const stored = this.put(loaded.body, drop ?? `thread-${entry.seq}`, { kind: 'thread', ref: img.id });
        if (stored.ok) out.push(stored.image);
      }
    }
    return out;
  }
  ingestWorkerReportImages(opts: {
    explicit?: readonly string[];
    text?: string;
    cwd: string;
    floorDir: string;
    workerId: string;
    drops?: Pick<DropStore, 'stagedPicture'>;
    whiteboard?: WhiteboardStore;
  }): { ok: true; images: StoredImageMeta[] } | { ok: false; error: string } {
    const out: StoredImageMeta[] = [];
    const seenIds = new Set<string>();
    const pushUnique = (meta: StoredImageMeta) => {
      if (out.length >= PROMPT_IMAGES_MAX) return;
      const key = `${meta.id}:${meta.cardId ?? ''}:${meta.ref ?? ''}`;
      if (seenIds.has(key)) return;
      void (seenIds.add(key), out.push(meta));
    };
    const roots = [opts.cwd, opts.floorDir, os.tmpdir()];
    const boardCards = opts.whiteboard?.board.cards ?? [];
    const cardMap = new Map(boardCards.map((c) => [c.id, c]));
    for (const raw of opts.explicit ?? []) {
      const item = raw.trim();
      if (!item) continue;
      if (out.length >= PROMPT_IMAGES_MAX) return { ok: false, error: `At most ${PROMPT_IMAGES_MAX} images can be attached at once.` };
      if (PROMPT_IMAGE_ID.test(item)) {
        const existing = this.state.call<StoredImageMeta | null>('stored', item);
        if (existing) {
          pushUnique(existing);
          continue;
        }
        const staged = opts.drops?.stagedPicture(item);
        if (staged) {
          const saved = this.put(staged.body, `image${staged.ext}`, { kind: 'attachment' });
          if (!saved.ok) return { ok: false, error: saved.error };
          pushUnique(saved.image);
          continue;
        }
        return { ok: false, error: `Unknown image id ${item}. Pass a valid image id, Whiteboard card id, or local image file path.` };
      }
      const card = cardMap.get(item);
      if (card && opts.whiteboard) {
        const cardImgs = this.collectCardImages(opts.whiteboard, card);
        if (!cardImgs.length) return { ok: false, error: `Whiteboard card ${item} contains no PNG, JPEG, GIF or WebP images (use png: true in whiteboard_read to render HTML/Markdown cards).` };
        for (const img of cardImgs) pushUnique(img);
        continue;
      }
      const file = path.resolve(opts.cwd, item);
      const result = this.state.call<{ ok: true; image: StoredImageMeta } | { ok: false; error: string }>('ingest', {
        path: file,
        item,
        roots,
        worker: opts.workerId,
        card: cardFolderName(opts.workerId),
        stem: imageStem(path.basename(file)),
      });
      if (!result.ok) return result;
      pushUnique(result.image);
    }
    if (opts.text && opts.whiteboard && out.length < PROMPT_IMAGES_MAX) {
      const mentioned = this.state.call<string[]>('mentions', { text: opts.text, ids: boardCards.map((c) => c.id) });
      for (const id of mentioned) {
        if (out.length >= PROMPT_IMAGES_MAX) break;
        const card = cardMap.get(id);
        if (card) for (const image of this.collectCardImages(opts.whiteboard, card)) pushUnique(image);
      }
    }
    return { ok: true, images: out };
  }
}
export function restoreStoredImages(raw: unknown): StoredImageMeta[] | undefined {
  if (!Array.isArray(raw) || !raw.length) return;
  return policy.call<StoredImageMeta[] | null>('restore', raw.slice(0, PROMPT_IMAGES_MAX)) ?? undefined;
}
export function formatImageLines(images: readonly OfficeImageRef[] | undefined, indent = ''): string[] {
  if (!images?.length) return [];
  return [
    `${indent}Images:`,
    ...images.map((img) => {
      const dims = img.width && img.height ? `, ${img.width}×${img.height}` : '';
      const source = img.cardId ? `${img.kind ?? 'card'} ${img.cardId}${img.ref ? `/${img.ref}` : ''}: ` : img.kind && img.kind !== 'attachment' ? `${img.kind}${img.ref ? ` ${img.ref}` : ''}: ` : '';
      const urlPart = img.url ? ` — ${img.url}` : '';
      return `${indent}  ${source}${img.name} (id: ${img.id}, ${img.mimeType}${dims}, ${img.bytes} B)${urlPart}`;
    }),
  ];
}
export type ParsedImageRoute = { kind: 'collection' } | { kind: 'item'; id: string } | { kind: 'invalid_item' };
export function parseImageRoute(pathname: string): ParsedImageRoute | undefined {
  return policy.call<ParsedImageRoute | null>('route', pathname) ?? undefined;
}
function headerOnlyRequest(req: IncomingMessage): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    for (const one of Array.isArray(value) ? value : [value]) headers.append(name, one);
  }
  return new Request(new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`), { method: req.method ?? 'GET', headers });
}
const readBoundedBody = (req: IncomingMessage, maxBytes: number): Promise<{ ok: true; body: Buffer } | { ok: false; tooLarge?: boolean }> =>
  new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const done = (result: { ok: true; body: Buffer } | { ok: false; tooLarge?: boolean }) => {
      if (settled) return;
      void ((settled = true), resolve(result));
    };
    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        void (req.resume(), done({ ok: false, tooLarge: true }));
        return;
      }
      chunks.push(chunk);
    });
    void (req.once('end', () => done({ ok: true, body: Buffer.concat(chunks, total) })), req.once('error', () => done({ ok: false })), req.once('aborted', () => done({ ok: false })));
  });
function dispositionFileName(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const quoted = /filename\s*=\s*"([^"]+)"/i.exec(header)?.[1];
  return quoted ? quoted : /filename\s*=\s*([^\s;]+)/i.exec(header)?.[1];
}
async function decodeUploadPayload(rawBody: Buffer, contentType: string, fallbackName: string | undefined): Promise<{ ok: true; bytes: Buffer; name?: string } | { ok: false; status: number; error: string; code: string }> {
  const media = contentType.split(';')[0].trim().toLowerCase();
  if (media === 'multipart/form-data')
    try {
      const formReq = new Request('http://127.0.0.1/office/images', { method: 'POST', headers: { 'content-type': contentType }, body: new Uint8Array(rawBody) });
      const form = await formReq.formData();
      let picked: File | undefined;
      for (const preferred of ['file', 'image']) {
        const candidate = form.get(preferred);
        if (candidate instanceof File) {
          picked = candidate;
          break;
        }
      }
      if (!picked)
        for (const value of form.values())
          if (value instanceof File) {
            picked = value;
            break;
          }
      if (!picked) return { ok: false, status: 400, error: 'Multipart upload needs a file field (for example -F file=@image.png).', code: 'bad_argument' };
      const bytes = Buffer.from(await picked.arrayBuffer());
      const explicitName = typeof form.get('name') === 'string' ? String(form.get('name')) : undefined;
      return { ok: true, bytes, name: explicitName || picked.name || fallbackName };
    } catch {
      return { ok: false, status: 400, error: 'Malformed multipart/form-data image upload.', code: 'bad_argument' };
    }
  if (media === 'application/json') {
    const { meta, bytes } = policy.callBytes<{ ok: true; name?: string } | { ok: false; status: number; error: string; code: string }>('decode', { name: fallbackName }, rawBody);
    return meta.ok ? { ...meta, bytes } : meta;
  }
  return { ok: true, bytes: rawBody, name: fallbackName };
}
function sendJson(res: ServerResponse, status: number, body: Record<string, unknown>, workerId?: string, extraHeaders?: Record<string, string>): void {
  const payload = Buffer.from(`${JSON.stringify(body)}\n`, 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(payload.length),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...(workerId ? { [OFFICE_MCP_WORKER_HEADER]: workerId } : {}),
    ...extraHeaders,
  });
  res.end(payload);
}
export async function handleOfficeImages(
  req: IncomingMessage,
  res: ServerResponse,
  opts: { route: ParsedImageRoute; images: OfficeImageStore; authorize(request: Request): Response | { workerId: string; remoteOrigin?: string } },
): Promise<void> {
  const probe = headerOnlyRequest(req);
  const auth = opts.authorize(probe);
  if (auth instanceof Response) {
    void (req.resume(), await sendResponse(res, auth));
    return;
  }
  const { workerId, remoteOrigin } = auth;
  const method = req.method ?? 'GET';
  const reqUrl = new URL(probe.url);
  if (method === 'GET' || method === 'HEAD') {
    const queryId = reqUrl.searchParams.get('id')?.trim();
    const id = opts.route.kind === 'item' ? opts.route.id : opts.route.kind === 'collection' && queryId && PROMPT_IMAGE_ID.test(queryId) ? queryId : undefined;
    if (!id) {
      sendJson(res, 404, { error: 'Image not found.', code: 'not_found' }, workerId);
      return;
    }
    const stored = opts.images.get(id);
    if (!stored) {
      sendJson(res, 404, { error: 'Image not found.', code: 'not_found' }, workerId);
      return;
    }
    res.writeHead(200, {
      'content-type': stored.mimeType,
      'content-length': String(stored.body.length),
      'content-disposition': `inline; filename="${safeHeaderFilename(stored.name)}"`,
      'cache-control': 'private, max-age=86400, immutable',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
      [OFFICE_MCP_WORKER_HEADER]: workerId,
    });
    res.end(method === 'HEAD' ? undefined : stored.body);
    return;
  }
  if (method === 'POST') {
    if (opts.route.kind !== 'collection') {
      void (req.resume(), sendJson(res, 405, { error: 'POST uploads go to /office/images.', code: 'method_not_allowed' }, workerId, { allow: 'GET, HEAD' }));
      return;
    }
    const declaredLength = Number(req.headers['content-length']);
    if (Number.isFinite(declaredLength) && declaredLength > UPLOAD_WIRE_MAX) {
      void (req.resume(), sendJson(res, 413, { error: `Image exceeds the ${DROP_MAX_BYTES / 1024 / 1024} MB limit.`, code: 'too_large' }, workerId));
      return;
    }
    const read = await readBoundedBody(req, UPLOAD_WIRE_MAX);
    if (!read.ok) {
      if (read.tooLarge) sendJson(res, 413, { error: `Image exceeds the ${DROP_MAX_BYTES / 1024 / 1024} MB limit.`, code: 'too_large' }, workerId);
      else if (!res.headersSent) sendJson(res, 400, { error: 'Upload interrupted or unreadable.', code: 'bad_argument' }, workerId);
      return;
    }
    const headerName = typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : dispositionFileName(typeof req.headers['content-disposition'] === 'string' ? req.headers['content-disposition'] : undefined);
    const fallbackName = reqUrl.searchParams.get('name')?.slice(0, 256) || headerName?.slice(0, 256);
    const contentType = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : 'application/octet-stream';
    const decoded = await decodeUploadPayload(read.body, contentType, fallbackName);
    if (!decoded.ok) {
      sendJson(res, decoded.status, { error: decoded.error, code: decoded.code }, workerId);
      return;
    }
    const stored = opts.images.put(decoded.bytes, decoded.name);
    if (!stored.ok) {
      sendJson(res, stored.status, { error: stored.error, code: stored.code }, workerId);
      return;
    }
    sendJson(res, 200, { ...opts.images.withUrl(stored.image, remoteOrigin) }, workerId);
    return;
  }
  req.resume();
  const allow = opts.route.kind === 'collection' ? 'GET, HEAD, POST' : 'GET, HEAD';
  sendJson(res, 405, { error: 'Method not allowed.', code: 'method_not_allowed' }, workerId, { allow });
}
