import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSync } from 'esbuild';
import { browserStatus, closeBrowser, launchBrowser, newIsolatedContext } from '../src/server/whiteboard-browser.js';
import { applyProjectCanvas, parseCanvasRequest, projectCanvasData } from '../src/shared/project-canvas.js';
import type { Project } from '../src/shared/projects.js';

function project(): Project {
  return {
    id: 'one',
    floorId: 'shared',
    leadId: 'lead',
    name: 'Editor',
    goal: 'Keep edits offline',
    status: 'active',
    archived: false,
    goalRevision: 1,
    revision: 3,
    createdAt: 1,
    updatedAt: 2,
    members: [{ workerId: 'a', assignment: 'Sync', status: 'blocked', dependencies: ['b'], evidence: 'Lost text after reconnect' }],
    history: [{ at: 2, kind: 'decision', text: 'Retain until sent' }],
    data: {},
    canvases: [],
  };
}

const browser = browserStatus();
test('rapid canvas edits serialize on acknowledged revisions and stay with the originating frame', { skip: !browser.installed && `Chromium is not installed in ${browser.path}` }, async (t) => {
  t.after(closeBrowser);
  const ctx = await newIsolatedContext(await launchBrowser());
  await ctx.route('http://canvas.test/', (route) => route.fulfill({ contentType: 'text/html', body: '<main></main>' }));
  const page = await ctx.newPage();
  await page.goto('http://canvas.test/');
  const bundle = buildSync({
    bundle: true,
    write: false,
    loader: { '.html': 'text' },
    stdin: {
      resolveDir: process.cwd(),
      contents: `
      import { mountProjectCanvas } from './src/client/project-canvas';
      window.start = p => {
        const writes = [];
        const gate = Promise.withResolvers();
        const host = mountProjectCanvas(document.querySelector('main'), p, async (action, revision) => {
          writes.push([action.key, action.value, revision]);
          await gate.promise;
          p = {...p, revision: revision + 1, data: {...p.data, [action.key]: action.value}};
          host.update(p);
        });
        return { writes, release: gate.resolve, destroy: host.destroy };
      };`,
    },
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const p = project();
  applyProjectCanvas(p, {
    kind: 'publish',
    html: `<select size="2" data-key="layout"><option selected>List</option><option>Grid</option></select>
    <select size="2" data-key="order"><option selected>Newest</option><option>Oldest</option></select>
    <script>canvas.onEvent = e => { if (e.type === 'change') { canvas.save(e.key, e.value); if (e.key === 'order') canvas.render('Edited'); } };</script>`,
  });
  p.revision++;
  await ctx.route('http://canvas.test/api/projects/one/canvases/4', (route) => route.fulfill({ json: p.canvases[0] }));
  type Run = { writes: unknown[]; release(): void; destroy(): void };
  for (const leave of [false, true]) {
    const run = await page.evaluateHandle((p) => (window as typeof window & { start(p: Project): Run }).start(p), p);
    const frame = page.frameLocator('iframe');
    // Typeahead commits a trusted change on both macOS and Linux.
    await frame.locator('select').first().press('g');
    await page.waitForFunction((run) => run.writes.length === 1, run);
    // Changing appearance must reach the open frame without resetting the pending edit.
    const accent = leave ? '#f3c45a' : '#ff599d';
    await page.evaluate((value) => {
      document.body.style.setProperty('--accent', value);
      document.body.dataset.theme = value;
    }, accent);
    await page.frames()[1].waitForFunction((value) => getComputedStyle(document.body).getPropertyValue('--accent').trim() === value, accent, { timeout: 3000 });
    assert.equal(await frame.locator('select').first().inputValue(), 'Grid');
    await frame.locator('select').last().press('o');
    await frame.getByText('Edited').waitFor();
    const first = [['layout', 'Grid', 4]];
    assert.deepEqual(await run.evaluate((r) => r.writes), first);
    if (leave) await run.evaluate((r) => r.destroy());
    await run.evaluate((r) => r.release());
    assert.deepEqual(await run.evaluate((r) => r.writes), leave ? first : [...first, ['order', 'Oldest', 5]]);
    if (!leave) await run.evaluate((r) => r.destroy());
  }
  // Recover the last working page even when the intervening layout never loaded here.
  await ctx.route('http://canvas.test/api/projects/one/canvases/6', (route) => route.fulfill({ json: { revision: 6, html: '<script>throw Error()</script>' } }));
  const broken = { ...p, revision: 6, canvas: { revision: 6 }, canvases: [{ revision: 4 }, { revision: 5 }, { revision: 6 }] };
  const recovery = await page.evaluateHandle((p) => (window as typeof window & { start(p: Project): Run }).start(p), broken);
  await page.getByText('Canvas 6 failed. Viewing 4 read-only.').waitFor({ timeout: 5000 });
  await page.frameLocator('iframe').locator('select').first().waitFor({ timeout: 5000 });
  assert.deepEqual(await recovery.evaluate((r) => r.writes), []);
  await recovery.evaluate((r) => r.destroy());
});

test('restoring source creates a new revision without rolling back work or losing newer views', () => {
  const p = project();
  applyProjectCanvas(p, { kind: 'publish', html: '<input data-key="edit">' });
  p.revision++;
  applyProjectCanvas(p, { kind: 'save', key: 'edit', value: 'unfinished' });
  p.revision++;
  applyProjectCanvas(p, { kind: 'publish', html: '<svg></svg>' });
  p.revision++;
  const reopened = JSON.parse(JSON.stringify(p)) as Project;
  applyProjectCanvas(reopened, { kind: 'restore', revision: 4 });
  const restored = { revision: 7, html: '<input data-key="edit">' };
  assert.deepEqual(reopened, { ...p, canvas: { revision: 7 }, canvases: [...p.canvases, restored] });
  assert.deepEqual(reopened.data, { edit: 'unfinished' });
});

test('publication rejects a decision masquerading as an options widget without replacing the working canvas', () => {
  const p = project();
  const working = `<button data-key="hold">Hold</button><script>
    const choose = text => canvas.decision(text);
    canvas.onEvent = e => { if (e.type === 'click' && e.key === 'hold') choose('Hold replies'); };
  </script>`;
  applyProjectCanvas(p, { kind: 'publish', html: working });
  p.revision++;
  const before = structuredClone(p);
  for (const script of [
    `canvas.decision({ question: 'After reconnect?', options: [{ id: 'automatic' }, { id: 'manual' }] });`,
    `canvas.decision('Automatic');`,
    `canvas.onEvent = e => canvas.decision ( { question: 'When?', options: [] } );`,
    `canvas.save('mode', 'manual');`,
  ]) {
    const html = `<textarea data-key="notes"></textarea><p>Pick a mode below.</p><script>${script}</script>`;
    assert.throws(() => applyProjectCanvas(p, { kind: 'publish', html }), /canvas\.onEvent/);
    assert.deepEqual(p, before);
  }
  applyProjectCanvas(p, { kind: 'publish', html: '<p>Documentation: canvas.decision({}) is invalid.</p>' });
});

test('publication requires handler assignment even for local interactions without project writes', () => {
  const p = project();
  const publish = (script: string) => applyProjectCanvas(p, { kind: 'publish', html: `<button data-key="auto">Auto</button><script>${script}</script>` });
  publish(`canvas.onEvent = event => { if (event.type === 'click') canvas.render(event.key); };`);
  p.revision++;
  const before = structuredClone(p);
  for (const script of [`canvas.onEvent(function (event) { canvas.render(event.key); });`, `canvas . onEvent (event => canvas.decision(event.key));`]) {
    assert.throws(() => publish(script), /canvas\.onEvent = event =>/);
    assert.deepEqual(p, before);
  }
});

test('the bridge exposes assignment evidence but no host fields or authority to manage a project', () => {
  const p = project();
  Object.assign(p.members[0], { token: 'private' });
  Object.assign(p.history[0], { path: '/private' });
  p.history.push({ at: 3, kind: 'save', text: 'Excerpt', source: 'private file' });
  applyProjectCanvas(p, { kind: 'publish', html: 'private source' });
  const snapshot = projectCanvasData(p);
  assert.equal(snapshot.history[1].preview, true);
  assert.equal(snapshot.history[0].preview, undefined);
  assert.equal(snapshot.members[0].evidence, 'Lost text after reconnect');
  assert.doesNotMatch(JSON.stringify(snapshot), /private|floorId|leadId|canvases/);
  for (const kind of ['publish', 'restore', 'message', 'hire', 'archive']) assert.equal(parseCanvasRequest({ kind, revision: 4, html: 'replacement' }), undefined);
  assert.deepEqual(parseCanvasRequest({ kind: 'decision', projectId: 'two', text: '  Keep local  ', workerId: 'b' }), { kind: 'decision', text: 'Keep local' });
});

test('rejected writes leave source, data and history intact, including UTF-8 and aggregate limits', () => {
  const p = project();
  applyProjectCanvas(p, { kind: 'publish', html: '🟢'.repeat(65536) });
  applyProjectCanvas(p, { kind: 'save', key: 'edit', value: '文'.repeat(64000) });
  const before = structuredClone(p);
  for (const invalid of [
    { kind: 'publish', html: `${'🟢'.repeat(65536)}a` },
    { kind: 'restore', revision: 42 },
    { kind: 'decision', text: '  ' },
    { kind: 'save', key: 'extra', value: '文'.repeat(30000) },
    { kind: 'save', key: '__proto__', value: 'bad' },
    { kind: 'save', key: 'edit', value: {} },
  ]) {
    assert.throws(() => applyProjectCanvas(p, invalid));
    assert.deepEqual(p, before);
  }
});
