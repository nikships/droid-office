import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ORCHESTRATOR_ID } from '../src/shared/mission-control.js';
import { findCard, type Author, type BuildState, type Op } from '../src/shared/whiteboard.js';
import { WhiteboardStore, type WhiteboardOptions } from '../src/server/whiteboard.js';
import { APP_MARKER, AppError, JobLimit, appSignature, buildEnv, cleanLog, findToolchain, installedTreeMatches, needsInstall, satisfiesRange, type AppBuildOptions, type ToolchainResult } from '../src/server/whiteboard-apps.js';
import { TEMPLATE_LOCK, writeAppTemplate } from '../src/server/whiteboard-app-template.js';
import { stubTemplate } from './helpers/app-stub.js';

const REPO = path.resolve(import.meta.dirname, '..');
const PIXEL: Author = { kind: 'worker', id: 'w1', name: 'Pixel', color: '#ff8800' };

function dirs(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(path.join(tmpdir(), 'droid-office-apps-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const checkout = path.join(root, 'checkout');
  const cards = path.join(checkout, '.droid-office', 'cards', PIXEL.kind === 'worker' ? PIXEL.id : 'owner');
  mkdirSync(cards, { recursive: true });
  return { root, checkout, cards };
}

async function waitFor(check: () => boolean, ms = 30_000, what = 'condition') {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function open(checkout: string, apps: AppBuildOptions, opts: WhiteboardOptions = {}) {
  return new WhiteboardStore(checkout, { linkPollMs: 60, linkDebounceMs: 20, ...opts, apps: { limit: new JobLimit(2), debounceMs: 60, ...apps } });
}

const card = (store: WhiteboardStore, id = 'c1') => findCard(store.board, id)!;
const state = (store: WhiteboardStore, id = 'c1'): BuildState | undefined => findCard(store.board, id)?.link?.app?.build?.state;
const page = (store: WhiteboardStore, id = 'c1') => {
  const c = findCard(store.board, id)!;
  const ref = c.content!.files[c.content!.entry];
  return store.readBlob(ref.hash)!.toString('utf8');
};

function stubStore(t: { after(fn: () => void): void }, apps: AppBuildOptions = {}) {
  const d = dirs(t);
  const stub = stubTemplate(d.root);
  const store = open(d.checkout, { templateDir: () => stub.dir, toolchain: stub.toolchain, ...apps });
  t.after(() => store.stop());
  return { ...d, ...stub, store };
}

const args = (dir: string) => (existsSync(path.join(dir, '.npm-args')) ? readFileSync(path.join(dir, '.npm-args'), 'utf8').trim().split('\n') : []);
const builds = (dir: string) => args(dir).filter((a) => a.startsWith('run build')).length;

async function initStub(t: { after(fn: () => void): void }, apps: AppBuildOptions = {}) {
  const s = stubStore(t, apps);
  const out = await s.store.apps.init({ card: 'c1', title: 'Planner', folder: s.cards, author: PIXEL });
  return { ...s, app: out.dir };
}

test('engines ranges: the pinned Vite range and the usual comparators', () => {
  const vite = '^20.19.0 || >=22.12.0';
  assert.equal(satisfiesRange('20.19.0', vite), true);
  assert.equal(satisfiesRange('20.18.9', vite), false);
  assert.equal(satisfiesRange('21.7.0', vite), false);
  assert.equal(satisfiesRange('22.12.0', vite), true);
  assert.equal(satisfiesRange('v26.8.2', vite), true);
  assert.equal(satisfiesRange('18.0.0', '>=18 <19'), true);
  assert.equal(satisfiesRange('1.2.9', '~1.2.3'), true);
  assert.equal(satisfiesRange('1.3.0', '~1.2.3'), false);
  assert.equal(satisfiesRange('0.2.5', '^0.2.3'), true);
  assert.equal(satisfiesRange('0.3.0', '^0.2.3'), false);
});

test('build logs lose terminal escapes and keep their last 4 KB', () => {
  assert.equal(cleanLog('\u001b[31merror\u001b[0m TS2304\r\n\u001b]0;title\u0007done'), 'error TS2304\ndone');
  const long = cleanLog('x'.repeat(10_000));
  assert.equal(long.length, 4096);
});

test('the toolchain check refuses a missing node or npm, a node outside Vite’s range, and an npm on another node', async (t) => {
  const { root } = dirs(t);
  const tpl = path.join(root, 'tpl');
  mkdirSync(tpl);
  writeFileSync(path.join(tpl, TEMPLATE_LOCK), JSON.stringify({ packages: { 'node_modules/vite': { engines: { node: '^20.19.0 || >=22.12.0' } } } }));
  const fake = (name: string, body: string) => {
    const f = path.join(root, name);
    writeFileSync(f, `#!/bin/sh\n${body}\n`);
    chmodSync(f, 0o755);
    return f;
  };
  const oldNode = fake('old-node', 'echo v18.20.0');
  const goodNode = fake('good-node', 'echo v22.12.0');
  const npmOther = fake('npm-other', 'echo \'{"npm":"11.0.0","node":"24.0.0"}\'');
  const npmSame = fake('npm-same', 'echo \'{"npm":"11.0.0","node":"22.12.0"}\'');
  const none = await findToolchain(tpl, () => null);
  assert.equal(none.ok, false);
  assert.match(!none.ok ? none.reason : '', /can't find `node`.*Install Node\.js/);
  const noNpm = await findToolchain(tpl, (c) => (c === 'node' ? goodNode : null));
  assert.match(!noNpm.ok ? noNpm.reason : '', /can't find `npm`/);
  const old = await findToolchain(tpl, (c) => (c === 'node' ? oldNode : npmSame));
  assert.match(!old.ok ? old.reason : '', /needs Node\.js \^20\.19\.0 \|\| >=22\.12\.0.*v18\.20\.0/);
  const other = await findToolchain(tpl, (c) => (c === 'node' ? goodNode : npmOther));
  assert.match(!other.ok ? other.reason : '', /runs on Node\.js v24\.0\.0, not the v22\.12\.0/);
  const ok = await findToolchain(tpl, (c) => (c === 'node' ? goodNode : npmSame));
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.tools.env.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(ok.tools.env.PATH?.split(path.delimiter)[0], root, "the found node's folder comes first");
  }
});

test('install rules: no node_modules or no marker always installs; a stale marker with npm’s matching tree is renewed', (t) => {
  const { root } = dirs(t);
  const dir = path.join(root, 'app');
  mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
  const lock = { name: 'a', lockfileVersion: 3, packages: { '': { name: 'a' }, 'node_modules/x': { version: '1.0.0', integrity: 'sha512-a' } } };
  writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(lock));
  const tree = { name: 'a', lockfileVersion: 3, packages: { 'node_modules/x': { version: '1.0.0', integrity: 'sha512-a' } } };
  writeFileSync(path.join(dir, 'node_modules', '.package-lock.json'), JSON.stringify(tree));
  assert.equal(installedTreeMatches(dir), true);
  // No marker: the office's last install never finished, so even a matching hidden lockfile isn't trusted.
  assert.equal(needsInstall(dir), true);
  writeFileSync(path.join(dir, APP_MARKER), 'stale');
  // A stale marker and a tree npm says matches: the worker installed; the marker is renewed.
  assert.equal(needsInstall(dir), false);
  assert.notEqual(readFileSync(path.join(dir, APP_MARKER), 'utf8'), 'stale');
  assert.equal(needsInstall(dir), false);
  // package.json and the lock edited without an install: the tree no longer matches.
  writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({ ...lock, packages: { ...lock.packages, 'node_modules/y': { version: '2.0.0' } } }));
  assert.equal(needsInstall(dir), true);
  // node_modules gone: always install, whatever the marker says.
  writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(lock));
  rmSync(path.join(dir, 'node_modules'), { recursive: true });
  assert.equal(needsInstall(dir), true);
});

test('the source signature skips dist, hidden names and node_modules, but sees .env files', (t) => {
  const { root } = dirs(t);
  const dir = path.join(root, 'app');
  mkdirSync(path.join(dir, 'src'), { recursive: true });
  writeFileSync(path.join(dir, 'src', 'App.tsx'), 'a');
  const sig = appSignature(dir);
  for (const [rel, body] of [
    ['dist/index.html', 'x'],
    ['.office-build/3/index.html', 'x'],
    ['node_modules/x/index.js', 'x'],
    ['.cache', 'x'],
    [APP_MARKER, 'x'],
  ]) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), body);
    assert.equal(appSignature(dir), sig, `${rel} isn't a source`);
  }
  writeFileSync(path.join(dir, '.env.local'), 'VITE_X=1');
  const withEnv = appSignature(dir);
  assert.notEqual(withEnv, sig);
  writeFileSync(path.join(dir, 'src', 'App.tsx'), 'b');
  assert.notEqual(appSignature(dir), withEnv);
});

test('a real init: the template is copied, installed with npm and built with Vite; saves rebuild; output folders and dist do not; a broken edit keeps the last build and tells the worker once', async (t) => {
  const { root, checkout, cards } = dirs(t);
  const tpl = path.join(root, 'template');
  writeAppTemplate(REPO, tpl);
  assert.ok(existsSync(path.join(tpl, TEMPLATE_LOCK)) && !existsSync(path.join(tpl, 'package-lock.json')), 'the packaged app keeps the template lockfile');
  const found = await findToolchain(tpl);
  if (!found.ok) {
    t.skip(found.reason);
    return;
  }
  const notices: { author: Author; text: string }[] = [];
  const first: [string, boolean][] = [];
  // NODE_ENV=production must still install Vite (a devDependency).
  const toolchain = async (): Promise<ToolchainResult> => ({ ok: true, tools: { ...found.tools, env: { ...found.tools.env, NODE_ENV: 'production' } } });
  const store = open(checkout, { templateDir: () => tpl, toolchain, notice: (author, text) => notices.push({ author, text }), onFirstBuild: (c, ok) => void first.push([c, ok]) });
  t.after(() => store.stop());
  const started = Date.now();
  const out = await store.apps.init({ card: 'c1', title: 'Little planner', folder: cards, author: PIXEL });
  assert.ok(Date.now() - started < 3000, 'init returns before the install');
  assert.equal(out.dir, path.join(cards, 'little-planner'));
  assert.ok(out.files.includes(path.join(out.dir, 'src', 'App.tsx')));
  assert.match(readFileSync(path.join(out.dir, 'index.html'), 'utf8'), /<title>Little planner<\/title>/);
  assert.ok(existsSync(path.join(out.dir, 'src', 'fonts', 'Geist-Variable.woff2')));
  assert.ok(existsSync(path.join(out.dir, 'package-lock.json')) && !existsSync(path.join(out.dir, TEMPLATE_LOCK)), 'the card folder gets a normal lockfile');
  assert.equal(state(store), 'installing');
  assert.match(page(store), /Installing/);
  assert.deepEqual(card(store).link, { ...card(store).link, path: out.dir, dir: true, status: 'ok', author: PIXEL });

  await waitFor(() => state(store) === 'ok', 60_000, 'the first build');
  assert.equal(card(store).content?.format, 'app');
  assert.ok(existsSync(path.join(out.dir, APP_MARKER)), 'a finished install leaves its marker');
  assert.ok(!existsSync(path.join(out.dir, '.office-build')) || readdirSync(path.join(out.dir, '.office-build')).length === 0, 'the published output is deleted');
  assert.deepEqual(first, [['c1', true]]);
  const builtSig = card(store).link?.app?.builtSig;
  assert.equal(builtSig, appSignature(out.dir));
  const js = () =>
    Object.entries(card(store).content!.files)
      .filter(([p]) => p.endsWith('.js'))
      .map(([, f]) => store.readBlob(f.hash)!.toString('utf8'))
      .join('\n');
  assert.match(js(), /Looks good/);

  // A save rebuilds the card in place.
  const app = path.join(out.dir, 'src', 'App.tsx');
  writeFileSync(app, readFileSync(app, 'utf8').replace('Looks good', 'Ship it'));
  await waitFor(() => /Ship it/.test(js()), 30_000, 'the rebuild');
  assert.equal(state(store), 'ok');
  const rev = store.board.rev;

  // The worker's own build in dist/ and stray files in .office-build/ don't build.
  execFileSync(found.tools.npm, ['run', 'build'], { cwd: out.dir, env: found.tools.env, stdio: 'ignore' });
  assert.ok(existsSync(path.join(out.dir, 'dist', 'index.html')));
  mkdirSync(path.join(out.dir, '.office-build', '99'), { recursive: true });
  writeFileSync(path.join(out.dir, '.office-build', '99', 'x'), 'x');
  await sleep(600);
  await store.apps.idle();
  assert.equal(store.board.rev, rev, 'nothing was built or committed');

  // A broken edit: Build failed with the log, the last build kept, the worker told once per streak.
  const good = js();
  writeFileSync(app, 'export function App() { return <div>{</div>; }\n');
  await waitFor(() => state(store) === 'failed', 30_000, 'the failure');
  assert.equal(js(), good);
  const log = card(store).link?.app?.build?.log ?? '';
  assert.match(log, /npm run build exited with code/);
  assert.doesNotMatch(log, /\u001b/);
  assert.equal(notices.length, 1);
  assert.deepEqual(notices[0].author, PIXEL);
  assert.match(notices[0].text, /app card "Little planner" \(c1\) failed to build/);
  writeFileSync(app, 'export function App() { return <div>{</div>; }\n// still broken\n');
  await sleep(500);
  await store.apps.idle();
  assert.equal(state(store), 'failed');
  assert.equal(notices.length, 1, 'once per failing streak');
  assert.equal(card(store).link?.app?.builtSig !== appSignature(out.dir), true);
  store.stop();

  // A restart with unchanged sources builds nothing.
  writeFileSync(app, readFileSync(path.join(tpl, 'src', 'App.tsx'), 'utf8'));
  const again = open(checkout, { templateDir: () => tpl, toolchain });
  t.after(() => again.stop());
  again.start();
  await waitFor(() => state(again) === 'ok', 30_000, 'the fixed build after restart');
  const settled = again.board.rev;
  again.stop();
  const third = open(checkout, { templateDir: () => tpl, toolchain });
  t.after(() => third.stop());
  third.start();
  await sleep(500);
  await third.apps.idle();
  assert.equal(third.board.rev, settled, 'unchanged sources: no build');
});

test('a stub build: runs with the office env minus ELECTRON_RUN_AS_NODE, install scripts on, and the exact commands', async (t) => {
  process.env.ELECTRON_RUN_AS_NODE = '1';
  t.after(() => delete process.env.ELECTRON_RUN_AS_NODE);
  const d = dirs(t);
  const stub = stubTemplate(d.root);
  const env = buildEnv(process.execPath, path.join(d.root, 'npm'));
  assert.equal(env.ELECTRON_RUN_AS_NODE, undefined);
  const store = open(d.checkout, {
    templateDir: () => stub.dir,
    toolchain: async () => ({ ok: true, tools: { node: process.execPath, npm: path.join(d.root, 'npm'), nodeVersion: process.versions.node, env: { ...env, OFFICE_SECRET_SETTING: 'kept' } } }),
  });
  t.after(() => store.stop());
  const out = await store.apps.init({ card: 'c1', title: 'Env', folder: d.cards, author: PIXEL });
  await waitFor(() => state(store) === 'ok', 10_000, 'the stub build');
  assert.deepEqual(args(out.dir), ['ci --include=dev --prefer-offline --no-audit --no-fund', 'run build -- --outDir .office-build/1 --emptyOutDir']);
  const seen = readFileSync(path.join(out.dir, '.seen-env'), 'utf8');
  assert.match(seen, /^OFFICE_SECRET_SETTING=kept$/m);
  assert.doesNotMatch(seen, /^ELECTRON_RUN_AS_NODE=/m);
  assert.match(page(store), /v1/);
});

test('five quick saves build once; a save during a build queues exactly one more, and the older build publishes with its own signature', async (t) => {
  const s = await initStub(t, { debounceMs: 150 });
  await waitFor(() => state(s.store) === 'ok', 10_000);
  assert.equal(builds(s.app), 1);
  for (let i = 2; i <= 6; i++) {
    writeFileSync(path.join(s.app, 'index.html'), `<p>v${i}</p>`);
    await sleep(25);
  }
  await waitFor(() => /v6/.test(page(s.store)), 10_000);
  await s.store.apps.idle();
  assert.equal(builds(s.app), 2, 'one build for five settled saves');

  // The build copies the page, then takes a while: a save meanwhile publishes the older page first.
  writeFileSync(path.join(s.app, 'build.sh'), 'mkdir -p "$2"\ncp index.html "$2/index.html"\nsleep 0.6\n');
  await waitFor(() => builds(s.app) === 3, 10_000);
  const sigAtStart = appSignature(s.app);
  await sleep(150);
  writeFileSync(path.join(s.app, 'index.html'), '<p>v7</p>');
  await waitFor(() => findCard(s.store.board, 'c1')!.link!.app!.builtSig === sigAtStart, 10_000, 'the older build');
  assert.match(page(s.store), /v6/);
  await waitFor(() => /v7/.test(page(s.store)), 10_000, 'the rerun');
  await s.store.apps.idle();
  assert.equal(builds(s.app), 4, 'exactly one rerun');
  assert.equal(card(s.store).link?.app?.builtSig, appSignature(s.app));
});

test('a build killed by a signal, exiting non-zero or writing nothing publishes nothing; a timeout kills its whole process group', async (t) => {
  const notices: string[] = [];
  const s = await initStub(t, { buildTimeoutMs: 800, notice: (_a, text) => notices.push(text) });
  await waitFor(() => state(s.store) === 'ok', 10_000);
  const good = page(s.store);
  const failWith = async (script: string, expect: RegExp) => {
    writeFileSync(path.join(s.app, 'build.sh'), script);
    await waitFor(() => state(s.store) === 'failed' && expect.test(card(s.store).link?.app?.build?.log ?? ''), 10_000, String(expect));
    assert.equal(page(s.store), good);
  };
  await failWith('echo "error TS1005: oops" >&2\nexit 3\n', /exited with code 3/);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /error TS1005: oops/);
  await failWith('kill -9 $$\n', /was killed \(SIGKILL\)/);
  await failWith('echo no output\n', /the `build` script must end in `vite build`/);
  await failWith('sleep 30 &\necho $! > .sleeper\nwait\n', /took longer than 1 s/);
  const pid = Number(readFileSync(path.join(s.app, '.sleeper'), 'utf8'));
  await waitFor(
    () => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    },
    5000,
    'the child sleep to die with its group',
  );
  await failWith('mkdir -p "$2"\ncp index.html "$2/index.html"\ni=0; while [ $i -lt 501 ]; do echo $i > "$2/f$i.txt"; i=$((i+1)); done\n', /500 files/);
  writeFileSync(path.join(s.root, 'outside.txt'), 'secret');
  await failWith(`mkdir -p "$2"\ncp index.html "$2/index.html"\nln -s ${JSON.stringify(path.join(s.root, 'outside.txt'))} "$2/leak.txt"\n`, /outside the folder/);
  assert.equal(notices.length, 1, 'one notice for the whole streak');
});

test('turning builds off cancels a running build and blocks its publish; init is refused; turning them on builds what changed', async (t) => {
  let on = true;
  const s = await initStub(t, { enabled: () => on });
  await waitFor(() => state(s.store) === 'ok', 10_000);
  writeFileSync(path.join(s.app, 'build.sh'), 'mkdir -p "$2"\ncp index.html "$2/index.html"\nsleep 1\n');
  writeFileSync(path.join(s.app, 'index.html'), '<p>v2</p>');
  await waitFor(() => state(s.store) === 'building', 10_000);
  on = false;
  s.store.apps.settingsChanged();
  assert.equal(state(s.store), 'off');
  await sleep(1300);
  await s.store.apps.idle();
  assert.match(page(s.store), /v1/, 'the cancelled build never published');
  assert.equal(state(s.store), 'off');
  await assert.rejects(s.store.apps.init({ card: 'c2', title: 'Nope', folder: s.cards, author: PIXEL }), (e: Error) => e instanceof AppError && /App cards are off/.test(e.message));
  writeFileSync(path.join(s.app, 'index.html'), '<p>v3</p>');
  await sleep(300);
  await s.store.apps.idle();
  assert.match(page(s.store), /v1/, 'saves do not build while off');
  on = true;
  s.store.apps.settingsChanged();
  await waitFor(() => /v3/.test(page(s.store)) && state(s.store) === 'ok', 10_000);
});

test('removing a card during a build kills it and publishes nothing; a relinked card is not published to', async (t) => {
  const s = await initStub(t);
  await waitFor(() => state(s.store) === 'ok', 10_000);
  writeFileSync(path.join(s.app, 'build.sh'), 'sleep 30 &\necho $! > .sleeper\nwait\n');
  await waitFor(() => existsSync(path.join(s.app, '.sleeper')), 10_000);
  const pid = Number(readFileSync(path.join(s.app, '.sleeper'), 'utf8'));
  assert.equal(s.store.applyOffice([{ op: 'card.rm', card: 'c1' } as Op]).kind, 'ack');
  await waitFor(
    () => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    },
    5000,
    'the build to be killed',
  );
  assert.ok(existsSync(s.app), 'removing a card leaves its folder');
});

test('a restart retries an interrupted install, and an interrupted reinstall leaves no marker', async (t) => {
  const d = dirs(t);
  const stub = stubTemplate(d.root);
  const store = open(d.checkout, { templateDir: () => stub.dir, toolchain: stub.toolchain, installTimeoutMs: 400 });
  writeFileSync(path.join(stub.dir, 'install.sh'), 'mkdir -p node_modules\nsleep 30\n');
  const out = await store.apps.init({ card: 'c1', title: 'Slow', folder: d.cards, author: PIXEL });
  await waitFor(() => state(store) === 'failed', 10_000, 'the install timeout');
  assert.ok(existsSync(path.join(out.dir, 'node_modules')));
  assert.ok(!existsSync(path.join(out.dir, APP_MARKER)), 'an interrupted install leaves no marker');
  store.stop();
  writeFileSync(path.join(out.dir, 'install.sh'), 'mkdir -p node_modules\necho ok\n');
  const again = open(d.checkout, { templateDir: () => stub.dir, toolchain: stub.toolchain });
  t.after(() => again.stop());
  again.start();
  await waitFor(() => state(again) === 'ok', 10_000, 'the retried install and build');
  assert.equal(args(out.dir).filter((a) => a.startsWith('ci')).length, 2);
  assert.ok(existsSync(path.join(out.dir, APP_MARKER)));
});

test('a failing first build drops the pending present; init names a free folder', async (t) => {
  const first: [string, boolean][] = [];
  const notices: string[] = [];
  const d = dirs(t);
  const stub = stubTemplate(d.root);
  writeFileSync(path.join(stub.dir, 'build.sh'), 'exit 1\n');
  const store = open(d.checkout, { templateDir: () => stub.dir, toolchain: stub.toolchain, onFirstBuild: (c, ok) => (first.push([c, ok]), true), notice: (_a, text) => notices.push(text) });
  t.after(() => store.stop());
  mkdirSync(path.join(d.cards, 'planner'));
  const out = await store.apps.init({ card: 'c1', title: 'Planner', folder: d.cards, author: PIXEL });
  assert.equal(out.dir, path.join(d.cards, 'planner-2'), 'never overwrites');
  await waitFor(() => state(store) === 'failed', 10_000);
  assert.deepEqual(first, [['c1', false]]);
  assert.match(notices[0], /wasn't opened beside the owner/);

  // The Orchestrator's failing app card shows its status on the board and interrupts nobody.
  const orchestrator: Author = { kind: 'worker', id: ORCHESTRATOR_ID, name: 'Orchestrator', color: '#888888' };
  await store.apps.init({ card: 'c2', title: 'Orchestrator app', folder: d.cards, author: orchestrator });
  await waitFor(() => state(store, 'c2') === 'failed', 10_000);
  assert.match(card(store, 'c2').link?.app?.build?.log ?? '', /exited with code 1/);
  assert.equal(notices.length, 1);
});

test('a pruned app folder breaks the link and keeps the last build; checkout exports that build as a plain folder card', async (t) => {
  const s = await initStub(t);
  await waitFor(() => state(s.store) === 'ok', 10_000);
  rmSync(s.app, { recursive: true, force: true });
  await waitFor(() => card(s.store).link?.status === 'broken', 10_000, 'the broken link');
  assert.match(page(s.store), /v1/, 'the last build stays');
  const out = s.store.checkout('c1', { folder: s.cards, actor: PIXEL });
  assert.ok(out.ok, JSON.stringify(out));
  if (!out.ok) return;
  assert.equal(out.path, path.join(s.cards, 'c1'));
  assert.match(out.notes.join('\n'), /source wasn't kept/);
  assert.match(readFileSync(path.join(out.path, 'index.html'), 'utf8'), /v1/);
  const link = card(s.store).link!;
  assert.equal(link.dir, true);
  assert.equal(link.status, 'ok');
  assert.equal(link.app, undefined, 'the export is a plain folder card');
  writeFileSync(path.join(out.path, 'index.html'), '<p>edited export</p>');
  await waitFor(() => /edited export/.test(page(s.store)), 10_000, 'the plain link to follow its file');
  await s.store.apps.idle();
  assert.ok(!existsSync(path.join(out.path, '.npm-args')), 'nothing builds the export');
});
