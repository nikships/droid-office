import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { HostUpdateRequest } from '../src/shared/host-update.js';
import { HostUpdates, hostUpdateCommand } from '../src/server/host-updates.js';
import { isHostUpdateState } from '../src/shared/host-update-state.js';
const idle = { supported: true, currentVersion: '0.1.0', phase: 'idle', title: 'Host desktop app', busy: false, canInstall: false };
test('only fixed, bounded updater commands cross HTTP', () => {
  for (const bad of [null, [], 3, {}, { action: 'status' }, { action: 'shell' }, { action: 'install' }, { action: 'install', version: '' }, { action: 'install', version: 'x'.repeat(101) }]) assert.equal(hostUpdateCommand(bad), undefined);
  assert.deepEqual(hostUpdateCommand({ action: 'check', url: '/not-used' }), { action: 'check' });
  assert.deepEqual(hostUpdateCommand({ action: 'install', version: '0.1.1' }), { action: 'install', version: '0.1.1' });
});
test('private IPC correlates simultaneous clients and cleans up on disconnect', async () => {
  const sent: HostUpdateRequest[] = [];
  const channel = Object.assign(new EventEmitter(), { connected: true, send: (request: HostUpdateRequest, done: (err: null) => void) => void (sent.push(request), done(null)) });
  const client = new HostUpdates(channel as unknown as NodeJS.Process);
  try {
    const both = Promise.all([client.request({ action: 'status' }), client.request({ action: 'check' })]);
    channel.emit('message', { t: 'host.update.result', id: 'stale', state: idle });
    channel.emit('message', { t: 'host.update.result', id: sent[1]!.id, state: { ...idle, phase: 'checking', busy: true } });
    channel.emit('message', { t: 'host.update.result', id: sent[0]!.id, state: idle });
    assert.deepEqual(
      (await both).map((s) => s.phase),
      ['idle', 'checking'],
    );
    const pending = client.request({ action: 'status' });
    channel.emit('disconnect');
    await assert.rejects(pending, /disconnected/);
  } finally {
    client.dispose();
  }
  void (assert.equal(channel.listenerCount('message'), 0), await assert.rejects(client.request({ action: 'status' }), /disconnected/));
});
test('IPC timeout, send failure, missing status and unavailable hosts fail without replay', async () => {
  const absent = new HostUpdates(Object.assign(new EventEmitter(), { connected: false }) as unknown as NodeJS.Process);
  void (assert.equal((await absent.request({ action: 'status' })).supported, false), await assert.rejects(absent.request({ action: 'check' }), /packaged Mac app/), absent.dispose());
  const sent: HostUpdateRequest[] = [];
  const channel = Object.assign(new EventEmitter(), { connected: true, send: (value: HostUpdateRequest, callback: (err: Error | null) => void) => void (sent.push(value), callback(null)) });
  const client = new HostUpdates(channel as unknown as NodeJS.Process, 20);
  void (await assert.rejects(client.request({ action: 'check' }), /did not answer/), assert.equal(sent.length, 1));
  const missing = client.request({ action: 'status' });
  void (channel.emit('message', { t: 'host.update.result', id: sent.at(-1)!.id }), await assert.rejects(missing, /no status/));
  const malformed = client.request({ action: 'status' });
  void (channel.emit('message', { t: 'host.update.result', id: sent.at(-1)!.id, state: { canInstall: true } }), await assert.rejects(malformed, /no status/));
  void ((channel.send = (_value, callback) => callback(new Error('Pipe closed'))),
  await assert.rejects(client.request({ action: 'check' }), /Pipe closed/),
  (channel.send = () => {
    throw new Error('No channel');
  }));
  void (await assert.rejects(client.request({ action: 'check' }), /No channel/), client.dispose());
});
test('update state validation rejects malformed or unsafe install controls', () => {
  const state = idle;
  void (assert.ok(isHostUpdateState(state)), assert.ok(isHostUpdateState({ ...state, progress: 0.5 })));
  for (const bad of [
    null,
    [],
    {},
    { ...state, title: null },
    { ...state, busy: 'no' },
    { ...state, detail: 2 },
    { ...state, progress: NaN },
    { ...state, progress: -1 },
    { ...state, progress: 2 },
    { ...state, canInstall: true },
    { ...state, canInstall: true, supported: false, version: '0.1.1' },
    { ...state, canInstall: true, busy: true, version: '0.1.1' },
  ])
    assert.equal(isHostUpdateState(bad), false);
  assert.ok(isHostUpdateState({ ...state, canInstall: true, version: '0.1.1' }));
});

test('an install acknowledgement consumes its request exactly once and releases one slot', async () => {
  const sent: HostUpdateRequest[] = [];
  const channel = Object.assign(new EventEmitter(), {
    connected: true,
    send: (value: HostUpdateRequest, callback: (err: null) => void) => {
      sent.push(value);
      callback(null);
    },
  });
  const client = new HostUpdates(channel as unknown as NodeJS.Process);
  try {
    const requests = Array.from({ length: 32 }, () => client.request({ action: 'install', version: '0.1.1' }));
    await assert.rejects(client.request({ action: 'status' }), /Too many/);
    assert.equal(sent.length, 32);
    const reply = (id: string) => channel.emit('message', { t: 'host.update.result', id, state: idle });
    reply(sent[0]!.id);
    reply(sent[0]!.id);
    const latest = client.request({ action: 'status' });
    await assert.rejects(client.request({ action: 'status' }), /Too many/);
    const ids = sent.map(({ id }) => id);
    assert.equal(new Set(ids).size, 33);
    for (const id of ids.reverse()) reply(id);
    const results = await Promise.all([...requests, latest]);
    assert.ok(results.every((s) => s.currentVersion === idle.currentVersion));
    assert.equal(sent.length, 33);
  } finally {
    client.dispose();
  }
});
