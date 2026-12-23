import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startAgentEvents } from '../src/server/server-runtime/agent-events.js';

test('app-owned hook listener validates worker deliveries and keeps the tool stream private', { skip: process.platform === 'win32' }, async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'hooks-'));
  const hostSocket = path.join(dataDir, 'engine.sock');
  const notifications: string[] = [];
  const start = () =>
    startAgentEvents({
      dataDir,
      hostSocket,
      workersOf: (id) =>
        id === 'worker'
          ? {
              hookReply: (worker, token, event, payload, version) => (token !== 'accepted' ? undefined : event === 'Stop' ? '' : JSON.stringify({ worker, event, payload, version })),
            }
          : undefined,
      notifyWorker: (id) => notifications.push(id),
    });
  const first = await start();
  const close = async ({ hookServer, stopHooks }: typeof first) => {
    const done = once(hookServer, 'close');
    stopHooks();
    await done;
  };
  await close(first);
  const active = await start();
  t.after(async () => {
    await close(active);
    rmSync(dataDir, { recursive: true, force: true });
  });
  const portFile = path.join(dataDir, 'hook-port');
  assert.equal(statSync(portFile).mode & 0o777, 0o600);
  assert.equal(Number(readFileSync(portFile, 'utf8')), active.hookPort);
  assert.equal(active.hookPort, first.hookPort);
  assert.equal(active.hookServer.address(), path.join(dataDir, 'tools.sock'));
  const origin = 'http://127.0.0.1:' + active.hookPort;
  const request = (token: string, body: string, event = 'PostToolUse', worker = 'worker') =>
    fetch(origin + '/hooks/droid?worker=' + worker + '&event=' + event + '&v=3', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body });
  assert.equal((await fetch(origin + '/office/mcp')).status, 503);
  assert.equal((await fetch(origin + '/office/preview/instance')).status, 503);
  assert.equal((await fetch(origin + '/hooks/droid')).status, 404);
  assert.equal((await request('invalid', '{}')).status, 401);
  assert.equal((await request('accepted', '{}', 'Stop', 'other')).status, 401);
  assert.equal((await request('accepted', '{')).status, 400);
  assert.equal((await request('accepted', ' '.repeat(1024 * 1024) + '{}')).status, 400);
  const reply = await request('accepted', '{"message":"☀"}');
  assert.equal(reply.status, 200);
  assert.deepEqual(await reply.json(), { worker: 'worker', event: 'PostToolUse', payload: { message: '☀' }, version: 3 });
  const empty = await request('accepted', '', 'Stop');
  assert.equal(empty.status, 200);
  assert.equal(await empty.text(), '');
  assert.deepEqual(notifications, ['worker', 'worker']);
});
