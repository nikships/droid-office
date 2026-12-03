import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, test } from 'node:test';
import { chromium } from 'playwright-core';
import { browserStatus } from '../src/server/whiteboard-browser.js';
import { run310Trial, startFixtureServer } from '../tools/terminal-render-bench.mjs';
import { checkVendorPackage, isSelfSymlink, VENDOR_DIR } from '../tools/vendor-wterm-dom.mjs';

const status = browserStatus();

describe('vendor/wterm-dom #310 directional scrollback overscan', () => {
  test('vendored package matches upstream @wterm/dom@0.6.1 + #310 patch and preserves Apache-2.0 provenance', () => {
    const parity = checkVendorPackage();
    assert.equal(parity.ok, true, `vendor/wterm-dom drift: ${parity.diffs.join(', ')}`);

    const pkg = JSON.parse(readFileSync(resolve(VENDOR_DIR, 'package.json'), 'utf8'));
    assert.equal(pkg.name, '@wterm/dom');
    assert.equal(pkg.version, '0.6.1');
    assert.equal(pkg.license, 'Apache-2.0');
    assert.equal(pkg.exports['.'].import, './dist/index.js');
    assert.equal(pkg.exports['./css'].import, './src/terminal.css');
    assert.equal(pkg.exports['./src/terminal.css'].import, './src/terminal.css');

    const license = readFileSync(resolve(VENDOR_DIR, 'LICENSE'), 'utf8');
    assert.match(license, /Apache License/);
    const patches = readFileSync(resolve(VENDOR_DIR, 'PATCHES.md'), 'utf8');
    assert.match(patches, /Issue #310/);
    assert.match(patches, /file:vendor\/wterm-dom/);
  });

  test('local-e2e: eliminates blank bands during real Chromium native scrollbar drags and fast wheel with bounded DOM and unchanged scroll deltas', { skip: !status.installed && 'Whiteboard Chromium not installed' }, async (t) => {
    const compareStock = !isSelfSymlink();
    const stockServer = compareStock ? await startFixtureServer('') : undefined;
    const vendorServer = await startFixtureServer(VENDOR_DIR);
    const browser = await chromium.launch({
      executablePath: status.executable,
      headless: true,
      chromiumSandbox: true,
      ignoreDefaultArgs: ['--hide-scrollbars'],
    });
    t.after(async () => {
      await browser.close();
      if (stockServer) await stockServer.close();
      await vendorServer.close();
    });

    const stock = stockServer ? await run310Trial(browser, stockServer, { officeCss: true }) : undefined;
    const vendor = await run310Trial(browser, vendorServer, { officeCss: true });

    // Vendored #310 eliminates dragDown/wheel420/wheel680 blanks completely and cuts dragUp/dragUpStreaming >= 90%.
    assert.equal(vendor.dragDown.bottomBlankFrameCount, 0, 'vendor dragDown should have 0 blank frames');
    assert.equal(vendor.wheel420.topBlankFrameCount, 0, 'vendor wheel420 should have 0 blank frames');
    assert.equal(vendor.wheel680.topBlankFrameCount, 0, 'vendor wheel680 should have 0 blank frames');
    assert.ok(vendor.dragUp.topBlankFrameCount <= 1, `expected vendor dragUp blanks <= 1, got ${vendor.dragUp.topBlankFrameCount}`);
    assert.ok(vendor.dragUpStreaming.topBlankFrameCount <= 1, `expected vendor dragUpStreaming blanks <= 1, got ${vendor.dragUpStreaming.topBlankFrameCount}`);
    assert.equal(vendor.dragUp.fullBlankFrameCount, 0);
    assert.equal(vendor.dragDown.fullBlankFrameCount, 0);
    assert.equal(vendor.wheel420.fullBlankFrameCount, 0);
    assert.equal(vendor.wheel680.fullBlankFrameCount, 0);
    assert.equal(vendor.dragUpStreaming.fullBlankFrameCount, 0);

    // Native trusted gestures travel full distance without interception.
    assert.ok(vendor.dragUp.scrollDeltaPx < -4000, `unexpected dragUp delta: ${vendor.dragUp.scrollDeltaPx}`);
    assert.ok(vendor.dragDown.scrollDeltaPx > 3000, `unexpected dragDown delta: ${vendor.dragDown.scrollDeltaPx}`);
    assert.equal(vendor.wheel420.scrollDeltaPx, -2520);
    assert.equal(vendor.wheel680.scrollDeltaPx, -4080);

    if (stock) {
      const stockTotalBlank = stock.dragUp.topBlankFrameCount + stock.dragDown.bottomBlankFrameCount + stock.wheel420.topBlankFrameCount + stock.wheel680.topBlankFrameCount + stock.dragUpStreaming.topBlankFrameCount;
      assert.ok(stock.dragUp.topBlankFrameCount >= 10, `expected stock dragUp blanks >= 10, got ${stock.dragUp.topBlankFrameCount}`);
      assert.ok(stock.dragDown.bottomBlankFrameCount >= 6, `expected stock dragDown blanks >= 6, got ${stock.dragDown.bottomBlankFrameCount}`);
      assert.ok(stock.wheel420.topBlankFrameCount >= 4, `expected stock wheel420 blanks >= 4, got ${stock.wheel420.topBlankFrameCount}`);
      assert.ok(stock.wheel680.topBlankFrameCount >= 4, `expected stock wheel680 blanks >= 4, got ${stock.wheel680.topBlankFrameCount}`);
      assert.ok(stock.dragUpStreaming.topBlankFrameCount >= 10, `expected stock dragUpStreaming blanks >= 10, got ${stock.dragUpStreaming.topBlankFrameCount}`);

      const vendorTotalBlank = vendor.dragUp.topBlankFrameCount + vendor.dragDown.bottomBlankFrameCount + vendor.wheel420.topBlankFrameCount + vendor.wheel680.topBlankFrameCount + vendor.dragUpStreaming.topBlankFrameCount;
      assert.ok(vendorTotalBlank * 10 <= stockTotalBlank, `expected >=90% total blank reduction (${stockTotalBlank} -> ${vendorTotalBlank})`);

      // Native trusted scroll distances must be pixel-identical to stock.
      assert.equal(vendor.dragUp.scrollDeltaPx, stock.dragUp.scrollDeltaPx);
      assert.equal(vendor.dragDown.scrollDeltaPx, stock.dragDown.scrollDeltaPx);
      assert.equal(vendor.wheel420.scrollDeltaPx, stock.wheel420.scrollDeltaPx);
      assert.equal(vendor.wheel680.scrollDeltaPx, stock.wheel680.scrollDeltaPx);
    }

    // Mounted DOM stays bounded during fast drags and shrinks back after idle.
    for (const g of [vendor.dragUp, vendor.dragDown, vendor.wheel420, vendor.wheel680, vendor.dragUpStreaming]) {
      assert.ok(g.peakScrollbackRows <= 180, `peakScrollbackRows exceeded bound: ${g.peakScrollbackRows}`);
    }
    assert.ok(vendor.settledScrollbackRows <= 120, `settledScrollbackRows exceeded bound: ${vendor.settledScrollbackRows}`);
  });

  test('preserves streaming 10-row tail, resize hooks, scrollback eviction, selection, and clean destroy', { skip: !status.installed && 'Whiteboard Chromium not installed' }, async (t) => {
    const server = await startFixtureServer(VENDOR_DIR);
    const browser = await chromium.launch({
      executablePath: status.executable,
      headless: true,
      chromiumSandbox: true,
      ignoreDefaultArgs: ['--hide-scrollbars'],
    });
    t.after(async () => {
      await browser.close();
      await server.close();
    });

    server.setFixture(
      '/regressions.js',
      `
import { WTerm } from '@wterm/dom';
import { OfficeGhosttyCore } from '/src/shared/office-ghostty/index.ts';
import '@wterm/dom/css';

const waitFrames = (n = 2) => new Promise((resolve) => {
  let left = n;
  const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step));
  requestAnimationFrame(step);
});

const wasmModule = await WebAssembly.compileStreaming(fetch('/src/client/public/terminal/ghostty-vt.wasm'));
const el = document.querySelector('#term');
const core = new OfficeGhosttyCore(wasmModule, { scrollbackLines: 120 });
const term = new WTerm(el, { core, rows: 20, cols: 60, autoResize: false, scrollbackLines: 120, renderer: 'dom', cursorBlink: false });
await term.init();

// 1. Active streaming stays at stock 10-row scrollback tail; quiet bottom warms to 40-row runway.
for (let i = 0; i < 80; i++) term.write(\`\${String(i).padStart(4, '0')} live stream row\\r\\n\`);
await waitFrames(2);
const streamingRows = el.querySelectorAll('.term-scrollback-row').length;
await new Promise((r) => setTimeout(r, 220));
await waitFrames(2);
const quietBottomRows = el.querySelectorAll('.term-scrollback-row').length;

// 2. Eviction while scrolled up past scrollback cap (120 lines) preserves spacer integrity & non-empty rows.
el.scrollTop = 200;
await waitFrames(2);
for (let i = 80; i < 240; i++) term.write(\`\${String(i).padStart(4, '0')} evicted stream row\\r\\n\`);
await waitFrames(2);
const spacersAfterEvict = [...el.querySelectorAll('.term-scrollback-spacer')].map((s) => parseFloat(s.style.height) || 0);
const rowsAfterEvict = el.querySelectorAll('.term-scrollback-row').length;

// 3. Selection over scrollback rows stays intact and returns exact text.
const targetRow = el.querySelectorAll('.term-scrollback-row')[2];
const expectedRowText = targetRow.textContent;
const range = document.createRange();
range.selectNodeContents(targetRow);
const sel = window.getSelection();
sel.removeAllRanges();
sel.addRange(range);
await waitFrames(2);
const selectedText = term.getSelectionText();
sel.removeAllRanges();

// 4. Droid Office WTermAdapter internal hooks (_pendingResizeScrollTop / _shouldScrollToBottom) work across resize.
const savedTop = el.scrollTop;
term._pendingResizeScrollTop = savedTop;
term._shouldScrollToBottom = false;
term.resize(70, 24);
await waitFrames(2);
const scrollTopAfterResize = el.scrollTop;
const pendingCleared = term._pendingResizeScrollTop === null;

// 5. Destroy cleans up pending scroll/runway timers cleanly with no errors.
term.write('trigger pending timer\\r\\n');
term.destroy();
await new Promise((r) => setTimeout(r, 300));

window.__result = {
  streamingRows,
  quietBottomRows,
  spacersAfterEvict,
  rowsAfterEvict,
  expectedRowText,
  selectedText,
  savedTop,
  scrollTopAfterResize,
  pendingCleared,
};
`,
    );
    server.setFixture(
      '/regressions.html',
      `<!doctype html><meta charset="utf-8"><style>
body { margin: 0; background: #111; }
#term { width: 640px; overflow-y: scroll; padding: 0; border-radius: 0; box-shadow: none; --term-font-size: 14px; --term-row-height: 19px; }
</style><div id="term"></div><script type="module" src="/regressions.js"></script>`,
    );

    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.port}/regressions.html`);
    await page.waitForFunction(() => Boolean((window as { __result?: unknown }).__result));
    const result = await page.evaluate(() => (window as { __result: any }).__result);
    await page.close();

    assert.deepEqual(errors, [], `unexpected pageerrors: ${errors.join('; ')}`);
    assert.equal(result.streamingRows, 10, 'active streaming at bottom should keep stock 10-row overscan');
    assert.equal(result.quietBottomRows, 40, 'quiet bottom should warm 40-row overscan runway');
    assert.ok(result.rowsAfterEvict > 0 && result.rowsAfterEvict <= 120);
    assert.ok(
      result.spacersAfterEvict.every((h: number) => Number.isFinite(h) && h >= 0),
      `invalid spacer heights after eviction: ${JSON.stringify(result.spacersAfterEvict)}`,
    );
    assert.equal(result.selectedText?.trim(), result.expectedRowText?.trim());
    assert.equal(result.pendingCleared, true);
    assert.ok(Math.abs(result.scrollTopAfterResize - result.savedTop) <= 1, `resize scrollTop mismatch: ${result.scrollTopAfterResize} vs ${result.savedTop}`);
  });
});
