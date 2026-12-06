import { CARD_SANDBOX } from '../../shared/whiteboard-bridge.js';
import type { CardContent } from '../../shared/whiteboard.js';
import { cardFormat } from '../../shared/whiteboard.js';
import { SDK_SCRIPT, SDK_VERSION } from '../whiteboard-sdk.js';
import { MARKDOWN_READER } from '../whiteboard-sdk/markdown-reader.js';

const MARKDOWN_SDK = SDK_SCRIPT + MARKDOWN_READER;

export { CARD_SANDBOX };

/** The card routes' prefix: `/whiteboard/c/<cap>/<path>`. */
export const CARD_ROUTE = '/whiteboard/c/';

/**
 * Every card route answer's headers, apart from its content type: so a card opened directly in a tab
 * still runs sandboxed on an opaque origin, its capability never leaks in a Referer, nothing grants it
 * device permissions, and an opaque-origin page can load its own module scripts, fonts and fetches.
 */
export const CARD_HEADERS: Readonly<Record<string, string>> = {
  'content-security-policy': `sandbox ${CARD_SANDBOX}`,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), display-capture=(), geolocation=(), clipboard-read=(), usb=(), serial=(), hid=(), bluetooth=(), payment=()',
  'access-control-allow-origin': '*',
  'cache-control': 'no-cache',
};

/** A card route's answer: what the server writes, and what the renderer serves byte for byte. */
export interface CardResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

/**
 * The office's SDK script, inline at the top of an artifact's page so it runs before any of the
 * artifact's own scripts (after the doctype, so the page keeps its rendering mode).
 */
export function injectSdk(html: string, script = SDK_SCRIPT): string {
  const tag = `<script data-droid-office-whiteboard>${script.replace(/<\/script/gi, '<\\/script')}</script>`;
  const doctype = /^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(html);
  const head = /<head\b[^>]*>/i.exec(html);
  const firstScript = html.search(/<script\b/i);
  if (head && (firstScript < 0 || firstScript > head.index)) return html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length);
  const at = doctype ? doctype.index + doctype[0].length : 0;
  return html.slice(0, at) + tag + html.slice(at);
}

/** What a card route request asks for, from its method and headers. */
export interface CardRequest {
  method?: string;
  ifNoneMatch?: string;
  /** The Range header: media elements only seek through ranged answers. */
  range?: string;
  ifRange?: string;
}

/**
 * The single byte range a Range header asks for in a body of `size` bytes: `[start, end]` inclusive,
 * 'unsatisfiable' for one past the end, or undefined to answer with the whole body (no header, a
 * malformed one, or several ranges, which a server may ignore).
 */
export function byteRange(header: string | undefined, size: number): [number, number] | 'unsatisfiable' | undefined {
  const m = header && /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header);
  if (!m || (m[1] === '' && m[2] === '')) return undefined;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    return suffix === 0 || size === 0 ? 'unsatisfiable' : [Math.max(0, size - suffix), size - 1];
  }
  const start = Number(m[1]);
  const last = m[2] === '' ? size - 1 : Number(m[2]);
  if (start >= size) return 'unsatisfiable';
  return last < start ? undefined : [start, Math.min(last, size - 1)];
}

/**
 * The answer for `rel` (a path inside the card's folder, '' for its page) from a card's files, served
 * the same way by the card route and the renderer.
 */
export function cardResponse(content: CardContent | undefined, rel: string, blob: (hash: string) => Buffer | undefined, opts: CardRequest = {}): CardResponse {
  const fail = (status: number, text: string): CardResponse => ({ status, headers: { ...CARD_HEADERS, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }, body: Buffer.from(text) });
  if (opts.method && opts.method !== 'GET' && opts.method !== 'HEAD') return { ...fail(405, 'GET or HEAD'), headers: { ...fail(405, '').headers, allow: 'GET, HEAD' } };
  if (!content) return fail(404, 'This card has no files');
  const name = rel === '' ? content.entry : rel;
  const ref = Object.hasOwn(content.files, name) ? content.files[name] : undefined;
  if (!ref) return fail(404, 'Not found');
  const page = name === content.entry;
  const markdown = page && cardFormat({ kind: 'html', content }) === 'markdown';
  const etag = `"${ref.hash.slice(0, 32)}${page ? `-${SDK_VERSION}` : ''}${markdown ? '-md' : ''}"`;
  const headers = { ...CARD_HEADERS, 'content-type': ref.mime, etag, 'accept-ranges': 'bytes' };
  if (opts.ifNoneMatch === etag) return { status: 304, headers, body: Buffer.alloc(0) };
  const bytes = blob(ref.hash);
  if (!bytes) return fail(404, 'Not found');
  const body = page && /^text\/html\b/i.test(ref.mime) ? Buffer.from(injectSdk(bytes.toString('utf8'), markdown ? MARKDOWN_SDK : SDK_SCRIPT)) : bytes;
  const head = opts.method === 'HEAD';
  const range = opts.ifRange === undefined || opts.ifRange === etag ? byteRange(opts.range, body.length) : undefined;
  if (range === 'unsatisfiable') return { status: 416, headers: { ...headers, 'content-range': `bytes */${body.length}`, 'content-length': '0' }, body: Buffer.alloc(0) };
  if (range) {
    const [start, end] = range;
    const part = body.subarray(start, end + 1);
    return { status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${body.length}`, 'content-length': String(part.length) }, body: head ? Buffer.alloc(0) : part };
  }
  return { status: 200, headers: { ...headers, 'content-length': String(body.length) }, body: head ? Buffer.alloc(0) : body };
}

export function encodePath(p: string): string {
  return p.split('/').map(encodeURIComponent).join('/');
}
