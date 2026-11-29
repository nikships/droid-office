import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildSync } from 'esbuild';
import { browserStatus, closeBrowser, launchBrowser, newIsolatedContext } from '../src/server/whiteboard-browser.js';
import { FIXTURE } from '../tools/thread-fixture.mjs';

const status = browserStatus();

test('a share link’s view-only pane watches its worker without offering any work, a write link keeps the work, and neither has a terminal', { skip: status.installed ? false : `Chromium is not installed in ${status.path}` }, async (t) => {
  const browser = await launchBrowser();
  t.after(closeBrowser);
  const context = await newIsolatedContext(browser, { viewport: { width: 1280, height: 720 } });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const bundle = buildSync({
    stdin: {
      contents:
        "export { createPane } from './dashboard-pane'; export { store } from './state'; export { openSharedSettings } from './ui/shared-settings'; export { startCompanionTheme } from './ui/companion-theme'; export { loadWallpaper, saveWallpaperUrl } from './ui/wallpaper-store';",
      resolveDir: fileURLToPath(new URL('../src/client', import.meta.url)),
    },
    bundle: true,
    format: 'iife',
    globalName: 'PaneUI',
    write: false,
    target: 'es2022',
  }).outputFiles[0].text;
  const captured = JSON.parse(readFileSync(FIXTURE, 'utf8')).cases.find((example: { name: string }) => example.name === 'reported_release_turn');
  const lastReply = captured.entries.findLast((entry: { kind: string; role: string }) => entry.kind === 'text' && entry.role === 'assistant');
  lastReply.text += '\n\nBuild artifacts are ready.';
  await page.route('http://guest.test/dashboard', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="dashboard"><div class="dash-workspace"></div></div><div id="modal-root"></div>' }));
  await page.route('http://guest.test/term-engine/**', (route) => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('http://guest.test/themes/**', (route) => route.fulfill({ status: 404 }));
  await page.goto('http://guest.test/dashboard');
  await page.addStyleTag({ content: readFileSync(new URL('../src/client/style.css', import.meta.url), 'utf8') });
  await page.addStyleTag({
    content:
      '.dash-workspace { position: relative; flex: none; height: 600px; width: 100%; } .dash-pane { top: 0; width: 49%; height: 100%; transition: none; animation: none; } .dash-pane:first-child { left: 0; } .dash-pane:last-child { left: 51%; }',
  });
  await page.addScriptTag({ content: bundle });
  await page.addScriptTag({ content: 'window.__name = (fn) => fn;' });
  await page.evaluate(async (captured) => {
    const w = window as any;
    const ownerWallpaper = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="red"/></svg>')}`;
    localStorage.setItem('droid-office.companion-appearance', JSON.stringify({ theme: 'kyoto-firefly', wallpaper: 'custom' }));
    await w.PaneUI.saveWallpaperUrl(ownerWallpaper);
    w.PaneUI.startCompanionTheme(true);
    w.guestWallpaperAtBoot = await w.PaneUI.loadWallpaper();
    // Pixel is watched through a view-only single-worker link; Byte through a floor link that can edit.
    w.workers = ['Pixel', 'Byte'].map((name) => ({
      id: name.toLowerCase(),
      name,
      color: '#89d9ed',
      kind: 'agent',
      status: 'done',
      sessionId: 'captured',
      acked: true,
      worktree: { branch: `office/${name.toLowerCase()}`, path: `/tmp/${name}` },
      pr: { number: 7, url: 'https://github.com/example/repo/pull/7' },
    }));
    for (const worker of w.workers) w.PaneUI.store.workers.set(worker.id, worker);
    const listeners = new Set<(msg: any) => void>();
    w.liveOutput = (rev: number, output?: string, extra = false) => {
      for (const receive of listeners)
        receive({
          t: 'thread.live',
          workerId: 'pixel',
          sessionId: 'captured',
          live: {
            rev,
            at: Date.now(),
            status: 'responding',
            working: 'executing_tool',
            after: captured.entries.at(-1).id,
            stream: { kind: 'thinking', text: 'Checking release logs', since: 100 },
            tools: [...(extra ? [{ name: 'Execute', session: 'other-child', phase: 'running', startedAt: 100 }] : []), { name: 'Execute', session: 'child', phase: 'running', startedAt: 100, output }],
          },
        });
    };
    w.actions = [];
    w.sent = [];
    w.calls = [];
    const net = {
      up: true,
      send(msg: any) {
        w.sent.push(msg.t);
        if (msg.t === 'thread.read')
          queueMicrotask(() => {
            const partial = msg.workerId === 'byte';
            for (const receive of listeners)
              receive({
                t: 'thread.snapshot',
                workerId: msg.workerId,
                request: msg.request,
                sessionId: 'captured',
                entries: partial ? captured.entries.slice(6) : captured.entries,
                hasMore: partial,
                presentation: { version: 1, rows: partial ? captured.expected.slice(1) : captured.expected },
              });
          });
        return true;
      },
      onMessage(receive: (msg: any) => void) {
        listeners.add(receive);
        return () => listeners.delete(receive);
      },
    };
    const host = (work: boolean, pinned: boolean) => ({
      net,
      live: () => true,
      floor: () => 'floor',
      busy: () => false,
      read: () => '',
      remember() {},
      action: async (msg: any) => {
        w.actions.push(msg);
      },
      usable: () => true,
      mission: () => undefined,
      worker: (id: string) => w.workers.find((m: any) => m.id === id),
      focus() {},
      close: () => w.calls.push('close'),
      sendHome: () => w.calls.push('sendHome'),
      hire: () => w.calls.push('hire'),
      settings: () => w.calls.push('settings'),
      changes: () => w.calls.push('changes'),
      toWhiteboard: () => w.calls.push('toWhiteboard'),
      setView() {},
      work: () => work,
      owner: () => false,
      pinned: () => pinned,
      tty: () => false,
    });
    w.panes = [w.PaneUI.createPane(host(false, true), 0), w.PaneUI.createPane(host(true, false), 1)];
    document.querySelector('.dash-workspace')!.append(...w.panes.map((pane: any) => pane.el));
    w.paint = () =>
      // Both remember Raw TTY from an owner's session; a share link shows the Thread anyway.
      w.panes.forEach((pane: any, index: number) => pane.update({ worker: w.workers[index], view: 'terminal', focused: index === 0, maximized: false, canMaximize: false, covered: false, candidates: [], anyone: true, takeFocus: false }));
    w.paint();
  }, captured);
  const view = page.locator('.dash-pane').nth(0);
  const edit = page.locator('.dash-pane').nth(1);
  await view.locator('.wt-entry').first().waitFor();
  await edit.locator('.wt-entry').first().waitFor();
  assert.equal(await page.locator('body').getAttribute('data-theme'), 'og');
  assert.equal(await page.evaluate(() => (window as any).guestWallpaperAtBoot), null);

  // View only: the thread arrives, nothing to type into, no worker actions beyond the PR link, no close or drag.
  // Only the conversation search box is visible; the composer stays in the DOM, hidden.
  assert.deepEqual(await view.locator('textarea, input:not([type=hidden])').evaluateAll((els) => els.filter((el) => (el as HTMLElement).offsetParent).map((el) => el.className)), ['wt-search-input']);
  assert.equal(
    await view
      .locator('.wt-composer')
      .isVisible()
      .catch(() => false),
    false,
  );
  assert.deepEqual(await view.locator('.dash-pane-actions > *').evaluateAll((els) => els.map((el) => `${el.tagName}:${el.getAttribute('title') ?? ''}`)), ['A:Pull request #7']);
  assert.equal(await view.locator('.dash-pane-close').isVisible(), false, 'a single-worker pane cannot be closed');
  assert.equal(await view.locator('.dash-pane-no').getAttribute('draggable'), 'false');
  assert.equal(await view.locator('.wt-rewind:visible, [aria-label*="Rewind" i]:visible, [title*="Rewind" i]:visible').count(), 0, 'no rewind');
  assert.equal(await view.locator('button:has-text("Resume"):visible').count(), 0);
  await page.screenshot({ path: '/tmp/sprocket-shots/unit-view-vs-edit-panes.png' });

  // Edit: the same worker's work is offered (Fork stays out: the worker has no captured fork state here).
  const editActions = await edit.locator('.dash-pane-actions > *').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? el.getAttribute('title')));
  assert.ok(editActions.includes('Send home'), editActions.join());
  assert.ok(editActions.includes('Changes'), editActions.join());
  await edit.locator('.dash-pane-actions [aria-label="Changes"]').click();
  assert.ok(await page.evaluate(() => (window as any).calls.includes('changes')), 'the Changes button opens the Changes window');
  await page.evaluate(() => ((window as any).calls.length = 0));
  // A narrow pane folds the other header actions away but keeps Changes, now its only way in.
  await edit.evaluate((el) => ((el as HTMLElement).style.width = '300px'));
  assert.deepEqual(await edit.locator('.dash-pane-actions > *').evaluateAll((els) => els.filter((el) => (el as HTMLElement).offsetParent).map((el) => el.getAttribute('aria-label'))), ['Changes']);
  await edit.evaluate((el) => ((el as HTMLElement).style.width = ''));
  // A plain folder has no checkout to show changes of.
  await page.evaluate(() => {
    const w = window as any;
    w.PaneUI.store.floors = [{ id: 'floor', plain: true }];
    w.paint();
  });
  assert.equal(await edit.locator('.dash-pane-actions [aria-label="Changes"]').count(), 0);
  await page.evaluate(() => {
    const w = window as any;
    w.PaneUI.store.floors = [];
    w.paint();
  });
  assert.equal(await edit.locator('textarea.wt-input').count(), 1, 'a write link keeps the composer');
  assert.equal(await edit.locator('.dash-pane-close').isVisible(), true);
  // No terminal on either link: no Thread/TTY switch, no flip to the raw terminal, no Raw TTY fallback.
  for (const pane of [view, edit]) {
    assert.equal(await pane.getAttribute('data-mode'), 'thread');
    assert.equal(await pane.locator('.dash-pane-views:visible, .dash-pane-flip:visible').count(), 0);
    assert.equal(await pane.locator('button:has-text("Raw TTY"):visible, button:has-text("TTY"):visible').count(), 0);
    assert.equal(await pane.locator('.office-wterm').count(), 0);
  }

  // Browser-local settings apply to both panes without placing controls in the transcript.
  assert.equal(await page.getByRole('combobox', { name: 'Thread detail' }).count(), 0);
  const openSettings = () => page.evaluate(() => (window as any).PaneUI.openSharedSettings());
  const settings = page.getByRole('dialog', { name: 'Shared view settings' });
  const detail = settings.getByRole('combobox', { name: 'Thread detail' });
  const closeSettings = () => settings.getByRole('button', { name: 'Close', exact: true }).click();
  const chooseDetail = async (level: string) => {
    await openSettings();
    await detail.selectOption(level);
    await closeSettings();
  };
  await openSettings();
  await openSettings();
  assert.equal(await settings.count(), 1);
  const themes = settings.locator('.theme-tile');
  assert.ok((await themes.count()) > 2);
  const tokyo = themes.filter({ hasText: 'Neo Tokyo' });
  await tokyo.click();
  assert.equal(await tokyo.getAttribute('aria-checked'), 'true');
  await page.waitForFunction(() => document.body.dataset.theme === 'neo-tokyo');
  const saved = await page.evaluate(() => ({
    owner: JSON.parse(localStorage.getItem('droid-office.companion-appearance') ?? '{}'),
    guest: JSON.parse(localStorage.getItem('droid-office.shared-appearance') ?? '{}'),
  }));
  assert.deepEqual(saved.owner, { theme: 'kyoto-firefly', wallpaper: 'custom' });
  assert.equal(saved.guest.theme, 'neo-tokyo');
  assert.equal(await settings.getByRole('button', { name: /Share links|Connections|Subscriptions/ }).count(), 0);
  const activities = view.locator('.wt-list .wt-entry.activity');
  const replies = view.locator('.wt-list .wt-entry.assistant.text');
  assert.deepEqual(await detail.locator('option').allTextContents(), ['Compact', 'Balanced', 'Detailed']);
  assert.equal(await detail.inputValue(), 'Balanced');
  assert.ok((await activities.locator('details.wt-activity:not([open])').count()) > 0);
  assert.ok((await replies.count()) > 0);
  assert.equal(await replies.locator('details.wt-reply').count(), 0);

  await detail.selectOption('Compact');
  await detail.press('Escape');
  assert.equal(await settings.count(), 0);
  assert.equal(await replies.locator('details.wt-reply:not([open])').count(), await replies.count());
  assert.ok((await edit.locator('details.wt-reply:not([open])').count()) > 0);
  const reply = replies.locator('details.wt-reply').last();
  await reply.locator('summary').click();
  assert.equal(await reply.getAttribute('open'), '');
  await reply.locator('summary').press('Enter');
  assert.equal(await reply.getAttribute('open'), null);
  await reply.locator('summary').press('Control+f');
  const search = view.getByRole('searchbox', { name: 'Search chat transcript' });
  await search.fill('Build artifacts');
  await view.getByText('1 / 1 results').waitFor();
  assert.equal(await reply.getAttribute('open'), '');
  await search.fill('workflow succeeded');
  await view.getByText('1 / 1 results').waitFor();
  assert.equal(await view.getByText('2 / 2 results').count(), 0, 'the preview is not counted twice');
  await search.press('Escape');

  await chooseDetail('Detailed');
  assert.equal(await activities.locator('.wt-activity, .wt-sg').count(), 0);
  const tools = activities.locator('.wt-tr');
  const expectedToolIds = captured.entries.filter((entry: { kind: string }) => entry.kind === 'tool').map((entry: { id: string }) => entry.id);
  assert.ok(expectedToolIds.length > 0);
  assert.deepEqual(await tools.evaluateAll((els) => els.map((el) => el.getAttribute('data-disclosure'))), expectedToolIds);
  assert.deepEqual(
    await edit.locator('.wt-list .wt-entry.activity .wt-tr').evaluateAll((els) => els.map((el) => el.getAttribute('data-disclosure'))),
    expectedToolIds.slice(2),
    'canonical tools from the preceding page stay before loaded tools',
  );
  assert.equal(await tools.locator('.wt-tr-trigger[aria-expanded=true]').count(), 0);
  const tool = tools.locator('.wt-tr-trigger[aria-expanded=false]').last();
  await tool.click();
  assert.equal(await tools.locator('.wt-tr-trigger[aria-expanded=true]').count(), 1);
  await chooseDetail('Balanced');
  await chooseDetail('Detailed');
  assert.equal(await tools.locator('.wt-tr-trigger[aria-expanded=true]').count(), 0, 'changing levels restores the folded tool defaults');

  await page.evaluate(() => (window as any).liveOutput(1));
  const pending = view.locator('.wt-pending-tool[data-disclosure*="\\"child\\""] > summary');
  await view.locator('.wt-live-thinking > summary').click();
  await pending.click();
  await page.evaluate(() => (window as any).liveOutput(2, 'First output'));
  await page.evaluate(() => (window as any).liveOutput(3, 'Updated output'));
  assert.equal(await view.locator('.wt-live-thinking[open]').count(), 1);
  assert.equal(await view.locator('.wt-pending-tool[open] pre:visible').innerText(), 'Updated output');
  assert.equal(await pending.evaluate((el) => document.activeElement === el), true);
  for (const extra of [true, false]) {
    await page.evaluate((extra) => (window as any).liveOutput(extra ? 4 : 5, 'Updated output', extra), extra);
    assert.equal(await view.locator('.wt-pending-tool').count(), extra ? 2 : 1);
    assert.equal(await view.locator('.wt-live-thinking[open]').count(), 1);
    assert.equal(await pending.evaluate((el) => document.activeElement === el && (el.parentElement as HTMLDetailsElement).open), true);
  }

  // A question: the view-only pane says so and offers no way to answer; the write pane offers its answer button.
  await page.evaluate(() => {
    const w = window as any;
    for (const worker of w.workers) {
      worker.status = 'needs_input';
      w.PaneUI.store.workers.set(worker.id, worker);
    }
    w.paint();
    for (const pane of w.panes) pane.paintQuestion();
  });
  await view.locator('.dash-question').waitFor({ state: 'visible' });
  assert.match(await view.locator('.dash-question').innerText(), /waiting for an answer|is asking/);
  assert.equal(await view.locator('.dash-question button.btn.accent').count(), 0);
  assert.match(await edit.locator('.dash-question').innerText(), /needs you|needs your answer/);
  assert.doesNotMatch(await edit.locator('.dash-question').innerText(), /TTY/);
  await page.screenshot({ path: '/tmp/sprocket-shots/unit-view-question.png' });

  // Nothing the view-only pane showed sent work or called the page's work hooks.
  await view.locator('.dash-pane-head').click();
  await view.locator('.wt-scroll').click();
  const work = await page.evaluate(() => ({ actions: (window as any).actions, calls: (window as any).calls, sent: (window as any).sent }));
  assert.deepEqual(work.actions, []);
  assert.deepEqual(work.calls, []);
  assert.ok(
    work.sent.every((t: string) => ['thread.read', 'thread.watch', 'worker.attach', 'worker.detach'].includes(t)),
    work.sent.join(),
  );
  await page.evaluate(() => (window as any).panes.forEach((pane: any) => pane.dispose()));
  assert.deepEqual(errors, []);
});

test('the Orchestrator’s start screen offers its suggested dispatches only to a page that can prompt it, and tells a guest nothing about the owner’s setup', {
  skip: status.installed ? false : `Chromium is not installed in ${status.path}`,
}, async (t) => {
  const browser = await launchBrowser();
  t.after(closeBrowser);
  const context = await newIsolatedContext(browser, { viewport: { width: 1500, height: 760 } });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const bundle = buildSync({
    stdin: {
      contents: "export { createPane } from './dashboard-pane'; export { store } from './state'; export { orchestratorWorker } from './mission'; export { ORCHESTRATOR_EXAMPLES } from './mission';",
      resolveDir: fileURLToPath(new URL('../src/client', import.meta.url)),
    },
    bundle: true,
    format: 'iife',
    globalName: 'PaneUI',
    write: false,
    target: 'es2022',
  }).outputFiles[0].text;
  await page.setContent('<!doctype html><div id="dashboard"><div class="dash-workspace"></div></div>');
  await page.addStyleTag({ content: readFileSync(new URL('../src/client/style.css', import.meta.url), 'utf8') });
  await page.addStyleTag({
    content:
      '.dash-workspace { position: relative; flex: none; height: 720px; width: 100%; } .dash-pane { top: 0; width: 32.5%; height: 100%; transition: none; animation: none; } .dash-pane:nth-child(1) { left: 0; } .dash-pane:nth-child(2) { left: 33.75%; } .dash-pane:nth-child(3) { left: 67.5%; }',
  });
  await page.addScriptTag({ content: bundle });
  await page.addScriptTag({ content: 'window.__name = (fn) => fn;' });
  await page.evaluate(() => {
    const w = window as any;
    // Before its first prompt: on, no session yet, nothing blocking it.
    w.mission = { orchestrator: { settings: { on: true }, team: [] }, bots: [] };
    w.sent = [];
    w.calls = [];
    const net = {
      up: true,
      send(msg: any) {
        w.sent.push(msg.t);
        return true;
      },
      onMessage: () => () => undefined,
    };
    // The owner's page, an edit-office guest, and a view-office guest.
    const host = (work: boolean, owner: boolean) => ({
      net,
      live: () => true,
      floor: () => 'floor',
      busy: () => false,
      read: () => '',
      remember() {},
      action: async () => undefined,
      usable: () => true,
      mission: () => w.mission,
      worker: () => w.PaneUI.orchestratorWorker(w.mission),
      focus() {},
      close() {},
      sendHome() {},
      hire() {},
      settings: () => w.calls.push('settings'),
      setView() {},
      work: () => work,
      owner: () => owner,
    });
    w.panes = [w.PaneUI.createPane(host(true, true), 0), w.PaneUI.createPane(host(true, false), 1), w.PaneUI.createPane(host(false, false), 2)];
    document.querySelector('.dash-workspace')!.append(...w.panes.map((pane: any) => pane.el));
    w.paint = () => {
      const worker = w.PaneUI.orchestratorWorker(w.mission);
      w.panes.forEach((pane: any, index: number) => pane.update({ worker, view: 'thread', focused: index === 0, maximized: false, canMaximize: false, covered: false, candidates: [], anyone: true, takeFocus: false }));
    };
    w.paint();
  });
  const [owner, edit, view] = [0, 1, 2].map((i) => page.locator('.dash-pane').nth(i));
  for (const pane of [owner, edit, view]) await pane.locator('.orc-intro').waitFor();
  const examples = await page.evaluate(() => (window as any).PaneUI.ORCHESTRATOR_EXAMPLES.map((e: { prompt: string }) => e.prompt));

  // The owner and an edit guest get the suggestions, and one fills the draft.
  for (const pane of [owner, edit]) {
    assert.equal(await pane.locator('.orc-example').count(), examples.length);
    assert.equal(await pane.locator('h3').innerText(), 'Point it at the building.');
    await pane.locator('.orc-example').first().click();
    assert.equal(await pane.locator('textarea.wt-input').inputValue(), examples[0]);
  }
  // A view guest watches: the same picture of what it is, no suggestions, no draft, no composer.
  assert.equal(await view.locator('.orc-example, .orc-examples, .orc-examples-eyebrow').count(), 0);
  assert.equal(await view.locator('h3').innerText(), 'Nothing dispatched yet.');
  assert.match(await view.locator('.orc-intro-foot').innerText(), /when the owner gives it a prompt/);
  assert.equal(await view.locator('textarea.wt-input:visible, form.wt-composer:visible').count(), 0);
  assert.equal(await view.locator('.orc-hero-emblem').count(), 1);
  await page.screenshot({ path: '/tmp/sprocket-shots/unit-orchestrator-start.png' });

  // Blocked by the owner's setup: the owner reads why and gets Settings; a guest reads only that it isn't available.
  const why = 'Droid isn’t ready on this computer. Install it, then sign in or add a custom model in airgapped mode from ⚙️ Settings → Connections → Droid.';
  await page.evaluate((why) => {
    const w = window as any;
    w.mission = { orchestrator: { settings: { on: true }, team: [], blocked: why }, bots: [] };
    w.paint();
  }, why);
  await owner.locator('.wt-blocked:visible').waitFor();
  assert.equal(await owner.locator('.wt-blocked-text').innerText(), why);
  assert.equal(await owner.locator('.wt-blocked button:has-text("Settings")').count(), 1);
  for (const pane of [edit, view]) {
    await pane.locator('.wt-blocked:visible').waitFor();
    assert.equal(await pane.locator('.wt-blocked-text').innerText(), 'Not available right now');
    assert.equal(await pane.locator('.wt-blocked button').count(), 0);
    assert.doesNotMatch(await pane.innerText(), /Settings|Connections|Install it/);
  }
  assert.deepEqual(await page.evaluate(() => (window as any).calls), []);
  await page.evaluate(() => (window as any).panes.forEach((pane: any) => pane.dispose()));
  assert.deepEqual(errors, []);
});
