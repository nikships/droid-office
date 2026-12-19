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
