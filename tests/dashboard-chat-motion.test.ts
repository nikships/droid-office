import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { browserStatus, newIsolatedContext } from '../src/server/whiteboard-browser.js';

test('floor chat panel and image previews', { skip: !browserStatus().installed }, async (t) => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'office-chat-motion-'));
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
  t.after(() => context.close());
  const page = await context.newPage();
  const targets = [
    { id: 'droid-office', name: 'droid-office', workers: [] },
    { id: 'home', name: 'Home', workers: [] },
  ];
  let shareOn = false;
  await page.route('**/api/guest-links', (r) => {
    if (r.request().method() === 'PUT') shareOn = r.request().postDataJSON().on;
    return r.fulfill({ json: { manage: 'full', on: shareOn, transport: shareOn ? { status: 'serving', origin: 'https://office.guest-test.ts.net:10000' } : { status: 'off' }, links: [], guests: 0, max: 32, targets } });
  });
  await page.route('**/fixture', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><link rel="stylesheet" href="/style.css"><div class="dashboard" style="height:100vh;display:flex;flex-direction:column"><header id="controls"></header><div class="dash-body"><aside class="dash-side"></aside><main class="dash-main"></main></div></div><div id="modal-root"></div><div id="toasts"></div>',
    }),
  );
  await page.goto(`http://127.0.0.1:${addr.port}/fixture`);
  await page.addScriptTag({ content: 'window.__name = fn => fn;' });
  await page.evaluate(async () => {
    const path = '/dashboard-chat.ts';
    const { dashboardChat } = await import(path);
    const w = window as any;
    w.chat = dashboardChat({ send: () => {}, onMessage: () => () => {} }, document.querySelector('.dash-body'), false);
    document.getElementById('controls')!.append(w.chat.toggle);
    w.chat.receive({ t: 'chat.snapshot', floor: 'home', you: { id: 'owner', name: 'Demo' }, messages: [] }, 'Home');
  });
  const toggle = page.locator('.fc-toggle');
  const panel = page.locator('.floor-chat');
  const slot = page.locator('.fc-slot');
  const close = page.getByRole('button', { name: 'Close floor chat' });

  await t.test('a solo owner can enable sharing in chat, with temporary view access to this floor rather than the first floor', async () => {
    await toggle.click();
    await page.getByRole('button', { name: 'Turn on sharing' }).click();
    await page.getByText('Link access', { exact: true }).click();
    assert.equal(await page.getByLabel('Floor', { exact: true }).inputValue(), 'home');
    assert.equal(await page.getByLabel('Permission', { exact: true }).inputValue(), 'view-floor');
    assert.equal(await page.getByLabel('Expires').inputValue(), '24h');
    await close.click();
    await page.waitForFunction(() => document.querySelector('.fc-slot')!.getBoundingClientRect().width === 0);
  });

  // Once there is a conversation, opening chat still focuses the composer.
  await page.evaluate(() => (window as any).chat.receive({ t: 'chat.message', floor: 'home', message: { id: 'hello', from: { id: 'owner', name: 'Demo' }, at: Date.now(), text: 'Hello' } }, 'Home'));
  for (const width of [1440, 1024]) {
    await t.test(`${width}px: opening, closing and reversing`, async () => {
      await page.setViewportSize({ width, height: 700 });
      const halfway = await page.evaluate(async () => {
        const body = document.querySelector<HTMLElement>('.dash-body')!;
        body.getBoundingClientRect();
        document.querySelector<HTMLButtonElement>('.fc-toggle')!.click();
        const animation = body.getAnimations().find((a) => a instanceof CSSTransition && a.transitionProperty === 'grid-template-columns')!;
        animation.pause();
        animation.currentTime = 100;
        await new Promise(requestAnimationFrame);
        const slot = document.querySelector<HTMLElement>('.fc-slot')!.getBoundingClientRect();
        const panel = document.querySelector<HTMLElement>('.floor-chat')!.getBoundingClientRect();
        animation.play();
        return { slotWidth: slot.width, panelWidth: panel.width, left: panel.left, slotLeft: slot.left };
      });
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      assert.equal(await panel.getAttribute('aria-hidden'), 'false');
      assert.equal(await panel.evaluate((el) => el.inert), false);
      assert.equal(await page.locator('.fc-compose textarea').evaluate((el) => document.activeElement === el), true);
      assert.ok(halfway.slotWidth > 0 && halfway.slotWidth < halfway.panelWidth);
      assert.ok(halfway.panelWidth >= 320);
      assert.equal(halfway.left, halfway.slotLeft);
      const reversed = await page.evaluate(() => {
        const slot = document.querySelector('.fc-slot')!;
        const before = slot.getBoundingClientRect().width;
        document.querySelector<HTMLButtonElement>('.fc-toggle')!.click();
        return { before, after: slot.getBoundingClientRect().width };
      });
      assert.ok(Math.abs(reversed.before - reversed.after) < 1);
      await page.waitForFunction(() => document.querySelector('.fc-slot')!.getBoundingClientRect().width === 0);
      await toggle.click();
      await close.click();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      assert.equal(await panel.getAttribute('aria-hidden'), 'true');
      assert.equal(await panel.evaluate((el) => el.inert), true);
      assert.equal(await toggle.evaluate((el) => document.activeElement === el), true);
      await page.waitForFunction(() => document.querySelector('.fc-slot')!.getBoundingClientRect().width === 0);
      assert.equal(await slot.evaluate((el) => el.getBoundingClientRect().width), 0);
    });
  }

  await t.test('chat also slides with the floor sidebar closed', async () => {
    const side = page.locator('.dash-side');
    const width = await side.evaluate(async (el) => {
      // Closing chat also restores the sidebar width; its grid slot can round to zero first.
      await Promise.all(el.getAnimations().map((animation) => animation.finished));
      return el.getBoundingClientRect().width;
    });
    const halfway = await page.locator('.dash-body').evaluate((el) => {
      el.classList.add('side-closed');
      const motion = el.getAnimations().find((a) => a instanceof CSSTransition && a.transitionProperty === 'grid-template-columns')!;
      motion.currentTime = 100;
      const side = el.querySelector('.dash-side')!;
      const { width, right } = side.getBoundingClientRect();
      return { width, right, visible: getComputedStyle(side).visibility };
    });
    assert.equal(halfway.visible, 'visible');
    assert.equal(halfway.width, width);
    assert.ok(halfway.right > 0 && halfway.right < width);
    await toggle.click();
    await page.waitForFunction(() => document.querySelector('.fc-slot')!.getBoundingClientRect().width >= 320);
    assert.equal(await side.evaluate((el) => el.getBoundingClientRect().right), 0);
    await close.click();
    await page.waitForFunction(() => document.querySelector('.fc-slot')!.getBoundingClientRect().width === 0);
    await page.locator('.dash-body').evaluate((el) => el.classList.remove('side-closed'));
  });

  await t.test('reduced motion and narrow screens', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await toggle.click();
    assert.equal(await page.locator('.dash-body').evaluate((el) => getComputedStyle(el).transitionDuration), '0s');
    assert.ok((await slot.boundingBox())!.width >= 320);
    await close.click();
    assert.equal((await slot.boundingBox())!.width, 0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize({ width: 390, height: 800 });
    await toggle.click();
    assert.equal(await panel.isVisible(), true);
    await close.click();
    assert.equal(await panel.isVisible(), false);
  });

  await t.test('availability and reset hide the panel without leaving it interactive', async () => {
    await toggle.click();
    await page.evaluate(() => (window as any).chat.available(false));
    assert.equal(await toggle.isVisible(), false);
    assert.equal(await panel.evaluate((el) => el.inert), true);
    assert.equal(await panel.getAttribute('aria-hidden'), 'true');
    await page.evaluate(() => (window as any).chat.available(true));
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    await page.evaluate(() => (window as any).chat.reset());
    assert.equal(await toggle.isVisible(), false);
    assert.equal(await panel.evaluate((el) => el.inert), true);
  });

  await t.test('pasted pictures can be previewed or removed, and sent pictures open at original resolution', async () => {
    await page.evaluate(() => (window as any).chat.receive({ t: 'chat.snapshot', floor: 'home', you: { id: 'owner', name: 'Demo' }, messages: [] }, 'Home'));
    await page.getByRole('button', { name: 'Messages', exact: true }).click();
    const input = page.getByRole('textbox', { name: 'Message the floor' });
    await input.fill('A caption');
    const png = await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 800;
      canvas.height = 400;
      const png = canvas.toDataURL('image/png');
      const blob = await (await fetch(png)).blob();
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([blob], 'screenshot.png', { type: blob.type }));
      clipboardData.items.add(new File([blob], 'another.png', { type: blob.type }));
      document.querySelector('.fc-compose textarea')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      return png;
    });
    const picture = page.getByRole('button', { name: 'Open screenshot.png' });
    const viewer = page.getByRole('dialog', { name: 'screenshot.png' });
    await picture.click();
    await viewer.waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await picture.evaluate((el) => document.activeElement === el), true);
    await page.getByRole('button', { name: 'Remove screenshot.png' }).click();
    assert.equal(await picture.count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Open another.png' }).count(), 1);
    assert.equal(await input.inputValue(), 'A caption');

    await page.route('**/api/chat/attachment?*', (r) => r.fulfill({ contentType: 'image/png', body: Buffer.from(png.split(',')[1], 'base64') }));
    await page.evaluate(() =>
      (window as any).chat.receive(
        {
          t: 'chat.message',
          floor: 'home',
          message: {
            id: 'posted',
            at: Date.now(),
            from: { id: 'owner', name: 'Demo' },
            text: '',
            attachments: Array.from({ length: 5 }, (_, i) => ({ id: `picture${i}`, name: `screenshot${i}.png`, size: 128, image: true })),
          },
        },
        'Home',
      ),
    );
    assert.equal(await page.locator('.fc-gallery button').count(), 4);
    await page.getByRole('button', { name: 'Open gallery (5 images)' }).click();
    await page.getByRole('button', { name: 'Next image' }).click();
    const last = page.getByRole('dialog', { name: 'screenshot4.png' });
    await last.waitFor();
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>('.wt-lightbox-img')?.naturalWidth === 800);
    await page.getByRole('button', { name: 'Close preview' }).click();
    assert.equal(await last.count(), 0);
  });
});
