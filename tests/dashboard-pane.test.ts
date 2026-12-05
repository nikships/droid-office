import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test, { type TestContext } from 'node:test';
import { buildSync } from 'esbuild';
import { browserStatus, closeBrowser, launchBrowser, newIsolatedContext } from '../src/server/whiteboard-browser.js';
import { injectSdk } from '../src/server/whiteboard.js';
import { FIXTURE } from '../tools/thread-fixture.mjs';
import { ServerTerminal } from '../src/server/screen.js';
import { snapshotScreen } from '../src/server/screen-frame.js';

const status = browserStatus();

async function previewFixture(t: TestContext, data: string) {
  const term = new ServerTerminal({ cols: 40, rows: 10 });
  t.after(() => term.dispose());
  term.write(data);
  const frame = snapshotScreen(term, [])!;
  const browser = await launchBrowser();
  t.after(closeBrowser);
  const context = await newIsolatedContext(browser);
  t.after(() => context.close());
  const page = await context.newPage();
  await page.setContent('<!doctype html><body></body>');
  await page.addStyleTag({ content: readFileSync(new URL('../src/client/style.css', import.meta.url), 'utf8') });
  await page.addScriptTag({
    content: buildSync({
      stdin: { contents: "export { createPane } from './dashboard-pane'; export { store } from './state';", resolveDir: fileURLToPath(new URL('../src/client', import.meta.url)) },
      bundle: true,
      format: 'iife',
      globalName: 'PaneUI',
      write: false,
      target: 'es2022',
    }).outputFiles[0].text,
  });
  await page.addScriptTag({ content: 'window.__name = (fn) => fn;' });
  await page.evaluate((frame) => {
    const { createPane, store } = (window as any).PaneUI;
    const worker = { id: 'shell', name: 'Shell', kind: 'shell', color: '#89d9ed', status: 'exited' };
    store.apply({ ...frame, t: 'screen', workerId: worker.id });
    const pane = createPane({ live: () => true, busy: () => false, worker: () => worker, mission: () => undefined, read: () => '', floor: () => '' }, 0);
    pane.update({ worker, view: 'terminal', focused: true, candidates: [] });
    document.body.append(pane.el.querySelector('.dash-preview'));
  }, frame);
  const rows = page.locator('.dash-preview-row');
  async function pixels(index: number, hide = false) {
    const row = rows.nth(index);
    if (hide) await row.locator('span').evaluate((el) => ((el as HTMLElement).style.visibility = 'hidden'));
    const png = await row.screenshot();
    return page.evaluate(async (base64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${base64}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 100;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return Array.from(ctx.getImageData(0, 0, 100, img.height).data);
    }, png.toString('base64'));
  }
  return { rows, pixels };
}

test('compact preview clips one-column ink at the baseline and decorates whole cell boxes', { skip: !status.installed }, async (t) => {
  const { rows, pixels } = await previewFixture(t, 'Screen\r\n\r\n\r\nA🖥️Z\r\nA Z\r\n\x1b[38;2;0;255;0;4m   \r\n👩‍💻\x1b[0m\r\n\x1b[38;2;0;255;0;9;53m   \x1b[0m\r\nxx\x1b[3;4mf\x1b[0mZ');
  const box = await rows.nth(3).evaluate((el) => {
    const bounds = el.getBoundingClientRect(),
      cell = el.querySelector('span')!.getBoundingClientRect();
    return { left: cell.left - bounds.left, right: cell.right - bounds.left, width: cell.width };
  });
  const ink = await pixels(3),
    off = await pixels(3, true),
    plain = await pixels(4);
  const changed = Array.from({ length: ink.length / 4 }, (_, i) => i).filter((i) => ink.slice(4 * i, 4 * i + 3).some((v, k) => Math.abs(v - off[4 * i + k]) > 10));
  const right = Math.max(...changed.map((i) => i % 100)) + 1;
  const baseline = (p: number[]) => {
    let bottom = -1;
    for (let i = 0; i < p.length; i += 4) if ((i / 4) % 100 < box.left && p[i] > 100) bottom = Math.floor(i / 400);
    return bottom;
  };
  const strokes = async (i: number) => {
    const p = await pixels(i);
    const widths: number[] = [];
    for (let row = 0; row < p.length; row += 400) {
      let n = 0;
      for (let j = row; j < row + 400; j += 4) if (p[j + 1] > 100 && p[j + 1] > p[j] + 50 && p[j + 1] > p[j + 2] + 50) n++;
      widths.push(n);
    }
    return widths.filter((n) => n > 0);
  };
  const spaces = await strokes(5),
    emoji = await strokes(6),
    both = await strokes(7);
  t.diagnostic(JSON.stringify({ box, right, baseline: [baseline(off), baseline(plain)], spaces, emoji, both }));
  assert.ok(changed.length > 0 && right <= Math.ceil(box.right), 'the emoji must not paint into Z');
  assert.ok(baseline(off) >= 0 && baseline(off) === baseline(plain), 'neighbouring text must not move vertically');
  assert.ok(
    spaces.some((n) => Math.abs(n - 3 * box.width) <= 1),
    'underline spans three spaces',
  );
  assert.ok(
    emoji.some((n) => Math.abs(n - 4 * box.width) <= 1),
    'underline spans a four-column ZWJ',
  );
  assert.ok(both.filter((n) => Math.abs(n - 3 * box.width) <= 1).length >= 2, 'strike and overline span the blank run');

  // Use the shipped font: a fallback monospace font need not have the same italic overhang.
  const f = rows.nth(8).locator('span');
  const font = readFileSync(new URL('../src/client/public/fonts/GeistMono-Variable.woff2', import.meta.url)).toString('base64');
  await f.evaluate(async (el, data) => {
    const face = await new FontFace('Preview Geist Mono', `url(data:font/woff2;base64,${data})`).load();
    document.fonts.add(face);
    el.parentElement!.style.fontFamily = "'Preview Geist Mono'";
  }, font);
  const actual = await pixels(8);
  await f.evaluate((el) => ((el as HTMLElement).style.clipPath = 'inset(0)'));
  const clipped = await pixels(8);
  const edge = await f.evaluate((el) => {
    (el as HTMLElement).style.clipPath = 'none';
    return Math.floor(el.getBoundingClientRect().right - el.parentElement!.getBoundingClientRect().left);
  });
  const natural = await pixels(8);
  const beyond = natural.filter((v, i) => i % 4 === 0 && (i / 4) % 100 >= edge && v > clipped[i] + 5).length;
  t.diagnostic(`Geist Mono italic f retains ${beyond} right-edge pixels lost by the clipped control`);
  assert.ok(beyond > 0, 'clipping removes right-edge ink from the italic f control');
  assert.deepEqual(actual, natural, 'the decorated ASCII f keeps its natural ink before Z');
});

test('preview shapes Arabic and Hebrew as unsplit words before the next cell', { skip: !status.installed }, async (t) => {
  const words = ['سلام', 'שלום'];
  const { rows, pixels } = await previewFixture(t, words.map((w) => `${w}Z`).join('\r\n'));
  for (const [i, word] of words.entries()) {
    const row = rows.nth(i);
    const actual = await pixels(i);
    assert.deepEqual(await row.locator('span').allTextContents(), [word]);
    assert.equal(await row.locator('span').evaluate((el) => el.style.width), '4ch');
    // Reference: one natural text node in a four-cell box, then the ASCII suffix.
    await row.evaluate((el, word) => {
      const ref = document.createElement('span');
      ref.style.cssText = 'display:inline-block;width:4ch;clip-path:inset(0)';
      ref.textContent = word;
      el.replaceChildren(ref, 'Z');
    }, word);
    assert.deepEqual(actual, await pixels(i), `visual order and shaping for ${word}`);
  }
});

test('one background color covers equal-height ASCII and wide cells in Chromium', { skip: !status.installed }, async (t) => {
  const { rows, pixels } = await previewFixture(t, '\r\n\r\n\r\n\x1b[38;2;0;255;0;48;2;0;255;0mA界Z');
  const x = await rows.nth(3).evaluate((el) => [...el.children].map((span) => Math.floor(span.getBoundingClientRect().left - el.getBoundingClientRect().left + span.getBoundingClientRect().width / 2)));
  const p = await pixels(3);
  const bands = x.map((col) => Array.from({ length: p.length / 400 }, (_, y) => y).filter((y) => p[y * 400 + col * 4 + 1] > 150));
  t.diagnostic(`Background pixel rows for A界Z: ${JSON.stringify(bands.map((b) => [b[0], b.at(-1)]))}`);
  assert.equal(bands.length, 3);
  assert.ok(bands[0].length > 0);
  assert.deepEqual(bands[1], bands[0]);
  assert.deepEqual(bands[2], bands[0]);
});

test('empty pane clicks hire in place without swallowing worker picks or allowing offline hires', { skip: status.installed ? false : `Chromium is not installed in ${status.path}` }, async (t) => {
  const browser = await launchBrowser();
  t.after(closeBrowser);
  const context = await newIsolatedContext(browser);
  t.after(() => context.close());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const bundle = buildSync({ entryPoints: [fileURLToPath(new URL('../src/client/dashboard-pane.ts', import.meta.url))], bundle: true, format: 'iife', globalName: 'PaneUI', write: false, target: 'es2022' }).outputFiles[0].text;
  await page.setContent('<!doctype html><div id="modal-root"></div>');
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => {
    const w = window as any;
    w.hires = [];
    w.assignments = [];
    w.live = true;
    const pane = w.PaneUI.createPane(
      {
        live() {
          return w.live;
        },
        focus() {},
        mission() {
          return undefined;
        },
        worker() {
          return undefined;
        },
        hire(index: number) {
          w.hires.push(index);
        },
        assign(index: number, id: string) {
          w.assignments.push([index, id]);
        },
      },
      3,
    );
    document.body.append(pane.el);
    // Pixel is the existing worker offered by the owner's companion screenshot.
    w.paint = (anyone = true) =>
      pane.update({
        view: 'terminal',
        focused: true,
        maximized: false,
        canMaximize: false,
        covered: false,
        takeFocus: false,
        anyone,
        candidates: anyone ? [{ id: 'pixel', name: 'Pixel', color: '#89d9ed' }] : [],
      });
    w.paint();
  });
  await page.locator('.dash-pick span').last().click();
  assert.deepEqual(await page.evaluate(() => (window as any).assignments), [[3, 'pixel']]);
  assert.deepEqual(await page.evaluate(() => (window as any).hires), []);
  await page.getByRole('button', { name: 'Hire Droid here' }).click();
  assert.deepEqual(await page.evaluate(() => (window as any).hires), [3], 'button bubbling does not hire twice');
  await page.locator('.dash-empty h3').click();
  await page.locator('.dash-empty').dispatchEvent('click');
  assert.deepEqual(await page.evaluate(() => (window as any).hires), [3, 3, 3]);
  await page.evaluate(() => {
    document.querySelector('.dash-empty h3')!.firstChild!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  assert.deepEqual(errors, [], 'non-element event targets do not throw');
  await page.evaluate(() => {
    (window as any).live = false;
    (window as any).paint();
  });
  assert.equal(await page.getByRole('button', { name: 'Hire Droid here' }).isDisabled(), true);
  assert.equal(await page.getByRole('button', { name: 'Pixel' }).isDisabled(), true);
  await page.locator('.dash-empty h3').click();
  assert.deepEqual(await page.evaluate(() => (window as any).hires), [3, 3, 3], 'offline backgrounds do not hire');
  await page.evaluate(() => {
    (window as any).live = true;
    (window as any).paint(false);
  });
  await page.getByRole('button', { name: 'Hire Droid here' }).focus();
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(() => (window as any).hires), [3, 3, 3, 3], 'an unpopulated floor supports keyboard hiring');
});

test('a pane keeps one answer window open across a questionnaire and closes it when the worker moves on', { skip: status.installed ? false : `Chromium is not installed in ${status.path}` }, async (t) => {
  const browser = await launchBrowser();
  t.after(closeBrowser);
  const context = await newIsolatedContext(browser, { viewport: { width: 1280, height: 860 } });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const bundle = buildSync({
    stdin: { contents: "export { createPane } from './dashboard-pane'; export { store } from './state';", resolveDir: fileURLToPath(new URL('../src/client', import.meta.url)) },
    bundle: true,
    format: 'iife',
    globalName: 'PaneUI',
    write: false,
    target: 'es2022',
  }).outputFiles[0].text;
  const captured = JSON.parse(readFileSync(FIXTURE, 'utf8')).cases.find((example: { name: string }) => example.name === 'reported_release_turn');
  // Screens as Droid's AskUser draws them, ending with the captured review.
  const screens = {
    first: ['  Ask User', '  Which hypervisor should we use?', '', '  1. UTM', '  2. Parallels', '  Or type your own answer...', '', '  Space/Enter/1-9 Select'],
    second: ['  Ask User', '  Which Windows licence should we use?', '', '  1. Evaluation', '  2. Retail', '  Or type your own answer...', '', '  Space/Enter/1-9 Select'],
    third: ['  Ask User', '  How should agents connect?', '', '  1. SSH', '  2. RDP', '  Or type your own answer...', '', '  Space/Enter/1-9 Select'],
    review: readFileSync(new URL('../android/core/src/androidHostTest/resources/askuser-1.7.1-review.txt', import.meta.url), 'utf8').split('\n'),
  };
  await page.setContent('<!doctype html><div id="dashboard"><div class="dash-workspace"></div></div><div id="modal-root"></div>');
  await page.addStyleTag({ content: readFileSync(new URL('../src/client/style.css', import.meta.url), 'utf8') });
  await page.addStyleTag({ content: '.dash-workspace { position: relative; height: 700px; } .dash-pane { top: 0; left: 0; width: 100%; height: 100%; transition: none; animation: none; }' });
  await page.addScriptTag({ content: bundle });
  await page.addScriptTag({ content: 'window.__name = (fn) => fn;' });
  await page.evaluate(
    ({ captured, screens }) => {
      const w = window as any;
      w.screens = screens;
      w.worker = {
        id: 'pixel',
        name: 'Pixel',
        color: '#89d9ed',
        kind: 'agent',
        status: 'needs_input',
        sessionId: 'captured',
        acked: true,
        ask: {
          kind: 'question',
          questions: [
            { question: 'Which hypervisor should we use?', topic: 'Hypervisor', options: ['UTM', 'Parallels'], multiSelect: false },
            { question: 'Which Windows licence should we use?', topic: 'Windows-licence', options: ['Evaluation', 'Retail'], multiSelect: false },
            { question: 'How should agents connect?', topic: 'Agent-access', options: ['SSH', 'RDP'], multiSelect: false },
          ],
        },
      };
      w.PaneUI.store.workers.set('pixel', w.worker);
      w.show = (name: string | undefined) => {
        if (name) {
          const lines = w.screens[name];
          w.PaneUI.store.screens.set('pixel', { cols: 100, rows: lines.length, lines: lines.map((line: string) => [[line, -1, -1, 0]]) });
        } else w.PaneUI.store.screens.delete('pixel');
        w.pane.paintQuestion();
      };
      w.actions = [];
      const listeners = new Set<(msg: any) => void>();
      const net = {
        send(msg: any) {
          if (msg.t === 'thread.read')
            queueMicrotask(() => {
              for (const receive of listeners)
                receive({ t: 'thread.snapshot', workerId: msg.workerId, request: msg.request, sessionId: 'captured', entries: captured.entries, hasMore: false, presentation: { version: 1, rows: captured.expected } });
            });
          return true;
        },
        onMessage(receive: (msg: any) => void) {
          listeners.add(receive);
          return () => listeners.delete(receive);
        },
      };
      w.pane = w.PaneUI.createPane(
        {
          net,
          live: () => true,
          floor: () => 'floor',
          busy: () => false,
          usable: () => true,
          read: () => '',
          remember() {},
          setView() {},
          action: async (msg: any) => {
            w.actions.push(msg);
          },
          mission: () => undefined,
          worker: (id: string) => (id === 'pixel' ? w.worker : undefined),
          focus() {},
        },
        0,
      );
      document.querySelector('.dash-workspace')!.append(w.pane.el);
      w.paint = () => w.pane.update({ worker: w.worker, view: 'thread', focused: true, maximized: false, canMaximize: false, covered: false, candidates: [], anyone: true, takeFocus: false });
      w.show('first');
      w.paint();
    },
    { captured, screens },
  );
  const workspace = page.locator('.question-workspace');
  const question = () => workspace.locator('.qw-question').textContent();
  const states = () => workspace.locator('.qw-step').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-state')));
  const show = (name?: string) => page.evaluate((name) => (window as any).show(name), name);
  await page.getByRole('button', { name: 'Answer questions' }).click();
  assert.equal(await question(), 'Which hypervisor should we use?');
  assert.deepEqual(await states(), ['current', 'upcoming', 'upcoming', 'upcoming']);

  // Answered in the terminal before the owner started: the window follows to the next question.
  await show('second');
  assert.equal(await question(), 'Which Windows licence should we use?');
  assert.deepEqual(await states(), ['done', 'current', 'upcoming', 'upcoming']);
  assert.equal(await workspace.getByRole('button', { name: 'Show current question' }).isVisible(), false);

  // A started draft is never swapped for another question without the owner's say.
  await workspace.locator('input[value="2"]').check();
  await show('third');
  assert.equal(await question(), 'Which Windows licence should we use?');
  assert.match((await workspace.locator('.qw-feedback').textContent()) ?? '', /changed or was answered elsewhere/);
  await workspace.getByRole('button', { name: 'Show current question' }).click();
  assert.equal(await question(), 'How should agents connect?');
  assert.equal(await workspace.locator('input[value="2"]').isChecked(), false, 'the earlier draft does not carry over');

  await workspace.locator('input[value="1"]').check();
  await workspace.getByRole('button', { name: 'Submit and continue' }).click();
  await page.waitForFunction(() => (window as any).actions.length === 1);
  const sent = await page.evaluate(() => (window as any).actions[0]);
  assert.equal(sent.t, 'worker.answer');
  assert.equal(sent.choice, 1);
  assert.equal(sent.menu.question, 'How should agents connect?');
  await page.waitForFunction(() => document.querySelector('.qw-feedback')?.textContent === 'Answer sent. Opening the review…');
  assert.equal(await workspace.locator('.qw-step').nth(2).locator('.qw-step-answer').textContent(), 'SSH');

  await show('review');
  assert.equal(await workspace.locator('.qw-question').textContent(), 'Review your answers');
  assert.deepEqual(await states(), ['done', 'done', 'done', 'current']);
  // The elapsed-time dismissal must still fire if the wall clock does not advance.
  await page.clock.setFixedTime(new Date());
  await workspace.getByRole('button', { name: 'Submit answers', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.qw-feedback')?.textContent === 'Sent. Pixel is continuing.');
  assert.equal(await page.evaluate(() => (window as any).actions.length), 2);
  assert.equal(await page.evaluate(() => (window as any).actions[1].menu.review.length), 6);
  assert.equal(await workspace.count(), 1, 'one window served the whole questionnaire');

  // The worker moves on: the window says so, then closes by itself.
  await page.evaluate(() => {
    const w = window as any;
    w.worker = { ...w.worker, status: 'working', ask: undefined };
    w.PaneUI.store.workers.set('pixel', w.worker);
    w.show(undefined);
    w.paint();
  });
  await workspace.waitFor({ state: 'detached', timeout: 6000 });
  await page.clock.setSystemTime(new Date());

  // A cloud worker's AskUser has no terminal Review step and no Raw TTY button.
  await page.evaluate(() => {
    const w = window as any;
    w.actions.length = 0;
    w.worker = {
      ...w.worker,
      status: 'needs_input',
      ask: {
        kind: 'question',
        questions: [
          { question: 'How should a multi-question series flow inside the single overlay?', topic: 'Series flow', options: ['Guided stepper (Recommended)', 'Fill all, then send'], multiSelect: false },
          { question: 'For single-choice questions, should picking an option send it right away?', topic: 'Single pick', options: ['Keep explicit submit', 'Pick sends immediately'], multiSelect: false },
        ],
      },
      cloud: {
        computerId: 'computer',
        computerName: 'mac-mini',
        menu: {
          question: 'How should a multi-question series flow inside the single overlay?',
          choices: [
            { number: 1, label: 'Guided stepper (Recommended)' },
            { number: 2, label: 'Fill all, then send' },
          ],
          freeText: true,
        },
      },
    };
    w.PaneUI.store.workers.set('pixel', w.worker);
    w.paint();
  });
  await page.getByRole('button', { name: 'Answer questions' }).click();
  assert.deepEqual(await states(), ['current', 'upcoming']);
  assert.equal(await workspace.getByRole('button', { name: 'Raw TTY' }).count(), 0);
  await workspace.locator('input[value="1"]').check();
  await workspace.getByRole('button', { name: 'Submit and continue' }).click();
  await page.waitForFunction(() => document.querySelector('.qw-feedback')?.textContent === 'Answer sent. Opening question 2 of 2…');
  await page.evaluate(() => {
    const w = window as any;
    w.worker = {
      ...w.worker,
      cloud: {
        ...w.worker.cloud,
        menu: {
          question: 'For single-choice questions, should picking an option send it right away?',
          choices: [
            { number: 1, label: 'Keep explicit submit' },
            { number: 2, label: 'Pick sends immediately' },
          ],
          freeText: true,
        },
      },
    };
    w.PaneUI.store.workers.set('pixel', w.worker);
    w.pane.paintQuestion();
  });
  assert.deepEqual(await states(), ['done', 'current']);
  assert.equal(await workspace.locator('.qw-step').first().locator('.qw-step-answer').textContent(), 'Guided stepper (Recommended)');
  await workspace.locator('input[value="1"]').check();
  await workspace.getByRole('button', { name: 'Submit answer', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.qw-feedback')?.textContent === 'Sent. Pixel is continuing.');
  await page.evaluate(() => {
    const w = window as any;
    w.worker = { ...w.worker, status: 'working', ask: undefined, cloud: { ...w.worker.cloud, menu: undefined } };
    w.PaneUI.store.workers.set('pixel', w.worker);
    w.paint();
  });
  await workspace.waitFor({ state: 'detached', timeout: 6000 });
  assert.deepEqual(errors, []);
});
test('Whiteboard pane overlays compact Back and Close controls and supports local trackpad pinch zoom', { skip: status.installed ? false : `Chromium is not installed in ${status.path}` }, async (t) => {
  const browser = await launchBrowser();
  t.after(closeBrowser);
  const context = await newIsolatedContext(browser, { viewport: { width: 1280, height: 800 } });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const artifactHtml = injectSdk('<!doctype html><html><body style="margin:0;height:2400px;background:#fff;color:#111"><h1>Artifact doc</h1></body></html>');
  await page.route('https://office.test/**', (route) => {
    const url = route.request().url();
    if (url.endsWith('/fixture')) {
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="dashboard"><div class="dash-workspace"></div></div><div id="modal-root"></div><div id="toasts"></div>' });
    }
    if (url.includes('/whiteboard/c/cap-html/index.html')) {
      return route.fulfill({ contentType: 'text/html', body: artifactHtml });
    }
    return route.fulfill({ contentType: url.endsWith('.css') ? 'text/css' : 'application/octet-stream', body: '' });
  });
  await page.goto('https://office.test/fixture');
  const bundle = buildSync({
    stdin: {
      contents:
        "export { createPane } from './dashboard-pane'; export { store, connectWhiteboard } from './state'; export * as whiteboardUi from './ui/whiteboard'; export { WHITEBOARD_PANE_ID } from './dashboard-workspace'; export { emptyBoard, applyOps, OWNER_AUTHOR } from '../shared/whiteboard';",
      resolveDir: fileURLToPath(new URL('../src/client', import.meta.url)),
    },
    bundle: true,
    format: 'iife',
    globalName: 'PaneUI',
    write: false,
    target: 'es2022',
  }).outputFiles[0].text;
  await page.addStyleTag({ content: readFileSync(new URL('../src/client/style.css', import.meta.url), 'utf8') });
  await page.addStyleTag({
    content:
      '.dash-workspace { position: relative; height: 700px; width: 1200px; } .dash-pane { top: 0; width: 49%; height: 100%; transition: none; animation: none; } .dash-pane:first-child { left: 0; } .dash-pane:last-child { left: 51%; }',
  });
  await page.addScriptTag({ content: bundle });
  await page.addScriptTag({ content: 'window.__name = (fn) => fn;' });
  await page.evaluate(() => {
    const w = window as any;
    const { createPane, store, connectWhiteboard, whiteboardUi, emptyBoard, applyOps, OWNER_AUTHOR } = w.PaneUI;
    w.sent = [];
    w.calls = [];
    connectWhiteboard((msg: any) => {
      w.sent.push(msg);
      return true;
    });
    store.floor = 'floor-a';
    store.floors = [{ id: 'floor-a', name: 'Alpha', dir: '/tmp/alpha' }];
    store.whiteboard.status(true);
    store.whiteboard.handle({ t: 'floor.enter', floor: 'floor-a' } as any);
    const seed = applyOps(emptyBoard(), [{ op: 'card.create', card: 'c1', kind: 'canvas', title: 'Architecture sketch' }], { kind: 'worker', id: 'w1', name: 'Pixel', color: '#89d9ed' }, 1, 1000);
    if (!seed.ok) throw new Error('seed failed');
    store.apply({ t: 'whiteboard', floor: 'floor-a', update: { kind: 'snapshot', epoch: 'e1', board: seed.board, renders: {}, renderer: { available: true } } });
    w.board = seed.board;
    const net = {
      up: true,
      send: (msg: any) => {
        w.sent.push(msg);
        return true;
      },
      onMessage: () => () => undefined,
    };
    const host = {
      net,
      live: () => true,
      floor: () => 'floor-a',
      busy: () => false,
      read: () => '',
      remember() {},
      action: async () => undefined,
      usable: () => true,
      mission: () => undefined,
      worker: () => undefined,
      whiteboard: async () => whiteboardUi,
      focus: (i: number) => w.calls.push(['focus', i]),
      close: (i: number) => w.calls.push(['close', i]),
      toggleMax: (i: number) => w.calls.push(['max', i]),
      assign() {},
      swap() {},
      openBeside() {},
      sendHome() {},
      hire() {},
      openAcross() {},
      resetOrchestrator() {},
      settings() {},
      setView() {},
      terminal: async () => {
        throw new Error('unexpected');
      },
    };
    // Sibling pane holds a focusable element simulating a terminal beside the Whiteboard pane.
    const sibling = document.createElement('div');
    sibling.className = 'dash-pane';
    const fakeTerm = document.createElement('div');
    fakeTerm.className = 'fake-term';
    fakeTerm.tabIndex = 0;
    w.siblingKeys = [];
    fakeTerm.addEventListener('keydown', (e) => {
      if (!e.defaultPrevented) w.siblingKeys.push(e.key);
    });
    const siblingComposer = document.createElement('textarea');
    siblingComposer.className = 'sibling-composer';
    sibling.append(fakeTerm, siblingComposer);

    w.pane = createPane(host, 1);
    document.querySelector('.dash-workspace')!.append(sibling, w.pane.el);
    w.paint = () =>
      w.pane.update({
        whiteboard: true,
        view: 'terminal',
        focused: true,
        maximized: false,
        canMaximize: true,
        covered: false,
        candidates: [],
        anyone: true,
        takeFocus: false,
      });
    w.paint();
    w.addSecondCard = () => {
      const next = applyOps(
        w.board,
        [
          {
            op: 'card.create',
            card: 'c2',
            kind: 'html',
            title: 'Live HTML artifact',
            content: { entry: 'index.html', files: { 'index.html': { hash: 'a'.repeat(64), mime: 'text/html', size: 100 } } },
          },
        ],
        OWNER_AUTHOR,
        2,
        2000,
      );
      if (!next.ok) throw new Error('apply failed');
      w.board = next.board;
      store.apply({ t: 'whiteboard', floor: 'floor-a', caps: { c2: 'cap-html' }, update: { kind: 'snapshot', epoch: 'e1', board: next.board, renders: {}, renderer: { available: true } } });
      w.paint();
    };
  });

  const wbPane = page.locator('.dash-pane[data-mode=whiteboard]');
  await wbPane.locator('.modal.wb.inline').waitFor();
  assert.equal(await page.locator('#modal-root .backdrop').count(), 0, 'inline Whiteboard opens without a modal backdrop');
  assert.equal(await wbPane.locator('.wb-tile').count(), 1);
  assert.equal(await page.evaluate(() => (window as any).pane.workerId()), 'whiteboard');
  assert.equal(await page.evaluate(() => (window as any).pane.mode()), 'whiteboard');

  // No header bar: only the compact floating Close button overlays the grid, while the grid fills the whole pane.
  const chrome = () =>
    page.evaluate(() => {
      const pane = document.querySelector('.dash-pane[data-mode=whiteboard]')!;
      const r = (q: string) => {
        const b = pane.querySelector(q)?.getBoundingClientRect();
        return b && [Math.round(b.top), Math.round(b.height), Math.round(b.width)];
      };
      const visibleButtons = [...pane.querySelectorAll('button:not(.wb-tile)')].filter((b) => b.checkVisibility());
      return {
        headers: pane.querySelectorAll('header').length,
        buttons: visibleButtons.map((b) => b.getAttribute('aria-label')),
        positions: visibleButtons.map((b) => getComputedStyle(b).position),
        inputs: [...pane.querySelectorAll('input, textarea')].filter((b) => b.checkVisibility()).length,
        pane: r('.dash-pane-body'),
        content: r('.wb-main'),
      };
    });
  const grid = await chrome();
  assert.equal(grid.headers, 0, 'the Board pane renders no header element');
  assert.deepEqual(grid.buttons, ['Close pane'], 'the grid overlays only the Close button');
  assert.deepEqual(grid.positions, ['absolute'], 'overlay controls do not take layout space');
  assert.equal(grid.inputs, 0);
  assert.deepEqual(grid.content, grid.pane, 'the grid fills the whole pane');

  // Live board update appears inline without remounting.
  await page.evaluate(() => (window as any).addSecondCard());
  await wbPane.locator('.wb-tile').nth(1).waitFor();

  // A tile click opens the card across the whole pane, read-only, with floating Back and Close buttons overlaid.
  await wbPane.locator('.wb-tile', { hasText: 'Architecture sketch' }).click();
  await wbPane.locator('.wb-surface').waitFor();
  const opened = await chrome();
  assert.equal(opened.headers, 0);
  assert.deepEqual(opened.buttons, ['Back to grid', 'Close pane'], 'an open card overlays compact Back and Close buttons');
  assert.deepEqual(opened.positions, ['absolute', 'absolute']);
  assert.deepEqual(opened.content, opened.pane, 'the card fills the whole pane');
  const surface = await page.evaluate(() => {
    const pane = document.querySelector('.dash-pane[data-mode=whiteboard]')!;
    const s = pane.querySelector('.wb-surface')!;
    const b = s.getBoundingClientRect();
    const body = pane.querySelector('.dash-pane-body')!.getBoundingClientRect();
    return {
      readOnly: s.classList.contains('wb-readonly'),
      w: Math.round(b.width),
      h: Math.round(b.height),
      bw: Math.round(body.width),
      bh: Math.round(body.height),
      text: (pane.textContent ?? '').includes('Architecture sketch'),
      panel: pane.querySelectorAll('.wb-panel, .wb-toolbar').length,
    };
  });
  assert.equal(surface.readOnly, true, 'the card is read-only in a pane');
  assert.deepEqual([surface.w, surface.h], [surface.bw, surface.bh], 'the card surface is the full pane');
  assert.equal(surface.text, false, 'no card title shows anywhere on an open card');
  assert.equal(surface.panel, 0);

  // Trackpad pinch (native Ctrl-wheel in Chromium, and Safari gesturechange) zooms locally on a Canvas card without saving view state.
  const readZoom = () => page.evaluate(() => Number(getComputedStyle(document.querySelector('.dash-pane[data-mode=whiteboard] .wb-surface')!).getPropertyValue('--wb-zoom')));
  const cdp = await context.newCDPSession(page);
  const surfBox = await wbPane.locator('.wb-surface').boundingBox();
  assert.ok(surfBox);
  const zoomBeforeCanvas = await readZoom();
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: surfBox.x + surfBox.width / 2, y: surfBox.y + surfBox.height / 2, deltaX: 0, deltaY: -40, modifiers: 2 });
  await page.waitForFunction((z) => Number(getComputedStyle(document.querySelector('.dash-pane[data-mode=whiteboard] .wb-surface')!).getPropertyValue('--wb-zoom')) > z * 1.2, zoomBeforeCanvas);
  const zoomAfterPinchIn = await readZoom();
  assert.ok(zoomAfterPinchIn > zoomBeforeCanvas * 1.2, `expected canvas pinch-in to zoom in (${zoomBeforeCanvas} -> ${zoomAfterPinchIn})`);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: surfBox.x + surfBox.width / 2, y: surfBox.y + surfBox.height / 2, deltaX: 0, deltaY: 40, modifiers: 2 });
  await page.waitForFunction((z) => Number(getComputedStyle(document.querySelector('.dash-pane[data-mode=whiteboard] .wb-surface')!).getPropertyValue('--wb-zoom')) < z * 0.9, zoomAfterPinchIn);
  // Safari gesturechange also zooms smoothly.
  const zoomBeforeGesture = await readZoom();
  await page.evaluate(() => {
    const s = document.querySelector('.dash-pane[data-mode=whiteboard] .wb-surface')!;
    const r = s.getBoundingClientRect();
    const start = new Event('gesturestart', { cancelable: true }) as any;
    start.scale = 1;
    s.dispatchEvent(start);
    const change = new Event('gesturechange', { cancelable: true }) as any;
    change.scale = 1.4;
    change.clientX = r.left + r.width / 2;
    change.clientY = r.top + r.height / 2;
    s.dispatchEvent(change);
    s.dispatchEvent(new Event('gestureend', { cancelable: true }));
  });
  await page.waitForFunction((z) => Number(getComputedStyle(document.querySelector('.dash-pane[data-mode=whiteboard] .wb-surface')!).getPropertyValue('--wb-zoom')) > z * 1.25, zoomBeforeGesture);
  assert.equal(await page.evaluate(() => localStorage.getItem('droid-office.wb-view')), null, 'pane zoom never overwrites the window view cache');

  // Clicking the floating Back overlay button returns to the grid and hides Back again.
  await wbPane.getByRole('button', { name: 'Back to grid' }).click();
  await wbPane.locator('.wb-grid').waitFor();
  assert.deepEqual((await chrome()).buttons, ['Close pane'], 'Back hides again on the grid');

  // Trackpad pinch also works over an HTML artifact card inside its sandboxed iframe.
  await wbPane.locator('.wb-tile', { hasText: 'Live HTML artifact' }).click();
  await wbPane.locator('.wb-frame').waitFor();
  await page.waitForFunction(() => document.querySelector('.dash-pane[data-mode=whiteboard] .wb-placeholder')?.classList.contains('hidden'));
  const htmlBox = await wbPane.locator('.wb-surface').boundingBox();
  assert.ok(htmlBox);
  const zoomBeforeHtml = await readZoom();
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: htmlBox.x + htmlBox.width / 2, y: htmlBox.y + htmlBox.height / 2, deltaX: 0, deltaY: -40, modifiers: 2 });
  await page.waitForFunction((z) => Number(getComputedStyle(document.querySelector('.dash-pane[data-mode=whiteboard] .wb-surface')!).getPropertyValue('--wb-zoom')) > z * 1.2, zoomBeforeHtml);
  const zoomAfterHtml = await readZoom();
  assert.ok(zoomAfterHtml > zoomBeforeHtml * 1.2, `expected HTML card pinch-in to zoom in (${zoomBeforeHtml} -> ${zoomAfterHtml})`);

  // Markup and view keys do nothing in a pane, and the sibling pane keeps every key.
  await wbPane.locator('.wb-surface').focus();
  for (const k of ['m', 'h', 'f', '+', '0', ']']) await page.keyboard.press(k);
  assert.equal(await wbPane.locator('.wb-surface.markup, .wb-surface.pan-tool, .wb-composer').count(), 0);
  await page.locator('.fake-term').focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('m');
  await page.keyboard.press('/');
  await page.keyboard.press('Escape');
  assert.deepEqual(await page.evaluate(() => (window as any).siblingKeys), [' ', 'm', '/', 'Escape'], 'inline Whiteboard does not steal keys from sibling panes');
  assert.equal(await wbPane.locator('.wb-surface').count(), 1, 'Esc in a sibling pane leaves the Board on its card');

  // Esc inside the pane returns the card to the grid and hides the Back overlay; on the grid it does nothing more.
  await wbPane.locator('.wb-surface').focus();
  await page.keyboard.press('Escape');
  await wbPane.locator('.wb-grid').waitFor();
  assert.equal(await wbPane.locator('.wb-surface').count(), 0);
  assert.deepEqual((await chrome()).buttons, ['Close pane']);
  await page.keyboard.press('Escape');
  assert.equal(await wbPane.locator('.wb-tile').count(), 2, 'Esc on the grid leaves the grid');
  assert.equal(await wbPane.locator('.wb-grid.selecting').count(), 0, 'no multi-select mode in the pane');

  // What the side nav's Board button calls: on a card it goes back to the grid; on the grid it reports nothing to leave.
  await wbPane.locator('.wb-tile').first().click();
  await wbPane.locator('.wb-surface').waitFor();
  assert.equal(await page.evaluate(() => (window as any).pane.showBoardGrid()), true);
  await wbPane.locator('.wb-grid').waitFor();
  assert.equal(await page.evaluate(() => (window as any).pane.showBoardGrid()), false);
  assert.equal(await wbPane.locator('.wb-tile').count(), 2);

  // Clicking the floating Close overlay button requests closing the pane.
  await wbPane.getByRole('button', { name: 'Close pane' }).click();
  assert.deepEqual(await page.evaluate(() => (window as any).calls.filter((c: any[]) => c[0] !== 'focus')), [['close', 1]]);

  // The header comes back (and overlay buttons disappear) when the pane shows something else.
  await page.evaluate(() => (window as any).pane.update({ whiteboard: false, view: 'terminal', focused: true, maximized: false, canMaximize: true, covered: false, candidates: [], anyone: true, takeFocus: false }));
  assert.equal(await page.locator('.dash-pane[data-mode=empty] > header.dash-pane-head').count(), 1);
  assert.equal(await page.locator('.dash-pane[data-mode=empty] .dash-wb-btn').count(), 0);
  await page.evaluate(() => (window as any).paint());
  await wbPane.locator('.wb-tile').first().waitFor();
  assert.equal(await wbPane.locator('header').count(), 0);

  await page.evaluate(() => (window as any).pane.dispose());
  assert.equal(await page.locator('.dash-pane[data-mode=whiteboard]').count(), 0);
  assert.deepEqual(errors, []);
});
