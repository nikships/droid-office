import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { browserStatus, newIsolatedContext } from '../src/server/whiteboard-browser.js';
import { applyOps, emptyBoard, OWNER_AUTHOR } from '../src/shared/whiteboard.js';

test('Whiteboard opens on all cards without changing what is on the wall', { skip: !browserStatus().installed }, async (t) => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'office-whiteboard-navigation-'));
  const vite = await createServer({
    root: fileURLToPath(new URL('../src/client', import.meta.url)),
    configFile: false,
    cacheDir,
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(async () => {
    await vite.close();
    await rm(cacheDir, { recursive: true, force: true });
  });
  await vite.listen();
  const addr = vite.httpServer!.address();
  assert.ok(addr && typeof addr === 'object');
  const browser = await chromium.launch({ executablePath: browserStatus().executable, chromiumSandbox: true });
  t.after(() => browser.close());
  const context = await newIsolatedContext(browser);
  const page = await context.newPage();
  await page.route('**/fixture', (r) => r.fulfill({ contentType: 'text/html', body: '<div id="modal-root"></div><div id="toasts"></div>' }));
  await page.goto(`http://127.0.0.1:${addr.port}/fixture`);
  await page.addScriptTag({ content: 'window.__name = fn => fn;' });

  const result = applyOps(
    emptyBoard(),
    [
      { op: 'card.create', card: 'first', kind: 'canvas', title: 'First card' },
      { op: 'card.create', card: 'wall', kind: 'canvas', title: 'Card on the wall' },
      { op: 'show', selection: { kind: 'card', id: 'wall' } },
    ],
    OWNER_AUTHOR,
    1,
    Date.now(),
  );
  assert.ok(result.ok);
  const initial = await page.evaluate(async (board) => {
    const statePath = '/state.ts';
    const whiteboardPath = '/ui/whiteboard.ts';
    const { store } = await import(statePath);
    const { openWhiteboard } = await import(whiteboardPath);
    store.floor = 'test';
    store.whiteboard.handle({ t: 'whiteboard', floor: 'test', update: { kind: 'snapshot', epoch: 'test', board } });
    openWhiteboard({});
    return {
      titles: Array.from(document.querySelectorAll('.wb-tile-name'), (el) => el.textContent).sort(),
      selection: store.whiteboard.board('test').selection,
    };
  }, result.board);
  assert.deepEqual(initial.titles, ['Card on the wall', 'First card']);
  assert.deepEqual(initial.selection, { kind: 'card', id: 'wall' });

  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.modal.wb').count(), 0);
  await page.evaluate(async () => {
    const whiteboardPath = '/ui/whiteboard.ts';
    const { openWhiteboard } = await import(whiteboardPath);
    openWhiteboard({}, { card: 'first' });
  });
  assert.equal(await page.getByRole('textbox', { name: 'Title' }).inputValue(), 'First card');
  await page.evaluate(async () => {
    const whiteboardPath = '/ui/whiteboard.ts';
    const { openWhiteboard } = await import(whiteboardPath);
    openWhiteboard({});
  });
  assert.deepEqual((await page.locator('.wb-tile-name').allTextContents()).sort(), ['Card on the wall', 'First card']);

  await page.getByRole('button', { name: 'Select', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'Select all', exact: true }).count(), 1);
  await page.evaluate(async () => {
    const whiteboardPath = '/ui/whiteboard.ts';
    const { openWhiteboard } = await import(whiteboardPath);
    openWhiteboard({});
  });
  assert.equal(await page.getByRole('button', { name: 'Select', exact: true }).count(), 1);
  assert.equal(await page.getByRole('button', { name: 'Select all', exact: true }).count(), 0);
});
