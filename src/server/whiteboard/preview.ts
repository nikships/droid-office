import type { IncomingMessage, ServerResponse } from 'node:http';
import { CANONICAL_WIDTH, findCard } from '../../shared/whiteboard.js';
import { BRIDGE_CHANNEL, CARD_FRAME } from '../../shared/whiteboard-bridge.js';
import { Engine } from '../rust-engine.js';
import { readBody, send } from '../server-runtime/http-utils.js';
import type { PinnedCard, WhiteboardStore } from '../whiteboard.js';
import { injectSdk } from './http.js';
import { PREVIEW_DIAGNOSTICS, MAX_ERRORS, MAX_MESSAGE } from './preview-page.js';
export const PREVIEW_PATH = new Engine('whiteboard').call<string>('preview.path');
export type PreviewReport = { contentRev: number; stale: boolean; connected: boolean; errors: string[] };
type Preview = { store: WhiteboardStore; pin: PinnedCard; active(): boolean; timer: NodeJS.Timeout };
type Opened = { id: number; released: number[]; lifetime: number; previewUrl: string; expiresAt: number; contentRev: number };
type Route = { id?: number; action?: 'page' | 'asset' | 'status' | 'diagnostic'; status?: number; body?: unknown; rel?: string };
function descriptor(store: WhiteboardStore, id: string) {
  const c = findCard(store.board, id);
  if (c) return { app: !!c.link?.app, created: c.createdAt, rev: c.revs.content, status: c.link?.status, state: c.link?.app?.build?.state, sig: c.link?.app?.builtSig, format: c.content?.format, path: c.link?.path };
}
// Rust owns capability lifetimes and policy. The adapter holds the JS-only
// resources until the matching lease expires or is explicitly revoked.
export class AppPreviews {
  private readonly engine = new Engine('whiteboard');
  private readonly sessions = new Map<number, Preview>();
  private readonly stores = new WeakMap<WhiteboardStore, number>();
  private next = 0;
  constructor(private readonly now = Date.now) {}
  private owner(store: WhiteboardStore, worker: string, card: string) {
    let id = this.stores.get(store);
    if (!id) this.stores.set(store, (id = ++this.next));
    return { store: id, worker, card };
  }
  private release(id: number) {
    const p = this.sessions.get(id);
    if (!p) return;
    this.sessions.delete(id);
    this.engine.call('preview.drop', id);
    clearTimeout(p.timer);
    p.pin.release();
  }
  close() {
    for (const id of this.sessions.keys()) this.release(id);
  }
  private current<T>(action: string, id: number, p: Preview, extra?: object) {
    const result = this.engine.call<T | null>(action, { id, active: p.active(), now: this.now(), card: descriptor(p.store, p.pin.card.id), ...extra });
    if (!result) this.release(id);
    return result ?? undefined;
  }
  report(store: WhiteboardStore, worker: string, card: string): PreviewReport | undefined {
    const id = this.engine.call<number | null>('preview.lookup', this.owner(store, worker, card));
    if (!id) return;
    const p = this.sessions.get(id);
    if (p) return this.current<PreviewReport>('preview.report', id, p);
  }
  open(store: WhiteboardStore, worker: string, cardId: string, hookUrl: string, active: () => boolean) {
    const opened = this.engine.call<Opened | string>('preview.open', { owner: this.owner(store, worker, cardId), card: descriptor(store, cardId), hookUrl, now: this.now() });
    if (typeof opened === 'string') return opened;
    const { id, released, lifetime, previewUrl, expiresAt, contentRev } = opened;
    const pin = store.pin(cardId);
    for (const old of released) this.release(old);
    if (!pin) {
      this.engine.call('preview.drop', id);
      return 'No such card. Use whiteboard_read to list cards.';
    }
    const timer = setTimeout(() => this.release(id), lifetime).unref();
    this.sessions.set(id, { store, pin, active, timer });
    return { previewUrl, expiresAt, contentRev, rev: pin.rev };
  }
  async serve(req: IncomingMessage, res: ServerResponse, url: URL, port = req.socket.localPort) {
    const route = this.engine.call<Route | null>('preview.route', {
      path: url.pathname,
      port,
      host: req.headers.host,
      method: req.method,
      origin: req.headers.origin,
      contentType: req.headers['content-type'],
      status: url.searchParams.has('status'),
    });
    const missing = () => send(res, 404, { error: 'Preview expired or unavailable. Request a new preview.' });
    if (!route?.id) return route?.status ? send(res, route.status, route.body) : missing();
    const { id, action, status } = route;
    const p = this.sessions.get(id);
    if (!p) return missing();
    const current = this.current<{ stale: boolean }>('preview.status', id, p);
    if (!current) return missing();
    if (status) return send(res, status, route.body);
    try {
      if (action === 'status') return send(res, 200, current);
      if (action === 'diagnostic') {
        const report = JSON.parse(await readBody(req, 4096));
        const result = this.current('preview.diagnostic', id, p, { report });
        return result ? send(res, 200, result) : missing();
      }
      const { pin } = p;
      const entry = pin.card.content!.entry;
      if (action === 'page') {
        const { id: cardId, title, author, state } = pin.card;
        const page = this.current<{ page: string; headers: Record<string, string> }>('preview.page', id, p, {
          public: { id: cardId, title, author },
          state,
          entry,
          width: CANONICAL_WIDTH,
          frame: CARD_FRAME,
          channel: BRIDGE_CHANNEL,
          maxErrors: MAX_ERRORS,
          maxMessage: MAX_MESSAGE,
        });
        if (!page) return missing();
        res.writeHead(200, page.headers);
        return res.end(req.method === 'GET' ? page.page : undefined);
      }
      const rel = route.rel!;
      const frame = !rel || rel === entry;
      const out = await pin.serve(rel, frame ? {} : { method: req.method, range: req.headers.range });
      if (frame && out.status === 200) void ((out.body = Buffer.from(injectSdk(out.body.toString('utf8'), PREVIEW_DIAGNOSTICS))), (out.headers['content-length'] = String(out.body.length)), delete out.headers.etag);
      return res.writeHead(out.status, { ...out.headers, 'cache-control': 'no-store' }), res.end(req.method === 'GET' ? out.body : undefined);
    } catch {
      return send(res, 400, { error: 'Invalid preview request' });
    }
  }
}
