import './helpers/neutral-shell.js';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { ChildProcess } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { UpdateController } from '../src/desktop/update-controller.js';
import { serveHostUpdates } from '../src/desktop/update-ipc.js';
import { Answers } from '../src/server/answers.js';
import { HostUpdates, ptyProtocolIn } from '../src/server/host-updates.js';
import { PTY_PROTOCOL } from '../src/server/ptys.js';
import { remoteMcpListener } from '../src/server/remote-mcp-http.js';
import { RemoteOffice } from '../src/server/remote-office.js';
import { RemoteWorkers } from '../src/server/remote-workers.js';
import { SUBAGENT_DEFAULTS, type WorkerInfo } from '../src/shared/protocol.js';
type Host = { enabled?: boolean; current?: string; latest?: string; protocol?: number | null; checkError?: string };
const worker = (name: string, more: Partial<WorkerInfo> = {}): WorkerInfo => ({
  id: name.toLowerCase(),
  name,
  kind: 'agent',
  deskId: 'desk-1',
  color: '#888',
  status: 'working',
  acked: true,
  createdAt: 0,
  createdBy: 'test',
  cols: 100,
  rows: 30,
  open: false,
  ...more,
});
/** The Mac app's real controller and IPC under a fake electron-updater, reached by a bot over the real MCP listener. */
async function office(t: TestContext, dir: string, host: Host = {}, port = 0) {
  const calls: string[] = [];
  const fetched: string[] = [];
  let finish!: () => void;
  let fail!: (err: Error) => void;
  const controller = new UpdateController({
    enabled: host.enabled ?? true,
    currentVersion: host.current ?? '0.1.1',
    check: async () => {
      calls.push('check');
      if (host.checkError) throw new Error(host.checkError);
      return host.latest;
    },
    download: (version) => (calls.push(`download ${version}`), { promise: new Promise<void>((yes, no) => void ((finish = yes), (fail = no))), cancel() {} }),
    beforeInstall: async () => void calls.push('stop'),
    quitAndInstall: () => void calls.push('quit'),
    render() {},
    close() {},
  });
  const parent = Object.assign(new EventEmitter(), { connected: true, send: (value: unknown, done: () => void) => void (child.emit('message', value), done()) });
  const child = Object.assign(new EventEmitter(), { connected: true, send: (value: unknown, done: (err: null) => void) => void (parent.emit('message', value), done(null)) });
  serveHostUpdates(parent as unknown as ChildProcess, (command) => controller.remote(command));
  const hostUpdates = new HostUpdates(child as unknown as NodeJS.Process, 5000, async (url) => {
    fetched.push(String(url));
    return host.protocol === null ? new Response('', { status: 404 }) : new Response(`import net from 'node:net';\nexport const PTY_PROTOCOL = ${host.protocol ?? PTY_PROTOCOL};\n`);
  });
  const store = new RemoteWorkers(dir);
  const remote = new RemoteOffice(store, () => []);
  const floors = [{ id: 'alpha', name: 'Web', workers: [worker('Byte'), worker('Build', { kind: 'shell', status: 'idle' }), worker('Gone', { status: 'exited' }), worker('Cloudy', { kind: 'cloud' })] }];
  const owner = {
    floors: () => floors,
    mission: () => [
      { worker: worker('Orchestrator', { status: 'idle' }), team: [] },
      { worker: worker('Grok', { remote: true }), team: [] },
    ],
    tail: () => undefined,
    act: async () => ({ notes: [] }),
  };
  const server = remoteMcpListener({ answers: new Answers(), owner, hostUpdates, remote, remoteTransport: { hostname: () => '127.0.0.1', owner: () => undefined }, floor: () => undefined, settings: () => SUBAGENT_DEFAULTS });
  void (server.listen(port, '127.0.0.1'), await once(server, 'listening'));
  const stop = () => new Promise<void>((resolve) => void (hostUpdates.dispose(), server.closeAllConnections(), server.close(() => resolve())));
  t.after(stop);
  return { calls, fetched, store, stop, port: (server.address() as AddressInfo).port, finish: () => finish(), fail: (message: string) => fail(new Error(message)) };
}
function dataDir(t: TestContext) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'office-update-'));
  return t.after(() => rmSync(dir, { recursive: true, force: true })), dir;
}
async function bot(t: TestContext, port: number, token: string) {
  const client = new Client({ name: 'grokbot', version: '1' });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/office/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return async (args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name: 'office_update', arguments: args });
    return { error: result.isError === true, text: (result.content as { text: string }[])[0].text, data: result.structuredContent as Record<string, unknown> };
  };
}
const setup = async (t: TestContext, host: Host) => {
  const dir = dataDir(t);
  const token = new RemoteWorkers(dir).add('Grok').token;
  const o = await office(t, dir, host);
  return { ...o, dir, token, update: await bot(t, o.port, token) };
};
test('a bot installs an update, and the same URL and key reach the new version after the restart', async (t) => {
  const o = await setup(t, { latest: '0.1.2' });
  const offer = await o.update();
  assert.deepEqual([offer.error, offer.data.currentVersion, offer.data.version, offer.data.keepsTerminals], [false, '0.1.1', '0.1.2', true]);
  assert.deepEqual(o.calls, ['check'], 'checking alone downloads nothing');
  assert.deepEqual(o.fetched, ['https://raw.githubusercontent.com/nikships/droid-office/v0.1.2/src/server/ptys.ts']);
  const started = await o.update({ install: true });
  assert.deepEqual([started.error, started.data.phase, started.data.version], [false, 'downloading', '0.1.2']);
  const again = await o.update({ install: true });
  assert.deepEqual([again.error, again.data.phase], [false, 'downloading'], 'a repeated call reports the install under way');
  assert.deepEqual(o.calls, ['check', 'check', 'download 0.1.2'], 'and starts no second one');
  o.finish();
  while (!o.calls.includes('quit')) await new Promise((resolve) => setImmediate(resolve));
  await o.stop();
  const next = await office(t, o.dir, { current: '0.1.2' }, o.port);
  const confirmed = await (await bot(t, next.port, o.token))();
  assert.deepEqual([confirmed.error, confirmed.data.currentVersion, confirmed.data.phase], [false, '0.1.2', 'latest']);
});
test('a release that ends terminals installs only when the bot accepts it, and names who is running', async (t) => {
  const o = await setup(t, { latest: '0.1.2', protocol: PTY_PROTOCOL + 1 });
  const offer = await o.update();
  assert.deepEqual([offer.error, offer.data.keepsTerminals], [false, false]);
  assert.deepEqual(
    (offer.data.workers as { name: string }[]).map((w) => w.name),
    ['Byte', 'Build', 'Orchestrator'],
    'exited, cloud and external workers have no terminal to lose',
  );
  const refused = await o.update({ install: true });
  assert.deepEqual([refused.error, refused.data.code], [true, 'restarts_terminals']);
  assert.match(refused.text, /Nothing was installed.*Byte: working/s);
  assert.ok(!o.calls.some((c) => c.startsWith('download')));
  assert.equal((await o.update({ install: true, restartTerminals: true })).data.phase, 'downloading');
});
test('an unreadable release counts as one that may end terminals', async (t) => {
  const o = await setup(t, { latest: '0.1.2', protocol: null });
  assert.equal((await o.update()).data.keepsTerminals, null);
  assert.equal((await o.update({ install: true })).data.code, 'restarts_terminals');
  assert.ok(!o.calls.some((c) => c.startsWith('download')));
});
test('a failed install stays readable until the bot retries it', async (t) => {
  const o = await setup(t, { latest: '0.1.2' });
  await o.update({ install: true });
  o.fail('Signature mismatch');
  for (let i = 0; i < 2; i++) {
    const read = await o.update();
    assert.deepEqual([read.error, read.data.code], [true, 'update_failed']);
    assert.match(read.text, /Signature mismatch/);
  }
  assert.equal((await o.update({ install: true })).data.phase, 'downloading');
  assert.equal(o.calls.filter((c) => c.startsWith('download')).length, 2);
  assert.ok(!o.calls.includes('quit'));
});
test('nothing newer, a failed check and an office outside the Mac app are told apart', async (t) => {
  const latest = await (await setup(t, {})).update({ install: true });
  assert.deepEqual([latest.error, latest.data.phase, latest.data.currentVersion], [false, 'latest', '0.1.1']);
  const offline = await (await setup(t, { checkError: 'net::ERR_INTERNET_DISCONNECTED' })).update({ install: true });
  assert.deepEqual([offline.error, offline.data.code], [true, 'update_failed']);
  const checkout = await setup(t, { enabled: false });
  assert.equal((await checkout.update({ install: true })).data.code, 'update_unavailable');
  assert.deepEqual(checkout.calls, []);
});
test('the terminal protocol is readable from the source a release tag serves', () => {
  assert.equal(ptyProtocolIn(readFileSync(new URL('../src/server/ptys.ts', import.meta.url), 'utf8')), PTY_PROTOCOL);
  assert.equal(ptyProtocolIn('<html>Not found</html>'), undefined);
});
