import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildSync } from 'esbuild';
import { browserStatus, closeBrowser, launchBrowser, newIsolatedContext } from '../src/server/whiteboard-browser.js';

const status = browserStatus();
test('crew deck shows task-first live cards and opens workers across floors', { skip: status.installed ? false : `Chromium is not installed in ${status.path}` }, async (t) => {
  const browser = await launchBrowser();
  t.after(closeBrowser);
  const context = await newIsolatedContext(browser);
  t.after(() => context.close());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const bundle = buildSync({
    stdin: { contents: "export { createBuildingView } from './dashboard-building-view';", resolveDir: fileURLToPath(new URL('../src/client', import.meta.url)) },
    bundle: true,
    format: 'iife',
    globalName: 'BuildingUI',
    write: false,
    target: 'es2022',
  }).outputFiles[0].text;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.setContent('<!doctype html><body class="dashboard"><div id="dashboard"></div></body>');
  await page.addStyleTag({ content: readFileSync(new URL('../src/client/style.css', import.meta.url), 'utf8') });
  await page.addScriptTag({ content: 'window.__name = (fn) => fn;' });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => {
    const w = window as any;
    w.opened = [];
    w.hired = 0;
    w.back = 0;
    w.view = w.BuildingUI.createBuildingView({ open: (row: any) => w.opened.push([row.worker.id, row.floorId]), workspace: () => w.back++, hire: () => w.hired++ });
    document.querySelector('#dashboard')!.append(w.view.el);
    w.view.el.hidden = false;
    w.state = {
      live: true,
      canHire: true,
      labelsOn: true,
      rows: [
        {
          worker: {
            id: 'pixel',
            name: 'Pixel',
            kind: 'agent',
            color: '#a8d354',
            status: 'working',
            acked: false,
            task: { name: 'Document AWS infrastructure', summary: 'Mapping the deployment pipeline and the services it starts.', generated: true },
            model: 'custom:droidproxy:gpt-6.1-sol',
          },
          kind: 'desk',
          floorId: 'office',
          floorName: 'droid-office',
          repo: 'nikships/droid-office',
          depth: 0,
        },
        {
          worker: {
            id: 'nibble',
            name: 'Nibble',
            kind: 'agent',
            color: '#4dbed4',
            status: 'needs_input',
            acked: false,
            lead: 'pixel',
            task: { name: 'Verify DNS and networking', summary: 'Compare the hosted zones before changing the records.', generated: true },
            activity: 'Verifying DNS & networking',
            model: 'custom:droidproxy:gpt-6.1-sol',
            todos: { done: 3, total: 5, current: 'Write the tests' },
          },
          kind: 'desk',
          floorId: 'tools',
          floorName: 'Tools',
          repo: 'nikships/tools',
          leadName: 'Pixel',
          depth: 1,
        },
        {
          worker: { id: 'dot', name: 'Dot', kind: 'agent', color: '#d395ce', status: 'done', acked: false, task: { name: 'Rerun the messaging collector', summary: 'Local prompt preview' } },
          kind: 'desk',
          floorId: 'office',
          floorName: 'droid-office',
          depth: 0,
        },
        { worker: { id: 'widget', name: 'Widget', kind: 'agent', color: '#ce95ce', status: 'offline', acked: true, title: 'Reviewing logs & cost data' }, kind: 'desk', floorId: 'tools', floorName: 'Tools', depth: 0 },
        { worker: { id: 'bot', name: 'Remote bot', kind: 'agent', status: 'needs_input', remote: true }, kind: 'bot', floorId: '__mission__', floorName: 'Mission Control', depth: 0 },
      ],
    };
    w.paint = () => w.view.update(w.state);
    w.paint();
  });
  const cards = page.locator('.dash-building-worker');
  const pixel = page.locator('[data-worker=pixel]');
  const nibble = page.locator('[data-worker=nibble]');
  assert.equal(await cards.count(), 5);
  assert.equal(await page.getByRole('searchbox').count(), 0);
  assert.equal(await page.getByRole('combobox').count(), 0);
  assert.equal(await page.locator('.dash-building-tally').innerText(), '1 worker needs you');
  assert.equal(await pixel.locator('.dash-building-subject').innerText(), 'Document AWS infrastructure');
  assert.match(await pixel.innerText(), /Mapping the deployment pipeline/);
  assert.match((await pixel.locator('.model-badge-logo > img').getAttribute('src')) ?? '', /openai/);
  assert.doesNotMatch(await cards.allInnerTexts().then((words) => words.join(' ')), /Local prompt preview/);
  assert.equal(await nibble.locator('.dash-row-todos').innerText(), '3/5');
  await nibble.click();
  assert.deepEqual(await page.evaluate(() => (window as any).opened), [['nibble', 'tools']]);
  await page.evaluate(() => {
    const w = window as any;
    w.state.labelsOn = false;
    w.paint();
  });
  assert.equal(await page.locator('.dash-building-update').count(), 0);
  assert.match(await nibble.innerText(), /Needs you/);
  assert.match(await nibble.innerText(), /Verifying DNS & networking/);
  assert.equal(await nibble.evaluate((card) => card === document.activeElement), true);
  await page.evaluate(() => {
    const w = window as any;
    w.state.labelsOn = true;
    w.state.rows[0].worker.task.summary = 'Checking the deployment diagram against the service definitions.';
    w.state.rows[0].worker.activeModel = 'gemini-4-neon';
    w.paint();
  });
  assert.match(await pixel.innerText(), /Checking the deployment diagram/);
  assert.match((await pixel.locator('.model-badge-logo > img').getAttribute('src')) ?? '', /gemini/);
  await page.keyboard.press('ArrowDown');
  assert.equal(await cards.last().evaluate((card) => card === document.activeElement), true);
  await page.keyboard.press('Home');
  assert.equal(await pixel.evaluate((card) => card === document.activeElement), true);
  await page.evaluate(() => {
    const w = window as any;
    w.state.rows.shift();
    w.state.rows[0].worker.name = `<script>unsafe</script>${'x'.repeat(120)}`;
    w.paint();
  });
  assert.equal(await nibble.evaluate((card) => card === document.activeElement), true, 'removal hands focus to the next card');
  assert.equal(await nibble.locator('script').count(), 0);
  for (const [width, columns] of [
    [1200, 3],
    [720, 2],
    [360, 1],
  ]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(new Set(await cards.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left))).size, columns);
  }
  await page.evaluate(() => {
    const w = window as any;
    w.state.live = false;
    w.paint();
  });
  assert.equal(await cards.count(), 4, 'offline roster remains readable');
  assert.equal(await nibble.isDisabled(), true);
  const hire = page.getByRole('button', { name: 'Hire Droid' });
  assert.equal(await hire.isDisabled(), true);
  assert.match(await page.getByRole('status').innerText(), /Reconnecting/);
  await page.evaluate(() => {
    const w = window as any;
    w.state.live = true;
    w.state.canHire = false;
    w.state.rows = [];
    w.paint();
  });
  assert.equal(await page.getByText('Choose a project floor above to hire a Droid.').isVisible(), true);
  assert.equal(await hire.isDisabled(), true);
  await page.evaluate(() => {
    const w = window as any;
    w.state.canHire = true;
    w.paint();
  });
  await hire.click();
  assert.equal(await page.evaluate(() => (window as any).hired), 1);
  await page.evaluate(() => {
    const w = window as any;
    w.state.work = false;
    w.paint();
  });
  assert.equal(await hire.count(), 0, 'view-only shares cannot hire');
  await page.evaluate(() => {
    const w = window as any;
    w.state.mission = { orchestrator: { settings: { on: true }, blocked: 'Droid is not signed in', team: [] }, bots: [] };
    w.state.rows = [{ worker: { id: 'orchestrator', name: 'Orchestrator', kind: 'agent', status: 'idle' }, kind: 'orchestrator', floorId: '__mission__', floorName: 'Mission Control', depth: 0 }];
    w.paint();
  });
  assert.match(await cards.innerText(), /Blocked/);
  assert.match(await cards.innerText(), /Droid is not signed in/);
  await page.getByRole('button', { name: 'Workspace' }).click();
  assert.equal(await page.evaluate(() => (window as any).back), 1);
  assert.deepEqual(errors, []);
});
