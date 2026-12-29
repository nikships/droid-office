import './helpers/neutral-shell.js';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { createServer, request } from 'node:http';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { RemoteWorkers } from '../src/server/remote-workers.js';
import { RemoteOffice, type RemoteFloor } from '../src/server/remote-office.js';
import { remoteMcpListener } from '../src/server/remote-mcp-http.js';
import { createOfficeMcp, type OfficeMcpFloor } from '../src/server/office-mcp/index.js';
import { OWNER_ACTIONS, findWorker, roster, type OwnerAction, type OwnerFloor, type OwnerOffice, type OwnerReply } from '../src/server/office-mcp/owner.js';
import { floorNamed } from '../src/server/office-mcp/floor-ref.js';
import { OWNER_TOOLS } from '../src/server/office-mcp/owner-tools.js';
import { z } from 'zod';
import { Answers } from '../src/server/answers.js';
import { WhiteboardStore } from '../src/server/whiteboard.js';
import { loadConfig } from '../src/server/config.js';
import { startServer } from '../src/server/server.js';
import { SUBAGENT_DEFAULTS, type ServerMsg, type WorkerInfo } from '../src/shared/protocol.js';
import { DESKS } from '../src/shared/layout.js';
import { readMenu } from '../src/shared/asks.js';
const proxyFetch: typeof fetch = async (input, init) => {
  const req = new Request(input, init);
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.from(await req.arrayBuffer());
  return new Promise((resolve, reject) => {
    const outgoing = request(req.url, { method: req.method, headers: Object.fromEntries(req.headers), signal: req.signal }, (incoming) => {
      const headers = new Headers();
      for (const [key, value] of Object.entries(incoming.headers)) if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
      const status = incoming.statusCode ?? 500;
      resolve(new Response([204, 205, 304].includes(status) ? null : (Readable.toWeb(incoming) as ReadableStream<Uint8Array>), { status, headers }));
    });
    void (outgoing.on('error', reject), outgoing.end(body));
  });
};
const worker = (id: string, name: string, extra: Partial<WorkerInfo> = {}): WorkerInfo => ({
  id,
  name,
  kind: 'agent',
  deskId: 'desk-1',
  color: '#888',
  status: 'idle',
  acked: true,
  createdAt: 1,
  createdBy: 'Owner',
  cols: 100,
  rows: 30,
  open: false,
  ...extra,
});
const building = (): OwnerFloor[] => [
  { id: 'f-app', name: 'app', workers: [worker('grok', 'Grok', { remote: true, deskId: 'desk-1' }), worker('b-1', 'Byte', { lead: 'grok', deskId: 'desk-2', createdAt: 2 })] },
  {
    id: 'f-api',
    name: 'api',
    workers: [
      worker('pixel', 'Pixel', { deskId: 'desk-3', task: { name: 'Fix login', summary: 'The session expires' }, activeModel: 'opus', activeEffort: 'high', worktree: { path: 'w', branch: 'office/pixel', base: 'abc' } }),
      worker('b-2', 'Byte', { deskId: 'desk-4' }),
    ],
  },
  { id: 'f-docs', name: 'docs', workers: [worker('sh', 'Sandy 🐚', { kind: 'shell', deskId: 'desk-5' })] },
];
test('the building roster spans floors in elevator order, with desks, tasks, models and whose subagent each is', () => {
  const all = roster(building(), 'grok');
  assert.deepEqual(
    all.map((w) => [w.name, w.floorNumber, w.floor]),
    [
      ['Grok', 1, 'f-app'],
      ['Byte', 1, 'f-app'],
      ['Pixel', 2, 'f-api'],
      ['Byte', 2, 'f-api'],
      ['Sandy 🐚', 3, 'f-docs'],
    ],
  );
  const [grok, byte, pixel] = all;
  void (assert.equal(grok.you, true), assert.equal(grok.remote, true), assert.deepEqual([byte.yours, byte.lead], [true, { id: 'grok', name: 'Grok' }]), assert.equal(pixel.yours, false));
  void (assert.equal(pixel.task, 'Fix login: The session expires'), assert.deepEqual([pixel.model, pixel.effort, pixel.worktree], ['opus', 'high', { branch: 'office/pixel' }]));
  void (assert.equal(pixel.desk, DESKS.find((d) => d.id === 'desk-3')?.label ?? 'desk-3'),
  assert.deepEqual(
    roster(building(), 'grok', 'f-api').map((w) => w.id),
    ['pixel', 'b-2'],
  ));
});
test('floors resolve by id, elevator number or name; workers by id or name, refusing ambiguity and unknown names', () => {
  const floors = building();
  for (const ref of ['f-api', '2', 'API']) assert.equal(floorNamed(floors, ref), floors[1]);
  assert.match(floorNamed(floors, '4') as string, /No open floor 4\. Floors: 1 app \(f-app\), 2 api \(f-api\), 3 docs \(f-docs\)/);
  const pixel = findWorker(floors, 'pixel');
  void (assert.ok(typeof pixel !== 'string'), assert.deepEqual([pixel.worker.id, pixel.number], ['pixel', 2]), assert.match(findWorker(floors, 'Byte') as string, /several floors \(1 app: b-1, 2 api: b-2\)/));
  void (assert.equal((findWorker(floors, 'Byte', '2') as { worker: WorkerInfo }).worker.id, 'b-2'), assert.equal((findWorker(floors, 'B-1') as { worker: WorkerInfo }).worker.id, 'b-1', 'an id works case-insensitively'));
  assert.equal((findWorker(floors, 'sandy') as { worker: WorkerInfo }).worker.id, 'sh', 'a shell answers to its name without the shell mark');
  void (assert.match(findWorker(floors, 'Nobody') as string, /No worker called Nobody in the building/), assert.match(findWorker(floors, 'Pixel', 'app') as string, /No worker called Pixel on that floor/));
  const repeated = floors.map((f) => ({ ...f, name: 'same' }));
  void (assert.match(floorNamed(repeated, 'same') as string, /Several floors are called same/), assert.equal(floorNamed(repeated, '2'), repeated[1]));
  const numericName = floors.map((f, i) => ({ ...f, name: i === 2 ? '1' : f.name }));
  void (assert.match(floorNamed(numericName, '1') as string, /both an elevator number/), assert.equal(floorNamed(numericName, 'f-docs'), numericName[2]));
});
async function remoteRig(t: TestContext) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'owner-mcp-'));
  const cleanups: (() => void | Promise<void>)[] = [];
  t.after(async () => {
    try {
      for (const fn of cleanups.reverse()) await fn();
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  });
  const store = new RemoteWorkers(dir);
  const people = new Map<string, WorkerInfo>();
  const whiteboard = new WhiteboardStore(dir);
  cleanups.push(() => whiteboard.stop());
  const led: Record<string, unknown>[] = [];
  const team = {
    handle: async (_lead: WorkerInfo, body: Record<string, unknown>) => {
      if (body.action === 'whoami') return { status: 200, body: { canHire: true, subagents: 0, max: 4, wakeLead: true } };
      const w = people.get(String(body.worker))!;
      led.push(body);
      return { status: 200, body: body.action === 'dismiss' ? { id: w.id, name: w.name } : { worker: { id: w.id, name: w.name }, delivery: 'sent' } };
    },
    cannotHire: () => undefined,
    hasNews: () => false,
    inbox: () => [],
    questions: () => [],
    onWorkerGone() {},
  };
  const visits = { handle: () => ({ status: 403, body: { error: 'off' } }), cannotVisit: () => 'Visits are off', onWorkerGone() {} };
  const floor = {
    id: 'f-app',
    dir,
    def: { name: 'app' },
    workers: {
      list: () => [...people.values()],
      get: (id: string) => people.get(id),
      authenticate: () => undefined,
      remoteSeat: () => DESKS.find((d) => ![...people.values()].some((w) => w.deskId === d.id))!.id,
      attachRemote: (w: WorkerInfo) => void people.set(w.id, w),
      detachRemote: (id: string) => void people.delete(id),
      releaseRemoteLead() {},
      remoteStatus() {},
    },
    team,
    visits,
    whiteboard,
  } as unknown as RemoteFloor;
  const office = new RemoteOffice(store, () => [floor]);
  cleanups.push(() => office.stop());
  const grok = office.add('Grok');
  people.set('b-1', worker('b-1', 'Byte', { lead: grok.worker.id, deskId: 'desk-2', createdAt: Number.MAX_SAFE_INTEGER }));
  const calls: { msg: Record<string, unknown>; floor?: string; by: string }[] = [];
  const floors = () => [{ id: 'f-app', name: 'app', workers: [...people.values()] }, ...building().slice(1)];
  const answers: Record<string, (msg: Record<string, unknown>) => OwnerReply> = {};
  const owner: OwnerOffice = {
    floors,
    mission: () => [{ worker: grok.worker, team: [] }],
    tail: (id, lines, floorId) => (id === 'office-shell' ? (floorId === 'f-api' ? 'npm test\nok' : undefined) : id === 'pixel' ? `last ${lines} lines of Pixel` : undefined),
    act: async (by, msg, opts) => (calls.push({ msg, floor: opts?.floor, by: by.name }), answers[msg.t]?.(msg) ?? { notes: [] }),
  };
  const hostname = 'office.example.ts.net';
  const server = remoteMcpListener({ remote: office, owner, remoteTransport: { hostname: () => hostname, owner: () => undefined }, settings: () => ({ ...SUBAGENT_DEFAULTS }), answers: new Answers(), floor: () => undefined });
  void (server.listen(0, '127.0.0.1'), await once(server, 'listening'), cleanups.push(async () => void (server.closeAllConnections(), await new Promise<void>((resolve) => server.close(() => resolve())))));
  const client = new Client({ name: 'owner-test', version: '1' });
  cleanups.push(() => client.close());
  const url = new URL('/office/mcp', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  await client.connect(new StreamableHTTPClientTransport(url, { fetch: proxyFetch, requestInit: { headers: { host: `${hostname}:8443`, Authorization: `Bearer ${grok.token}`, 'x-droid-office-worker-id': grok.worker.id } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { error: r.isError === true, text: (r.content as { text?: string }[]).map((c) => c.text ?? '').join('\n'), data: r.structuredContent };
  };
  return { client, call, calls, led, answers, owner, grok: grok.worker, people, dir };
}
test('an external worker sees the whole building and every worker’s terminal through the Office MCP', async (t) => {
  const r = await remoteRig(t);
  const names = (await r.client.listTools()).tools.map((x) => x.name);
  for (const name of ['office_roster', 'worker_log', 'team_message', 'team_dismiss', 'question_answer', ...OWNER_TOOLS.map((tool) => tool.name)]) assert.ok(names.includes(name), name);
  void (assert.ok(!names.includes('office_owner'), 'no untyped owner gateway'), assert.match(r.client.getInstructions()!, /owner-level access/));
  const who = await r.call('office_whoami');
  void (assert.match(who.text, /Owner access: yes/), assert.doesNotMatch(who.text, /office_owner/), assert.equal(who.data?.ownerAccess, true));
  const all = await r.call('office_roster');
  void (assert.equal(all.error, false, all.text), assert.match(all.text, /^Floor 1: app \(f-app\), 1 worker\n {2}Byte \(b-1\) \[your subagent\], idle/));
  assert.match(all.text, /Floor 2: api \(f-api\), 2 workers\n {2}Pixel \(pixel\), idle\n {4}Task: Fix login: The session expires/);
  void (assert.match(all.text, /Floor 3: docs \(f-docs\), 1 worker\n {2}Sandy 🐚 \(sh\) \[shell\], idle/), assert.match(all.text, /\n\nMission Control\n {2}Grok \(.+\) \[you, external\], Mission Control, offline/));
  void (assert.equal((all.data!.workers as unknown[]).length, 4), assert.equal((all.data!.mission as unknown[]).length, 1));
  void (assert.deepEqual((all.data!.mission as Array<Record<string, unknown>>)[0], { id: r.grok.id, name: 'Grok', status: 'offline', teamCount: 0 }), assert.equal('workerLabelsEnabled' in all.data!, false));
  const compactPixel = (all.data!.workers as Array<Record<string, unknown>>).find((w) => w.id === 'pixel')!;
  for (const dropped of ['floorName', 'floorNumber', 'desk', 'you', 'worktree', 'model', 'effort', 'deepLink', 'cwd']) assert.equal(dropped in compactPixel, false, `compact office_roster drops ${dropped}`);
  assert.equal(compactPixel.branch, 'office/pixel');
  const fullRoster = await r.call('office_roster', { detail: 'full' });
  void (assert.equal(fullRoster.error, false, fullRoster.text), assert.match(fullRoster.text, /Floor 2: api \(f-api\), 2 workers\n {2}Pixel \(pixel\), .*, idle, opus high\n {4}Task: Fix login: The session expires/));
  assert.equal(fullRoster.data!.workerLabelsEnabled, true);
  const fullPixel = (fullRoster.data!.workers as Array<Record<string, unknown>>).find((w) => w.id === 'pixel')!;
  void (assert.equal(fullPixel.model, 'opus'), assert.ok(typeof fullPixel.deepLink === 'string'));
  const withLinks = await r.call('office_roster', { include: ['links'] });
  const linkedPixel = (withLinks.data!.workers as Array<Record<string, unknown>>).find((w) => w.id === 'pixel')!;
  void (assert.ok(typeof linkedPixel.deepLink === 'string', 'include: ["links"] adds deepLink in compact mode'), assert.equal('model' in linkedPixel, false, 'include: ["links"] stays compact'));
  const one = await r.call('office_roster', { floor: '3' });
  void (assert.deepEqual(
    (one.data!.workers as { id: string }[]).map((w) => w.id),
    ['sh'],
  ),
  assert.match((await r.call('office_roster', { floor: 'attic' })).text, /No open floor attic/));
  const state = await r.call('worker_log', { worker: 'Pixel' });
  void (assert.equal(state.error, false, state.text), assert.equal(state.data?.tail, 0), assert.match(state.text, /^State: idle/), assert.doesNotMatch(state.text, /last .* lines of Pixel/));
  const five = await r.call('worker_log', { worker: 'Pixel', tail: 5 });
  void (assert.match(five.text, /Terminal:\nlast 5 lines of Pixel$/), assert.equal('text' in five.data!, false, 'terminal text is not repeated in structuredContent'));
  void (assert.equal(five.data?.tail, 5), assert.equal(five.data?.terminalBytes, Buffer.byteLength('last 5 lines of Pixel', 'utf8')));
  const shell = await r.call('worker_log', { worker: 'office-shell', floor: 'api' });
  void (assert.match(shell.text, /^npm test/), assert.equal(shell.data?.tail, 40, 'a shell has only terminal lines to show'));
  void (assert.equal((await r.call('worker_log', { worker: 'office-shell' })).error, true, 'every floor has a shell'), assert.match((await r.call('worker_log', { worker: 'office-shell', floor: 'app' })).text, /not running/));
  void (assert.equal((await r.call('worker_log', { worker: 'Byte' })).error, true, 'a repeated name needs a floor or id'), assert.equal(r.calls.length, 0, 'reading the building takes no owner action'));
});
test('Mission Control is discoverable before a session and building agents cannot control each other', async (t) => {
  const r = await remoteRig(t);
  const bot = worker('other-bot', 'Orchestrator', { remote: true, deskId: '' });
  const dormant = worker('orchestrator', 'Orchestrator', { deskId: '', activity: 'Ready for its first prompt' });
  r.owner.mission = () => [
    { worker: bot, team: [] },
    { worker: dormant, team: [] },
    { worker: r.grok, team: [] },
  ];
  const compactRoster = await r.call('office_roster');
  assert.match(compactRoster.text, /Orchestrator \(orchestrator\) \[orchestrator\]/);
  const fullRoster = await r.call('office_roster', { detail: 'full' });
  assert.match(fullRoster.text, /Ready for its first prompt/);
  const lookZero = await r.call('worker_log', { worker: 'orchestrator' });
  void (assert.equal(lookZero.error, false, 'the default reads the dormant Orchestrator structured state'), assert.match(lookZero.text, /^State: idle/));
  const lookTerm = await r.call('worker_log', { worker: 'orchestrator', tail: 20 });
  void (assert.equal(lookTerm.data?.worker, 'orchestrator', 'the fixed id never resolves to the bot with the same name'), assert.match(lookTerm.text, /Terminal unavailable/));
  const lookBot = await r.call('worker_log', { worker: 'other-bot' });
  void (assert.equal(lookBot.error, true), assert.match(lookBot.text, /runs outside this office/));
  for (const id of ['orchestrator', 'other-bot', r.grok.id])
    for (const [name, args] of [
      ['team_message', { worker: id, text: 'Do something' }],
      ['office_worker_interrupt', { worker: id }],
      ['team_dismiss', { worker: id }],
    ] as const) {
      const result = await r.call(name, args);
      void (assert.equal(result.error, true, name), assert.match(result.text, /building agent in Mission Control/, name));
    }
  void (assert.equal(r.calls.length, 0, 'no refused action reached the owner handler'), assert.equal((await r.call('office_worker_thread', { worker: 'orchestrator' })).error, false));
  assert.equal(r.calls[0].msg.workerId, 'orchestrator');
  const outside = await r.call('office_worker_thread', { worker: 'other-bot' });
  void (assert.equal(outside.error, true), assert.match(outside.text, /runs outside this office, so it has no conversation to read/), assert.doesNotMatch(outside.text, /may read it/));
  assert.equal(r.calls.length, 1, 'a bot’s thread asks the owner handler for nothing');
});
test('worker_log bounds worker and boss-shell output while preserving the latest text', async (t) => {
  const r = await remoteRig(t);
  const long = `${'older\n'.repeat(10_000)}latest output`;
  r.owner.tail = () => long;
  for (const args of [
    { worker: 'Pixel', tail: 400 },
    { worker: 'office-shell', floor: 'api', tail: 400 },
  ]) {
    const result = await r.call('worker_log', args);
    void (assert.equal(result.error, false), assert.equal('text' in (result.data ?? {}), false, 'terminal text stays in content only'), assert.equal(result.data?.tail, 400), assert.equal(result.data?.truncated, true));
    void (assert.equal(result.data?.terminalBytes, 48_000), assert.match(result.text, /latest output\n\[Truncated\]$/), assert.ok(result.text.length < 48_200));
  }
});
test('team_message reaches a hire as its lead and everyone else as the owner', async (t) => {
  const r = await remoteRig(t);
  const [hired, direct] = [await r.call('team_message', { worker: 'b-1', text: 'Carry on' }), await r.call('team_message', { worker: 'Pixel', text: 'Carry on', urgent: true })];
  void (assert.equal(hired.text, 'Byte: sent'), assert.deepEqual([r.led[0].action, r.led[0].worker, r.led[0].text], ['send', 'b-1', 'Carry on']));
  void (assert.equal(direct.text, 'Pixel: sent'), assert.deepEqual(r.calls, [{ by: 'Grok', floor: 'f-api', msg: { t: 'worker.prompt', workerId: 'pixel', prompt: 'Carry on', urgent: true } }]));
  assert.equal((await r.call('team_message', { worker: 'Byte', floor: '1', text: 'Named on its floor' })).error, false);
  void (assert.equal(r.led.length, 2), (r.calls.length = 0));
  void (await r.call('team_message', { worker: 'b-1', text: '/review' }), await r.call('team_message', { worker: 'b-1', text: 'Take this one', issue: 12 }));
  assert.deepEqual(
    r.calls.map((c) => [c.msg.workerId, c.msg.prompt, c.msg.issue]),
    [
      ['b-1', '/review', undefined],
      ['b-1', 'Take this one', 12],
    ],
    'a command must reach Droid as typed, and an issue is assigned by the owner',
  );
  assert.equal(r.led.length, 2);
  await r.call('team_message', { worker: 'b-1', text: '/Users/nik/notes.md has the plan' });
  assert.equal(r.led.length, 3, 'a path is not a command');
});
test('team_message broadcasts once per worker, reports each outcome and fails when nobody receives it', async (t) => {
  const r = await remoteRig(t);
  const mixed = await r.call('team_message', { workers: ['b-1', 'B-1', 'Pixel', 'Nobody'], text: 'Shared API changed.' });
  assert.equal(mixed.error, false, mixed.text);
  assert.match(mixed.text, /^Byte \(f-app\): sent\nPixel \(f-api\): sent\nNobody: No worker called Nobody/);
  void (assert.equal(r.led.length, 1), assert.equal(r.calls.length, 1));
  assert.match((await r.call('team_message', { all: true, text: 'Hires only.' })).text, /^Byte \(f-app\): sent$/);
  assert.match((await r.call('team_message', { all: true, floor: 'docs', text: 'No hires there.' })).text, /No subagents/);
  assert.match((await r.call('team_message', { all: true, floor: 'attic', text: 'Wrong floor.' })).text, /No open floor attic\. Floors: 1 app/);
  r.answers['worker.prompt'] = () => ({ error: 'No such worker', notes: [] });
  const failed = await r.call('team_message', { workers: ['Pixel', 'Nobody'], text: 'Cannot deliver.' });
  void (assert.equal(failed.error, true), assert.match(failed.text, /every recipient failed/));
  r.answers['worker.prompt'] = () => ({ pending: true, notes: [] });
  assert.match((await r.call('team_message', { worker: 'Pixel', text: 'Slow' })).text, /^Pixel: pending\nWarning: started; no outcome yet/);
});
test('team_dismiss sends anyone home and never throws away unsaved work unasked', async (t) => {
  const r = await remoteRig(t);
  const state = { exists: true, dirty: 1, ahead: 3, unpushed: 2 };
  r.answers['worker.worktree'] = (msg) => ({ notes: [], reply: { t: 'worker.worktree', workerId: String(msg.workerId), state } as ServerMsg });
  r.answers['worker.kill'] = () => ({ notes: ["Kept Pixel's worktree and branch office/pixel"] });
  const sent = () => r.calls.map((c) => [c.msg.t, c.msg.cleanup]);
  const kept = await r.call('team_dismiss', { worker: 'pixel' });
  assert.match(kept.text, /^Sent Pixel home\. Its worktree had 1 uncommitted file and 2 commits on no remote\.\nKept Pixel's worktree/);
  void (assert.deepEqual(sent(), [
    ['worker.worktree', undefined],
    ['worker.kill', 'keep'],
  ]),
  assert.deepEqual(kept.data?.worktree, state));
  for (const [cleanup, held, safe] of [
    ['worktree', { dirty: 1, unpushed: 0 }, false],
    ['worktree', { dirty: 0, unpushed: 2 }, true],
    ['all', { dirty: 0, unpushed: 2 }, false],
    ['all', { dirty: 0, unpushed: 0 }, true],
    ['worktree', { dirty: 0, unpushed: 0, error: 'git failed' }, false],
  ] as const) {
    void (Object.assign(state, { error: undefined }, held), (r.calls.length = 0));
    const result = await r.call('team_dismiss', { worker: 'pixel', cleanup });
    assert.equal(result.error, !safe, `${cleanup} ${JSON.stringify(held)}: ${result.text}`);
    assert.deepEqual(sent(), [['worker.worktree', undefined], ...(safe ? [['worker.kill', cleanup]] : [])]);
    if (!safe) assert.match(result.text, /was not sent home.*discard: true/);
  }
  r.calls.length = 0;
  assert.equal((await r.call('team_dismiss', { worker: 'pixel', cleanup: 'all', discard: true })).error, false);
  void (assert.deepEqual(sent().at(-1), ['worker.kill', 'all']), (r.calls.length = 0));
  assert.equal((await r.call('team_dismiss', { worker: 'b-1', cleanup: 'worktree' })).text, 'Sent Byte home.');
  void (assert.deepEqual([r.led[0].action, r.led[0].worker, r.led[0].cleanup], ['dismiss', 'b-1', 'worktree'], 'a hire leaves through its team'), assert.equal(r.calls.length, 0));
  void (await r.call('team_dismiss', { worker: 'Sandy', cleanup: 'all' }), assert.deepEqual(sent(), [['worker.kill', 'all']], 'a shell has no worktree to inspect'));
  assert.equal((await r.call('team_dismiss', { worker: 'Pixel', cleanup: 'everything' })).error, true);
});
test('focused owner tools report refusal, pending, unconfirmed and bounded replies', async (t) => {
  const r = await remoteRig(t);
  r.answers['worker.spawn'] = () => ({ pending: true, notes: [] });
  r.answers['worker.interrupt'] = () => ({ unconfirmed: true, notes: [] });
  r.answers['thread.read'] = () => ({ notes: [], reply: { t: 'thread.snapshot', workerId: 'b-1', text: 'x'.repeat(70_000) } as unknown as ServerMsg });
  assert.match((await r.call('office_worker_spawn', { floor: 'app' })).text, /started; no outcome yet/);
  const silent = await r.call('office_worker_interrupt', { worker: 'pixel' });
  void (assert.equal(silent.error, false), assert.match(silent.text, /neither refused nor confirmed/, 'silence is not reported as done'), assert.equal(silent.data?.status, 'unconfirmed'));
  const big = await r.call('office_worker_thread', { worker: 'b-1' });
  void (assert.match(big.text, /\[Truncated: \d+ more characters\]$/), assert.equal(r.calls.length, 3));
  r.answers['worker.interrupt'] = () => ({ error: 'No such worker', notes: [] });
  assert.match((await r.call('office_worker_interrupt', { worker: 'pixel' })).text, /office_worker_interrupt refused: No such worker/);
});
type ToolAction = Exclude<OwnerAction, 'worker.prompt' | 'worker.answer' | 'worker.kill' | 'worker.worktree'>;
const actionInputs: Record<ToolAction, Record<string, unknown>> = {
  'worker.spawn': { floor: 'app' },
  'worker.interrupt': { worker: 'pixel' },
  'thread.read': { worker: 'pixel' },
};
test('every retained owner tool has a strict self-contained schema', async (t) => {
  const r = await remoteRig(t);
  assert.deepEqual(new Set([...OWNER_TOOLS.map((tool) => tool.action), 'worker.prompt', 'worker.answer', 'worker.kill', 'worker.worktree']), new Set(OWNER_ACTIONS));
  assert.equal(new Set(OWNER_TOOLS.map((tool) => tool.name)).size, OWNER_TOOLS.length);
  const listed = (await r.client.listTools()).tools;
  for (const entry of OWNER_TOOLS) {
    const definition = listed.find((tool) => tool.name === entry.name)!;
    void (assert.ok(definition, entry.name), assert.equal(definition.inputSchema.additionalProperties, false, entry.name), assert.ok(!('args' in (definition.inputSchema.properties ?? {})), entry.name));
    void (assert.ok(!('action' in (definition.inputSchema.properties ?? {})), entry.name), assert.doesNotMatch(definition.description ?? '', /protocol\.ts|ClientMsg/));
    const args = actionInputs[entry.action as ToolAction];
    const result = await r.call(entry.name, args);
    assert.equal(result.error, false, `${entry.name}: ${result.text}`);
    const sent = r.calls.at(-1)!;
    void (assert.equal(sent.msg.t, entry.action, entry.name), assert.equal(sent.by, 'Grok'));
    if (entry.scope === 'worker') assert.equal(sent.floor, 'f-api', entry.name);
    if (entry.scope === 'floor') assert.equal(sent.floor, 'f-app', entry.name);
    const count = r.calls.length;
    void (assert.equal((await r.call(entry.name, { ...args, unexpected: true })).error, true, entry.name), assert.equal(r.calls.length, count, 'unknown fields cannot reach the bridge'));
  }
  assert.equal(r.calls.length, OWNER_TOOLS.length);
  for (const entry of OWNER_TOOLS) assert.doesNotThrow(() => z.toJSONSchema(entry.inputSchema, { io: 'input' }));
});
test('question_answer answers a cloud worker nobody hired, and refuses a menu that changed', async (t) => {
  const r = await remoteRig(t);
  const menu = readMenu(readFileSync(new URL('../android/core/src/androidHostTest/resources/askuser-1.7.1-review.txt', import.meta.url), 'utf8').split('\n'))!;
  const nimbus = worker('cloud-1', 'Nimbus', { kind: 'cloud', status: 'needs_input', cloud: { sessionId: 's', computerId: 'c', connection: 'live', menu } as WorkerInfo['cloud'] });
  r.people.set(nimbus.id, nimbus);
  type Listed = { questions: { id: string; options: { id: string }[] }[] };
  assert.equal(((await r.call('questions_list')).data as Listed).questions.length, 0, 'only hires and watched workers unless named');
  const [question] = ((await r.call('questions_list', { workers: ['Nimbus'] })).data as Listed).questions;
  const optionId = question.options[0].id;
  assert.equal((await r.call('question_answer', { questionId: question.id, optionId })).error, false);
  assert.deepEqual(r.calls, [{ by: 'Grok', floor: 'f-app', msg: { t: 'worker.answer', workerId: 'cloud-1', menu, choice: Number(optionId) } }]);
  nimbus.cloud!.menu = { ...menu, question: 'Something else?' };
  const stale = await r.call('question_answer', { questionId: question.id, optionId });
  void (assert.equal(stale.error, true), assert.match(stale.text, /question changed/), assert.equal(r.calls.length, 1));
  r.answers['worker.answer'] = () => ({ unconfirmed: true, notes: [] });
  const [changed] = ((await r.call('questions_list', { workers: ['cloud-1'] })).data as Listed).questions;
  assert.match((await r.call('question_answer', { questionId: changed.id, optionId })).text, /has not confirmed/);
});
test('focused tools resolve names, bind target floors and generate internal request ids', async (t) => {
  const r = await remoteRig(t);
  await r.call('office_worker_interrupt', { worker: 'Pixel', floor: '2' });
  void (assert.deepEqual(r.calls.at(-1), { by: 'Grok', floor: 'f-api', msg: { t: 'worker.interrupt', workerId: 'pixel' } }), await r.call('office_worker_thread', { worker: 'Pixel', before: 10 }));
  void (assert.equal(r.calls.at(-1)?.msg.before, 10), assert.equal(typeof r.calls.at(-1)?.msg.request, 'string'));
  const count = r.calls.length;
  for (const [name, args] of [
    ['team_message', { worker: 'Byte', text: 'Continue' }],
    ['team_message', { worker: 'Pixel', floor: 'app', text: 'Continue' }],
    ['team_message', { worker: 'Nobody', text: 'Continue' }],
    ['team_dismiss', { worker: 'Byte' }],
    ['office_worker_interrupt', { worker: 'Byte' }],
    ['office_worker_spawn', { floor: 'missing' }],
  ] as const)
    assert.equal((await r.call(name, args)).error, true, name);
  assert.equal(r.calls.length, count, 'ambiguous, unknown or mismatched targets cannot act');
});
test('nested and conditional arguments are rejected before owner actions', async (t) => {
  const r = await remoteRig(t);
  const invalid: [string, Record<string, unknown>][] = [
    ['office_worker_thread', { worker: 'pixel', before: -1 }],
    ['office_worker_spawn', { kind: 'cloud' }],
    ['office_worker_spawn', { kind: 'agent', cloud: { computerId: 'one' } }],
    ['office_worker_spawn', { kind: 'cloud', cloud: { computerId: 'one', environmentId: 'two' } }],
    ['office_worker_spawn', { kind: 'cloud', cloud: { computerId: 'one', extra: true } }],
    ['team_message', { worker: 'pixel', all: true, text: 'Both' }],
    ['team_message', { worker: 'pixel', text: 'x', prompt: 'y' }],
    ['team_dismiss', { worker: 'pixel', discard: true }],
    ['team_dismiss', { worker: 'pixel', deleteSession: true }],
    ['office_worker_spawn', { model: 'bad model' }],
    ['office_worker_spawn', { model: 'x'.repeat(257) }],
    ['office_worker_spawn', { images: ['not-an-upload-id'] }],
    ['office_worker_spawn', { images: Array(11).fill('0123456789abcdef') }],
  ];
  for (const [name, args] of invalid) assert.equal((await r.call(name, args)).error, true, name);
  assert.equal(r.calls.length, 0);
});
test('team_dismiss deletes a cloud session only when asked and never claims an uncertain dismissal succeeded', async (t) => {
  const r = await remoteRig(t);
  r.people.set('cloud-1', worker('cloud-1', 'Nimbus', { kind: 'cloud', cloud: { sessionId: 's', computerId: 'c', connection: 'live' } as WorkerInfo['cloud'] }));
  for (const deleteSession of [false, true]) void (await r.call('team_dismiss', { worker: 'Nimbus', ...(deleteSession ? { deleteSession } : {}) }), assert.equal(r.calls.at(-1)?.msg.deleteSession, deleteSession));
  assert.match((await r.call('team_message', { worker: 'Nimbus', text: 'Stop', urgent: true })).text, /office_worker_interrupt first/);
  assert.match((await r.call('worker_log', { worker: 'Nimbus', tail: 5 })).text, /office_worker_thread/);
  r.answers['worker.worktree'] = () => ({ notes: [], reply: { t: 'worker.worktree', workerId: 'pixel', state: { exists: true, dirty: 2, ahead: 3, unpushed: 1 } } });
  for (const outcome of ['pending', 'unconfirmed'] as const) {
    r.answers['worker.kill'] = () => ({ notes: [], [outcome]: true });
    const result = await r.call('team_dismiss', { worker: 'Pixel', cleanup: 'all', discard: true });
    void (assert.equal(result.data?.status, outcome), assert.match(result.text, /^Dismissal requested for Pixel\./), assert.match(result.text, /2 uncommitted files and 1 commit on no remote/));
  }
});
test('local workers never get owner access', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'owner-local-'));
  const cleanups: (() => void | Promise<void>)[] = [];
  t.after(async () => {
    try {
      for (const fn of cleanups.reverse()) await fn();
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  });
  const whiteboard = new WhiteboardStore(dir);
  cleanups.push(() => whiteboard.stop());
  const me = worker('local', 'Ada');
  const acted: string[] = [];
  const owner: OwnerOffice = { floors: building, mission: () => [], tail: () => 'x', act: async (_by, msg) => (acted.push(msg.t), { notes: [] }) };
  const floor = {
    id: 'f-app',
    name: 'app',
    dir,
    workers: { authenticate: (id: string, token: string) => (id === 'local' && token === 'tok' ? me : undefined), get: (id: string) => (id === 'local' ? me : undefined), list: () => [me] },
    team: { handle: async () => ({ status: 200, body: {} }), cannotHire: () => 'no', hasNews: () => false },
    visits: { handle: () => ({ status: 403, body: {} }), cannotVisit: () => 'off' },
    whiteboard,
  } as unknown as OfficeMcpFloor;
  const mcp = createOfficeMcp({ owner, floor: () => floor, settings: () => ({ ...SUBAGENT_DEFAULTS }) });
  const server = createServer((req, res) => void mcp.handle(req, res));
  void (server.listen(0, '127.0.0.1'), await once(server, 'listening'), cleanups.push(async () => void (server.closeAllConnections(), await new Promise<void>((resolve) => server.close(() => resolve())))));
  const client = new Client({ name: 'local-test', version: '1' });
  cleanups.push(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/office/mcp`), { requestInit: { headers: { Authorization: 'Bearer tok', 'x-droid-office-worker-id': 'local' } } }));
  const names = (await client.listTools()).tools.map((x) => x.name);
  for (const name of ['office_roster', ...OWNER_TOOLS.map((tool) => tool.name)]) {
    assert.ok(!names.includes(name), name);
    const result = await client.callTool({ name, arguments: {} });
    void (assert.equal(result.isError, true, name), assert.match(JSON.stringify(result.content), /Only building agents have owner access/, name));
  }
  const guessed = await client.callTool({ name: 'office_worker_interrupt', arguments: { worker: 'Pixel' } });
  void (assert.equal(guessed.isError, true), assert.match(JSON.stringify(guessed.content), /Only building agents have owner access/), assert.doesNotMatch(client.getInstructions()!, /owner-level access/));
  for (const [name, args] of [
    ['team_message', { worker: 'pixel', text: 'hi' }],
    ['team_dismiss', { worker: 'pixel' }],
    ['worker_log', { worker: 'pixel' }],
    ['question_answer', { questionId: 'ask:f-api:pixel:0123456789ab', optionId: '1' }],
  ] as const)
    assert.equal((await client.callTool({ name, arguments: args })).isError, true, `${name} reaches only the caller’s own team`);
  assert.deepEqual(acted, []);
});
test('owner actions from an external worker run through the owner’s own handler on any floor, attributed to it', { timeout: 60_000 }, async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'owner-office-'));
  let office: Awaited<ReturnType<typeof startServer>> | undefined;
  let ws: WebSocket | undefined;
  t.after(async () => {
    try {
      ws?.terminate();
      if (office) {
        const closed = once(office.server, 'close');
        void (office.shutdown(), office.server.closeAllConnections(), await closed, await delay(100));
      }
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  });
  const project = path.join(root, 'project');
  const home = path.join(root, 'home');
  for (const d of [project, home]) void (mkdirSync(d, { recursive: true }), execFileSync('git', ['init', '-q'], { cwd: d }));
  const cfg = loadConfig([project, '--home', home, '--projects', root, '--weather', 'clear', '--host', '127.0.0.1']);
  void ((cfg.port = 0), (office = await startServer(cfg)));
  const grok = worker('remote-grok', 'Grok', { remote: true, color: '#123456' });
  const first = office.owner.floors()[0];
  const base = `ws://127.0.0.1:${(office.server.address() as AddressInfo).port}/ws?name=Owner&floor=${first.id}`;
  const msgs: ServerMsg[] = [];
  void ((ws = new WebSocket(base, { origin: base.replace('ws:', 'http:').split('/ws')[0] })), ws.on('message', (raw) => msgs.push(JSON.parse(String(raw)))), await once(ws, 'open'));
  const added = new Promise<void>((resolve) =>
    ws.on('message', (raw) => {
      if ((JSON.parse(String(raw)) as ServerMsg).t === 'floor.added') resolve();
    }),
  );
  void (ws.send(JSON.stringify({ t: 'floor.add', dir: home })), await added);
  const second = office.owner.floors()[1];
  assert.ok(second, 'the project floor and the added one');
  const hired = await office.owner.act(grok, { t: 'worker.spawn', deskId: 'auto', kind: 'shell' }, { floor: second.id });
  void (assert.equal(hired.error, undefined, JSON.stringify(hired)), assert.ok(hired.workerId), assert.deepEqual(hired.notes, ['Grok opened a shell at a desk']));
  const shell = office.owner.floors()[1].workers.find((w) => w.id === hired.workerId)!;
  assert.ok(shell, 'it sits on the floor it was hired for');
  const missing = await office.owner.act(grok, { t: 'worker.kill', workerId: 'nobody', cleanup: 'keep' });
  assert.equal(missing.error, 'No such worker');
  const interrupted = await office.owner.act(grok, { t: 'worker.interrupt', workerId: 'nobody' });
  assert.equal(interrupted.error, 'No such worker');
  const aborted = new AbortController();
  void (aborted.abort(), assert.equal((await office.owner.act(grok, { t: 'thread.read', workerId: shell.id, request: 'r' }, { signal: aborted.signal })).pending, true, 'an already cancelled call returns at once'));
  const thread = await office.owner.act(grok, { t: 'thread.read', workerId: shell.id, request: 'r' });
  void (assert.equal(thread.reply?.t, 'thread.snapshot', 'an action with an answer gets it back'), assert.equal(thread.unconfirmed, undefined, 'its answer confirms it, including a refused shell thread'));
  const sent = await office.owner.act(grok, { t: 'worker.kill', workerId: shell.id, cleanup: 'keep' });
  void (assert.equal(sent.error, undefined, JSON.stringify(sent)), assert.ok(sent.notes.includes(`Grok sent ${shell.name} home`), sent.notes.join('; ')));
  assert.equal(
    office.owner.floors().some((f) => f.workers.some((w) => w.id === shell.id)),
    false,
  );
  assert.equal(
    msgs.some((m) => m.t === 'toast' && m.text === `Grok sent ${shell.name} home`),
    false,
    'the owner standing on another floor gets that floor’s toasts only',
  );
});
