import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildSync } from 'esbuild';
import { META_HINT_DELAY_MS, MetaHintController, type MetaHintKeyEvent } from '../src/client/shortcut-hints.js';
import { browserStatus, closeBrowser, launchBrowser, newIsolatedContext } from '../src/server/whiteboard-browser.js';

function fakeClock() {
  let nextId = 1;
  let now = 0;
  const tasks = new Map<number, { at: number; fn: () => void }>();
  return {
    timers: {
      set(fn: () => void, ms: number) {
        const id = nextId++;
        tasks.set(id, { at: now + ms, fn });
        return id;
      },
      clear(id: number) {
        tasks.delete(id);
      },
    },
    advance(ms: number) {
      now += ms;
      for (const [id, task] of [...tasks.entries()]) {
        if (task.at <= now) {
          tasks.delete(id);
          task.fn();
        }
      }
    },
    pending() {
      return tasks.size;
    },
  };
}

function keyEvent(key: string, overrides: Partial<MetaHintKeyEvent> = {}): MetaHintKeyEvent {
  return {
    key,
    metaKey: true,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
    ...overrides,
  };
}

test('MetaHintController waits for the hold delay, cancels quick chords, and keeps chained chords visible until release', () => {
  const clock = fakeClock();
  const transitions: boolean[] = [];
  const ctrl = new MetaHintController((active) => transitions.push(active), META_HINT_DELAY_MS, clock.timers);

  // Quick ⌘C chord finishes before the hold delay and never flashes hints.
  ctrl.onKeyDown(keyEvent('Meta'));
  assert.equal(ctrl.isActive(), false);
  clock.advance(40);
  ctrl.onKeyDown(keyEvent('c'));
  clock.advance(META_HINT_DELAY_MS);
  assert.equal(ctrl.isActive(), false);
  assert.deepEqual(transitions, []);
  ctrl.onKeyUp({ key: 'Meta', metaKey: false });

  // Holding Meta past the hold delay reveals hints; repeat Meta events are ignored.
  ctrl.onKeyDown(keyEvent('Meta'));
  clock.advance(META_HINT_DELAY_MS - 1);
  assert.equal(ctrl.isActive(), false);
  ctrl.onKeyDown(keyEvent('Meta', { repeat: true }));
  clock.advance(1);
  assert.equal(ctrl.isActive(), true);
  assert.deepEqual(transitions, [true]);

  // Chained chords while continuing to hold Meta keep hints visible.
  ctrl.onKeyDown(keyEvent('1'));
  ctrl.onKeyUp({ key: '1', metaKey: true });
  ctrl.onKeyDown(keyEvent('2'));
  assert.equal(ctrl.isActive(), true);

  // Releasing Meta hides hints immediately.
  ctrl.onKeyUp({ key: 'Meta', metaKey: false });
  assert.equal(ctrl.isActive(), false);
  assert.deepEqual(transitions, [true, false]);
});

test('MetaHintController allows Shift+Meta chords and clears on Ctrl/Alt, composition, blur or missing metaKey', () => {
  const clock = fakeClock();
  const transitions: boolean[] = [];
  const ctrl = new MetaHintController((active) => transitions.push(active), 100, clock.timers);

  // Meta followed by Shift before delay still reveals hints (for ⇧⌘1–0 / ⇧⌘W).
  ctrl.onKeyDown(keyEvent('Meta'));
  clock.advance(50);
  ctrl.onKeyDown(keyEvent('Shift', { shiftKey: true }));
  clock.advance(50);
  assert.equal(ctrl.isActive(), true);

  // Adding Control or Alt cancels hints immediately.
  ctrl.onKeyDown(keyEvent('Control', { ctrlKey: true }));
  assert.equal(ctrl.isActive(), false);

  // Shift held first, then Meta (and legacy OS key alias) also activates.
  ctrl.onKeyDown(keyEvent('Shift', { metaKey: false, shiftKey: true }));
  ctrl.onKeyDown(keyEvent('OS', { shiftKey: true }));
  clock.advance(100);
  assert.equal(ctrl.isActive(), true);

  // Pointerdown with Meta still held preserves hints; pointerdown without Meta clears stuck state.
  ctrl.onPointerDown({ metaKey: true });
  assert.equal(ctrl.isActive(), true);
  ctrl.onPointerDown({ metaKey: false });
  assert.equal(ctrl.isActive(), false);

  // Composition and dispose clear pending timers cleanly.
  ctrl.onKeyDown(keyEvent('Meta'));
  assert.equal(clock.pending(), 1);
  ctrl.onKeyDown(keyEvent('Meta', { isComposing: true }));
  assert.equal(clock.pending(), 0);

  ctrl.onKeyDown(keyEvent('Meta'));
  ctrl.dispose();
  clock.advance(200);
  assert.equal(ctrl.isActive(), false);
  assert.deepEqual(transitions, [true, false, true, false]);
});

const status = browserStatus();
test('Holding Meta fades in scoped shortcut badges on matching buttons without shifting layout', { skip: status.installed ? false : `Chromium is not installed in ${status.path}` }, async (t) => {
  const browser = await launchBrowser();
  t.after(closeBrowser);
  const context = await newIsolatedContext(browser);
  t.after(() => context.close());
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  const bundle = buildSync({
    stdin: {
      contents: "export { mountMetaShortcutHints } from './shortcut-hints';",
      resolveDir: fileURLToPath(new URL('../src/client', import.meta.url)),
    },
    bundle: true,
    format: 'iife',
    globalName: 'ShortcutHints',
    write: false,
    target: 'es2022',
  }).outputFiles[0].text;

  await page.setContent(`<!doctype html>
    <html lang="en">
      <body class="dashboard">
        <div id="dashboard" data-shortcut-scope="workspace">
          <button id="side-toggle" class="btn icon sm ghost dash-top-btn" data-meta-hint="⌘\\" data-meta-scope="workspace"><span>S</span></button>
          <button id="board-btn" class="btn sm ghost dash-top-btn dash-board" data-meta-hint="⌘B"><span>B</span></button>
          <button id="disabled-btn" class="btn sm ghost dash-top-btn" data-meta-hint="⌘," disabled><span>D</span></button>
          <button id="floor-1" class="dash-floor-chip" data-meta-hint="⇧⌘1" data-meta-hint-pos="end">
            <span class="dash-floor-number">01</span>
            <span class="dash-floor-name">droid-office</span>
            <span class="dash-floor-stat">2w</span>
          </button>
          <div class="dash-row dash-mission-row">
            <button id="orc-busy" class="dash-row-open" data-meta-hint="⌘ O" data-meta-hint-pos="top-right">
              <span class="dash-row-main"><span class="dash-row-top"><span class="dash-row-name">Orchestrator</span><span class="dash-row-state">*</span></span></span>
            </button>
          </div>
          <div class="dash-row dash-mission-row">
            <button id="orc-idle" class="dash-row-open" data-meta-hint="⌘ O" data-meta-hint-pos="top-right">
              <span class="dash-row-main"><span class="dash-row-top"><span class="dash-row-name">Orchestrator</span><span class="key dash-mission-key">⌘ O</span><span class="dash-row-state">*</span></span></span>
            </button>
          </div>
          <section class="dash-pane focused">
            <header class="dash-pane-head">
              <button id="pane-max-focused" class="btn icon sm ghost" data-meta-hint="⌘↵" data-meta-scope="focused-pane"><span>M</span></button>
              <button id="pane-close-focused" class="btn icon sm ghost" data-meta-hint="⌘W" data-meta-scope="pane"><span>X</span></button>
            </header>
          </section>
          <section class="dash-pane">
            <header class="dash-pane-head">
              <button id="pane-max-unfocused" class="btn icon sm ghost" data-meta-hint="⌘↵" data-meta-scope="focused-pane"><span>M</span></button>
            </header>
          </section>
        </div>
        <div id="modal-root"></div>
      </body>
    </html>`);
  const css = readFileSync(new URL('../src/client/style.css', import.meta.url), 'utf8');
  await page.addStyleTag({ content: `${css}\n*, *::before, *::after { animation: none !important; transition: none !important; }` });
  await page.addScriptTag({ content: 'window.__name = (fn) => fn;' });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => {
    (window as any).unmountHints = (window as any).ShortcutHints.mountMetaShortcutHints({ delayMs: 25 });
  });

  const inspect = () =>
    page.evaluate(() => {
      const ids = ['side-toggle', 'board-btn', 'disabled-btn', 'floor-1', 'orc-busy', 'orc-idle', 'pane-max-focused', 'pane-close-focused', 'pane-max-unfocused'];
      return {
        metaOn: document.documentElement.hasAttribute('data-meta-hints'),
        items: Object.fromEntries(
          ids.map((id) => {
            const el = document.getElementById(id)!;
            const after = getComputedStyle(el, '::after');
            return [id, { opacity: after.opacity, content: after.content, width: el.getBoundingClientRect().width }];
          }),
        ),
      };
    });

  const before = await inspect();
  assert.equal(before.metaOn, false);
  for (const [id, info] of Object.entries(before.items)) assert.equal(info.opacity, '0', `${id} starts hidden`);

  // Hold Meta past the 25ms delay.
  await page.keyboard.down('Meta');
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-meta-hints'));
  const held = await inspect();
  assert.equal(held.metaOn, true);
  assert.equal(held.items['side-toggle'].opacity, '1');
  assert.equal(held.items['board-btn'].opacity, '1');
  assert.equal(held.items['floor-1'].opacity, '1');
  assert.equal(held.items['floor-1'].content, '"⇧⌘1"');
  assert.equal(held.items['orc-busy'].opacity, '1');
  assert.equal(held.items['orc-idle'].opacity, '0', 'already showing permanent .dash-mission-key must not duplicate');
  assert.equal(held.items['pane-max-focused'].opacity, '1');
  assert.equal(held.items['pane-close-focused'].opacity, '1');
  assert.equal(held.items['pane-max-unfocused'].opacity, '0', 'unfocused pane buttons stay hidden');
  assert.equal(held.items['disabled-btn'].opacity, '0', 'disabled buttons stay hidden');

  // Zero layout shift across all buttons when shortcut badges appear.
  for (const id of Object.keys(before.items)) {
    assert.equal(held.items[id].width, before.items[id].width, `${id} width must not change`);
  }

  // Opening the layout popover suppresses pane close (⌘W) while keeping maximize (⌘↵).
  await page.evaluate(() => document.getElementById('dashboard')!.setAttribute('data-layout-pop-open', ''));
  const layoutPop = await inspect();
  assert.equal(layoutPop.items['pane-close-focused'].opacity, '0');
  assert.equal(layoutPop.items['pane-max-focused'].opacity, '1');
  await page.evaluate(() => document.getElementById('dashboard')!.removeAttribute('data-layout-pop-open'));

  // Directory scope suppresses workspace-only hints while keeping global hints.
  await page.evaluate(() => {
    document.getElementById('dashboard')!.dataset.shortcutScope = 'directory';
  });
  const dir = await inspect();
  assert.equal(dir.items['side-toggle'].opacity, '0');
  assert.equal(dir.items['pane-max-focused'].opacity, '0');
  assert.equal(dir.items['board-btn'].opacity, '1');
  assert.equal(dir.items['floor-1'].opacity, '1');

  // Modal scope hides background dashboard hints and shows topmost modal hints only.
  await page.evaluate(() => {
    document.getElementById('dashboard')!.dataset.shortcutScope = 'none';
    const root = document.getElementById('modal-root')!;
    root.innerHTML =
      '<div class="backdrop"><div class="modal"><button id="modal-lower" class="btn" data-meta-hint="⌘E"><span>Lower</span></button></div></div>' +
      '<div class="backdrop"><div class="modal"><button id="modal-top" class="btn" data-meta-hint="⌘F"><span>Top</span></button></div></div>';
  });
  const modalState = await page.evaluate(() => ({
    board: getComputedStyle(document.getElementById('board-btn')!, '::after').opacity,
    lower: getComputedStyle(document.getElementById('modal-lower')!, '::after').opacity,
    top: getComputedStyle(document.getElementById('modal-top')!, '::after').opacity,
  }));
  assert.deepEqual(modalState, { board: '0', lower: '0', top: '1' });

  // Releasing Meta clears the root attribute immediately.
  await page.keyboard.up('Meta');
  const after = await inspect();
  assert.equal(after.metaOn, false);
  assert.equal(after.items['board-btn'].opacity, '0');
  assert.deepEqual(errors, []);
});
