import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { BrowserError, browserStatus, closeBrowser, ensureBrowser, type InstallProgress, launchBrowser, newIsolatedContext, pinnedBrowser, revisionDir } from '../src/server/whiteboard-browser.js';

/** Points the browsers folder at a fresh temporary one for the test. */
function emptyFolder(t: TestContext): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'office-browsers-'));
  const before = process.env.DROID_OFFICE_BROWSERS_PATH;
  process.env.DROID_OFFICE_BROWSERS_PATH = dir;
  t.after(() => {
    if (before === undefined) delete process.env.DROID_OFFICE_BROWSERS_PATH;
    else process.env.DROID_OFFICE_BROWSERS_PATH = before;
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

/** What playwright-core leaves behind when a download finished. */
function fakeInstall(folder: string) {
  const dir = revisionDir(folder, pinnedBrowser().revision);
  mkdirSync(path.join(dir, 'chrome-headless-shell-test'), { recursive: true });
  writeFileSync(path.join(dir, 'INSTALLATION_COMPLETE'), '');
}

test('one download runs at a time and every caller sees its progress', async (t) => {
  const folder = emptyFolder(t);
  let runs = 0;
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const install = async (to: string, emit: (p: InstallProgress) => void) => {
    runs++;
    assert.equal(to, folder);
    emit({ phase: 'downloading', percent: 50, message: 'halfway' });
    await gate;
    fakeInstall(to);
  };
  const first: InstallProgress[] = [];
  const second: InstallProgress[] = [];
  const a = ensureBrowser({ install, onProgress: (p) => first.push(p) });
  assert.equal(browserStatus().installing, true);
  const b = ensureBrowser({ install, onProgress: (p) => second.push(p) });
  assert.equal(a, b, 'the second call joins the first');
  finish();
  const [x, y] = await Promise.all([a, b]);
  assert.equal(runs, 1);
  assert.equal(x.installed, true);
  assert.equal(y.installed, true);
  assert.equal(browserStatus().installing, false);
  assert.ok(first.some((p) => p.percent === 50));
  assert.ok(
    second.some((p) => p.percent === 50),
    'a late caller is caught up on the current progress',
  );
  assert.equal(first.at(-1)?.phase, 'done');
  // Installed: nothing runs again.
  await ensureBrowser({ install });
  assert.equal(runs, 1);
});

test('a failed download rejects with a BrowserError, is kept as the last error, and can be retried', async (t) => {
  const folder = emptyFolder(t);
  await assert.rejects(
    ensureBrowser({
      install: async () => {
        throw new Error('getaddrinfo ENOTFOUND cdn.playwright.dev');
      },
    }),
    (err: unknown) => err instanceof BrowserError && err.kind === 'download-failed',
  );
  const status = browserStatus();
  assert.equal(status.installed, false);
  assert.equal(status.installing, false);
  assert.equal(status.lastError?.kind, 'download-failed');
  await assert.rejects(ensureBrowser({ install: async () => {} }), (err: unknown) => err instanceof BrowserError && /incomplete/.test(err.detail), 'a download that leaves nothing behind is a failure');
  await ensureBrowser({ install: async (to) => fakeInstall(to) });
  assert.equal(browserStatus().installed, true);
  assert.equal(browserStatus().lastError, null, 'a success clears the last error');
  assert.equal(folder, browserStatus().path);
});

// The real thing. The browser is whatever this machine (or CI's step) downloaded into the shared folder.
const real = browserStatus();
const skipReason = real.installed ? false : `Chromium isn't downloaded in ${real.path}; run "node bin/droid-office.js browser install" to run this test`;

test('a real launch runs headless Chromium with its sandbox on', { skip: skipReason, timeout: 90_000 }, async (t) => {
  await closeBrowser();
  t.after(closeBrowser);
  const browser = await launchBrowser();
  assert.equal(browser, await launchBrowser(), 'one browser process is reused');
  assert.match(browser.version(), /^\d+\./);
  const context = await newIsolatedContext(browser);
  const page = await context.newPage();
  assert.match(await page.evaluate(() => navigator.userAgent), /HeadlessChrome/);
  await context.close();

  if (process.platform !== 'win32') {
    // Inspect this browser, not other offices or UI drives using the same executable.
    const devtools = await browser.newBrowserCDPSession();
    try {
      const { processInfo } = await devtools.send('SystemInfo.getProcessInfo');
      const pid = processInfo.find((info) => info.type === 'browser')?.id;
      assert.ok(pid, 'the browser process is running');
      const args = execFileSync('ps', ['-p', String(pid), '-o', 'args='], { encoding: 'utf8' }).trim();
      assert.ok(args.startsWith(browserStatus().executable as string), args);
      assert.ok(!args.includes('--no-sandbox'), args);
    } finally {
      await devtools.detach();
    }
  }
});

test('a fresh context gets no permissions, no storage from another context, and no service workers', { skip: skipReason, timeout: 90_000 }, async (t) => {
  t.after(closeBrowser);
  const server = http.createServer((req, res) => {
    if (req.url === '/sw.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end('self.addEventListener("install", () => {});');
      return;
    }
    res.setHeader('content-type', 'text/html');
    res.end('<!doctype html><title>t</title><p>hi</p>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const browser = await launchBrowser();

  const one = await newIsolatedContext(browser);
  const pageOne = await one.newPage();
  await pageOne.goto(url);
  await pageOne.evaluate(() => localStorage.setItem('secret', 'one'));
  const states = await pageOne.evaluate(async () => {
    const names = ['geolocation', 'camera', 'microphone', 'clipboard-read', 'notifications'] as const;
    const out: Record<string, string> = {};
    for (const name of names) {
      try {
        out[name] = (await navigator.permissions.query({ name: name as PermissionName })).state;
      } catch {
        out[name] = 'unsupported';
      }
    }
    return out;
  });
  for (const [name, state] of Object.entries(states)) assert.notEqual(state, 'granted', `${name} is ${state}`);

  const two = await newIsolatedContext(browser);
  const pageTwo = await two.newPage();
  await pageTwo.goto(url);
  assert.equal(await pageTwo.evaluate(() => localStorage.getItem('secret')), null, 'another context shares no storage');
  // Playwright lets register() resolve but never keeps the registration or runs the worker.
  const registrations = await pageTwo.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js').catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 300));
    return (await navigator.serviceWorker.getRegistrations()).length;
  });
  assert.equal(registrations, 0);
  assert.equal(two.serviceWorkers().length, 0);
  await one.close();
  await two.close();
});
