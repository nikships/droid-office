import { BRIDGE_CHANNEL } from '../../shared/whiteboard-bridge.js';
export const MAX_ERRORS = 12;
export const MAX_MESSAGE = 480;
export const PREVIEW_DIAGNOSTICS = `(() => {
  const nonce = new URLSearchParams(location.hash.slice(1)).get('wb');
  let count = 0;
  function report(kind, value) {
    if (!nonce || ++count > ${MAX_ERRORS}) return;
    let text;
    try { text = String(value).slice(0, ${MAX_MESSAGE}); } catch { text = 'Unknown error'; }
    parent.postMessage({channel: '${BRIDGE_CHANNEL}', nonce, type: 'diagnostic', text: kind + ': ' + text}, '*');
  }
  addEventListener('error', e => {
    if (e.target === window) report('Exception', e.message + (e.lineno ? ' at ' + e.lineno + ':' + e.colno : ''));
    else {
      const url = e.target.getAttribute?.('src') || e.target.getAttribute?.('href');
      report('Failed asset', url ? url.split(/[?#]/)[0] : e.target.tagName);
    }
  }, true);
  addEventListener('unhandledrejection', e => report('Unhandled rejection', e.reason));
  const original = console.error;
  console.error = function (...args) {
    original.apply(console, args);
    try { report('Console', args.slice(0, 6).join(' ')); } catch { report('Console', 'Unknown error'); }
  };
})();`;
