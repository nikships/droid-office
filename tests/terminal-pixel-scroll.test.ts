import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createServer } from 'vite';
import { browserStatus, closeBrowser, launchBrowser, newIsolatedContext } from '../src/server/whiteboard-browser.js';

const status = browserStatus();

test('wterm pixel-smooth scrolling keeps rendered rows, selection, links and images aligned', { skip: status.installed ? false : `Chromium is not installed in ${status.path}` }, async (t) => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'office-pixel-scroll-'));
  const server = await createServer({
    root: fileURLToPath(new URL('../src/client', import.meta.url)),
    cacheDir,
    configFile: false,
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    optimizeDeps: { noDiscovery: true, include: ['@wterm/dom'] },
  });
  t.after(async () => {
    await server.close();
    await rm(cacheDir, { recursive: true, force: true });
  });
  await server.listen();
  const address = server.httpServer!.address();
  assert.ok(address && typeof address === 'object');
  const browser = await launchBrowser();
  t.after(closeBrowser);
  const context = await newIsolatedContext(browser);
  t.after(() => context.close());

  const rig = async (renderer: 'dom' | 'webgl' = 'dom') => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1000, height: 700 });
    await page.addInitScript('window.__name = fn => fn');
    page.setDefaultTimeout(4000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    t.after(async () => {
      await page.close();
      assert.deepEqual(errors, []);
    });
    await page.route('**/fixture', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><link rel="stylesheet" href="/style.css"><style>body{margin:0}#mount{width:800px;height:420px;position:relative}</style><div id="mount"></div><div id="modal-root"></div><div id="toasts"></div>',
      }),
    );
    await page.route('**/api/term/paths?**', (route) => {
      const body = route.request().postDataJSON() as { paths: string[] };
      return route.fulfill({
        json: { paths: body.paths.map((p: string) => ({ path: `/checkout/${p.replace(/:\d+$/, '')}`, displayPath: p })), local: true },
      });
    });
    const opened: string[] = [];
    await page.route('**/api/term/path/open?**', (route) => {
      const body = route.request().postDataJSON() as { paths: string[] };
      opened.push(...body.paths);
      return route.fulfill({ json: { ok: true } });
    });
    await page.goto(`http://127.0.0.1:${address.port}/fixture`);
    await page.evaluate(async (renderer) => {
      const w = window as any;
      const [{ createWebTerminal }, { TerminalPaths }] = await Promise.all([import('/term-engine/web-terminal.ts'), import('/ui/terminal-path-links.ts')]);
      const mount = document.getElementById('mount')!;
      w.messages = [];
      w.lines = (from: number, count: number) => Array.from({ length: count }, (_, i) => `line ${from + i} src/file-${from + i}.ts`).join('\r\n');
      const red = document.createElement('canvas');
      red.width = red.height = 8;
      const g = red.getContext('2d')!;
      g.fillStyle = '#ff0000';
      g.fillRect(0, 0, 8, 8);
      w.png = red.toDataURL('image/png').split(',')[1];
      w.frames = async (n = 3) => {
        for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
      };
      const paths = new TerminalPaths({ floor: 'floor', workerId: 'pixel' });
      const { term, features } = createWebTerminal({ fontSize: 14, fontFamily: 'monospace', lineHeight: 1.1, scrollback: 1000, renderer }, { onExpandImage() {} }, paths);
      w.term = term;
      w.features = features;
      await term.open(mount);
      term.attachCustomKeyEventHandler((e: KeyboardEvent) => !features.handleKey(e));
      term.onData((data: string) => w.messages.push({ t: 'term.input', data }));
      w.el = () => term.native.element as HTMLElement;
      w.grid = () => w.el().querySelector('.term-grid') as HTMLElement;
      w.cellH = () => parseFloat(getComputedStyle(w.el()).getPropertyValue('--term-row-height'));
      w.cellW = () => parseFloat(getComputedStyle(w.el()).getPropertyValue('--term-cell-width'));
      w.scrollTop = () => w.el().scrollTop;
      w.box = () => w.el().getBoundingClientRect();
      w.originTop = () => w.box().top + w.grid().offsetTop;
      w.lineAt = (clientY: number) => Math.floor((clientY - w.originTop() + w.scrollTop()) / w.cellH());
      w.textAt = (clientX: number, clientY: number) => {
        const box = w.box();
        if (clientY < box.top || clientY >= box.bottom) return null;
        for (const row of w.el().querySelectorAll('.term-row')) {
          const r = row.getBoundingClientRect();
          if (clientX >= r.left && clientX < r.right && clientY >= r.top && clientY < r.bottom) return row.textContent?.trimEnd() ?? '';
        }
        return null;
      };
      w.expected = (line: number) => {
        const core = term.core!;
        const hist = core.getScrollbackCount();
        const total = hist + core.getRows();
        if (line < 0 || line >= total) return null;
        let text = '';
        if (line < hist) {
          const offset = hist - line - 1;
          const len = core.getScrollbackLineLen(offset);
          for (let col = 0; col < len; col++) {
            const c = core.getScrollbackCell(offset, col);
            if (c.width !== 0) text += c.chars ?? String.fromCodePoint(c.char || 32);
          }
        } else {
          const r = line - hist;
          for (let col = 0; col < core.getCols(); col++) {
            const c = core.getCell(r, col);
            if (c.width !== 0) text += c.chars ?? String.fromCodePoint(c.char || 32);
          }
        }
        return text.trimEnd();
      };
      w.feed = (data: string) => new Promise<void>((resolve) => term.write(data, resolve));
      const initialRows = Math.max(2, Math.floor(mount.clientHeight / w.cellH()));
      mount.style.height = `${initialRows * w.cellH()}px`;
      term.resize(80, initialRows);
      new ResizeObserver(() => {
        const nextRows = Math.max(2, Math.floor(mount.clientHeight / w.cellH()));
        if (nextRows !== term.rows) term.resize(80, nextRows);
      }).observe(mount);
      await w.feed(`${w.lines(0, 300)}\r\n`);
      await w.frames();
    }, renderer);
    return { page, opened };
  };

  /** Checks that every point down the visible viewport displays the exact buffer line expected at that Y coordinate. */
  const aligned = (page: Awaited<ReturnType<typeof rig>>['page']) =>
    page.evaluate(() => {
      const w = window as any;
      const box = w.box();
      const h = w.cellH();
      const wrong: unknown[] = [];
      for (let y = box.top + 1; y < box.bottom - 1; y += 3) {
        const at = (y - w.originTop() + w.scrollTop()) / h;
        if (Math.abs(at - Math.round(at)) * h < 1) continue;
        const line = w.lineAt(y);
        const got = w.textAt(box.left + 40, y);
        if (got !== w.expected(line)) wrong.push({ y: y - box.top, line, got, want: w.expected(line) });
      }
      return wrong.slice(0, 5);
    });

  const scrollBy = (page: Awaited<ReturnType<typeof rig>>['page'], rows: number) =>
    page.evaluate(async (rows) => {
      const w = window as any;
      w.el().scrollTop = Math.max(0, w.el().scrollTop + rows * w.cellH());
      await w.frames();
    }, rows);

  const lineTop = (page: Awaited<ReturnType<typeof rig>>['page'], line: number) =>
    page.evaluate((line) => {
      const w = window as any;
      return w.originTop() + line * w.cellH() - w.scrollTop();
    }, line);

  await t.test('a real wheel moves the viewport by fractional pixels and keeps every visible row aligned', async () => {
    const { page } = await rig();
    const before = await page.evaluate(() => (window as any).scrollTop());
    const box = await page.evaluate(() => (window as any).box().toJSON());
    const h = await page.evaluate(() => (window as any).cellH());
    await page.mouse.move(box.x + 200, box.y + 100);
    await page.mouse.wheel(0, -Math.round(4.4 * h));
    await page.waitForFunction((start) => (window as any).scrollTop() < start, before);
    await page.evaluate(() => (window as any).frames());
    const moved = await page.evaluate(() => (window as any).scrollTop());
    assert.ok(moved < before, `wheel scrolled back: ${before} -> ${moved}`);
    assert.notEqual(moved % h, 0, `wheel stopped at a fractional row: ${moved} / ${h}`);
    assert.deepEqual(await aligned(page), []);
  });

  await t.test('a fling that jumps rows at a time between renders never paints a frame out of line', async () => {
    const { page } = await rig();
    const wrong = await page.evaluate(async () => {
      const w = window as any;
      const bad: unknown[] = [];
      let last = w.scrollTop();
      w.check = () => {
        const box = w.box();
        const h = w.cellH();
        const now = w.scrollTop();
        const painted = [...w.el().querySelectorAll('.term-row')].flatMap((row: Element) => {
          const r = row.getBoundingClientRect();
          const n = Number(/^line (\d+)/.exec(row.textContent ?? '')?.[1]);
          return r.bottom > box.top && r.top < box.bottom && Number.isFinite(n) ? [n * h - (r.top - w.originTop())] : [];
        });
        const at = painted[0];
        const one = painted.every((p: number) => Math.abs(p - at) <= 1);
        if (!painted.length || !one || (Math.abs(at - now) > 1 && Math.abs(at - last) > 1)) bad.push({ now: now / h, last: last / h, painted: painted.map((p: number) => p / h) });
        last = now;
      };
      const probe = document.body.appendChild(document.createElement('div'));
      let checks = 0;
      new ResizeObserver(() => {
        checks++;
        w.check();
      }).observe(probe);
      const jumps = [-4.3, -7.7, -3.1, -9.45, -5.6, 2.35, 6.8, -11.2];
      for (let i = 0; i < 2 * jumps.length + 4; i++) {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => {
            if (i % 2 === 0 && i / 2 < jumps.length) w.el().scrollTop = w.scrollTop() + jumps[i / 2] * w.cellH();
            probe.style.width = `${i + 1}px`;
            resolve();
          }),
        );
      }
      if (checks < 2 * jumps.length) bad.push({ checks });
      await w.frames();
      w.check();
      probe.remove();
      return bad;
    });
    assert.deepEqual(wrong, []);
  });

  await t.test('selection, path link hover and Cmd-click line up with the text at a part-row offset', async () => {
    const { page, opened } = await rig();
    await scrollBy(page, -40.45);
    const h = await page.evaluate(() => (window as any).cellH());
    const frac = await page.evaluate(() => ((window as any).scrollTop() / (window as any).cellH()) % 1);
    assert.ok(frac > 0.1 && frac < 0.9, `fractional row offset: ${frac}`);
    assert.deepEqual(await aligned(page), []);
    const box = await page.evaluate(() => (window as any).box().toJSON());
    // Drag from the start of one line to the middle of the next, at the points where those lines are drawn.
    const first = await page.evaluate((y) => (window as any).lineAt(y), box.y + h * 5.5);
    const y0 = (await lineTop(page, first)) + h / 2;
    await page.mouse.move(box.x + 2, y0);
    await page.mouse.down();
    await page.mouse.move(box.x + 200, y0 + h, { steps: 4 });
    await page.mouse.up();
    const selected = await page.evaluate(() => (window as any).term.native.getSelectionText());
    const want = await page.evaluate((first) => [(window as any).expected(first), (window as any).expected(first + 1)], first);
    assert.ok(selected.startsWith(want[0]), `selection starts on the line under the pointer: ${JSON.stringify(selected)}`);
    assert.ok(want[1].startsWith(selected.split('\n')[1] ?? '\u0000'), `and ends on the next one: ${JSON.stringify(selected)}`);
    await page.evaluate(() => (window as any).term.native.clearSelection());

    // Hover a path two lines further down with Meta held: its range class lands on the hovered row and Cmd-click opens it.
    const target = first + 2;
    const yLink = (await lineTop(page, target)) + h / 2;
    const xLink = await page.evaluate(() => (window as any).box().left + 12 * (window as any).cellW());
    await page.keyboard.down('Meta');
    await page.mouse.move(xLink, yLink - 3);
    await page.mouse.move(xLink, yLink);
    await page.locator('.wterm-link-range').first().waitFor();
    const hovered = await page.evaluate(() => {
      const row = document.querySelector<HTMLElement>('.wterm-link-range')!;
      const r = row.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, title: (window as any).el().getAttribute('title') };
    });
    assert.ok(hovered.top <= yLink && yLink < hovered.bottom, `hover range on the hovered row: ${JSON.stringify(hovered)} at ${yLink}`);
    assert.equal(hovered.title, `Cmd/Ctrl-click to open src/file-${target}.ts`);
    await page.mouse.click(xLink, yLink);
    await page.keyboard.up('Meta');
    await page.waitForFunction(() => true);
    await page.evaluate(() => (window as any).frames());
    assert.deepEqual(opened, [`src/file-${target}.ts`], 'Cmd-click opens the path drawn under the pointer');
  });

  await t.test('a press or selection drag on the part-shown row at the top or bottom edge lands on the line drawn there', async () => {
    const { page, opened } = await rig();
    const h = await page.evaluate(() => (window as any).cellH());
    const box = await page.evaluate(() => (window as any).box().toJSON());
    const colX = (col: number) => page.evaluate((col) => (window as any).box().left + col * (window as any).cellW(), col);

    const edgeStrip = async (rowOffset: number, edge: 'top' | 'bottom') => {
      await page.evaluate(async (rowOffset) => {
        const w = window as any;
        w.term.native.clearSelection();
        w.el().scrollTop = rowOffset * w.cellH();
        await w.frames();
      }, rowOffset);
      return page.evaluate((edge) => {
        const w = window as any;
        const b = w.box();
        const h = w.cellH();
        const rem = w.scrollTop() % h;
        const y = edge === 'bottom' ? b.bottom - Math.max(2, rem / 2) : b.top + Math.max(2, (h - rem) / 2);
        const line = w.lineAt(y);
        return { rem, y, line, drawn: w.textAt(b.left + 40, y), want: w.expected(line) };
      }, edge);
    };

    // Bottom edge strip: Cmd-click opens its own path, never an adjacent row's.
    let s = await edgeStrip(235.45, 'bottom');
    assert.ok(s.rem > 2 && s.rem < h - 2, `part of bottom row shows: ${JSON.stringify(s)}`);
    assert.equal(s.drawn, s.want);
    const x = await colX(12);
    await page.keyboard.down('Meta');
    await page.mouse.move(x, s.y);
    await page.locator('.wterm-link-range').first().waitFor();
    await page.mouse.click(x, s.y);
    await page.keyboard.up('Meta');
    await page.evaluate(() => (window as any).frames());
    assert.deepEqual(opened.splice(0), [`src/file-${s.line}.ts`]);

    // Selection started on the bottom edge strip starts on that row (never the row above it).
    s = await edgeStrip(234.45, 'bottom');
    assert.ok(s.rem > 2 && s.rem < h - 2, `part of bottom row shows: ${JSON.stringify(s)}`);
    assert.equal(s.drawn, s.want);
    await page.mouse.move(box.x + 2, s.y);
    await page.mouse.down();
    await page.mouse.move(box.x + 200, s.y);
    await page.mouse.up();
    let selected = await page.evaluate(() => (window as any).term.native.getSelectionText());
    assert.ok(selected.length > 4 && !selected.includes('\n') && s.want.startsWith(selected), `selected on bottom strip: ${JSON.stringify(selected)} of ${s.want}`);

    // Selection dragged from inside onto the bottom edge strip ends on that row.
    s = await edgeStrip(233.45, 'bottom');
    assert.equal(s.drawn, s.want);
    const from = s.line - 3;
    const y0 = (await lineTop(page, from)) + h / 2;
    await page.mouse.move(box.x + 2, y0);
    await page.mouse.down();
    await page.mouse.move(box.x + 200, s.y);
    await page.mouse.up();
    selected = await page.evaluate(() => (window as any).term.native.getSelectionText());
    const lines = selected.split('\n');
    const want = await page.evaluate((from) => (window as any).expected(from), from);
    assert.equal(lines.length, 4, JSON.stringify(selected));
    assert.ok(lines[0] === want && s.want.startsWith(lines[3]) && lines[3].length > 4, `from line ${from} to strip ${s.line}: ${JSON.stringify(selected)}`);

    // Top edge strip: selection started on the partly-shown top row selects that row.
    s = await edgeStrip(232.55, 'top');
    assert.ok(s.rem > 2 && s.rem < h - 2, `part of top row shows: ${JSON.stringify(s)}`);
    assert.equal(s.drawn, s.want);
    await page.mouse.move(box.x + 2, s.y);
    await page.mouse.down();
    await page.mouse.move(box.x + 200, s.y);
    await page.mouse.up();
    selected = await page.evaluate(() => (window as any).term.native.getSelectionText());
    assert.ok(selected.length > 4 && !selected.includes('\n') && s.want.startsWith(selected), `selected on top strip: ${JSON.stringify(selected)} of ${s.want}`);
  });

  await t.test('a resize keeps rendered rows aligned both at rest and at a fractional scroll offset', async () => {
    const { page } = await rig();
    const resize = async (rows: number) => {
      const prev = await page.evaluate(() => (window as any).term.rows);
      await page.evaluate((rows) => {
        const w = window as any;
        document.getElementById('mount')!.style.height = `${rows * w.cellH()}px`;
      }, rows);
      await page.waitForFunction((prev) => (window as any).term.rows !== prev, prev);
      await page.evaluate(() => (window as any).frames());
    };
    await scrollBy(page, -3.45);
    assert.deepEqual(await aligned(page), []);
    await resize(26);
    assert.deepEqual(await aligned(page), []);
    await scrollBy(page, -2.45);
    await resize(18);
    await scrollBy(page, -0.3);
    assert.deepEqual(await aligned(page), []);
  });

  await t.test('Kitty images move with their rows, into the part-shown row past the edge too', async () => {
    const { page } = await rig();
    const line = await page.evaluate(async () => {
      const w = window as any;
      const core = w.term.core!;
      const at = core.getScrollbackCount() + core.getCursor().row;
      await w.feed(`\x1b_Ga=T,f=100,c=4,r=2;${w.png}\x1b\\\r\n${w.lines(1000, 60)}\r\n`);
      await w.frames();
      return at;
    });
    const redBox = () =>
      page.evaluate(async () => {
        const w = window as any;
        for (let i = 0; i < 60; i++) {
          const canvas = document.querySelector<HTMLCanvasElement>('canvas.term-kitty-layer')!;
          if (canvas && canvas.width > 0 && canvas.height > 0) {
            const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
            let top = Infinity;
            let bottom = -Infinity;
            for (let p = 0; p < data.length; p += 4) {
              if (data[p] > 200 && data[p + 1] < 50 && data[p + 3] > 200) {
                const y = Math.floor(p / 4 / canvas.width);
                top = Math.min(top, y);
                bottom = Math.max(bottom, y);
              }
            }
            if (top !== Infinity) {
              const r = canvas.getBoundingClientRect();
              const scale = r.height / canvas.height;
              return { top: r.top + top * scale, bottom: r.top + (bottom + 1) * scale };
            }
          }
          await w.frames(1);
        }
        return null;
      });
    const h = await page.evaluate(() => (window as any).cellH());
    const rows = await page.evaluate(() => (window as any).term.rows);
    const currentRow = () => page.evaluate(() => (window as any).scrollTop() / (window as any).cellH());
    // Place the image's first row in the middle of the screen at a fractional scroll offset.
    await scrollBy(page, line - 6.4 - (await currentRow()));
    let red = await redBox();
    let top = await lineTop(page, line);
    assert.ok(red && Math.abs(red.top - top) < 1.5 && Math.abs(red.bottom - (top + 2 * h)) < 1.5, `image on its rows: ${JSON.stringify({ red, top, h })}`);
    // Now scroll so its first row is only partly shown at the bottom edge of the viewport.
    await scrollBy(page, line - rows + 0.4 - (await currentRow()));
    red = await redBox();
    top = await lineTop(page, line);
    const box = await page.evaluate(() => (window as any).box().toJSON());
    assert.ok(top < box.y + box.height && top > box.y + box.height - h, `image row sits in bottom partial strip: ${top}`);
    assert.ok(red && Math.abs(red.top - top) < 1.5, `drawn on the partial row: ${JSON.stringify({ red, top })}`);
    // Hovering the visible strip reveals the expand control.
    await page.mouse.move(box.x + 10, (top + box.y + box.height) / 2);
    await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('.term-kitty-expand')?.hidden === false);
  });

  await t.test('GPU text streaming through a shrink and a grow stays on the tail', async () => {
    const { page } = await rig('webgl');
    // Like Droid CLI on SIGWINCH: clear screen and history, then reprint it all in one synchronized update.
    await page.evaluate(() => {
      const w = window as any;
      w.term.onResize(() => setTimeout(() => w.term.write(`\x1b[?2026h\x1b[H\x1b[2J\x1b[3J${w.lines(0, 300)}\r\n\x1b[?2026l`), 30));
    });
    const gap = () => page.evaluate(() => (window as any).el().scrollHeight - (window as any).el().clientHeight - (window as any).el().scrollTop);
    for (const rows of [14, 30, 12, 24]) {
      await page.evaluate(async (rows) => {
        const w = window as any;
        const mount = document.getElementById('mount')!;
        const from = parseFloat(mount.style.height);
        for (let step = 1; step <= 8; step++) {
          mount.style.height = `${from + ((rows * w.cellH() - from) * step) / 8}px`;
          await w.feed(`${w.lines(1000 + w.term.rows * step, 3)}\r\n`);
          await w.frames(1);
        }
      }, rows);
      assert.ok(await page.evaluate(() => !!(window as any).el().querySelector('.term-gpu-active')));
      await page.evaluate(() => new Promise((r) => setTimeout(r, 400)));
      assert.ok((await gap()) < 1, `${rows} rows: ${await gap()}px above the tail`);
    }
  });

  await t.test('output streaming in keeps a scrolled-up reader exactly where they are', async () => {
    const { page } = await rig();
    await scrollBy(page, -6.3);
    const before = await page.evaluate(() => {
      const w = window as any;
      const box = w.box();
      return { top: w.scrollTop(), text: [0.2, 0.5, 0.9].map((f) => w.textAt(box.left + 40, box.top + f * box.height)) };
    });
    await page.evaluate(async () => {
      const w = window as any;
      for (let i = 0; i < 10; i++) {
        await w.feed(`${w.lines(2000 + i * 5, 5)}\r\n`);
        await w.frames(1);
      }
      await w.frames();
    });
    const after = await page.evaluate(() => {
      const w = window as any;
      const box = w.box();
      return { top: w.scrollTop(), text: [0.2, 0.5, 0.9].map((f) => w.textAt(box.left + 40, box.top + f * box.height)) };
    });
    assert.deepEqual(after, before);
    assert.deepEqual(await aligned(page), []);
  });

  await t.test('typing snaps to the bottom row at once, also from part of a row above it', async () => {
    const { page } = await rig();
    for (const rows of [-3.4, -0.3]) {
      await scrollBy(page, rows);
      assert.equal(await page.evaluate(() => (window as any).term.isAtTail()), false);
      await page.evaluate(() => (window as any).term.focus());
      await page.keyboard.type('x');
      await page.evaluate(() => (window as any).frames());
      const state = await page.evaluate(() => {
        const w = window as any;
        const b = w.term.buffer.active;
        return { viewport: b.viewportY, base: b.baseY, atTail: w.term.isAtTail(), inputs: w.messages.filter((m: any) => m.t === 'term.input').length };
      });
      assert.equal(state.viewport, state.base);
      assert.equal(state.atTail, true);
      assert.ok(state.inputs > 0);
    }
  });

  await t.test('Shift+Page Up steps by pages and presses in a row add up', async () => {
    const { page } = await rig();
    await page.evaluate(() => (window as any).term.focus());
    const start = await page.evaluate(() => ({ scrollTop: (window as any).scrollTop(), h: (window as any).cellH(), rows: (window as any).term.rows, base: (window as any).term.buffer.active.baseY }));
    await page.keyboard.press('Shift+PageUp');
    await page.keyboard.press('Shift+PageUp');
    await page.evaluate(() => (window as any).frames());
    const result = await page.evaluate(() => ({ scrollTop: (window as any).scrollTop(), viewport: (window as any).term.buffer.active.viewportY }));
    const expectedTop = start.scrollTop - 2 * (start.rows - 1) * start.h;
    assert.ok(Math.abs(result.scrollTop - expectedTop) < 1.5, `two pages up: ${result.scrollTop} vs ${expectedTop}`);
    assert.equal(result.viewport, start.base - 2 * (start.rows - 1));
    assert.deepEqual(await aligned(page), []);
  });

  await t.test('the alternate screen and programs reading the wheel report to the program instead of scrolling history', async () => {
    const { page } = await rig();
    const box = await page.evaluate(() => (window as any).box().toJSON());
    const h = await page.evaluate(() => (window as any).cellH());
    await page.evaluate(() => (window as any).feed('\x1b[?1049h'));
    await page.evaluate(() => {
      (window as any).messages = [];
    });
    await page.mouse.move(box.x + 200, box.y + 100);
    await page.mouse.wheel(0, -Math.round(2.5 * h));
    await page.waitForFunction(() => (window as any).messages.some((m: any) => m.t === 'term.input' && m.data.includes('\x1b[A')));
    await page.evaluate(async () => {
      const w = window as any;
      await w.feed('\x1b[?1049l\x1b[?1000h\x1b[?1006h');
      w.term.scrollToBottom();
      await w.frames();
      w.messages = [];
    });
    const before = await page.evaluate(() => (window as any).scrollTop());
    await page.mouse.wheel(0, -Math.round(2.5 * h));
    await page.waitForFunction(() => (window as any).messages.some((m: any) => m.t === 'term.input' && m.data.startsWith('\x1b[<64;')));
    assert.equal(await page.evaluate(() => (window as any).scrollTop()), before, 'the program gets the wheel, not the scrollback');
  });
});
