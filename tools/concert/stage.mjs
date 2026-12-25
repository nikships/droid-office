#!/usr/bin/env node
// Walk through a concert without starting an office. --show whitepill (default), bliss, or yard: one of everything a place can use, on plain ground.
//
//   node tools/concert/stage.mjs shots --act verse1 --times 31,34.5,40 [--out DIR] [--size 1280x720]
//   node tools/concert/stage.mjs sheet --act verse1 --from 30 --to 61 --count 16   contact sheet of one walk through it
//   node tools/concert/stage.mjs round --act verse1 --times 31,45                  every way the owner can look: ahead, right, behind, left, up, down
//   node tools/concert/stage.mjs clip  --act verse1 --from 30 --to 40 [--fps 30]   MP4 with the song
//   node tools/concert/stage.mjs trace --act verse1 --from 30 --to 61 --count 20   where the owner is, without drawing
//   node tools/concert/stage.mjs bench --act verse1 --from 30 --to 61 --size 1440x900 --dpr 2
//   node tools/concert/stage.mjs check --act verse1 --from 30 --to 61 [--roamers 40]  thirteen kinds of owner at once, or more: nobody falls out, jumps or breaks it
//   node tools/concert/stage.mjs links --show bliss --from 0 --to 175              every shader linked in the middle of it, where a frame is dropped
//   node tools/concert/stage.mjs play  --act verse1 --t 30                         a URL to walk through it yourself
//
// The owner is a bot: --bot follow (default), stand, away, roam, "roam 7", spin, jump, or keys and seconds such as "W@0-2.5,Space@1,Click@2,dance@3".
// --beside 60,20,30 takes the picture from 60 m to the right of the owner, 20 m up and 30 m on, for a look at how something is done.
// --yaw and --pitch turn a shot away from where the bot looks, in degrees. --lead is how many seconds it lives through
// before a shot (4). --lyrics shows the words, --soft is reduced motion.
// --grip fly, fall, hang, hold, steer or push puts the owner's hands in that grip, whatever the place asks for.
// --scale 60 through 100 fixes the plate size for comparison. Defaults to 100, also for bench.
// --scale auto uses the live controller at 120 fps; bench writes a trace to scale.json.
// Name two neighbouring acts (--act help,windows) to see the seam between them. Omit --act to build the whole show.
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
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
const [width, height] = (opts.size ?? (['sheet', 'round'].includes(command) ? '640x400' : '1280x800')).split('x').map(Number);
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
const query = new URLSearchParams({ show, dpr: String(opts.dpr ?? 1), bot: String(opts.bot ?? 'follow') });
for (const key of ['act', 't', 'grip', 'scale', 'beside']) if (opts[key]) query.set(key, String(opts[key]));
for (const key of ['soft', 'lyrics']) if (opts[key]) query.set(key, '1');
const address = `http://127.0.0.1:${server.httpServer.address().port}/?${query}`;
if (command === 'play') {
  console.log(`${address}&play=1&dpr=2`);
  await new Promise((resolve) => process.once('SIGINT', resolve));
  await server.close();
  process.exit(0);
}

const browser = await chromium.launch({ executablePath: headlessShell(), args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
let code = 0;
try {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('pageerror', (error) => console.error('page error:', error.message));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.error(`${m.type()}:`, m.text().slice(0, 1200)));
  const began = Date.now();
  await page.goto(address);
  await page.waitForFunction(() => window.stage?.ready || window.stage?.error, null, { timeout: 240_000 });
  const error = await page.evaluate(() => window.stage.error);
  if (error) throw new Error(error);
  console.log(`ready in ${((Date.now() - began) / 1000).toFixed(1)}s`);
  const lead = Number(opts.lead ?? 4);
  const turn = [Number(opts.yaw ?? 0), Number(opts.pitch ?? 0)];
  const seek = (time) => page.evaluate(([t, l]) => window.stage.seek(t, l), [time, lead]);
  const grab = async (file, [yaw, pitch] = turn) => {
    await page.evaluate(([y, p]) => window.stage.draw(y, p), [yaw, pitch]);
    await page.screenshot({ path: file, type: file.endsWith('.jpg') ? 'jpeg' : 'png', ...(file.endsWith('.jpg') ? { quality: 92 } : {}) });
  };
  const ffmpeg = (args, file) => {
    if (spawnSync('ffmpeg', ['-v', 'error', '-y', ...args, file], { stdio: 'inherit' }).status) throw new Error('ffmpeg failed');
    console.log(file);
  };
  const from = Number(opts.from ?? 0);
  const to = Number(opts.to ?? (command === 'check' ? await page.evaluate(() => window.stage.duration) : from + 10));
  const times = String(opts.times ?? from)
    .split(',')
    .map(Number);
  const frames = path.join(out, `frames-${process.pid}`);
  const frame = (i) => path.join(frames, `${String(i).padStart(5, '0')}.jpg`);
  if (['sheet', 'round', 'clip'].includes(command)) mkdirSync(frames, { recursive: true });
  if (command === 'bench') {
    const { samples, ...stats } = await page.evaluate(([a, b, n]) => window.stage.bench(a, b, n), [from, to, Number(opts.frames ?? 90)]);
    if (samples) writeFileSync(path.join(out, 'scale.json'), JSON.stringify({ columns: ['time', 'frameMs', 'percent', 'gpuMs'], samples }));
    console.log(JSON.stringify(stats), JSON.stringify(await page.evaluate(() => window.stage.stats())));
  } else if (command === 'check') {
    const found = await page.evaluate(([a, b, n]) => window.stage.check(a, b, n), [from, to, Number(opts.roamers ?? 6)]);
    for (const { bot, time, what } of found) console.log(`${time}s  ${bot}  ${what}`);
    console.log(found.length ? `${found.length} problems` : 'nobody fell out, jumped or broke it');
    code = found.length ? 1 : 0;
  } else if (command === 'links') {
    const found = await page.evaluate(([a, b]) => window.stage.links(a, b), [from, to]);
    for (const { time, place, what } of found) console.log(`${time}s  ${place}  ${what}`);
    console.log(`${found.length} shaders linked live`);
    code = found.length ? 1 : 0;
  } else if (command === 'trace') {
    const count = Number(opts.count ?? 20);
    await seek(from);
    for (let i = 0; i <= count; i++) {
      const time = from + ((to - from) * i) / count;
      console.log(time.toFixed(2), JSON.stringify(await page.evaluate((t) => (window.stage.play(t), window.stage.where()), time)));
    }
  } else if (command === 'round') {
    let i = 0;
    for (const time of times) {
      await seek(time);
      for (const way of [
        [0, 0],
        [-90, 0],
        [180, 0],
        [90, 0],
        [0, 55],
        [0, -50],
      ])
        await grab(frame(i++), way);
    }
    ffmpeg(['-i', `${frames}/%05d.jpg`, '-vf', `tile=6x${times.length}:padding=6`, '-frames:v', '1'], path.join(out, `round-${times.join('-')}.jpg`));
  } else if (command === 'clip' || command === 'sheet') {
    const clip = command === 'clip';
    const fps = Number(opts.fps ?? 30);
    const count = clip ? Math.round((to - from) * fps) : Number(opts.count ?? 16);
    await seek(from);
    for (let i = 0; i < count; i++) {
      await page.evaluate((t) => window.stage.play(t), clip ? from + i / fps : from + ((to - from) * i) / Math.max(1, count - 1));
      await grab(frame(i));
    }
    if (clip)
      ffmpeg(
        [
          '-framerate',
          String(fps),
          '-i',
          `${frames}/%05d.jpg`,
          '-ss',
          String(from),
          '-t',
          String(to - from),
          '-i',
          path.join(root, `src/client/audio/${show === 'yard' ? 'bliss' : show}.mp3`),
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
        ],
        path.join(out, `clip-${from}-${to}.mp4`),
      );
    else ffmpeg(['-i', `${frames}/%05d.jpg`, '-vf', `tile=4x${Math.ceil(count / 4)}:padding=6`, '-frames:v', '1'], path.join(out, `sheet-${from}-${to}.jpg`));
  } else
    for (const time of times) {
      const file = path.join(out, `${time}.png`);
      await seek(time);
      await grab(file);
      console.log(file, JSON.stringify(await page.evaluate(() => ({ ...window.stage.where(), ...window.stage.stats() }))));
    }
  rmSync(frames, { recursive: true, force: true });
} catch (error) {
  console.error(error);
  code = 1;
} finally {
  await browser.close();
  await server.close();
  rmSync(path.join(tmpdir(), `concert-vite-${process.pid}`), { recursive: true, force: true });
}
process.exit(code);
