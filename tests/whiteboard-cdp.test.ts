import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { browserStatus, closeBrowser, launchBrowser, newIsolatedContext } from '../src/server/whiteboard-browser.js';
import { createOfficeBlocker } from '../src/server/whiteboard-render/browser-lifecycle.js';

// A loopback-only differential check. Re-run this on Chromium upgrades before
// considering a switch to CDP interception. A browser may add WebSocket support
// to the CDP filters later, so report those results rather than requiring a leak.
test('the Whiteboard browser bridge blocks WebSocket upgrades to office ports', { skip: browserStatus().installed ? false : 'Install pinned Chromium to compare WebSocket isolation', timeout: 60_000 }, async (t) => {
  const site = createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>local test</title>'));
  let connections = 0;
  site.on('upgrade', (_req, socket) => {
    connections++;
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
  });
  site.listen(0, '127.0.0.1');
  await once(site, 'listening');
  t.after(async () => {
    await closeBrowser();
    site.closeAllConnections();
    site.close();
  });
  const port = (site.address() as AddressInfo).port;
  const host = `127.0.0.1:${port}`;
  const blocked = createOfficeBlocker(() => ({ hosts: [], ports: [port] }))!;
  const browser = await launchBrowser();
  for (const mode of ['control', 'Fetch.enable', 'Network.setBlockedURLs', 'routeWebSocket']) {
    const context = await newIsolatedContext(browser);
    try {
      if (mode === 'routeWebSocket') await context.routeWebSocket(blocked, (socket) => socket.close());
      const page = await context.newPage();
      await page.goto(`http://${host}/`);
      const session = await context.newCDPSession(page);
      if (mode === 'Fetch.enable') {
        session.on('Fetch.requestPaused', (e) => void session.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'BlockedByClient' }).catch(() => {}));
        await session.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
      } else if (mode === 'Network.setBlockedURLs') {
        await session.send('Network.enable');
        await session.send('Network.setBlockedURLs', { urls: [`ws://${host}/*`] });
      }
      connections = 0;
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            const socket = new WebSocket(`ws://${location.host}/test`);
            socket.addEventListener('error', () => resolve());
            socket.addEventListener('close', () => resolve());
            setTimeout(resolve, 2000);
          }),
      );
      t.diagnostic(`Chromium ${browser.version()} / ${mode} / ${connections} loopback upgrades`);
      if (mode === 'control') assert.equal(connections, 1);
      if (mode === 'routeWebSocket') assert.equal(connections, 0);
    } finally {
      await context.close();
    }
  }
});
