import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSync } from 'esbuild';
import { browserStatus, closeBrowser, launchBrowser, newIsolatedContext } from '../src/server/whiteboard-browser.js';
const browser = browserStatus();
test('a pane header reads the context on worker info for every worker kind, and the Thread leaves its context line to the header only while the header shows one', {
  skip: !browser.installed && `Chromium is not installed in ${browser.path}`,
}, async (t) => {
  t.after(closeBrowser);
  const ctx = await newIsolatedContext(await launchBrowser());
  const page = await ctx.newPage();
  await page.setContent('<body></body>');
  const bundle = buildSync({
    bundle: true,
    format: 'iife',
    write: false,
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { createPane } from './src/client/dashboard-pane';
        import { store } from './src/client/state';
        import { setThreadViewPrefs } from './src/client/ui/thread-view-prefs';
        const worker = (id, more = {}) => ({ id, name: id, color: '#6aa9ff', status: 'working', kind: 'agent', model: 'claude-opus-4', deskId: 'd', acked: true, ...more });
        const put = (w) => store.apply({ t: 'worker.update', worker: w });
        put(worker('a', { contextPercent: 93 }));
        put(worker('b', { contextPercent: 12 }));
        put(worker('z', { contextPercent: 30, status: 'offline' }));
        const noop = () => {};
        const listeners = new Set();
        const net = { send: () => Promise.resolve(undefined), onMessage: (fn) => (listeners.add(fn), () => listeners.delete(fn)) };
        const host = new Proxy({ net, live: () => true, floor: () => 'f', busy: () => false, usable: () => true, read: () => '', terminal: () => new Promise(noop), mission: () => undefined, worker: (id) => store.workers.get(id) }, { get: (target, key) => (key in target ? target[key] : noop) });
        const pane = createPane(host, 0);
        document.body.append(pane.el);
        const show = (id, covered, view = 'terminal') => pane.update({ worker: store.workers.get(id), view, focused: false, maximized: false, canMaximize: false, covered, candidates: [], anyone: true, takeFocus: false });
        const label = () => (pane.el.querySelector('.dash-context').hidden ? undefined : pane.el.querySelector('.dash-context-meter').getAttribute('aria-label'));
        window.run = () => {
          const seen = [];
          show('a', false);
          seen.push(label());
          show('b', true);
          seen.push(label());
          put(worker('b', { contextPercent: 40 }));
          show('b', false);
          seen.push(label());
          show('z', false, 'info');
          seen.push(label());
          return seen;
        };
        let rev = 0;
        const line = () => pane.el.querySelector('.wt-stream')?.textContent.match(/Context: (?:~\\S+ \\/ \\S+ tokens|\\d+%)/)?.[0];
        const live = (id, session) => { for (const fn of listeners) fn({ t: 'thread.live', workerId: id, sessionId: session, live: { rev: ++rev, at: Date.now(), status: 'working', working: 'thinking', contextPercent: 42, tools: [] } }); };
        window.thread = () => {
          const seen = [];
          setThreadViewPrefs({ contextMeter: true });
          put(worker('c', { sessionId: 's' }));
          show('c', false, 'thread');
          live('c', 's');
          seen.push([label(), line()]);
          put(worker('c', { sessionId: 's', contextPercent: 42 }));
          show('c', false, 'thread');
          seen.push([label(), line()]);
          setThreadViewPrefs({ contextMeter: false });
          seen.push([label(), line()]);
          put(worker('c', { sessionId: 's', context: { used: 111000, limit: 250000, compacts: true } }));
          show('c', false, 'thread');
          seen.push([label(), line()]);
          setThreadViewPrefs({ contextMeter: true });
          seen.push([label(), line()]);
          return seen;
        };
        window.cloud = () => {
          put(worker('k', { kind: 'cloud', sessionId: 'ks', cloud: { computerId: 'c', computerName: 'mac', providerType: 'byom' }, context: { used: 20125, limit: 872000 } }));
          show('k', false, 'thread');
          return label();
        };`,
    },
  }).outputFiles[0].text;
  await page.addScriptTag({ content: bundle });
  type Win = { run(): (string | undefined)[]; thread(): unknown[]; cloud(): string | undefined };
  assert.deepEqual(await page.evaluate(() => (window as unknown as Win).run()), ['Context 93% used', 'Context 12% used', 'Context 40% used', undefined], 'a worker swapped in while covered shows its own share; an asleep worker shows none');
  assert.deepEqual(
    await page.evaluate(() => (window as unknown as Win).thread()),
    [
      [undefined, 'Context: 42%'],
      ['Context 42% used', undefined],
      [undefined, 'Context: 42%'],
      [undefined, 'Context: ~111k / 250k tokens'],
      ['Context 111k of 250k tokens', undefined],
    ],
    'the Thread keeps its context line, from the worker’s own reading when it has one, whenever the header has no reading or the setting is off',
  );
  assert.equal(await page.evaluate(() => (window as unknown as Win).cloud()), 'Context 20.1k of 872k tokens', 'a Factory session’s reading reaches the header from worker info, with no Thread handshake');
});
test('the meter is quiet text below the zone, rings from it, draws a bottom hairline, names a differing model window, and hides with its setting', {
  skip: !browser.installed && `Chromium is not installed in ${browser.path}`,
}, async (t) => {
  t.after(closeBrowser);
  const ctx = await newIsolatedContext(await launchBrowser());
  const page = await ctx.newPage();
  await page.setContent('<body></body>');
  const assets = ['/icons/*', '/fonts/*', '/wallpapers/*', '/img/*', '/*.svg', '/*.png', '/*.woff2', '/*.jpg', '/*.webp'];
  const css = buildSync({ bundle: true, write: false, entryPoints: ['src/client/style.css'], loader: { '.svg': 'dataurl', '.woff2': 'dataurl', '.png': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl' }, external: assets }).outputFiles[0]
    .text;
  await page.addStyleTag({ content: `${css} .dash-pane { position: relative; left: 0; top: 0; height: 120px; animation: none; }` });
  const bundle = buildSync({
    bundle: true,
    format: 'iife',
    write: false,
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { createPane } from './src/client/dashboard-pane';
        import { store } from './src/client/state';
        import { setThreadViewPrefs } from './src/client/ui/thread-view-prefs';
        const noop = () => {};
        const host = new Proxy({ live: () => true, floor: () => 'f', busy: () => false, usable: () => true, read: () => '', terminal: () => new Promise(noop), mission: () => undefined, worker: (id) => store.workers.get(id) }, { get: (target, key) => (key in target ? target[key] : noop) });
        const panes = [];
        window.mount = (cases) => cases.map((c, i) => {
          const w = { id: 'v' + i, name: 'v' + i, color: '#6aa9ff', status: 'working', kind: 'agent', model: 'claude-opus-4', deskId: 'd', acked: true, ...(c.context ? { context: c.context } : {}), ...(c.percent !== undefined ? { contextPercent: c.percent } : {}) };
          store.apply({ t: 'worker.update', worker: w });
          const pane = createPane(host, i);
          pane.el.style.width = c.width + 'px';
          document.body.append(pane.el);
          pane.update({ worker: w, view: 'terminal', focused: false, maximized: false, canMaximize: false, covered: false, candidates: [], anyone: true, takeFocus: false });
          panes.push(pane);
        });
        window.read = () => panes.map((pane) => {
          const meter = pane.el.querySelector('.dash-context');
          const line = pane.el.querySelector('.dash-context-line');
          const shown = (el) => !!el && getComputedStyle(el).display !== 'none';
          return {
            meter: shown(meter) ? pane.el.querySelector('.dash-context-meter').innerText.trim() : undefined,
            tone: meter.dataset.tone,
            ring: shown(meter) && shown(pane.el.querySelector('.dash-context-ring')),
            window: pane.el.querySelector('.dash-context-window').hidden ? undefined : pane.el.querySelector('.dash-context-window').textContent,
            line: shown(line) ? Math.round((line.firstElementChild.getBoundingClientRect().width / line.getBoundingClientRect().width) * 100) : undefined,
            notch: shown(line) && shown(line.lastElementChild),
            inset: shown(line) ? [line.getBoundingClientRect().bottom === pane.el.getBoundingClientRect().bottom - 1, line.getBoundingClientRect().left > pane.el.getBoundingClientRect().left + 4] : undefined,
          };
        });
        window.prefs = (p) => setThreadViewPrefs(p);`,
    },
  }).outputFiles[0].text;
  await page.addScriptTag({ content: bundle });
  type Read = { meter?: string; tone?: string; ring: boolean; window?: string; line?: number; notch: boolean; inset?: boolean[] };
  type Win = { mount(cases: unknown[]): void; read(): Read[]; prefs(p: unknown): void };
  await page.evaluate(() => (window as unknown as Win).prefs({ contextMeter: true, contextZone: 50 }));
  await page.evaluate(() =>
    (window as unknown as Win).mount([
      { width: 820, percent: 12 },
      { width: 820, context: { used: 107_000, limit: 200_000 } },
      { width: 820, context: { used: 111_000, limit: 250_000, compacts: true, window: 872_000 } },
      { width: 820, context: { used: 240_000, limit: 250_000, compacts: true }, percent: 95 },
      { width: 320, percent: 12 },
      { width: 320, percent: 66 },
    ]),
  );
  await page.waitForTimeout(100);
  const read = await page.evaluate(() => (window as unknown as Win).read());
  assert.deepEqual(read, [
    { meter: '12%', tone: 'calm', ring: false, window: undefined, line: 12, notch: true, inset: [true, true] },
    { meter: '107k / 200k', tone: 'zone', ring: true, window: undefined, line: 54, notch: true, inset: [true, true] },
    { meter: '111k / 250k', tone: 'calm', ring: false, window: 'Model window 872k', line: 44, notch: true, inset: [true, true] },
    { meter: '240k / 250k', tone: 'full', ring: true, window: undefined, line: 96, notch: true, inset: [true, true] },
    { meter: undefined, tone: 'calm', ring: false, window: undefined, line: 12, notch: true, inset: [true, true] },
    { meter: '66%', tone: 'zone', ring: false, window: undefined, line: 66, notch: true, inset: [true, true] },
  ]);
  await page.evaluate(() => (window as unknown as Win).prefs({ contextZone: 0 }));
  assert.deepEqual(
    (await page.evaluate(() => (window as unknown as Win).read())).map((r) => [r.tone, r.notch]),
    [
      ['calm', false],
      ['calm', false],
      ['calm', false],
      ['full', false],
      ['calm', false],
      ['calm', false],
    ],
    'with the zone off there is no notch and no zone tone, only the full pill',
  );
  await page.evaluate(() => (window as unknown as Win).prefs({ contextMeter: false }));
  assert.ok(
    (await page.evaluate(() => (window as unknown as Win).read())).every((r) => r.meter === undefined && r.line === undefined),
    'the setting hides header meter and hairline together',
  );
});
