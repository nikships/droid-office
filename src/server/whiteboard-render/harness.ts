import type { Route } from 'playwright-core';
import { BRIDGE_CHANNEL } from '../../shared/whiteboard-bridge.js';
import { CANONICAL_WIDTH } from '../../shared/whiteboard.js';
import { CARD_HEADERS, CARD_SANDBOX, type PinnedCard } from '../whiteboard.js';
import { FRAME_HEIGHT, RENDER_MEDIA_CHUNK_BYTES, type CanvasPlan } from './types.js';
import { Engine } from '../rust-engine.js';
const renderer = new Engine('whiteboard');
export function capRenderMediaRange(range: string | undefined, mime: string | undefined, chunkBytes = RENDER_MEDIA_CHUNK_BYTES): string | undefined {
  return renderer.call<string | null>('render.media', { range, mime, chunkBytes }) ?? undefined;
}
export async function answer(route: Route, pin: PinnedCard, harness: string) {
  const req = route.request();
  const url = new URL(req.url());
  try {
    const target = renderer.call<{ page?: boolean; rel?: string; picture?: string }>('render.route', { path: url.pathname, top: url.pathname === '/' && req.isNavigationRequest() && !req.frame().parentFrame() });
    if (target.page) return await route.fulfill({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }, body: harness });
    if (target.rel !== undefined) {
      const rel = target.rel;
      const h = req.headers();
      const ref = rel === '' ? (pin.card.content ? pin.files[pin.card.content.entry] : undefined) : Object.hasOwn(pin.files, rel) ? pin.files[rel] : undefined;
      const range = capRenderMediaRange(h.range, ref?.mime);
      const out = await pin.serve(rel, { method: req.method(), range, ifRange: h['if-range'] });
      return await route.fulfill({ status: out.status, headers: out.headers, body: out.body });
    }
    const ref = target.picture && pin.card.pictures.find((p) => p.file.hash === target.picture)?.file;
    const bytes = ref && pin.blob(ref.hash);
    if (ref && bytes) return await route.fulfill({ status: 200, headers: { 'content-type': ref.mime, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' }, body: bytes });
    return await route.fulfill({ status: 404, headers: { ...CARD_HEADERS, 'content-type': 'text/plain; charset=utf-8' }, body: 'Not found' });
  } catch {
    await route.abort().catch(() => {});
  }
}
export function harnessPage(pin: PinnedCard, plan?: CanvasPlan) {
  const { id, title, author, state, content } = pin.card;
  return renderer.call<{ nonce: string; html: string }>('render.page', {
    width: CANONICAL_WIDTH,
    height: FRAME_HEIGHT,
    public: { id, title, author },
    state,
    entry: content?.entry ?? '',
    sandbox: CARD_SANDBOX,
    channel: BRIDGE_CHANNEL,
    plan: plan && { w: plan.w, h: plan.h, scale: plan.scale },
  });
}
export const FRAME_FONTS = 'document.fonts.ready.then(function () { return true; })';
export const FRAME_TWO_FRAMES = 'new Promise(function (r) { requestAnimationFrame(function () { requestAnimationFrame(function () { r(true); }); }); })';
export const FRAME_HEIGHT_OF_PAGE = 'Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)';
export const FRAME_WATCH = `(function () {
  if (window.__wbQuietFor) return true;
  var last = performance.now();
  new MutationObserver(function () { last = performance.now(); }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  window.__wbQuietFor = function () { return performance.now() - last; };
  return true;
})()`;
export const FRAME_QUIET_FOR = "typeof window.__wbQuietFor === 'function' ? window.__wbQuietFor() : 1e9";
