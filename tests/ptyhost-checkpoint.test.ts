import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { applyOperation } from '../src/server/pty-codec.js';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createConnection } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PtyHost, type Pty, ptySocketPath } from '../src/server/ptys.js';
import { TERMINAL_CHECKPOINT_FORMAT } from '../src/shared/terminal-snapshot.js';
import { VtScanner } from '../src/shared/vt-scanner.js';
const bundle = fileURLToPath(new URL('../dist/server/server/pty-checkpoint.bundle.js', import.meta.url));
function nativeCodec(input = '') {
  const release = fileURLToPath(new URL('../src/desktop/target/release/office-pty', import.meta.url));
  const executable = existsSync(release) ? release : fileURLToPath(new URL('../src/desktop/target/debug/office-pty', import.meta.url));
  return execFileSync(executable, ['--checkpoint', bundle], { encoding: 'utf8', input, timeout: 15_000, env: {} }).trimEnd().split('\n');
}
test('the standalone codec matches shared Ghostty/Kitty checkpoint bytes and replies without Node or DOM globals', async () => {
  const source = `${await readFile(bundle, 'utf8')}\n;OfficeCheckpoint`;
  assert.equal(runInNewContext(source, { WebAssembly: undefined }).ready(), false);
  const codec = runInNewContext(source, {});
  assert.equal(codec.ready(), true);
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
  assert.deepEqual(
    lines.map((line) => codec.applyOperation(line)),
    expected,
  );
  if (process.platform === 'darwin') {
    const output = nativeCodec(`${lines.join('\n')}\n`);
    if (output[0] === 'no-wasm') assert.deepEqual(output, ['no-wasm']);
    else assert.deepEqual(output, ['ready', ...expected]);
  }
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
  if (process.platform === 'darwin') {
    const [capability] = nativeCodec();
    assert.ok(capability === 'ready' || capability === 'no-wasm');
    assert.match(await readFile(join(dir, 'pty-host.log'), 'utf8'), capability === 'ready' ? /JavaScriptCore checkpoint engine ready/ : /JavaScriptCore WebAssembly unavailable, using Node/);
  }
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
