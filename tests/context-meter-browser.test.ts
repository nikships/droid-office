import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSync } from 'esbuild';
import { browserStatus, closeBrowser, launchBrowser, newIsolatedContext } from '../src/server/whiteboard-browser.js';
const browser = browserStatus();
test('a pane header reads the context footer above status lines, repaints for a worker swapped in while covered, and leaves the Thread its context line when it has no reading', {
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
        const worker = (id) => ({ id, name: id, color: '#6aa9ff', status: 'working', kind: 'agent', model: 'claude-opus-4', deskId: 'd', acked: true });
        const footer = (id, percent, below) => {
          const rows = 24;
          const text = ['╭' + '─'.repeat(40) + '╮', '│ > ', '╰' + '─'.repeat(40) + '╯', '[⏱ 11s, context: ' + percent + '%] ? for help', ...below];
          const lines = {};
          text.forEach((row, i) => (lines[rows - text.length + i] = [[row]]));
          store.apply({ t: 'screen', workerId: id, cols: 80, rows, lines, full: true });
        };
        for (const id of ['a', 'b']) store.apply({ t: 'worker.update', worker: worker(id) });
        footer('a', 93, ['  Auto (High) · Opus', '  ~/repo · main', '  MCP: 2 servers']);
        footer('b', 12, []);
        const noop = () => {};
        const listeners = new Set();
        const net = { send: () => Promise.resolve(undefined), onMessage: (fn) => (listeners.add(fn), () => listeners.delete(fn)) };
        const host = new Proxy({ net, live: () => true, floor: () => 'f', busy: () => false, usable: () => true, read: () => '', terminal: () => new Promise(noop), mission: () => undefined, worker: (id) => store.workers.get(id) }, { get: (target, key) => (key in target ? target[key] : noop) });
        const pane = createPane(host, 0);
        document.body.append(pane.el);
        const show = (id, covered, view = 'terminal') => pane.update({ worker: store.workers.get(id), view, focused: false, maximized: false, canMaximize: false, covered, candidates: [], anyone: true, takeFocus: false });
        const label = () => (pane.el.querySelector('.dash-context').hidden ? undefined : pane.el.querySelector('[role=meter]').getAttribute('aria-label'));
        window.run = () => {
          const seen = [];
          show('a', false);
          seen.push(label());
          show('b', true);
          seen.push(label());
          footer('b', 40, []);
          pane.paintContext();
          seen.push(label());
          show('b', false);
          seen.push(label());
          return seen;
        };
        let rev = 0;
        const line = () => pane.el.querySelector('.wt-stream')?.textContent.match(/Context: \\d+%/)?.[0];
        window.thread = () => {
          const seen = [];
          store.apply({ t: 'worker.update', worker: { ...worker('c'), sessionId: 's' } });
          show('c', false, 'thread');
          const live = () => { for (const fn of listeners) fn({ t: 'thread.live', workerId: 'c', sessionId: 's', live: { rev: ++rev, at: Date.now(), status: 'working', working: 'thinking', contextPercent: 42, tools: [] } }); };
          live();
          seen.push([label(), line()]);
          footer('c', 42, []);
          pane.paintContext();
          seen.push([label(), line()]);
          store.apply({ t: 'worker.remove', workerId: 'c' });
          store.apply({ t: 'worker.update', worker: { ...worker('c'), sessionId: 's' } });
          pane.paintContext();
          seen.push([label(), line()]);
          return seen;
        };`,
    },
  }).outputFiles[0].text;
  await page.addScriptTag({ content: bundle });
  assert.deepEqual(await page.evaluate(() => (window as unknown as { run(): (string | undefined)[] }).run()), ['Context 93% used', 'Context 12% used', 'Context 12% used', 'Context 40% used']);
  assert.deepEqual(
    await page.evaluate(() => (window as unknown as { thread(): unknown[] }).thread()),
    [
      [undefined, 'Context: 42%'],
      ['Context 42% used', undefined],
      [undefined, 'Context: 42%'],
    ],
    'the Thread keeps its context line whenever the header has no reading to show',
  );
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
          const w = { id: 'v' + i, name: 'v' + i, color: '#6aa9ff', status: 'working', kind: 'agent', model: 'claude-opus-4', deskId: 'd', acked: true, ...(c.context ? { context: c.context } : {}) };
          store.apply({ t: 'worker.update', worker: w });
          const lines = {};
          if (c.percent !== undefined) lines[23] = [['[⏱ 11s, context: ' + c.percent + '%] ? for help']];
          store.apply({ t: 'screen', workerId: w.id, cols: 80, rows: 24, lines, full: true });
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
