import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import test from 'node:test';
import { createServer } from 'vite';
import { browserStatus, closeBrowser, launchBrowser } from '../src/server/whiteboard-browser.js';
import { KITTY_DIACRITICS, KITTY_PLACEHOLDER_CHAR } from '../src/shared/kitty.js';
import { hostCheckpoint } from './oracle/host-snapshot.js';

const apc = (s: string) => `\x1b_G${s}\x1b\\`;
const red = 0xff0000ff,
  blue = 0x0000ffff;

test('wterm Kitty placements on real Chromium', { skip: !browserStatus().installed }, async (t) => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'office-wterm-graphics-'));
  const server = await createServer({
    root: fileURLToPath(new URL('../src/client', import.meta.url)),
    configFile: false,
    cacheDir,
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
  const addr = server.httpServer!.address();
  assert.ok(addr && typeof addr === 'object');
  const browser = await launchBrowser();
  t.after(closeBrowser);
  const context = await browser.newContext({ deviceScaleFactor: 2 });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(3500);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/fixture', (route) => route.fulfill({ contentType: 'text/html', body: '<style>.host{width:420px;height:144px;position:relative;}</style><div id="w" class="host"></div>' }));
  await page.goto(`http://127.0.0.1:${addr.port}/fixture`);
  await page.addStyleTag({ url: '/style.css?direct' });
  await page.evaluate(async () => {
    const modules = ['/term-engine/wterm.ts', '/term-engine/wterm-graphics.ts'];
    const [{ WTermAdapter }, { attachWtermGraphics }] = await Promise.all(modules.map((m) => import(m)));
    const win = window as any;
    const w = (win.wt = new WTermAdapter({ fontSize: 16, fontFamily: 'monospace', lineHeight: 1.1, scrollback: 100 }));
    win.expandImage = async (img: { imageId: number; blob: Blob }) => {
      const bmp = await createImageBitmap(img.blob);
      win.expanded = [img.imageId, bmp.width, bmp.height];
      bmp.close();
    };
    win.graphics = attachWtermGraphics(w, { onExpandImage: win.expandImage });
    if (win.graphics.expandAtClient(0, 0)) throw new Error('expanded before open');
    const host = document.querySelector<HTMLElement>('#w')!;
    await w.open(host);
    const pitch = parseFloat(getComputedStyle(w.native.element).getPropertyValue('--term-row-height'));
    host.style.height = `${8 * pitch}px`;
    w.resize(40, 8);
    win.sent = [];
    w.onData((s: string) => win.sent.push(s));
    win.pixel = (col: number, row: number, background = false) => {
      const screen = document.querySelector<HTMLElement>('.wterm-kitty-screen')!;
      const c = screen.querySelector<HTMLCanvasElement>(background ? 'canvas:not(.term-kitty-layer)' : 'canvas.term-kitty-layer')!;
      if (!c.width || !c.height) return 0;
      const style = getComputedStyle(w.native.element);
      const cellW = parseFloat(style.getPropertyValue('--term-cell-width'));
      const cellH = parseFloat(style.getPropertyValue('--term-row-height'));
      const data = c.getContext('2d')!.getImageData(Math.floor((col + 0.5) * cellW * devicePixelRatio), Math.floor((row + 0.5) * cellH * devicePixelRatio), 1, 1).data;
      return new DataView(data.buffer).getUint32(0);
    };
  });
  const write = (data: string) =>
    page.evaluate(async (data) => {
      await new Promise<void>((r) => (window as any).wt.write(data, r));
    }, data);
  const expectPixel = (col: number, row: number, color: number, background = false) => page.waitForFunction(([c, r, v, bg]) => (window as any).pixel(c, r, bg) === v, [col, row, color, background]);
  const reset = () =>
    page.evaluate(() => {
      (window as any).wt.reset();
    });
  const packed = deflateSync(Buffer.from([255, 0, 0])).toString('base64');

  await t.test('split compressed RGB, placement cursor, z-order, C=1 and deletion', async () => {
    await write(`label\r\n${apc(`a=t,i=2,f=24,o=z,s=1,v=1,m=1;${packed.slice(0, 4)}`)}`);
    const end = apc(`m=0;${packed.slice(4)}`) + apc('a=p,i=2,p=7,c=4,r=3,z=-1');
    await write(end.slice(0, -1));
    await write(`${end.slice(-1)}X`);
    // Direct placement at (row=1, col=0) of size c=4, r=3 moves cursor by +(r-1) rows, +c cols -> (3, 4), then 'X' -> (3, 5).
    assert.deepEqual(
      await page.evaluate(() => {
        const c = (window as any).wt.core.getCursor();
        return [c.col, c.row];
      }),
      [5, 3],
    );
    await page.waitForFunction(() => {
      const { pixel } = window as any;
      return pixel(1, 1, true) === 0xff0000ff && pixel(1, 1) === 0;
    });
    await write(`\x1b[2;1H${apc('a=T,i=3,f=32,s=1,v=1,c=3,r=2,z=2,C=1;AAD//w==')}T`);
    await expectPixel(1, 1, blue);
    // C=1 suppresses placement cursor movement, so 'T' at col 0 leaves cursor at col 1; core graphics stays at 0 (overlay-owned).
    assert.deepEqual(
      await page.evaluate(() => {
        const { wt } = window as any;
        return [wt.core.getCursor().col, wt.core.getResourceState().graphics?.used ?? 0];
      }),
      [1, 0],
    );
    await write(apc('a=d,d=i,i=3'));
    await page.waitForFunction(() => {
      const { pixel } = window as any;
      return !pixel(1, 1) && pixel(1, 1, true) === 0xff0000ff;
    });
    // Read final composited pixels, not just the backing stores. The white T
    // must be visible over the negative placement and covered by a positive one.
    const clip = await page.evaluate(() => {
      const row = document.querySelectorAll('.wterm .term-row')[1].getBoundingClientRect();
      return { x: Math.ceil(row.x), y: Math.ceil(row.y), width: 18, height: Math.floor(row.height) };
    });
    const ink = async () => {
      const png = await page.screenshot({ clip });
      return page.evaluate(async (b64) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = document.createElement('canvas');
        c.width = bmp.width;
        c.height = bmp.height;
        const g = c.getContext('2d')!;
        g.drawImage(bmp, 0, 0);
        bmp.close();
        const pixels = g.getImageData(0, 0, c.width, c.height).data;
        let red = 0,
          white = 0,
          blue = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] === 255 && !pixels[i + 1] && !pixels[i + 2]) red++;
          if (pixels[i + 1] > 100 && pixels[i + 2] > 100) white++;
          if (!pixels[i] && !pixels[i + 1] && pixels[i + 2] === 255) blue++;
        }
        return { red, white, blue };
      }, png.toString('base64'));
    };
    const back = await ink();
    assert.ok(back.red > 0 && back.white > 0, JSON.stringify(back));
    await write(`\x1b[2;1H${apc('a=T,i=3,f=32,s=1,v=1,c=3,r=2,C=1,z=2;AAD//w==')}`);
    await expectPixel(1, 1, blue);
    const front = await ink();
    assert.ok(front.blue > 0 && front.white === 0, JSON.stringify(front));
  });

  await t.test('61st placement stays invisible, advances the cursor and can be retried after deletion', async () => {
    await reset();
    await write(apc('a=t,i=9,f=24,s=1,v=1;/wAA') + Array.from({ length: 60 }, (_, i) => apc(`a=p,i=9,p=${i + 1},c=1,r=1,C=1`)).join(''));
    await expectPixel(0, 0, red);
    // 61st placement exceeds the 60-handle graphics budget: no pixels painted, yet cursor advances (row 2 + 1 = 3, col 4 + 2 = 6).
    await write(`\x1b[3;5H${apc('a=p,i=9,p=61,c=2,r=2')}`);
    await expectPixel(4, 2, 0);
    assert.deepEqual(
      await page.evaluate(() => {
        const c = (window as any).wt.core.getCursor();
        return [c.row, c.col];
      }),
      [3, 6],
    );
    await write(`${apc('a=d,d=i,i=9,p=1')}\x1b[3;5H${apc('a=p,i=9,p=61,c=2,r=2,C=1')}`);
    await expectPixel(4, 2, red);
  });

  await t.test('replayed direct and virtual placements, clipping, overwritten placeholder, reset', async () => {
    const cell = (c: number) => KITTY_PLACEHOLDER_CHAR + String.fromCodePoint(KITTY_DIACRITICS[0], KITTY_DIACRITICS[c]);
    // Clean synthetic VT replay carrying text, a direct placement at (row=1, col=0) and a clipped virtual placement at cols 38-39.
    const replay = `head\r\n${apc('a=T,f=32,s=1,v=1,c=4,r=2,i=4,C=1;/wAA/w==')}\x1b[4;39H${apc('a=T,i=5,U=1,c=2,r=1,f=24,s=1,v=1;AAD/')}\x1b[38;2;0;0;5m${cell(0)}${cell(1)}\x1b[0m`;
    await reset();
    await write(replay);
    await expectPixel(2, 2, red);
    await expectPixel(38, 3, blue);
    await expectPixel(39, 3, blue);
    await write('\x1b[4;40H ');
    await expectPixel(39, 3, 0);
    await expectPixel(38, 3, blue);
    await write('\x1b[?1049h');
    await expectPixel(0, 1, 0);
    await expectPixel(38, 3, 0);
    await write('\x1b[?1049l');
    await expectPixel(38, 3, blue);
    await expectPixel(1, 1, red);
    await write('\x1bc');
    await expectPixel(38, 3, 0);
    await expectPixel(1, 1, 0);
    await write(`\x1bc${apc('a=T,i=5,U=1,c=1,r=1,f=24,s=1,v=1;AAD/')}\x1b[38;2;0;0;5m${cell(0)}`);
    await expectPixel(0, 0, blue);
    await reset();
  });

  await t.test('the image layer never reaches past the painted grid while parsed rows run ahead', async () => {
    await reset();
    await write(`${'line\r\n'.repeat(20)}${apc('a=T,f=24,s=1,v=1,c=2,r=1,i=6;/wAA')}\r\n`);
    await expectPixel(0, 6, red);
    const extent = () =>
      page.evaluate(() => {
        const root = (window as any).wt.native.element as HTMLElement;
        const grid = root.querySelector<HTMLElement>('.term-grid')!;
        const screen = root.querySelector<HTMLElement>('.wterm-kitty-screen')!;
        return { scroll: root.scrollHeight, grid: grid.offsetTop + grid.offsetHeight, screen: screen.offsetTop + screen.offsetHeight };
      });
    const before = await extent();
    // GPU text frames defer DOM scrollback the same way: the core parses rows the grid has not painted yet.
    await page.evaluate(() => (window as any).wt.setRenderingPaused(true));
    await write('more\r\n'.repeat(3));
    await page.evaluate(() => (window as any).graphics.expandAtClient(0, 0));
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const held = await extent();
    await page.evaluate(() => (window as any).wt.setRenderingPaused(false));
    assert.ok(held.screen <= held.grid, `image layer ends at ${held.screen}px, past the grid at ${held.grid}px`);
    assert.equal(held.scroll, before.scroll);
    await reset();
  });

  await t.test('alternate-screen applications preserve normal history pins unless resized, including ED 3 in alternate', async () => {
    for (const mode of [47, 1047, 1049]) {
      await reset();
      await write(`FIRST\r\nUNIQUE${apc('a=T,i=12,c=2,r=1,C=1,f=24,s=1,v=1;/wAA')}${'\r\nother'.repeat(12)}`);
      await page.waitForFunction(() => (window as any).wt.native.element.scrollTop > 0);
      const scrollUp = () =>
        page.evaluate(() => {
          (window as any).wt.native.element.scrollTop = 0;
        });
      await scrollUp();
      await expectPixel(6, 1, red);
      await write(`\x1b[?${mode}h${'alt\r\n'.repeat(20)}\x1b[2J\x1b[3J`);
      await expectPixel(6, 1, 0);
      await write(`\x1b[?${mode}l`);
      await page.waitForFunction(() => (window as any).wt.native.element.scrollTop > 0);
      await scrollUp();
      await expectPixel(6, 1, red);
      assert.equal(
        await page.evaluate(() => {
          const c = (window as any).wt.core;
          return Array.from({ length: 6 }, (_, i) => String.fromCodePoint(c.getScrollbackCell(c.getScrollbackCount() - 2, i).char)).join('');
        }),
        'UNIQUE',
      );
      // The final grid and history count match: the intermediate resize is the
      // only reason the recorded row is unsafe, even with no intervening paint.
      await write(`\x1b[?${mode}h`);
      await page.evaluate(() => {
        const { wt } = window as any;
        wt.resize(33, 7);
        wt.resize(40, 8);
      });
      await write(`\x1b[?${mode}l`);
      await scrollUp();
      await page.waitForFunction(() => {
        const c = document.querySelector<HTMLCanvasElement>('.wterm .term-kitty-layer')!;
        return !c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.some(Boolean);
      });
    }
  });

  await t.test('an alternate-screen checkpoint restores a parked image and completes a split upload', async () => {
    await reset();
    const normal = `\x1b[2;2H${apc('a=T,i=991,f=32,s=1,v=1,c=2,r=1,C=1;/wAA/w==')}`;
    const upload = `${apc('a=t,i=992,f=32,s=1,v=1,m=1;AAD/')}\x1b_Gm=0;/w`;
    const checkpoint = hostCheckpoint(`${normal}\x1b[?1049h\x1b[H${upload}`, 40, 8);
    await page.evaluate((snap) => (window as any).wt.restoreCheckpoint(snap), checkpoint);
    await expectPixel(1, 1, 0);
    await write(`==\x1b\\\x1b[?1049l\x1b[2;5H${apc('a=p,i=992,c=1,r=1,C=1')}`);
    await expectPixel(1, 1, red);
    await expectPixel(4, 1, blue);
    await reset();
  });

  await t.test('an alternate-screen direct placement advances the cursor for subsequent text', async () => {
    await reset();
    try {
      // Placement at (row=2, col=4) with c=3, r=2 moves cursor to (row=3, col=7); 'X' lands at (3, 7) and advances cursor to (3, 8).
      await write(`\x1b[?1049h\x1b[3;5H${apc('a=T,i=47,c=3,r=2,f=24,s=1,v=1;/wAA')}X`);
      const values = await page.evaluate(() => {
        const { wt } = window as any;
        const c = wt.core.getCursor();
        return [c.row, c.col, wt.core.getCell(3, 7).char];
      });
      assert.deepEqual(values, [3, 8, 88]);
    } finally {
      await write('\x1b[?1049l');
    }
  });

  await t.test('PNG, animation frame, plain / modified click, button, mouse reporting outside image', async () => {
    await reset();
    const png = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = c.height = 1;
      const g = c.getContext('2d')!;
      g.fillStyle = 'red';
      g.fillRect(0, 0, 1, 1);
      return c.toDataURL().split(',')[1];
    });
    await write(`\x1b_Ga=T,i=7,f=100,c=9,r=5,C=1;${png}\x07`);
    await expectPixel(1, 1, red);
    const point = await page.evaluate(() => {
      const root = document.querySelector<HTMLElement>('.wterm')!,
        r = document.querySelector('.wterm-kitty-screen')!.getBoundingClientRect(),
        style = getComputedStyle(root);
      return { x: r.x + parseFloat(style.getPropertyValue('--term-cell-width')) * 2, y: r.y + parseFloat(style.getPropertyValue('--term-row-height')) * 2 };
    });
    const expanded = async () => {
      await page.waitForFunction(() => !!(window as any).expanded);
      assert.deepEqual(
        await page.evaluate(() => {
          const w = window as any,
            v = w.expanded;
          w.expanded = null;
          return v;
        }),
        [7, 1, 1],
      );
    };
    await page.mouse.move(point.x, point.y);
    await page.locator('.office-wterm.term-kitty-clickable').waitFor();
    assert.equal(await page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor, point), 'zoom-in');
    await page.mouse.click(point.x, point.y);
    await expanded();
    await page.mouse.move(point.x, point.y);
    await page.locator('#w .term-kitty-expand').click();
    await expanded();
    await write('\x1b[?1000h\x1b[?1006h');
    await page.keyboard.down('Control');
    await page.mouse.click(point.x, point.y);
    await page.keyboard.up('Control');
    await expanded();
    assert.deepEqual(await page.evaluate(() => (window as any).sent), []);
    await page.mouse.click(point.x + 190, point.y);
    assert.ok(await page.evaluate(() => (window as any).sent.some((s: string) => s.startsWith('\x1b[<'))));
    await write(`\x1b[?1000l\x1b[?1006l${apc('a=f,i=7,f=24,s=1,v=1,z=400;AAD/')}`);
    await expectPixel(1, 1, blue);
    await write(apc('a=d,d=A'));
    await expectPixel(1, 1, 0);
  });

  await t.test('alternate-screen image policy: overlay draws a placeholder but not a new direct placement', async () => {
    await reset();
    const cell = KITTY_PLACEHOLDER_CHAR + String.fromCodePoint(KITTY_DIACRITICS[0], KITTY_DIACRITICS[0]);
    await write(`\x1b[?1049h\x1b[2;3H${apc('a=T,i=40,c=2,r=1,C=1,f=24,s=1,v=1;/wAA')}\x1b[4;7H${apc('a=T,i=41,U=1,c=1,r=1,f=24,s=1,v=1;AAD/')}\x1b[38;2;0;0;41m${cell}\x1b[0m`);
    await expectPixel(6, 3, blue);
    const pixels = await page.evaluate(() => [(window as any).pixel(2, 1), (window as any).pixel(6, 3)]);
    assert.deepEqual(pixels, [0, blue]);
    await write(`\x1b[?1049l\x1b[2;3H${apc('a=p,i=40,c=2,r=1,C=1')}`);
    await expectPixel(2, 1, red);
  });

  await t.test('native tap uses painted coordinates and not desktop mouse policy', async () => {
    await reset();
    const cell = KITTY_PLACEHOLDER_CHAR + String.fromCodePoint(KITTY_DIACRITICS[0], KITTY_DIACRITICS[0]);
    await write(`\x1b[?1049h\x1b[?1000h\x1b[?1006h\x1b[3;14H${apc('a=T,i=41,U=1,c=1,r=1,f=24,s=1,v=1;/wAA')}\x1b[38;2;0;0;41m${cell}\x1b[0m`);
    await expectPixel(13, 2, red);
    const tapped = await page.evaluate(() => {
      const w = window as any,
        host = document.querySelector<HTMLElement>('#w')!;
      const canvas = host.querySelector<HTMLCanvasElement>('.term-kitty-layer')!;
      const before = canvas.toDataURL();
      host.style.transformOrigin = 'top left';
      host.style.transform = 'scale(.625,.75)';
      const rect = canvas.getBoundingClientRect(),
        style = getComputedStyle(w.wt.native.element);
      const col = parseFloat(style.getPropertyValue('--term-cell-width')) * 0.625;
      const row = parseFloat(style.getPropertyValue('--term-row-height')) * 0.75;
      const x = rect.left + 13.5 * col,
        y = rect.top + 2.5 * row;
      w.sent.length = 0;
      return {
        x,
        y,
        miss: w.graphics.expandAtClient(rect.left + 15.5 * col, y),
        hit: w.graphics.expandAtClient(x, y),
        sameCanvas: canvas.toDataURL() === before,
      };
    });
    assert.ok(tapped.hit && !tapped.miss && tapped.sameCanvas);
    await page.waitForFunction(() => (window as any).expanded?.[0] === 41);
    assert.deepEqual(await page.evaluate(() => (window as any).sent), []);
    await page.evaluate(() => {
      (window as any).expanded = null;
    });
    await page.mouse.click(tapped.x, tapped.y);
    assert.ok(await page.evaluate(() => (window as any).sent.some((s: string) => s.startsWith('\x1b[<')) && !(window as any).expanded));
    await write(apc('a=d,d=A'));
    assert.equal(await page.evaluate(({ x, y }) => (window as any).graphics.expandAtClient(x, y), tapped), false);
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('#w')!.style.transform = '';
    });
  });

  await page.evaluate(() => {
    const { wt } = window as any;
    wt.dispose();
    if ((window as any).graphics.expandAtClient(0, 0)) throw new Error('expanded after dispose');
  });
  assert.equal(await page.locator('canvas.term-kitty-layer,.wterm-kitty-screen').count(), 0);
  assert.deepEqual(errors, []);
});
