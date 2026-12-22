#!/usr/bin/env node
// Drives a clone of the owner's office (clone-office.sh) in one self-contained browser run:
// launches Playwright's headless shell, opens the clone's workspace as the owner (their
// localStorage, written before the first load), waits for it to connect, runs a steps file, saves
// its screenshots and exits. Nothing outlives the run, so nothing can go stale between commands
// the way a long-lived browser session does.
//
//   node .agents/skills/office-clone/scripts/office-run.mjs <clone-dir> [steps.mjs] [--out DIR] [--size 1440x900] [--timeout 120] [--source BUILT_CHECKOUT] [--desktop]
//
// A steps file exports a default async function that gets the helpers below:
//
//   export default async ({ page, js, click, shot, sleep, waitFor, reload, log }) => {
//     await click('[data-tel="settings.open"]');      // the first match, or the first whose text fits
//     await click('.settings-tab', /Connections/);
//     await shot('connections');                      // <out>/connections.png
//   };
//
// Without a steps file it saves <out>/office.png: a smoke check that the clone renders.
// Exit code 1 when the office never got ready, the page crashed or a step threw.

import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkDesktop, createDesktop } from './office-desktop.mjs';
import { headlessShell, nativeClonePage, runnerOptions, runnerUrl } from './office-run-options.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../..');

const opts = runnerOptions(process.argv.slice(2));
const [cloneDir, stepsFile] = opts.positional;
if (opts.help || !cloneDir) {
  console.log(
    readFileSync(new URL(import.meta.url), 'utf8')
      .split('\n')
      .slice(1, 19)
      .map((l) => l.replace(/^\/\/ ?/, ''))
      .join('\n'),
  );
  process.exit(opts.help ? 0 : 1);
}
// Fail before opening a native window if the optional CLI or permission is missing.
if (opts.desktop) await checkDesktop();
const clone = path.resolve(cloneDir);
const start = path.join(clone, 'start.sh');
if (!existsSync(start)) {
  console.error(`office-run: ${clone} is not a clone (no start.sh): make one with clone-office.sh`);
  process.exit(1);
}
const port = Number(/--port (\d+)/.exec(readFileSync(start, 'utf8'))?.[1]);
if (!port || port === 4600) {
  console.error(`office-run: refusing port ${port || '?'}: this only drives a clone, never the owner's own office`);
  process.exit(1);
}
const url = runnerUrl(port, opts.source);
const out = path.resolve(opts.out ?? path.join(clone, 'shots'));
mkdirSync(out, { recursive: true });
const [width, height] = /^\d+x\d+$/.test(opts.size ?? '') ? opts.size.split('x').map(Number) : [];
if (!width || !height || !(opts.timeout > 0)) {
  console.error(`office-run: --size is WIDTHxHEIGHT (got ${opts.size}) and --timeout a number of seconds above 0 (got ${opts.timeout})`);
  process.exit(1);
}
// Loaded before the browser starts, so a broken steps file fails in a second, not after the boot.
let steps;
if (stepsFile) {
  try {
    steps = (await import(pathToFileURL(path.resolve(stepsFile)).href)).default;
  } catch (err) {
    console.error(`office-run: couldn't load ${stepsFile}: ${err.message}`);
    process.exit(1);
  }
  if (typeof steps !== 'function') {
    console.error(`office-run: ${stepsFile} has to export a default async function`);
    process.exit(1);
  }
}

const exe = headlessShell();
if (!exe && !opts.source) {
  console.error('office-run: no headless shell found: run `node bin/droid-office.js browser install` from the repository root');
  process.exit(1);
}
try {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
} catch (err) {
  console.error(`office-run: nothing answers on ${url} (${err.message}): start the clone with ${start} (fireAndForget) after npm run build`);
  process.exit(1);
}

const { chromium } = await import(pathToFileURL(path.join(repo, 'node_modules/playwright-core/index.mjs')).href);
const storage = path.join(clone, 'local-storage.json');
let settings;
try {
  settings = existsSync(storage) ? JSON.parse(readFileSync(storage, 'utf8')) : undefined;
  if (!settings) console.warn('office-run: no local-storage.json in the clone: the office opens with default browser settings');
} catch (err) {
  console.warn(`office-run: can't read ${storage} (${err.message}): the office opens with default browser settings`);
}

// Native source mode keeps the app's real window and display size.
let running;
let browser;
let desktop;
let closing = false;
let launching = true;
let requestedExit;
const launchAbort = new AbortController();
const closeAndExit = async (code) => {
  if (closing) return;
  closing = true;
  if (desktop) {
    try {
      await desktop.close();
      console.log(`office-run: desktop trace ${path.join(desktop.stateRoot, 'trace.html')}`);
    } catch (error) {
      console.error(`office-run: desktop cleanup failed: ${error.message}`);
      code = 1;
    }
  }
  running?.quit();
  if (browser) await browser.close().catch(() => undefined);
  process.exit(code);
};
const interrupt = (code) => {
  requestedExit = code;
  launchAbort.abort();
  running?.quit();
  if (!launching) void closeAndExit(code);
};
process.once('SIGINT', () => interrupt(130));
process.once('SIGTERM', () => interrupt(143));
if (opts.source) {
  const socket = createServer();
  await new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', resolve);
  });
  const debugPort = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const { launchApp } = await import('./office-app.mjs');
  running = await launchApp({ source: opts.source, clone, port, userData: mkdtempSync(path.join(out, 'profile-')), debugPort, log: path.join(out, 'app.log'), signal: launchAbort.signal });
  try {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`);
  } catch (error) {
    running.quit();
    throw error;
  }
} else {
  browser = await chromium.launch({ executablePath: exe, headless: true });
}
launching = false;
if (requestedExit !== undefined) await closeAndExit(requestedExit);
let context;
let page;
try {
  context = running ? browser.contexts()[0] : await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  // Once per tab, before the office's own code: a reload mid-run keeps what the run changed.
  if (settings)
    await context.addInitScript((d) => {
      if (sessionStorage.getItem('office-run.loaded')) return;
      for (const [k, v] of Object.entries(d)) localStorage.setItem(k, v);
      sessionStorage.setItem('office-run.loaded', '1');
    }, settings);
  page = running ? context.pages().find((p) => nativeClonePage(p.url(), port)) : await context.newPage();
  if (!page) throw new Error('the native app has no clone page');
} catch (err) {
  console.error(`office-run: couldn't open a page: ${err.message}`);
  await closeAndExit(1);
}
const problems = [];
let crashed = false;
page.on('crash', () => {
  crashed = true;
  console.error('office-run: the page crashed');
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') problems.push(`console: ${m.text().slice(0, 300)}`);
});
// A native confirm() or alert() would stall every step after it: accept it and say so.
page.on('dialog', (d) => {
  console.log(`office-run: ${d.type()} "${d.message().slice(0, 160)}" accepted`);
  d.accept().catch((err) => problems.push(`dialog: ${err.message}`));
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The top bar's link dot says "up" once the workspace is authorized, connected and on its floor. */
const ready = () => page.waitForFunction(() => document.querySelector('.dash-link')?.dataset.state === 'up', undefined, { timeout: opts.timeout * 1000 });
const helpers = {
  page,
  url,
  out,
  sleep,
  log: (...a) => console.log(...a),
  /** Runs a function (or an expression string) in the page and returns its JSON result. */
  js: (fn, arg) => (typeof fn === 'string' ? page.evaluate(fn) : page.evaluate(fn, arg)),
  /** Clicks the first element matching `selector` whose text matches `text` (a string or RegExp). */
  click: async (selector, text) => {
    const loc = text === undefined ? page.locator(selector).first() : page.locator(selector, { hasText: text }).first();
    await loc.click({ timeout: 10_000 });
    await sleep(400);
  },
  waitFor: (fn, arg, timeoutMs = 30_000) => page.waitForFunction(fn, arg, { timeout: timeoutMs }),
  /** Saves <out>/<name>.png (the page, or one element by selector) and prints its path. */
  shot: async (name, selector) => {
    const file = path.resolve(out, `${String(name).replace(/\.png$/, '')}.png`);
    if (!file.startsWith(out + path.sep)) throw new Error(`shot: ${name} is outside ${out}`);
    if (selector) await page.locator(selector).first().screenshot({ path: file });
    else await page.screenshot({ path: file });
    console.log(`shot ${file}`);
    return file;
  },
  /** Reloads and waits for the office again. */
  reload: async () => {
    await page.reload();
    await ready();
  },
};

let code = 0;
try {
  await page.goto(url);
  await ready();
  const seen = await page.evaluate(() => ({
    floor: document.querySelector('button.dash-floor-chip[aria-current] .dash-floor-name')?.textContent ?? 'none',
    workers: document.querySelectorAll('button.dash-row-open[data-worker]:not([data-worker="orchestrator"])').length,
  }));
  console.log(`office-run: ready on ${url} (floor ${seen.floor}, ${seen.workers} workers)`);
  if (opts.desktop) {
    desktop = await createDesktop({ pid: running.pid, out });
    helpers.desktop = desktop;
  }
  if (steps) await steps(helpers);
  else await helpers.shot('office');
} catch (err) {
  code = 1;
  console.error(`office-run: ${crashed ? 'the page crashed' : err.message}`);
  await helpers.shot('failure').catch(() => undefined);
} finally {
  if (problems.length) console.log(`office-run: the page reported:\n  ${[...new Set(problems)].slice(0, 20).join('\n  ')}`);
}
await closeAndExit(code);
