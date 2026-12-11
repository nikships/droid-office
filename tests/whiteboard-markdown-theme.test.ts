import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { buildSync } from 'esbuild';
import type { Surface } from '../src/client/ui/whiteboard-surface.js';
import { browserStatus, closeBrowser, launchBrowser, newIsolatedContext } from '../src/server/whiteboard-browser.js';
import { injectSdk } from '../src/server/whiteboard/http.js';
import { renderMarkdownArtifact } from '../src/shared/whiteboard-markdown.js';
import { OWNER_AUTHOR, applyOps, emptyBoard, type CardContent } from '../src/shared/whiteboard.js';

const browser = browserStatus();

test('a zoomed-out Markdown surface follows the rendered document, even in a read-only inline viewer', { skip: !browser.installed && `Chromium is not installed in ${browser.path}` }, async (t) => {
  t.after(closeBrowser);
  const ctx = await newIsolatedContext(await launchBrowser());
  const md = '---\ntheme: light\n---\n# A document';
  const html = injectSdk(renderMarkdownArtifact(md, { title: 'Document' }));
  const url = 'http://office.test';
  await ctx.route(`${url}/card`, (route) => route.fulfill({ contentType: 'text/html', body: html }));
  await ctx.route(`${url}/`, (route) => route.fulfill({ contentType: 'text/html', body: '<div class="modal wb inline"></div>' }));
  const page = await ctx.newPage();
  await page.goto(url);
  await page.addStyleTag({ path: path.resolve('src/client/styles/whiteboard.css') });
  await page.addStyleTag({ content: '.wb-surface { width: 800px; height: 480px } .hidden { display:none }' });
  const bundle = buildSync({ entryPoints: ['src/client/ui/whiteboard-surface.ts'], bundle: true, format: 'iife', globalName: 'WB', write: false });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const pageFile = { hash: 'a'.repeat(64), size: html.length, mime: 'text/html' };
  const mdFile = { hash: 'b'.repeat(64), size: md.length, mime: 'text/markdown' };
  const open = async (content: CardContent, saved?: 'dark') => {
    const board = applyOps(emptyBoard(), [{ op: 'card.create', card: 'doc', kind: 'html', title: 'Document', content }], OWNER_AUTHOR, 1, 1);
    assert.ok(board.ok);
    await page.evaluate(
      ({ card, saved }) => {
        const win = window as typeof window & { WB: { Surface: typeof Surface }; surface?: Surface };
        win.surface?.dispose();
        const surface = new win.WB.Surface(
          {
            floor: 'test',
            readOnly: true,
            ephemeralView: true,
            cardUrl(nonce) {
              return `/card#wb=${nonce}`;
            },
            buttons() {
              return { ok: false, reason: 'read only' };
            },
            async apply() {
              return false;
            },
            changed() {},
            located() {},
            view() {},
            render() {
              return undefined;
            },
            live() {
              return false;
            },
            changedMarks() {
              return new Set();
            },
            acted() {},
            selectMark() {},
            fileUrl() {
              return '';
            },
            notify() {},
          },
          { ...card, state: saved ? { theme: saved } : {} },
        );
        document.querySelector('.inline')!.replaceChildren(surface.el);
        win.surface = surface;
      },
      { card: board.board.cards[0], saved },
    );
    await page.locator('.wb-placeholder.hidden').waitFor({ state: 'attached' });
    await page.evaluate(() => (window as typeof window & { surface: Surface }).surface.zoomTo(0.25));
  };
  const background = async (color: string) => {
    await page.waitForFunction((expected) => getComputedStyle(document.querySelector('.wb-surface')!).backgroundColor === expected, color, { timeout: 3000 });
  };
  // Saved cards need not have a format stamp or a persisted theme at all.
  const markdown = { entry: 'index.html', files: { 'index.html': pageFile, 'document.md': mdFile } };
  await open(markdown);
  await background('rgb(255, 255, 255)');
  await page.frameLocator('iframe').getByRole('button', { name: 'DARK MODE' }).click();
  await background('rgb(2, 2, 2)');
  await open(markdown, 'dark');
  await background('rgb(2, 2, 2)');
  await page.evaluate(() => (window as typeof window & { surface: Surface }).surface.toggleFullscreen());
  await page.locator('.wb-surface:fullscreen').waitFor();
  await page.evaluate(() => (window as typeof window & { surface: Surface }).surface.zoomTo(0.25));
  await background('rgb(2, 2, 2)');
  await page.frameLocator('iframe').getByRole('button', { name: 'LIGHT MODE' }).click();
  await background('rgb(255, 255, 255)');
  await page.getByRole('button', { name: /Exit full screen/ }).click();
  // An HTML card with the exact same document markup is still an HTML card.
  await open({ entry: 'index.html', files: { 'index.html': pageFile } });
  await background('rgb(26, 26, 26)');
});
