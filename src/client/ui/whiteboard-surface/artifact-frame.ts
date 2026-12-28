import { CARD_FRAME } from '../../../shared/whiteboard-bridge';
import { h } from '../dom';

// Only the board's served cards get its extra capabilities. Project documents
// run a trusted shell with a nonce; generated markup arrives over a private port.
export function artifactFrame(title: string, source: { cardUrl(nonce: string): string | undefined; markdown: boolean } | { runtime: string }) {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const nonce = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  const iframe = h('iframe', { title, referrerpolicy: CARD_FRAME.referrerpolicy, sandbox: 'allow-scripts' });
  if ('runtime' in source) {
    iframe.srcdoc = source.runtime.replaceAll('__CANVAS_NONCE__', nonce);
  } else {
    const url = source.cardUrl(nonce);
    if (!url) return;
    iframe.className = 'wb-frame';
    iframe.setAttribute('sandbox', CARD_FRAME.sandbox);
    iframe.allow = CARD_FRAME.allow;
    if (source.markdown) iframe.dataset.markdownTheme = '';
    iframe.src = url;
  }
  return { iframe, nonce };
}
