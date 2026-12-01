import test from 'node:test';
import assert from 'node:assert/strict';
import { ComputerHires } from '../src/server/server-runtime/computer-hires.js';
import type { WorkerInfo } from '../src/shared/protocol.js';

function remote(id: string, mode: 'ssh' | 'cloud'): WorkerInfo {
  return {
    id,
    name: id,
    kind: 'agent',
    deskId: 'desk',
    color: '#fff',
    status: 'working',
    acked: false,
    createdBy: 'test',
    createdAt: 1,
    cols: 80,
    rows: 24,
    open: false,
    ...(mode === 'ssh' ? { ssh: { computerId: 'computer-1', computerName: 'orb' } } : { cloud: { computerId: 'computer-1', computerName: 'orb', sessionId: 'session-1', status: 'active' } }),
  } as WorkerInfo;
}

test('SSH and Factory-session hires exclude each other before asynchronous preparation', async () => {
  const workers: WorkerInfo[] = [];
  const hires = new ComputerHires(() => workers);
  let finishSsh!: () => void;
  const sshReady = new Promise<void>((resolve) => (finishSsh = resolve));
  const ssh = (async () => {
    assert.equal(hires.claim('computer-1'), undefined);
    try {
      await sshReady;
      workers.push(remote('ssh', 'ssh'));
    } finally {
      hires.release('computer-1');
    }
  })();

  assert.match(hires.claim('computer-1') ?? '', /already has a worker being prepared/);
  finishSsh();
  await ssh;
  assert.match(hires.claim('computer-1') ?? '', /ssh already uses orb/);
  hires.release('computer-1');

  assert.equal(hires.claim('computer-2'), undefined);
  assert.match(hires.claim('computer-2') ?? '', /already has a worker being prepared/);
  hires.release('computer-2');
  workers[0] = remote('session', 'cloud');
  assert.match(hires.conflict('computer-1') ?? '', /session already uses orb/);
});

test('a final conflict check sees either live remote worker mode', () => {
  const workers = [remote('ssh', 'ssh')];
  const hires = new ComputerHires(() => workers);
  assert.match(hires.conflict('computer-1') ?? '', /ssh already uses orb/);
  workers[0] = remote('session', 'cloud');
  assert.match(hires.conflict('computer-1') ?? '', /session already uses orb/);
});
