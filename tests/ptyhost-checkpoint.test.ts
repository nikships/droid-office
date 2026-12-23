import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { applyOperation } from './helpers/pty-codec.js';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createConnection } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hostExecutable, PtyHost, type Pty, ptySocketPath } from '../src/server/ptys.js';
import { TERMINAL_CHECKPOINT_FORMAT } from '../src/shared/terminal-snapshot.js';
import { VtScanner } from '../src/shared/vt-scanner.js';
function nativeCodec(input = '') {
  return execFileSync(hostExecutable(), ['--checkpoint'], { encoding: 'utf8', input, timeout: 15_000, maxBuffer: 16 * 1024 * 1024, env: {} })
    .trimEnd()
    .split('\n');
}
test('the Rust PTY matches shared Ghostty/Kitty checkpoint bytes and replies without a JavaScript engine', { skip: process.platform === 'win32' }, () => {
  const lines = [
    { t: 'open', cols: 32, rows: 5, prelude: 'prompt 😀\r\n' },
    { t: 'data', data: '\x1b]0;終端 🧭\x07\x1b[6n\x1b_Ga=T,f=24,s=1,v=1,i=12;AQID\x1b\\' },
    { t: 'resize', cols: 42, rows: 7 },
    { t: 'data', data: '\x1b[?1049h\x1b[>3u\x1b[Halternate 界\x1b[38;2;' },
    { t: 'checkpoint' },
    { t: 'data', data: '10;20;30málpha\x1b[?1049l' },
    { t: 'checkpoint' },
    { t: 'close' },
  ].map((op) => JSON.stringify({ ...op, id: 'codec' }));
  const expected = lines.map(applyOperation);
  assert.match(JSON.parse(expected[1]).reply, /\x1b\[\d+;\d+R/);
  assert.equal(JSON.parse(expected[4]).title, '終端 🧭');
  assert.ok(JSON.parse(expected[6]).snapshot.graphics);
  assert.deepEqual(nativeCodec(`${lines.join('\n')}\n`), expected);
});

test('detached checkpoints preserve partial Kitty uploads, graphics anchors and terminal replies in order', { skip: process.platform === 'win32' }, () => {
  const parts = [
    '\x1b[14t\x1b[16t\x1b[18t\x1b[>q\x1b]10;?\x07\x1b]11;?\x07\x1b[?996n',
    '\x1b_Ga=T,f=24,s=1,v=1,i=41,p=1,m=1;AQ\x1b\\',
    '\x1b_Gm=0;ID\x1b',
    '\\after image\r\n\x1b[?1049h',
    '\x1b[?1049l\x1b_Ga=p,i=41,p=2,c=3,r=2,X=4,Y=6,z=-2;\x1b\\',
    '\x1b[H\x1b[0J\x1b[2;5r',
    '\x1b[?69h\x1b[?69l\x1b[r\x1b_Ga=d,d=I,i=41;\x1b\\',
    '\x1b[?2026h\x1b[?2004h\x1b[?2026l\x1b]133;A\x07\x1bc',
  ];
  const lines = [{ t: 'open', cols: 48, rows: 6, prelude: 'saved\r\n\x1b[6n' }, ...parts.flatMap((data) => [{ t: 'data', data }, { t: 'checkpoint' }]), { t: 'close' }].map((op) => JSON.stringify({ ...op, id: 'graphics' }));
  const expected = lines.map(applyOperation);
  assert.match(JSON.parse(expected[1]).reply, /\x1b\[4;216;864t/);
  assert.deepEqual(nativeCodec(`${lines.join('\n')}\n`), expected);
});
function collect(pty: Pty, consume?: (data: string) => void) {
  let output = '';
  let update = () => {};
  pty.onData((data) => void (consume?.(data), (output += data), update()));
  return (marker: string) =>
    new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Live PTY output did not reach ${JSON.stringify(marker)}`)), 5_000);
      void ((update = () => {
        if (!output.includes(marker)) return;
        void (clearTimeout(timer), resolve(output));
      }),
      update());
    });
}
test('an office restart adopts the same PTY with both screens and split control state', { skip: process.platform === 'win32' }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'office-pty-checkpoint-'));
  let host = new PtyHost(dir, () => {});
  void (t.after(async () => void (host.stop(), await rm(dir, { force: true, recursive: true }))), assert.equal(await host.connect(), true));
  const pty = host.spawn({
    file: '/bin/sh',
    cwd: dir,
    args: [
      '-c',
      `stty -echo
       for i in 1 2 3 4 5 6 7 8 9 10; do printf 'old shell %s\\n' "$i"; done
       printf 'normal screen\\n\\033[?1049h\\033[>3u\\033[Halternate screen\\n\\033[38;2;'
       IFS= read -r line
       printf '17;34;51mcontinued\\033[0m'
       IFS= read -r line
       printf '\\033[?1049l\\nnormal again'
       IFS= read -r line`,
    ],
    env: { PATH: '/usr/bin:/bin', TERM: 'xterm-256color' },
    cols: 36,
    rows: 6,
  });
  void (assert.ok(pty.id), await collect(pty)('\x1b[38;2;'));
  const pid = pty.pid;
  void (assert.ok(pid > 0), host.detach(), (host = new PtyHost(dir, () => {})), assert.equal(await host.connect(), true));
  const adopted = await host.attach(pty.id);
  void (assert.ok(adopted), assert.equal(adopted.pty.pid, pid));
  const snapshot = adopted.snapshot;
  void (assert.equal(snapshot.format, TERMINAL_CHECKPOINT_FORMAT, 'a live attach must not replay reconstructed ANSI'), assert.deepEqual([snapshot.cols, snapshot.rows], [36, 6]));
  const { OfficeGhosttyCore } = await import('../src/shared/office-ghostty/index.js');
  const wasm = await readFile(new URL('../src/client/public/terminal/ghostty-vt.wasm', import.meta.url));
  const core = new OfficeGhosttyCore(new WebAssembly.Module(wasm), { scrollbackLines: 3_000 });
  void (core.init(36, 6), t.after(() => core.dispose()), core.restore(Buffer.from(snapshot.data, 'base64')));
  const scan = new VtScanner();
  scan.restore(snapshot.continuation);
  const boundary: string[] = [];
  void (assert.ok(adopted.pty.onResize), adopted.pty.onResize((cols, rows) => void (boundary.push(`${cols}x${rows}`), core.resize(cols, rows))));
  const next = collect(adopted.pty, (chunk) => void (boundary.push(chunk), scan.write(chunk, (text) => core.writeString(text))));
  void (assert.ok(core.usingAltScreen()), assert.equal(core.kittyKeyboardFlags(), 3), assert.equal(core.getCell(0, 0).char, 'a'.charCodeAt(0)), adopted.pty.resize(46, 8), adopted.pty.write('\r'));
  const continued = await next('continued\x1b[0m');
  void (assert.equal(continued, '17;34;51mcontinued\x1b[0m'), assert.equal(boundary[0], '46x8', 'the resize arrives before program output on the new grid'), assert.deepEqual([core.getCols(), core.getRows()], [46, 8]));
  void (assert.equal(core.getCell(1, 0).char, 'c'.charCodeAt(0)), assert.equal(core.getCell(1, 0).fgRgb, 0x112233), adopted.pty.write('\r'), await next('normal again'), assert.equal(core.usingAltScreen(), false));
  assert.ok(core.getScrollbackCount() >= 5);
  const read = (row: number) => Array.from({ length: core.getCols() }, (_, col) => String.fromCodePoint(core.getCell(row, col).char || 32)).join('');
  assert.match(Array.from({ length: core.getRows() }, (_, row) => read(row)).join('\n'), /normal screen[\s\S]+normal again/);
});

test('an unauthenticated peer cannot evict the office, and detached PTYs still answer terminal queries', { skip: process.platform === 'win32', timeout: 20_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'office-pty-owner-'));
  const socket = ptySocketPath(dir);
  let host = new PtyHost(dir, () => assert.fail('lost the authenticated office'));
  let detached = false;
  t.after(async () => {
    if (detached && existsSync(socket)) {
      host = new PtyHost(dir, () => {});
      await host.connect();
    }
    host.stop();
    await rm(dir, { force: true, recursive: true });
  });
  const until = async (check: () => boolean) => {
    const deadline = Date.now() + 6_000;
    while (!check()) {
      assert.ok(Date.now() < deadline, 'the PTY host did not complete its operation');
      await sleep(20);
    }
  };
  assert.ok(await host.connect());
  assert.equal((await stat(join(dir, 'pty-host.json'))).mode & 0o777, 0o600);
  const other = createConnection(socket);
  const closed = once(other, 'close');
  other.end('{"t":"hello","token":"wrong"}\n{"t":"stop"}\n');
  await closed;
  const pty = host.spawn({
    file: '/bin/sh',
    cwd: dir,
    args: [
      '-c',
      `test -t 0 && test -t 1 && test -t 2 || exit 1
      stty raw -echo
      printf 'ready'
      while [ ! -f detached ]; do sleep 0.02; done
      printf '\\033]0;detached\\007\\033[H\\033[6n'
      dd bs=1 count=6 of=reply 2>/dev/null
      stty sane -echo
      touch received
      IFS= read -r line
      stty size
      IFS= read -r line`,
    ],
    env: { PATH: '/usr/bin:/bin' },
    cols: 80,
    rows: 25,
  });
  await collect(pty)('ready');
  assert.ok(pty.id);
  host.detach();
  detached = true;
  await writeFile(join(dir, 'detached'), '');
  await until(() => existsSync(join(dir, 'received')));
  assert.equal(await readFile(join(dir, 'reply'), 'utf8'), '\x1b[1;1R');
  host = new PtyHost(dir, () => {});
  assert.ok(await host.connect());
  detached = false;
  const recovered = await host.attach(pty.id);
  assert.ok(recovered);
  assert.equal(recovered.title, 'detached');
  assert.equal(recovered.pty.pid, pty.pid);
  const output = collect(recovered.pty);
  recovered.pty.resize(95, 29);
  recovered.pty.write('\r');
  await output('29 95');
  host.stop();
  await until(() => !existsSync(socket));
  assert.throws(() => process.kill(pty.pid, 0), { code: 'ESRCH' });
});

test('a simultaneous PTY startup shares one owner and shutdown drains the native channel', { skip: process.platform === 'win32', timeout: 15_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'office-pty-connect-'));
  const host = new PtyHost(dir, () => assert.fail('a concurrent connect must not evict the first owner'));
  t.after(async () => {
    await host.stop();
    await rm(dir, { force: true, recursive: true });
  });
  assert.deepEqual(await Promise.all([host.connect(), host.connect()]), [true, true]);
  assert.equal(host.hosted, true);
  await host.stop();
  assert.equal(host.hosted, false);
  assert.equal(await host.connect(), false);
});
