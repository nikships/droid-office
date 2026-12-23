import test from 'node:test';
import assert from 'node:assert/strict';
import { officeStatus, STATUS_WAITING_MAX } from '../src/server/office-status.ts';
import { linkStep, parseWorkerLink } from '../src/client/worker-link.ts';
test('the office names the workers waiting on you, questions first, and each phone once however many sockets it holds', () => {
  const floors = [
    {
      id: 'f-web',
      name: 'web-app',
      workers: [
        { id: 'a', name: 'Ada', kind: 'agent', status: 'working', acked: false, createdAt: 1 },
        { id: 'b', name: 'Bea', kind: 'agent', status: 'done', acked: false, waitingSince: 10, createdAt: 2, task: { name: '  Ship it ' } },
        { id: 'c', name: 'Cy', kind: 'agent', status: 'done', acked: true, waitingSince: 5, createdAt: 3 },
        { id: 'd', name: 'Di', kind: 'agent', status: 'needs_input', acked: false, waitingSince: 30, createdAt: 4 },
        { id: 'e', name: 'sh', kind: 'shell', status: 'done', acked: false, createdAt: 5 },
      ],
    },
    { id: 'f-api', name: 'api', workers: [{ id: 'f', name: 'Fay', kind: 'cloud', status: 'needs_input', acked: false, createdAt: 20 }] },
  ] as const;
  const connections = [{ device: 'p1', phone: true }, { device: 'p1', phone: true }, { device: 'p2', phone: true }, { device: 'b1', phone: false }, { phone: false }];
  assert.deepEqual(officeStatus(floors, connections), {
    workers: 6,
    working: 1,
    needsInput: 2,
    done: 1,
    phones: 2,
    browsers: 2,
    floors: 2,
    waiting: [
      { id: 'f', name: 'Fay', status: 'needs_input', floor: 'f-api', floorName: 'api', since: 20 },
      { id: 'd', name: 'Di', status: 'needs_input', floor: 'f-web', floorName: 'web-app', since: 30 },
      { id: 'b', name: 'Bea', status: 'done', floor: 'f-web', floorName: 'web-app', task: 'Ship it', since: 10 },
    ],
  });
  assert.deepEqual(officeStatus([], []), { workers: 0, working: 0, needsInput: 0, done: 0, phones: 0, browsers: 0, floors: 0, waiting: [] });
  const crowd = Array.from({ length: STATUS_WAITING_MAX + 5 }, (_, i) => ({ id: `w${i}`, name: `W${i}`, kind: 'agent' as const, status: 'needs_input' as const, acked: false, createdAt: i }));
  const many = officeStatus([{ id: 'f', name: 'f', workers: crowd }], []);
  void (assert.equal(many.needsInput, STATUS_WAITING_MAX + 5), assert.equal(many.waiting.length, STATUS_WAITING_MAX));
});
test('a worker link survives the trip to the page and takes you to its floor first', () => {
  const hash = '#worker=w+ada%261&floor=f%2Fweb';
  void (assert.deepEqual(parseWorkerLink(hash), { worker: 'w ada&1', floor: 'f/web' }), assert.deepEqual(parseWorkerLink('#worker=abc'), { worker: 'abc' }));
  const thread = '#worker=lead-1&floor=home&view=thread';
  void assert.deepEqual(parseWorkerLink(thread), { worker: 'lead-1', floor: 'home', view: 'thread' });
  void (assert.deepEqual(parseWorkerLink('#worker=abc&floor=home&view=thread'), { worker: 'abc', floor: 'home', view: 'thread' }), assert.deepEqual(parseWorkerLink('#worker=abc&view=unexpected'), { worker: 'abc' }));
  for (const bad of ['', '#', '#floor=f', '#worker=', `#worker=${'x'.repeat(201)}`]) assert.equal(parseWorkerLink(bad), undefined, bad);
  const here = { floor: 'f-web', hasWorker: (id: string) => id === 'w-ada', hasFloor: (id: string) => id === 'f-web' || id === 'f-api' };
  void (assert.equal(linkStep({ worker: 'w-ada', floor: 'f-web' }, here), 'open'), assert.equal(linkStep({ worker: 'w-bob', floor: 'f-api' }, here), 'go'));
  void (assert.equal(linkStep({ worker: 'w-bob', floor: 'f-web' }, here), 'gone', 'sent home from this floor'), assert.equal(linkStep({ worker: 'w-bob', floor: 'f-gone' }, here), 'gone', 'its floor left the building'));
  assert.equal(linkStep({ worker: 'w-bob' }, here), 'gone');
});
test('the Orchestrator waits on you from Mission Control, on no floor', () => {
  const hash = '#worker=orchestrator';
  void assert.deepEqual(parseWorkerLink(hash), { worker: 'orchestrator' });
  assert.equal(linkStep(parseWorkerLink(hash)!, { floor: 'f-web', hasWorker: (id) => id === 'orchestrator', hasFloor: () => true }), 'open', 'every floor opens it');
});
