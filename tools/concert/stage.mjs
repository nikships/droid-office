#!/usr/bin/env node
// Preview a concert's acts without starting an office. --show whitepill (default) or bliss.
//
//   node tools/concert/stage.mjs shots --act verse1 --times 31,34.5,40 [--out DIR] [--size 1280x720] [--soft]
//   node tools/concert/stage.mjs sheet --act verse1 --from 30 --to 61 --count 16      contact sheet
//   node tools/concert/stage.mjs clip  --act verse1 --from 30 --to 40 [--fps 30]      MP4 with the song
//   node tools/concert/stage.mjs bench --act verse1 --from 30 --to 61 [--size 1440x900] [--dpr 2]
//
// Add --lyrics to see the words over the picture.
// Omit --act to build the whole show. Acts set in the live office need a clone.
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { headlessShell } from '../../.agents/skills/office-clone/scripts/office-run-options.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const [command = 'shots', ...rest] = process.argv.slice(2);
const opts = {};
for (let i = 0; i < rest.length; i++) if (rest[i].startsWith('--')) opts[rest[i].slice(2)] = rest[i + 1]?.startsWith('--') || rest[i + 1] === undefined ? true : rest[++i];
const show = String(opts.show ?? 'whitepill');
const [width, height] = (opts.size ?? (command === 'sheet' ? '640x360' : '1280x720')).split('x').map(Number);
const out = path.resolve(opts.out ?? path.join(tmpdir(), 'concert-stage', show, String(opts.act ?? 'show')));
mkdirSync(out, { recursive: true });
const server = await createServer({
  configFile: false,
  root: path.join(root, 'tools/concert'),
  publicDir: path.join(root, 'src/client/public'),
  cacheDir: path.join(tmpdir(), `concert-vite-${process.pid}`),
  define: { __SCENE_HASH__: '"stage"' },
  server: { port: 0, host: '127.0.0.1', fs: { allow: [root] }, hmr: false, watch: null },
  logLevel: 'error',
});
await server.listen();
const browser = await chromium.launch({ executablePath: headlessShell(), args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
let code = 0;
try {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('pageerror', (error) => console.error('page error:', error.message));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.error(`${m.type()}:`, m.text().slice(0, 1200)));
  const query = new URLSearchParams({ show, dpr: String(opts.dpr ?? 1), ...(opts.act ? { act: opts.act } : {}), ...(opts.soft ? { soft: '1' } : {}), ...(opts.lyrics ? { lyrics: '1' } : {}) });
  const began = Date.now();
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?${query}`);
  await page.waitForFunction(() => window.stage?.ready || window.stage?.error, null, { timeout: 180_000 });
  const error = await page.evaluate(() => window.stage.error);
  if (error) throw new Error(error);
  console.log(`ready in ${((Date.now() - began) / 1000).toFixed(1)}s`);
  const grab = async (time, file) => {
    await page.evaluate((t) => window.stage.seek(t), time);
    await page.screenshot({ path: file, type: file.endsWith('.jpg') ? 'jpeg' : 'png', ...(file.endsWith('.jpg') ? { quality: 92 } : {}) });
  };
  const from = Number(opts.from ?? 0);
  const to = Number(opts.to ?? from + 10);
  if (command === 'bench') console.log(JSON.stringify(await page.evaluate(([a, b, n]) => window.stage.bench(a, b, n), [from, to, Number(opts.frames ?? 90)])), JSON.stringify(await page.evaluate(() => window.stage.stats())));
  else if (command === 'clip' || command === 'sheet') {
    const frames = path.join(out, `frames-${process.pid}`);
    mkdirSync(frames, { recursive: true });
    const fps = Number(opts.fps ?? 30);
    const count = command === 'clip' ? Math.round((to - from) * fps) : Number(opts.count ?? 16);
    for (let i = 0; i < count; i++) await grab(command === 'clip' ? from + i / fps : from + ((to - from) * i) / Math.max(1, count - 1), path.join(frames, `${String(i).padStart(5, '0')}.jpg`));
    const file = path.join(out, command === 'clip' ? `clip-${from}-${to}.mp4` : `sheet-${from}-${to}.jpg`);
    const args =
      command === 'clip'
        ? [
            '-framerate',
            String(fps),
            '-i',
            `${frames}/%05d.jpg`,
            '-ss',
            String(from),
            '-t',
            String(to - from),
            '-i',
            path.join(root, `src/client/audio/${show}.mp3`),
            '-map',
            '0:v',
            '-map',
            '1:a',
            '-c:v',
            'libx264',
            '-crf',
            '19',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
          ]
        : ['-i', `${frames}/%05d.jpg`, '-vf', `tile=4x${Math.ceil(count / 4)}:padding=6`, '-frames:v', '1'];
    const made = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args, file], { stdio: 'inherit' });
    rmSync(frames, { recursive: true });
    if (made.status) throw new Error('ffmpeg failed');
    console.log(file);
  } else
    for (const time of String(opts.times ?? from).split(',')) {
      const file = path.join(out, `${time}.png`);
      await grab(Number(time), file);
      console.log(file, JSON.stringify(await page.evaluate(() => window.stage.stats())));
    }
} catch (error) {
  console.error(error);
  code = 1;
} finally {
  await browser.close();
  await server.close();
  rmSync(path.join(tmpdir(), `concert-vite-${process.pid}`), { recursive: true, force: true });
}
process.exit(code);
