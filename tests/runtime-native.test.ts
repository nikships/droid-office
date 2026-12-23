import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { createSecureContext } from 'node:tls';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureSelfSigned, excludeFromGit, loadConfig, suggestedFolder } from '../src/server/config.js';
import { Engine } from '../src/server/rust-engine.js';

function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'runtime-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('concurrent launches share a private persistent TLS identity for both loopback names', async (t) => {
  const home = temp(t);
  const start = async () => {
    const cfg = loadConfig(['--home', home, '--self-signed']);
    await ensureSelfSigned(cfg);
    assert.ok(cfg.tls);
    createSecureContext(cfg.tls);
    return cfg.tls;
  };
  const [a, b] = await Promise.all([start(), start()]);
  assert.equal(a.cert, b.cert);
  assert.equal((await start()).cert, a.cert);
  const cert = new X509Certificate(a.cert);
  assert.equal(cert.checkHost('localhost'), 'localhost');
  assert.equal(cert.checkIP('127.0.0.1'), '127.0.0.1');
  const dir = join(home, '.droid-office');
  if (process.platform !== 'win32') for (const file of ['config.json', 'tls-cert.pem', 'tls-key.pem']) assert.equal(statSync(join(dir, file)).mode & 0o077, 0);
  const cfg = loadConfig(['--home', home, '--tls-key', join(dir, 'tls-key.pem'), '--tls-cert', join(dir, 'tls-cert.pem')]);
  assert.equal(cfg.tls?.cert, a.cert);
});
test('linked checkout excludes use the common Git directory without clobbering other entries', (t) => {
  const home = temp(t);
  const project = join(home, 'Workspace');
  for (const sub of ['Developer', 'Workspace', 'repo/worktrees/one', 'repo/info']) mkdirSync(join(home, sub), { recursive: true });
  assert.equal(suggestedFolder(home, home), project);
  writeFileSync(join(project, '.git'), 'gitdir: ../repo/worktrees/one\n');
  writeFileSync(join(home, 'repo/worktrees/one/commondir'), '../..\n');
  const file = join(home, 'repo/info/exclude');
  writeFileSync(file, '*.tmp');
  excludeFromGit(project);
  excludeFromGit(project);
  assert.equal(readFileSync(file, 'utf8'), '*.tmp\n.droid-office/\n');
});
test('startup consumes the private host socket only for connected IPC and handles escalating signals', () => {
  const runtime = new Engine('runtime');
  const input = { socket: '/private/office.sock', remoteMcp: ' FALSE ', guestSharing: 'off' };
  const plan = (connected: boolean) => runtime.call<{ options: Record<string, unknown> }>('startup', { ...input, connected }).options;
  assert.equal(plan(false).hostSocket, undefined);
  const cfg = plan(true);
  assert.equal(cfg.hostSocket, input.socket);
  assert.equal(cfg.remoteMcp, false);
  assert.equal(cfg.guestSharing, false);
  assert.equal(cfg.tailnetHttps, true);
  assert.equal(runtime.call<{ keep: boolean }>('signal', 'SIGTERM').keep, true);
  assert.equal(runtime.call('signal', 'SIGHUP'), null);
  assert.deepEqual(runtime.call('signal', 'SIGINT'), { exit: 1 });
  assert.equal(new Engine('runtime').call<{ keep: boolean }>('signal', 'SIGINT').keep, false);
});
test('CLI help and bad flags exit before an office is created', (t) => {
  const home = temp(t);
  const run = (flag: string) => spawnSync(process.execPath, ['--import', 'tsx', 'src/server/cli.ts', flag], { encoding: 'utf8', timeout: 20000, env: { ...process.env, HOME: home, DROID_OFFICE_HOME: home } });
  const help = run('--help');
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /Usage:/);
  const error = run('--not-an-option');
  assert.equal(error.status, 2, error.stderr);
  assert.match(error.stderr, /unknown option --not-an-option/);
  assert.ok(error.stderr.endsWith(help.stdout));
});
