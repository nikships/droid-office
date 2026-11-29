import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { browserStatus, closeBrowser, launchBrowser, newIsolatedContext } from '../src/server/whiteboard-browser.js';

test('wterm links, path resolution and find in Chromium', { skip: !browserStatus().installed }, async (t) => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'wterm-links-'));
  const root = fileURLToPath(new URL('../src/client/', import.meta.url));
  const vite = await createServer({
    root,
    cacheDir,
    configFile: false,
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    optimizeDeps: { noDiscovery: true, include: ['@wterm/dom', '@wterm/ghostty'] },
  });
  t.after(async () => {
    await vite.close();
    await rm(cacheDir, { recursive: true, force: true });
  });
  await vite.listen();
  const address = vite.httpServer!.address();
  assert.ok(address && typeof address === 'object');
  const browser = await launchBrowser();
  t.after(closeBrowser);
  const context = await newIsolatedContext(browser);
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(3000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e.stack)));
  await page.route('**/fixture', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: `<link rel="stylesheet" href="/term-engine/wterm.css"><link rel="stylesheet" href="/term-engine/wterm-links.css"><style>.pane{width:380px;height:128px;margin:16px}body{background:#111}</style><div class="pane" id="w"></div><div class="pane" id="policy"></div><div id="modal-root"></div><div id="toasts"></div>`,
    }),
  );
  const opens: string[] = [];
  let local = true,
    delayed = false;
  let release = () => {};
  await page.route('**/api/term/paths?**', async (r) => {
    if (delayed)
      await new Promise<void>((res) => {
        release = res;
      });
    await r.fulfill({
      json: {
        paths: r
          .request()
          .postDataJSON()
          .paths.map((raw: string) => (/(file:\/\/\/checkout\/)?src\/server\.ts|wait\.ts/.test(raw) ? { path: '/checkout/src/server.ts', displayPath: 'src/server.ts', line: 120 } : null)),
        local,
      },
    });
  });
  await page.route('**/api/term/path/open?**', (r) => {
    opens.push(r.request().postDataJSON().paths[0]);
    return r.fulfill({ json: { revealed: true } });
  });
  await page.route('**/api/term/file?**', (r) => r.fulfill({ json: { path: 'src/server.ts', text: 'server.ts' } }));
  await page.goto(`http://127.0.0.1:${address.port}/fixture`);
  await page.addScriptTag({ content: 'window.__name = fn => fn;' });
  await page.evaluate(async () => {
    const load = (s: string) => import(s);
    const [{ WTermAdapter }, { attachWtermLinks }, { TerminalPaths }] = await Promise.all([load('/term-engine/wterm.ts'), load('/term-engine/wterm-links.ts'), load('/ui/terminal-path-links.ts')]);
    const rig = window as any;
    rig.urls = [];
    window.open = (...args) => {
      rig.urls.push(args);
      return null;
    };
    rig.mount = async (id: string, policy: string) => {
      const paths = policy === 'changes' ? undefined : new TerminalPaths({ floor: 'f', workerId: 'w', inert: policy === 'guest' });
      const term = new WTermAdapter({ fontSize: 14, fontFamily: 'monospace', lineHeight: 1.1, scrollback: 100 });
      rig[`find${id}`] = attachWtermLinks(term, paths).find;
      rig[id] = term;
      await term.open(document.getElementById(id)!);
      term.resize(24, 8);
    };
    await rig.mount('w', 'owner');
  });
  const frame = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  const write = async (content: string, reset = true) => {
    await page.evaluate(
      async ({ content, reset }) => {
        const { w } = window as any;
        if (reset) w.reset();
        await new Promise<void>((r) => w.write(content, r));
      },
      { content, reset },
    );
    await frame();
  };
  const position = async (id: string, col: number, row: number) =>
    page.evaluate(
      ({ id, col, row }) => {
        const el = document.getElementById(id)!;
        const grid = el.querySelector<HTMLElement>('.term-grid')!;
        const rect = grid.getBoundingClientRect();
        const style = getComputedStyle(grid);
        const width = parseFloat(style.getPropertyValue('--term-cell-width'));
        const height = parseFloat(style.getPropertyValue('--term-row-height'));
        return { x: rect.left + (col + 0.5) * width, y: rect.top + (row + 0.5) * height };
      },
      { id, col, row },
    );
  const click = async (id: string, col: number, row: number, mod = true) => {
    const p = await position(id, col, row);
    if (mod) await page.keyboard.down('Control');
    await page.mouse.move(p.x, p.y);
    await frame();
    await page.mouse.click(p.x, p.y);
    if (mod) await page.keyboard.up('Control');
  };
  const urls = () => page.evaluate(() => (window as any).urls.splice(0));

  await t.test('bare and OSC 8 URLs open only on modifier-click; denied schemes have no hover or action', async () => {
    await write('https://example.com/doc,\r\n\x1b]8;;https://example.com/osc\x07label\x1b]8;;\x07\r\n\x1b]8;;foo:denied\x07bad\x1b]8;;\x07');
    for (const row of [0, 1, 2]) await click('w', 1, row, false);
    assert.deepEqual(await urls(), [], 'unmodified clicks stay inert');
    for (const row of [0, 1, 2]) await click('w', 1, row, true);
    assert.deepEqual(await urls(), [
      ['https://example.com/doc', '_blank', 'noopener,noreferrer'],
      ['https://example.com/osc', '_blank', 'noopener,noreferrer'],
    ]);
    const p = await position('w', 1, 2);
    await page.keyboard.down('Control');
    await page.mouse.move(p.x, p.y);
    assert.equal(await page.locator('.wterm-link-range').count(), 0);
    await page.keyboard.up('Control');
  });

  await t.test('wrapped history ranges include the full path after wide text, activate local and remote actions', async () => {
    await write(`漢e\u0301 example: src/server.ts:120\r\nhttps://example.com/long/path\r\n${'tail\r\n'.repeat(12)}`);
    await page.evaluate(() => {
      (window as any).w.native.element.scrollTop = 5;
    });
    await frame();
    // Both segments of the wrapped path (cols 13..23 on row 0 and cols 0..5 on row 1) open the full path.
    await click('w', 16, 0);
    await page.waitForFunction(() => document.body.innerText.includes('Revealed in Finder'));
    await click('w', 1, 1);
    await frame();
    assert.deepEqual(opens.splice(0), ['src/server.ts:120', 'src/server.ts:120']);
    await click('w', 1, 3);
    assert.deepEqual(await urls(), [['https://example.com/long/path', '_blank', 'noopener,noreferrer']]);
    const p = await position('w', 1, 1);
    await page.keyboard.down('Meta');
    await page.mouse.move(p.x, p.y);
    await page.locator('.wterm-link-range').first().waitFor();
    assert.equal(await page.locator('.wterm-link-range').count(), 2);
    assert.equal(await page.locator('#w .office-wterm').getAttribute('title'), 'Cmd/Ctrl-click to open src/server.ts:120');
    await page.keyboard.up('Meta');
    assert.equal(await page.locator('.wterm-link-range').count(), 0);
    local = false;
    await write('src/server.ts:121\r\n\x1b]8;;file:///checkout/src/server.ts\x07source\x1b]8;;\x07');
    for (const row of [0, 1]) {
      await click('w', 1, row);
      await page.locator('[aria-label="File preview: src/server.ts"]').waitFor();
      await page.keyboard.press('Escape');
    }
    local = true;
  });

  await t.test('an explicit OSC file lookup error is visible, while hover and missing bare paths stay quiet', async () => {
    const failed = '**/api/term/paths?**';
    const failure = async (r: import('playwright-core').Route) => r.fulfill({ status: 503, body: 'unavailable' });
    await page.route(failed, failure);
    try {
      await write('missing-file.ts:4\r\n\x1b]8;;file:///checkout/missing-file.ts\x07source\x1b]8;;\x07');
      await page.locator('#toasts').evaluate((e) => e.replaceChildren());
      await click('w', 2, 0);
      await frame();
      const bare = await page.locator('#toasts').innerText();
      const p = await position('w', 2, 1);
      await page.keyboard.down('Control');
      await page.mouse.move(p.x, p.y);
      await frame();
      const hover = await page.locator('#toasts').innerText();
      await page.mouse.click(p.x, p.y);
      await page.keyboard.up('Control');
      await frame();
      assert.deepEqual([bare, hover, await page.locator('#toasts').innerText()], ['', '', 'Could not resolve terminal paths.']);
    } finally {
      await page.unroute(failed, failure);
    }
  });

  await t.test('ranges match exact first, last and adjacent cell boundaries for bare URLs, OSC 8 and paths', async () => {
    // Row 0: cols 0-1 '漢', col 2 'é', col 3 ' ', cols 4-16 'https://e.dev', col 17 '.'
    // Row 1: cols 0-3 OSC8 'word' -> 'https://e.dev/link', col 4 '!'
    // Row 2: col 0 ' ', cols 1-17 'src/server.ts:120', col 18 '!'
    await write('漢e\u0301 https://e.dev.\r\n\x1b]8;;https://e.dev/link\x07word\x1b]8;;\x07!\r\n src/server.ts:120!');
    const web = (url: string) => [[url, '_blank', 'noopener,noreferrer']];
    const cases: [number, number, [unknown[], string[]]][] = [
      [0, 3, [[], []]],
      [0, 4, [web('https://e.dev'), []]],
      [0, 16, [web('https://e.dev'), []]],
      [0, 17, [[], []]],
      [1, 0, [web('https://e.dev/link'), []]],
      [1, 3, [web('https://e.dev/link'), []]],
      [1, 4, [[], []]],
      [2, 0, [[], []]],
      [2, 1, [[], ['src/server.ts:120']]],
      [2, 17, [[], ['src/server.ts:120']]],
      [2, 18, [[], []]],
    ];
    for (const [row, col, expected] of cases) {
      await click('w', col, row);
      await frame();
      assert.deepEqual([await urls(), opens.splice(0)], expected, `cell (${col}, ${row})`);
    }
  });

  await t.test('an incomplete history line cannot open a URL or path fragment', async () => {
    // Plant valid-looking fragments in the retained suffix of a single giant token.
    await write('x'.repeat(24 * 1000) + 'https://example.com/docs'.padEnd(24, 'x') + 'src/server.ts:120'.padEnd(24, 'x'));
    const root = page.locator('#w .office-wterm');
    await root.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await frame();
    await page.keyboard.down('Meta');
    for (const text of ['https://example.com/docs', 'src/server.ts:120']) {
      const p = await root.locator('.term-row').filter({ hasText: text }).last().boundingBox();
      assert.ok(p);
      await page.mouse.click(p.x + 4, p.y + 5);
    }
    await page.keyboard.up('Meta');
    assert.deepEqual(await urls(), []);
    assert.deepEqual(opens, []);
  });

  await t.test('pending lookup survives unrelated edits, not replacement of its own target', async () => {
    for (const [raw, replacement, expected] of [
      ['wait.ts:1', '\x1b[1;14Hother', true],
      ['wait.ts:2', '\x1b[Hnew!.ts:2', false],
    ] as const) {
      await write(raw);
      delayed = true;
      const request = page.waitForRequest('**/api/term/paths?**');
      await click('w', 2, 0);
      await request;
      await page.evaluate((s) => (window as any).w.write(s), replacement);
      const response = page.waitForResponse('**/api/term/paths?**');
      const opened = expected ? page.waitForResponse('**/api/term/path/open?**') : undefined;
      delayed = false;
      release();
      await response;
      await opened;
      await frame();
      assert.deepEqual(opens.splice(0), expected ? [raw] : []);
    }
  });

  await t.test('mouse tracking, a drag, and text replaced after pressing suppress activation', async () => {
    await write('https://example.com/a');
    await page.keyboard.down('Control');
    const p = await position('w', 2, 0);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 13, p.y);
    await page.mouse.move(p.x, p.y);
    await page.mouse.up();
    await page.mouse.down();
    await page.evaluate(() => (window as any).w.write('\x1b[Hhttps://example.com/b'));
    await page.mouse.up();
    await page.evaluate(() => (window as any).w.write('\x1b[?1003h'));
    await page.mouse.click(p.x, p.y);
    await page.keyboard.up('Control');
    assert.deepEqual(await urls(), []);
  });

  await t.test('guest OSC files and Changes links do not become clickable', async () => {
    for (const policy of ['guest', 'changes']) {
      await page.evaluate(async (policy) => {
        const rig = window as any;
        await rig.mount('policy', policy);
        rig.policy.write('\x1b]8;;file:///checkout/src/server.ts\x07file\x1b]8;;\x07\r\n\x1b]8;;https://example.com/osc\x07web\x1b]8;;\x07');
      }, policy);
      await frame();
      await click('policy', 1, 0);
      assert.equal(await page.locator('#policy .wterm-link-range').count(), 0);
      await click('policy', 1, 1);
      assert.deepEqual(await urls(), policy === 'guest' ? [['https://example.com/osc', '_blank', 'noopener,noreferrer']] : []);
      await page.evaluate(() => (window as any).policy.dispose());
    }
    assert.deepEqual(opens, []);
  });

  await t.test('a hit at the beginning of a just-replayed snapshot stays visible after first paint', async () => {
    const result = await page.evaluate(async () => {
      const rig = window as any;
      document.getElementById('policy')!.style.height = '420px';
      await rig.mount('policy', 'changes');
      try {
        const term = rig.policy;
        term.resize(24, 24);
        if (term.native.element.scrollTop !== 0) throw Error('expected fresh pane at scrollTop zero');
        term.write(`first line needle\r\n${'ordinary line\r\n'.repeat(60)}`);
        const answer = rig.findpolicy({ needle: 'first line needle', fromEnd: 61 });
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
        const el = term.native.element;
        const hit = el.querySelector('.wterm-find-line')?.getBoundingClientRect();
        const view = el.getBoundingClientRect();
        return { answer, inView: hit && hit.top >= view.top - 1 && hit.bottom <= view.bottom + 1, top: el.scrollTop };
      } finally {
        rig.policy.dispose();
        document.getElementById('policy')!.style.height = '';
      }
    });
    assert.deepEqual(result, { answer: undefined, inView: true, top: 0 });
  });

  await t.test('Find keeps its match in view when an older saved reader is restored', async () => {
    await write(Array.from({ length: 80 }, (_, i) => `history row ${i}`).join('\r\n'));
    const result = await page.evaluate(async () => {
      const { w, findw } = window as any;
      const root: HTMLElement = w.native.element;
      root.scrollTop = 8 * parseFloat(getComputedStyle(root).getPropertyValue('--term-row-height'));
      const oldTop = root.scrollTop;
      const restore = w.saveReader();
      if (!restore) throw Error('expected a saved historical reader');
      const answer = findw({ needle: 'history row 55', fromEnd: 25 });
      await new Promise(requestAnimationFrame);
      const matchTop = root.scrollTop;
      restore();
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const hit = root.querySelector('.wterm-find-line');
      const rect = hit?.getBoundingClientRect();
      const view = root.getBoundingClientRect();
      return { answer, oldTop, matchTop, finalTop: root.scrollTop, text: hit?.textContent?.trim(), visible: !!rect && rect.top >= view.top && rect.bottom <= view.bottom };
    });
    assert.equal(result.answer, undefined);
    assert.ok(result.matchTop > result.oldTop);
    assert.equal(result.finalTop, result.matchTop);
    assert.equal(result.text, 'history row 55');
    assert.ok(result.visible);
  });

  await t.test('find handles wide-wrap padding, missing and repeated wrapped lines, reflow, replacement, reset and expiry', async () => {
    const missing = 'That line has scrolled out of the terminal since';
    const needle = '漢e\u0301 disk full';
    const label = 'A long repeated hit: 漢e\u0301 disk    FULL';
    const find = async (n: string, fromEnd: number) => page.evaluate(({ n, fromEnd }) => (window as any).findw({ needle: n, fromEnd }), { n, fromEnd });
    // At 24 cols, 23 'a's leave a 1-cell padding space before width-2 '漢' wraps to row 1.
    await write(`${'a'.repeat(23)}漢e\u0301`);
    assert.equal(await find('a漢', 8), missing);
    assert.equal(await find('a 漢', 8), undefined);
    // Row layout at 24x8: rows 0-1 = 1+label, rows 2-10 = 9*'between', rows 11-12 = 2+label, rows 13-24 = 12*'end'.
    await write(`1${label}\r\n${'between\r\n'.repeat(9)}2${label}\r\n${'end\r\n'.repeat(12)}`);
    assert.equal(await find('absent', 1), missing);
    for (const [fromEnd, expectedRow, expectedViewport, prefix] of [
      [24, 0, 0, /^1/],
      [15, 11, 9, /^2/],
    ] as const) {
      assert.equal(await find(needle, fromEnd), undefined);
      await frame();
      const located = await page.evaluate(() => {
        const { w } = window as any;
        const el = document.querySelector<HTMLElement>('.wterm-find-line')!;
        const height = parseFloat(getComputedStyle(w.native.element).getPropertyValue('--term-row-height'));
        return { row: Math.round(el.offsetTop / height), text: el.textContent, viewport: Math.round(w.native.element.scrollTop / height) };
      });
      assert.equal(located.row, expectedRow);
      assert.equal(located.viewport, expectedViewport);
      assert.match(located.text ?? '', prefix);
    }
    await page.evaluate(() => (window as any).w.resize(15, 8));
    await frame();
    assert.match((await page.locator('.wterm-find-line').allTextContents()).join(''), /^2A long repeated hit:/);
    const colors = await page
      .locator('.wterm-find-line span')
      .first()
      .evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e).backgroundColor]);
    assert.deepEqual(colors, ['rgb(0, 0, 0)', 'rgb(255, 209, 102)']);
    await page.evaluate(() => (window as any).w.reset());
    assert.equal(await page.locator('.wterm-find-line').count(), 0);
    await write('disappearing');
    await find('disappearing', 8);
    await frame();
    await page.evaluate(() => (window as any).w.write('\r\x1b[2Kreplacement'));
    assert.equal(await page.locator('.wterm-find-line').count(), 0);
    await page.clock.install();
    await write('eight seconds');
    await find('eight seconds', 8);
    await page.clock.fastForward(7900);
    assert.ok(await page.locator('.wterm-find-line').count());
    await page.clock.fastForward(101);
    assert.equal(await page.locator('.wterm-find-line').count(), 0);
  });
  assert.deepEqual(errors, []);
});
