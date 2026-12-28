import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { Answers } from '../src/server/answers.js';
import { ProjectAgents } from '../src/server/project-agents.js';
import { ProjectStore } from '../src/server/projects.js';
import { createOfficeMcp, OFFICE_MCP_PATH, OFFICE_MCP_WORKER_HEADER, type OfficeMcpFloor } from '../src/server/office-mcp/index.js';
import { Team, type TeamOptions, type TeamWorkers } from '../src/server/team.js';
import { Visits } from '../src/server/visits.js';
import { WhiteboardStore } from '../src/server/whiteboard.js';
import { SUBAGENT_DEFAULTS, type SubagentSettings, type WorkerInfo } from '../src/shared/protocol.js';
import type { ModelAvailability, ModelUsage } from '../src/shared/subscriptions.js';
import type { BenchmarkModel } from '../src/shared/benchmarks.js';
const worker = (id: string, extra: Partial<WorkerInfo> = {}): WorkerInfo => ({
  id,
  name: id,
  kind: 'agent',
  deskId: 'desk-1',
  color: '#fff',
  status: 'done',
  acked: true,
  createdBy: 'test',
  createdAt: 1,
  cols: 100,
  rows: 30,
  open: false,
  ...extra,
});
async function rig(t: { after(fn: () => void | Promise<void>): void }, options: Partial<TeamOptions> = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'office-mcp-team-'));
  const settings: SubagentSettings = { ...SUBAGENT_DEFAULTS, wakeLead: false };
  const people = new Map([
    ['lead', worker('lead', { name: 'Nibble' })],
    ['other', worker('other', { name: 'Gizmo', deskId: 'desk-9' })],
  ]);
  const hired: Parameters<TeamWorkers['hire']>[] = [];
  const prompts: [string, string][] = [];
  const resumed: [string, string | undefined][] = [];
  const tails: [string, number][] = [];
  const fetched: [string, string | undefined][] = [];
  let refusal: string | undefined;
  const workers: TeamWorkers & OfficeMcpFloor['workers'] = {
    list: () => [...people.values()],
    get: (id) => people.get(id),
    authenticate: (id, token) => (token === `token-${id}` ? people.get(id) : undefined),
    officeDefault: { model: 'claude-opus-5-5', effort: 'medium' },
    deskOccupied: (desk) => [...people.values()].some((w) => w.deskId === desk),
    hire: (...args) => {
      if (refusal) return refusal;
      hired.push(args);
      const [deskId, , , worktree, choice, lead, { from, task }] = args;
      const id = `sub${hired.length}`;
      const sub = worker(id, {
        name: ['Pixel', 'Byte'][hired.length - 1] ?? id,
        deskId,
        lead,
        status: 'working',
        createdAt: hired.length + 1,
        task,
        model: choice.model ?? 'claude-opus-5-5',
        effort: choice.effort,
        ...(worktree ? { worktree: { path: `.droid-office/worktrees/${id}`, branch: `office/${id}`, base: 'abc', from } } : {}),
      });
      return people.set(id, sub), sub;
    },
    prompt: (id, message) => (prompts.push([id, message]), undefined),
    resume: (id, message) => (resumed.push([id, message]), undefined),
    kill: async (id) => (people.delete(id), team.onWorkerGone(id), { note: 'Kept its worktree' }),
    tail: (id, lines) => (tails.push([id, lines]), people.get(id)?.status === 'starting' ? undefined : Array.from({ length: lines }, (_, i) => `line ${i + 1}`).join('\n')),
    fetchStart: async (id, from) => void fetched.push([id, from]),
  };
  const team = new Team(workers, {
    dataDir: dir,
    dir,
    git: true,
    settings: () => settings,
    toast() {},
    models: async () => ({
      defaultModel: 'claude-opus-5-5',
      models: [
        { id: 'custom:mine', displayName: 'Mine', custom: true, provider: 'generic-chat-completion-api' },
        { id: 'claude-opus-5-5', displayName: 'Opus 5.5', provider: 'anthropic', tokenMultiplier: 1.6, defaultReasoningEffort: 'medium', supportedReasoningEfforts: ['low', 'medium', 'high'] },
        { id: 'glm-5.3-flash', displayName: 'GLM-5.3-Flash', provider: 'factory', tokenMultiplier: 0.06, noImages: true, promo: 'Half off' },
      ],
    }),
    ...options,
  });
  const visits = new Visits({ ...workers, cancelTurn: () => false, turnScreen: () => undefined }, { on: () => settings.visits, emit() {} });
  const whiteboard = new WhiteboardStore(dir);
  const floor: OfficeMcpFloor = { id: 'floor', name: 'Floor', dir, workers, team, visits, whiteboard };
  const cancelled: string[] = [];
  const projects = new ProjectAgents(new ProjectStore(dir), (id) =>
    id === floor.id
      ? {
          team,
          workers: {
            ...workers,
            prompt: (id, message) => workers.prompt(id, message),
            notice: () => false,
            hold: (id, message) => workers.prompt(id, message),
            cancelTurn: (id) => Boolean(cancelled.push(id)),
            reassignLead: (_previous, next, ids) => {
              for (const id of ids) people.get(id)!.lead = next;
            },
            pickSeat: () => undefined,
            spawn: () => assert.fail('Promotion must not spawn a second lead'),
          },
        }
      : undefined,
  );
  const office = createOfficeMcp({ projects, answers: new Answers(), settings: () => settings, floor: (id) => (people.has(id) ? floor : undefined) });
  const http = createServer((req, res) => {
    if (req.url === OFFICE_MCP_PATH) void office.handle(req, res);
    else res.writeHead(404).end();
  });
  void (http.listen(0, '127.0.0.1'), await once(http, 'listening'));
  const url = new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}${OFFICE_MCP_PATH}`);
  const clients: Client[] = [];
  t.after(async () => {
    void (await Promise.all(clients.map((c) => c.close())), http.closeAllConnections(), await new Promise<void>((resolve) => http.close(() => resolve())), team.stop(), visits.stop(), whiteboard.stop());
    rmSync(dir, { recursive: true, force: true });
  });
  async function connect(id: string) {
    const client = new Client({ name: 'team-test', version: '1.0.0' });
    return clients.push(client), await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { [OFFICE_MCP_WORKER_HEADER]: id, Authorization: `Bearer token-${id}` } } })), client;
  }
  const lead = await connect('lead');
  async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: args });
    return { ...result, output: JSON.stringify(result.content), body: result.structuredContent as Record<string, any> };
  }
  const hire = (args: Record<string, unknown> = {}) => call(lead, 'team_hire', { title: 'Fix login', brief: 'Fix the redirect, test, commit and report.', ...args });
  const status = (args: Record<string, unknown> = {}) => call(lead, 'team', { action: 'status', ...args });
  function set(id: string, status: WorkerInfo['status'], extra: Partial<WorkerInfo> = {}) {
    const w = people.get(id)!;
    void (Object.assign(w, extra, { status }), team.onWorker({ ...w }));
  }
  return { dir, projects, cancelled, settings, people, hired, prompts, resumed, tails, fetched, team, connect, call, lead, hire, status, set, refuse: (reason: string) => void (refusal = reason) };
}
test('a specialist that fails during hiring is already blocked when delegation returns', async (t) => {
  const r = await rig(t);
  r.set('lead', 'working', { model: 'glm-5.3-flash' });
  const p = r.projects.store.create({ floorId: 'floor', name: 'Drafts', goal: 'Save drafts', ...r.projects.lead('floor', 'lead') });
  const handle = r.team.handle.bind(r.team);
  t.mock.method(r.team, 'handle', async (...args: Parameters<Team['handle']>) => {
    const result = await handle(...args);
    r.set('sub1', 'exited', { exitCode: -1 });
    r.projects.unavailable('sub1', false);
    return result;
  });
  const result = await r.call(r.lead, 'project_delegate', { goalRevision: 1, title: 'Drafts', assignment: 'Check persistence' });
  assert.equal(result.body.specialist.status, 'blocked');
  assert.equal(r.projects.store.get(p.id)?.history.at(-1)?.kind, 'delivery_error');
});
test('project reports follow team wake policy once, and only questions bypass revision-bound reporting', async (t) => {
  let traffic: 'wake_immediately' | 'hold_for_batch' | 'record_silently' | 'block_and_coach' = 'wake_immediately';
  const r = await rig(t, { nudgeDelayMs: 60_000, wakeFilter: { active: () => true, decide: async () => ({ traffic, source: 'model', reason: 'test' }) } });
  await r.hire({ worktree: false });
  const p = r.projects.store.create({ floorId: 'floor', name: 'Drafts', goal: 'Edit offline', ...r.projects.lead('floor', 'lead') });
  const sub = await r.connect('sub1');
  const checkpoint = () => r.team.beforeStop(r.people.get('lead')!);
  const report = async () => {
    const result = await r.call(sub, 'project_report', { goalRevision: 1, assignmentRevision: 1, status: 'partial', evidence: `Progress ${traffic}` });
    assert.equal(result.isError, undefined, result.output);
    assert.deepEqual(r.prompts, [], 'only Team may wake the lead');
  };
  await report();
  assert.equal(checkpoint(), undefined, 'wakeLead disabled');
  r.team.inbox(
    'lead',
    r.team.reports('lead').map((e) => e.seq),
  );
  r.settings.wakeLead = true;
  traffic = 'record_silently';
  await report();
  traffic = 'block_and_coach';
  await report();
  assert.equal(checkpoint(), undefined);
  traffic = 'hold_for_batch';
  await report();
  assert.equal(checkpoint(), undefined);
  r.team.flushHolds();
  assert.ok(checkpoint());
  assert.equal(checkpoint(), undefined);
  traffic = 'wake_immediately';
  await report();
  assert.ok(checkpoint());
  assert.equal(checkpoint(), undefined);
  const count = r.team.reports('lead').length;
  assert.equal((await r.call(sub, 'team_report', { text: 'Old result' })).isError, true);
  assert.equal((await r.call(sub, 'team_report', { text: 'Old progress', progress: true })).isError, true);
  assert.equal((await r.call(sub, 'team_report', { text: 'Done?', question: true, result: { status: 'ok', summary: 'Old result' } })).isError, true);
  assert.equal(r.team.reports('lead').length, count);
  assert.equal((await r.call(sub, 'team_report', { text: 'Which draft?', question: true, options: ['Local', 'Remote'] })).isError, undefined);
  assert.equal(r.team.reports('lead').at(-1)?.kind, 'question');
  assert.equal(r.projects.store.get(p.id)?.members[0].status, 'partial');
  r.projects.start(r.projects.store.get(p.id)!);
  assert.equal(r.team.questions('lead').length, 1);
  const answer = await r.call(r.lead, 'project_assign', { revision: r.projects.store.get(p.id)!.revision, workerId: 'sub1', assignment: 'Keep the local draft' });
  assert.equal(answer.isError, undefined, answer.output);
  assert.deepEqual(r.team.questions('lead'), []);
});
test('project lead delegates concurrently, reconciles direct steering and requires current evidence for review', async (t) => {
  const r = await rig(t);
  r.set('lead', 'working', { model: 'glm-5.3-flash' });
  const { projects, call, lead } = r;
  const initial = (await lead.listTools()).tools.map((tool) => tool.name);
  for (const name of ['project_read', 'project_update', 'project_assign', 'project_publish', 'project_delegate']) assert.ok(initial.includes(name), name);
  assert.equal((await call(lead, 'project_read')).body.code, 'permission_denied');
  const p = projects.store.create({ floorId: 'floor', name: 'Drafts', goal: 'Support offline replies', ...projects.lead('floor', 'lead') });
  const current = () => projects.store.get(p.id)!;
  projects.start(p);
  const other = await r.connect('other');
  assert.equal((await call(other, 'project_read')).body.code, 'permission_denied');
  assert.equal((await r.hire()).body.code, 'permission_denied');
  const hire = (assignment: string, choice = {}) => call(lead, 'project_delegate', { goalRevision: 1, title: 'Offline', assignment, ...choice });
  const [first, second] = await Promise.all([hire('Build drafts', { model: 'custom:mine', effort: 'high' }), hire('Check reconnect')]);
  assert.equal(first.isError, undefined, first.output);
  assert.equal(second.isError, undefined, second.output);
  assert.equal((await hire(' BUILD   drafts ')).isError, true);
  assert.equal(r.hired.length, 2);
  assert.ok(r.hired.every((args) => args[3]));
  assert.deepEqual(
    r.hired.map((args) => args[4]),
    [{ model: 'custom:mine', effort: 'high' }, {}],
    'a specialist runs the model its lead picks, or the office default',
  );
  assert.ok((await lead.listTools()).tools.some((tool) => tool.name === 'worker_model'));
  const a = first.body.specialist.workerId;
  const b = second.body.specialist.workerId;
  const web = await r.connect(a);
  const qa = await r.connect(b);
  const publish = { revision: current().revision, html: '<article>Try a draft</article>' };
  assert.equal((await call(web, 'project_publish', publish)).body.code, 'permission_denied');
  assert.equal((await call(lead, 'project_publish', publish)).isError, undefined);
  assert.equal((await call(lead, 'project_publish', publish)).isError, true);
  const report = (client: Client, goalRevision: number, assignmentRevision: number, status = 'done') => call(client, 'project_report', { goalRevision, assignmentRevision, status, evidence: 'Reconnected with a saved draft' });
  const review = () => call(lead, 'project_update', { revision: current().revision, text: 'Verified the combined flow', review: true });
  r.prompts.length = 0;
  projects.direct(a, 'Allow editing while offline');
  assert.deepEqual(
    r.prompts.map(([id]) => id),
    ['lead'],
  );
  assert.equal((await report(web, 1, 1)).isError, true);
  assert.equal((await report(web, 1, 2, 'blocked')).isError, undefined);
  assert.equal((await report(qa, 1, 1)).isError, undefined);
  assert.equal((await review()).isError, true);
  assert.equal((await call(lead, 'project_assign', { revision: current().revision, workerId: b, assignment: 'Defer reconnect', paused: true })).isError, undefined);
  assert.deepEqual(r.cancelled, [b]);
  r.prompts.length = 0;
  const change = await call(lead, 'project_update', { revision: current().revision, goal: 'Offline replies remain editable', text: 'Preserve unfinished drafts' });
  assert.equal(change.body.goalRevision, 2);
  assert.equal(current().history.at(-1)?.kind, 'update', 'lead notes cannot confirm an owner choice');
  assert.match((await call(lead, 'project_read', {})).body.canvasGuide, /canvas\.onData/);
  assert.deepEqual(
    r.prompts.map(([id]) => id),
    [a],
  );
  assert.equal((await report(web, 1, 2)).isError, true);
  assert.equal((await report(qa, 2, 2)).isError, true);
  assert.equal((await report(web, 2, 2)).isError, undefined);
  assert.equal(r.team.reports('lead').length, 3);
  assert.equal((await review()).body.status, 'review');
  const saved = new ProjectStore(r.dir).get(p.id)!;
  assert.equal((await call(lead, 'project_read', { source: true })).body.canvas.html, publish.html);
  assert.ok(saved.history.some((event) => event.kind === 'direction' && event.workerId === a));
  assert.equal(saved.members.find((m) => m.workerId === b)?.status, 'paused');
  projects.direct('lead', 'Change the reviewed spec');
  assert.equal(current().status, 'active');
  assert.equal((await call(lead, 'project_update', { revision: saved.revision, text: 'Outdated review', review: true })).isError, true);
});
test('reassigning an upstream specialist invalidates downstream evidence once, leaving independent work alone', async (t) => {
  const r = await rig(t);
  const { projects, lead, call } = r;
  const members = [[], ['a'], ['a', 'b'], []].map((dependencies, i) => ({ workerId: 'abcd'[i], assignment: `Task ${i}`, dependencies, revision: 1, status: 'done' as const, evidence: 'verified' }));
  for (const m of members) r.people.set(m.workerId, worker(m.workerId, { lead: 'lead' }));
  const p = projects.store.create({ floorId: 'floor', name: 'Drafts', goal: 'Edit offline', leadId: 'lead', members });
  const assign = { revision: 1, workerId: 'a', assignment: 'Preserve edits' };
  assert.equal((await call(lead, 'project_assign', { ...assign, dependencies: ['c'] })).isError, true);
  assert.equal((await call(lead, 'project_assign', { ...assign, dependencies: ['other'] })).isError, true);
  assert.equal((await call(lead, 'project_assign', assign)).isError, undefined);
  assert.deepEqual(
    r.prompts.map(([id]) => id),
    ['a', 'b', 'c'],
  );
  const next = projects.store.get(p.id)!;
  assert.deepEqual(
    next.members.map((m) => m.revision),
    [2, 2, 2, 1],
  );
  assert.deepEqual(
    next.members.map((m) => m.evidence),
    [undefined, undefined, undefined, 'verified'],
  );
  const qa = await r.connect('c');
  const report = { goalRevision: 1, assignmentRevision: 2, status: 'done', evidence: 'Old test run' };
  assert.equal((await call(qa, 'project_report', report)).isError, true);
  projects.direct('a', 'Preserve drafts on mobile too');
  assert.deepEqual(
    projects.store.get(p.id)!.members.map((m) => m.revision),
    [3, 3, 3, 1],
  );
  assert.equal((await call(qa, 'project_report', { ...report, status: 'partial' })).isError, true);
});
test('promotion retains a busy team and rejects an in-flight hire when the owner pauses', async (t) => {
  const r = await rig(t);
  await r.hire();
  r.set('lead', 'working', { activeModel: 'glm-5.3-flash' });
  const { projects } = r;
  const p = projects.store.create({ floorId: 'floor', name: 'Rework', goal: 'Compare approaches', ...projects.lead('floor', 'lead') });
  assert.deepEqual(
    p.members.map((m) => m.workerId),
    ['sub1'],
  );
  assert.throws(() => projects.lead('floor', 'lead'), /already belongs/);
  const task = { title: 'Inspect', assignment: 'Investigate options' };
  const pending = projects.delegate(p, r.people.get('lead')!, task);
  const duplicate = projects.delegate(p, r.people.get('lead')!, task);
  const paused = projects.store.update(p.id, (draft) => {
    draft.status = 'paused';
  });
  projects.changed(p, paused);
  await assert.rejects(duplicate, /Already assigned/);
  await assert.rejects(pending, /Project changed/);
  assert.deepEqual(r.cancelled, ['lead', 'sub1']);
  assert.equal(r.hired.length, 1);
  assert.equal((await r.call(r.lead, 'project_update', { revision: paused.revision, text: 'Still active' })).body.code, 'permission_denied');
  assert.equal((await r.call(r.lead, 'worker_model', { worker: 'sub1', model: 'custom:mine' })).body.code, 'permission_denied');
});
test('team models describes costs, notes, efforts, images, default and unavailable catalogues', async (t) => {
  const r = await rig(t);
  r.settings.models = [{ id: 'claude-opus-5-5' }, { id: 'glm-5.3-flash', note: 'tests and docs' }, { id: 'custom:mine' }];
  const result = await r.call(r.lead, 'team_models');
  void (assert.equal(result.isError, undefined), assert.equal(result.body.restricted, true));
  assert.deepEqual(
    result.body.models.map((m: Record<string, unknown>) => m.id),
    ['claude-opus-5-5', 'glm-5.3-flash', 'custom:mine'],
  );
  void (assert.match(result.output, /Settings restrict subagent models to the listed picks\./), assert.match(result.output, /x1.6 credits/));
  assert.match(result.output, /claude-opus-5-5 \(default\): Opus 5\.5 · anthropic, x1\.6 credits, effort low\/medium\*\/high/);
  assert.match(result.output, /x0.06 credits, no images/);
  void (assert.match(result.output, /tests and docs/), assert.match(result.output, /custom, no Factory credits/), assert.match(result.output, /Default: claude-opus-5-5\./));
  r.settings.models = [{ id: 'glm-5.3-flash', note: 'tests and docs' }];
  const withoutDefault = await r.call(r.lead, 'team_models');
  void (assert.deepEqual(
    withoutDefault.body.models.map((m: Record<string, unknown>) => m.id),
    ['glm-5.3-flash'],
  ),
  assert.equal(withoutDefault.body.defaultModel, undefined));
  assert.match(withoutDefault.output, /Default: none on the allowed list \(pass model explicitly\)\./);
  const unavailable = await rig(t, {
    models: async () => {
      throw new Error('private error');
    },
  });
  const fallback = await unavailable.call(unavailable.lead, 'team_models');
  void (assert.equal(fallback.body.unavailable, true), assert.match(fallback.output, /could not list its models/), assert.doesNotMatch(fallback.output, /private error/));
});
test('filtering owner notes keeps the model id and name with each note', async (t) => {
  const r = await rig(t);
  r.settings.models = [{ id: 'claude-opus-5-5', note: 'Use high effort' }, { id: 'custom:mine', note: 'Always use max effort' }, { id: 'glm-5.3-flash' }];
  for (const name of ['team_models', 'models_list']) {
    const result = await r.call(r.lead, name, name === 'team_models' ? { only: 'available' } : {});
    const lines = (result.content as { text: string }[]).flatMap((c) => c.text.split('\n'));
    const notes = lines.filter((line) => /owner/i.test(line)).sort();
    assert.equal(notes.length, 2, name);
    assert.match(notes[0], /^claude-opus-5-5 \(default\): Opus 5\.5 .*Owner's note: Use high effort/, name);
    assert.match(notes[1], /^custom:mine: Mine .*Owner's note: Always use max effort/, name);
  }
});
test('subagents read sibling context and publish areas, while leads can steer a subset or broadcast', async (t) => {
  const r = await rig(t);
  void (await r.hire(), await r.hire({ title: 'Client API', brief: 'Update client callers.' }));
  const sub = await r.connect('sub1');
  const listed = await sub.listTools();
  void (assert.ok(listed.tools.some((tool) => tool.name === 'team_board')), assert.ok(listed.tools.some((tool) => tool.name === 'team_note')));
  const note = await r.call(sub, 'team_note', { text: 'Shared API changed.', areas: ['src/shared/api.ts'] });
  assert.equal(note.isError, undefined);
  const board = await r.call(sub, 'team_board');
  void (assert.equal(board.body.members.length, 2), assert.deepEqual(board.body.members[0].areas, ['src/shared/api.ts']), assert.match(board.output, /Shared API changed/));
  const compactStatus = await r.call(r.lead, 'team_status');
  void (assert.equal(compactStatus.body.workers[0].areas, undefined, 'areas are gated behind include: ["notes"]'), assert.equal(compactStatus.body.workers[0].note, undefined, 'note is gated behind include: ["notes"]'));
  for (const opts of [{ include: ['notes'] }, { verbose: true }]) {
    const status = await r.call(r.lead, 'team_status', opts);
    void (assert.deepEqual(status.body.workers[0].areas, ['src/shared/api.ts']), assert.equal(status.body.workers[0].note.text, 'Shared API changed.'), assert.match(status.output, /Areas: src\/shared\/api.ts/));
    assert.match(status.output, /Note: Shared API changed/);
  }
  await r.call(sub, 'team_report', { text: 'Reported with a note.', result: { status: 'partial', summary: 'API is ready; callers remain.' } });
  const resultBoard = await r.call(sub, 'team_board');
  void (assert.deepEqual(resultBoard.body.members[0].result, { status: 'partial', summary: 'API is ready; callers remain.' }), assert.equal(resultBoard.body.members[0].report.summary, 'API is ready; callers remain.'));
  assert.match(resultBoard.output, /Latest report \(partial\): API is ready; callers remain/);
  const waited = await r.call(r.lead, 'team_wait', { timeoutSec: 1, sections: ['events', 'questions', 'workers'], include: ['notes'] });
  void (assert.deepEqual(waited.body.workers[0].areas, ['src/shared/api.ts']), assert.match(waited.output, /Note: Shared API changed/));
  const subset = await r.call(r.lead, 'team_message', { workers: ['Pixel'], text: 'Use options.' });
  void (assert.equal(subset.body.results.length, 1), assert.equal(subset.body.results[0].delivery, 'sent'));
  const queuedSubset = await r.call(r.lead, 'team_message', { workers: ['Pixel'], text: 'Run checks after turn.', queue: true });
  assert.equal(queuedSubset.isError, true);
  const broadcast = await r.call(r.lead, 'team_message', { all: true, text: 'Rebase before delivery.' });
  assert.equal(broadcast.body.results.length, 2);
  const ambiguous = await r.call(r.lead, 'team_message', { worker: 'Pixel', all: true, text: 'No.' });
  void (assert.equal(ambiguous.isError, true), assert.equal((await r.call(r.lead, 'team_message', { text: 'No targets.' })).isError, true), r.set('sub1', 'starting'), r.set('sub2', 'needs_input'));
  const failed = await r.call(r.lead, 'team_message', { all: true, text: 'No deliveries.' });
  void (assert.equal(failed.isError, true), assert.equal(failed.body.results.length, 2), assert.match(failed.output, /every recipient failed/));
});
test('team_models and models_list print the plan a subscription model runs on, and leave other models alone', async (t) => {
  const SOL = 'custom:droidproxy:gpt-6.1-sol';
  const GROK = 'custom:droidproxy:grok-4.7';
  const now = Date.now();
  const availability: Record<string, ModelAvailability> = { [SOL]: { state: 'ok' }, [GROK]: { state: 'exhausted', until: now + 3_600_000, window: 'Weekly' } };
  const usage: Record<string, ModelUsage> = {
    [SOL]: {
      provider: 'codex',
      accounts: 2,
      windows: [
        { name: '5-hour', leftPercent: 100, resetsAt: now + 296 * 60_000 + 30_000 },
        { name: 'Weekly', leftPercent: 61, resetsAt: now + 57 * 3_600_000 + 30_000 },
      ],
      updatedAt: now - 40 * 60_000,
      at: now,
      pace: { state: 'measured', basis: 'model', workerHours: 1.5, accounts: 2, windows: [{ name: 'Weekly', perHour: 6, leftPercent: 61, hoursLeft: 61 / 6 }] },
      providerPace: { state: 'measured', basis: 'provider', workerHours: 4, accounts: 2, windows: [{ name: 'Weekly', perHour: 7.5, leftPercent: 61, hoursLeft: 61 / 7.5 }] },
    },
    [GROK]: { provider: 'grok', accounts: 1, windows: [], unreadable: 'timed out', at: now },
  };
  const sol: BenchmarkModel = {
    name: 'GPT-6.1 Sol',
    variants: [
      { effort: 'high', intelligence: 50.3, engineering: 55.4, costPerTask: 0.591, tokensPerSecond: 49.67 },
      { effort: 'medium', intelligence: 46.3, engineering: 52.1, costPerTask: 0.3594, tokensPerSecond: 51.93 },
    ],
  };
  const r = await rig(t, {
    availability: (model) => availability[model],
    usage: (model) => usage[model],
    benchmarks: (name) => (name === 'DroidProxy: GPT 6.1 Sol' ? sol : undefined),
    now: () => now,
    models: async () => ({
      defaultModel: 'glm-5.3-flash',
      models: [
        { id: SOL, displayName: 'DroidProxy: GPT 6.1 Sol', custom: true, supportedReasoningEfforts: ['low', 'medium', 'high'], defaultReasoningEffort: 'medium' },
        { id: GROK, displayName: 'DroidProxy: Grok 4.7', custom: true },
        { id: 'glm-5.3-flash', displayName: 'GLM-5.3-Flash', tokenMultiplier: 0.06 },
      ],
    }),
  });
  const text = (await r.call(r.lead, 'team_models')).content as { text: string }[];
  const shown = text.map((c) => c.text).join('\n');
  assert.match(shown, /- ChatGPT \(best of 2 accounts, 1\/1 runnable\): 5-hour 100% left \(resets in 4 h 57 min at [^)]*\d{2}Z\), Weekly 61% left .*; read 40 min ago\n/, 'the plan numbers are in the quota summary, once');
  assert.match(shown, /- Grok \(COOLDOWN, 0\/1 runnable\): .*usage couldn't be read \(timed out\)/);
  assert.match(shown, /\ncustom:droidproxy:gpt-6\.1-sol: DroidProxy: GPT 6\.1 Sol · custom, no Factory credits, plan: ChatGPT, effort low\/medium\*\/high · Pace on this model:/);
  assert.match(shown, /\ncustom:droidproxy:grok-4\.7: DroidProxy: Grok 4\.7 · custom, no Factory credits, plan: Grok · Cannot run: Out of quota, back in 1 h \(Weekly\) · Cooldown resets at: [^\n]*\d{2}Z \(Weekly\)/);
  assert.doesNotMatch(shown, /Subscription usage|Factory usage/, 'models name their plan instead of repeating its numbers');
  void (assert.equal((shown.match(/, plan: /g) ?? []).length, 2, 'GLM is not a subscription model'), assert.match(shown, /\nglm-5\.3-flash: GLM-5\.3-Flash · x0\.06 credits\n/));
  assert.match(shown, /Pace on this model: Weekly ~6% per worker-hour \(about 10 worker-hours left\); measured over 1\.5 worker-hours on this model in the last 7 days, across 2 accounts/);
  assert.match(shown, /- ChatGPT \(best of 2 accounts, 1\/1 runnable\): .* · pace: Weekly ~7\.5% per worker-hour \(about 8\.1 worker-hours left\); measured over 4 worker-hours on all ChatGPT models/);
  assert.match(shown, /\ncustom:droidproxy:gpt-6\.1-sol: .* · Benchmarks: medium\* 46\.3\/52\.1 \$0\.36 · high 50\.3\/55\.4 \$0\.59\n/);
  assert.equal((shown.match(/Benchmark source: Artificial Analysis \(artificialanalysis\.ai\)/g) ?? []).length, 1, 'short Artificial Analysis source attribution is shown once when benchmarks appear');
  assert.doesNotMatch(shown, /still learning:|too little measured use to project/, 'unmeasured pace prose is omitted');
  assert.equal((shown.match(/Benchmarks:/g) ?? []).length, 1, 'only models Artificial Analysis knows get benchmarks');
  const listed = (await r.call(r.lead, 'models_list')).content as { text: string }[];
  void (assert.match(listed.map((c) => c.text).join('\n'), /DroidProxy: GPT 6\.1 Sol · custom, no Factory credits, plan: ChatGPT/), (r.settings.models = [{ id: SOL, note: 'try before factory-billed' }]));
  const restricted = await r.call(r.lead, 'team_models');
  const restrictedText = (restricted.content as { text: string }[]).map((c) => c.text).join('\n');
  void (assert.equal(restricted.body.restricted, true),
  assert.deepEqual(
    restricted.body.models.map((m: { id: string }) => m.id),
    [SOL],
  ));
  assert.match(restrictedText, /^Subscription quotas:\n- ChatGPT \(best of 2 accounts, 1\/1 runnable\):/);
  assert.doesNotMatch(restrictedText, /Grok/, 'disallowed subscription models are omitted from team_models and its quota header');
  void (assert.match(restrictedText, /Settings restrict subagent models to the listed picks\./), assert.match(restrictedText, /Default: none on the allowed list \(pass model explicitly\)\./));
  const quotasOnly = await r.call(r.lead, 'team_models', { only: 'quotas' });
  const quotasOnlyText = (quotasOnly.content as { text: string }[]).map((c) => c.text).join('\n');
  void (assert.match(quotasOnlyText, /^Subscription quotas:\n- ChatGPT/), assert.doesNotMatch(quotasOnlyText, /Grok/), assert.match(quotasOnlyText, /Default: none on the allowed list \(pass model explicitly\)\./));
});
test('team_models prunes learning/unprojectable pace and omits absent cooldown lines', async (t) => {
  const SOL = 'custom:droidproxy:gpt-6.1-sol';
  const CLAUDE = 'custom:droidproxy:claude-sonnet-5-5';
  const now = Date.now();
  const usage: Record<string, ModelUsage> = {
    [SOL]: {
      provider: 'codex',
      accounts: 1,
      windows: [{ name: '5-hour', leftPercent: 100, resetsAt: now + 3_600_000 }],
      at: now,
      pace: { state: 'measured', basis: 'model', workerHours: 0.6, accounts: 1, windows: [{ name: '5-hour', perHour: 0, leftPercent: 100, hoursLeft: null }] },
      providerPace: { state: 'learning', workerHours: 0.1, needHours: 0.5 },
    },
    [CLAUDE]: {
      provider: 'claude',
      accounts: 1,
      windows: [
        { name: '5-hour', leftPercent: 90, resetsAt: now + 3_600_000 },
        { name: 'Weekly', leftPercent: 60, resetsAt: now + 86_400_000 },
      ],
      at: now,
      providerPace: {
        state: 'measured',
        basis: 'provider',
        workerHours: 2.0,
        accounts: 1,
        windows: [
          { name: '5-hour', perHour: 0, leftPercent: 90, hoursLeft: null },
          { name: 'Weekly', perHour: 5, leftPercent: 60, hoursLeft: 12 },
        ],
      },
    },
  };
  const r = await rig(t, {
    usage: (model) => usage[model],
    now: () => now,
    models: async () => ({
      defaultModel: CLAUDE,
      models: [
        { id: SOL, displayName: 'DroidProxy: GPT 6.1 Sol', custom: true },
        { id: CLAUDE, displayName: 'DroidProxy: Sonnet 5.5', custom: true },
      ],
    }),
  });
  const res = await r.call(r.lead, 'team_models');
  assert.doesNotMatch(res.output, /still learning:|too little measured use to project|Pace on this model:/, 'learning and unprojectable pace are omitted');
  void (assert.doesNotMatch(res.output, /Cooldown resets at:/, 'absent cooldowns are omitted'), assert.match(res.output, /Weekly ~5% per worker-hour \(about 12 worker-hours left\)/, 'projectable pace window stays'));
});
test('hiring preserves the literal brief, uses nearest desk and a worktree, and forwards model, effort and from', async (t) => {
  const r = await rig(t);
  const brief = "Don't expand $HOME or `this`.\nRun tests.";
  const result = await r.hire({ brief, model: 'glm-5.3-flash', effort: 'high', from: 'origin/main' });
  assert.equal(result.isError, undefined);
  assert.deepEqual(r.hired[0].slice(0, 6), ['desk-3', 'Nibble', brief, true, { model: 'glm-5.3-flash', effort: 'high' }, 'lead']);
  assert.equal(r.hired[0][6].from, 'origin/main');
  assert.deepEqual(r.fetched, [['lead', 'origin/main']]);
  assert.equal(result.body.worker.task, 'Fix login');
  assert.equal(result.body.worker.worktree.path, path.join(r.dir, '.droid-office/worktrees/sub1'));
  assert.match(result.output, /Pixel.*Desk 3/);
  assert.match(result.output, /team_dismiss/);
  assert.match(result.output, /origin\/main/);
  assert.equal((await r.hire({ worktree: false })).isError, undefined);
  assert.equal(r.hired[1][3], false);
  assert.equal(r.fetched.length, 1);
  assert.match((await r.hire({ worktree: false, from: 'main' })).output, /leave from out/);
  assert.match((await r.hire({ from: '--upload-pack=evil' })).output, /branch, tag or commit/);
});
test('hire refusals are actionable errors and do not take a desk', async (t) => {
  const availability: Record<string, ModelAvailability> = { 'claude-opus-5-5': { state: 'signed-out', provider: 'claude' }, 'glm-5.3-flash': { state: 'ok' } };
  const r = await rig(t, { availability: (model) => availability[model] });
  const blocked = await r.hire();
  void (assert.equal(blocked.isError, true), assert.match(blocked.output, /no Claude account is connected/), assert.match(blocked.output, /retry with an explicit model/), assert.match(blocked.output, /glm-5.3-flash/));
  void (assert.equal(r.hired.length, 0), assert.equal(r.fetched.length, 0), (r.settings.models = [{ id: 'glm-5.3-flash' }]));
  const restricted = await r.hire({ model: 'not-allowed' });
  void (assert.equal(restricted.isError, true), assert.match(restricted.output, /pick an allowed model from team_models \(glm-5\.3-flash\)/));
  const disallowedDefault = await r.hire();
  void (assert.equal(disallowedDefault.isError, true), assert.match(disallowedDefault.output, /default model \(claude-opus-5-5\) isn't on this office's allowed list[\s\S]*\(glm-5\.3-flash\)/));
  void (await r.hire({ model: 'glm-5.3-flash' }), (r.settings.maxPerLead = 1));
  const full = await r.hire({ model: 'glm-5.3-flash' });
  void (assert.equal(full.isError, true), assert.match(full.output, /team_dismiss/), assert.equal(r.hired.length, 1));
  const sub = await r.connect('sub1');
  const tools = (await sub.listTools()).tools.map((tool) => tool.name).filter((name) => !name.startsWith('whiteboard_'));
  void (assert.deepEqual(tools.sort(), ['office_whoami', 'project_read', 'project_report', 'team_board', 'team_note', 'team_report']), assert.equal((await r.call(sub, 'team_hire', { title: 'No', brief: 'No' })).isError, true));
  void (assert.equal((await r.call(sub, 'team_models')).isError, true), assert.equal((await r.call(sub, 'team', { action: 'status' })).isError, true));
  void (assert.equal((await r.call(r.lead, 'team_report', { text: 'No' })).isError, true), (r.settings.on = false), assert.match((await r.hire()).output, /Settings/));
  assert.equal((await r.status()).isError, undefined, 'existing leads can still manage their team');
});
test('status snapshots include work, last report and bounded optional terminals; news drains only for its caller', async (t) => {
  const r = await rig(t);
  void (await r.hire(), await r.hire(), r.set('sub1', 'working', { activity: 'Editing login.ts', activeModel: 'glm-5.3-flash', activeEffort: 'low' }));
  const sub = await r.connect('sub1');
  const other = await r.connect('other');
  const report = await r.call(sub, 'team_report', { text: 'Fixed it.\nCommit abc', question: false });
  void (assert.match(report.output, /Reported to Nibble\./), r.set('sub1', 'done'), r.set('sub2', 'needs_input', { activity: 'Allow this command?' }));
  assert.deepEqual((await r.call(other, 'team', { action: 'status' })).body.news, []);
  const result = await r.status({ name: 'pIxEl', lines: 2, detail: 'full' });
  assert.equal(result.body.workers.length, 1);
  const member = result.body.workers[0];
  void (assert.equal(member.model, 'glm-5.3-flash'), assert.equal(member.effort, 'low'), assert.equal(member.doing, 'Editing login.ts'), assert.equal(member.lastReportText, 'Fixed it.\nCommit abc'));
  void (assert.equal(member.terminal, 'line 1\nline 2'),
  assert.deepEqual(r.tails, [['sub1', 2]]),
  assert.deepEqual(
    result.body.news.map((e: Record<string, unknown>) => e.kind),
    ['report', 'needs_input'],
  ));
  assert.deepEqual((await r.status()).body.news, []);
  void (assert.equal(r.tails.length, 1, 'terminal reads are opt-in'), await r.status({ lines: 0 }), assert.equal(r.tails.length, 1, 'lines: 0 omits terminal reads'), await r.status({ lines: 400 }));
  assert.deepEqual(
    r.tails.slice(1),
    [
      ['sub1', 40],
      ['sub2', 40],
    ],
    'multi-worker lines is capped at 40 per worker when worker is omitted',
  );
  for (const lines of [-1, 401, 1.5]) assert.equal((await r.status({ lines })).isError, true);
  void (r.set('sub1', 'starting'), assert.match((await r.status({ name: 'Pixel', lines: 1 })).output, /no terminal yet/));
  const wrong = await r.status({ name: 'Gizmo' });
  void (assert.equal(wrong.isError, true), assert.match(wrong.output, /isn't one of your subagents/));
});
test('a progress report ends the turn as done, but tells the lead the subagent is not finished and waits on its background work', async (t) => {
  const r = await rig(t);
  void (await r.hire(), r.set('sub1', 'working'));
  const sub = await r.connect('sub1');
  const both = await r.call(sub, 'team_report', { text: 'Waiting', progress: true, question: true });
  void (assert.equal(both.isError, true), assert.match(both.output, /leave progress out/));
  const sent = await r.call(sub, 'team_report', { text: 'Items 1-3 committed. The from-zero rebuild runs in the background (30 to 45 minutes); verification follows.', progress: true });
  assert.equal(sent.isError, undefined);
  assert.equal(sent.body.progress, true);
  r.set('sub1', 'done');

  const full = await r.status({ name: 'Pixel', detail: 'full' });
  const member = full.body.workers[0];
  assert.equal(member.status, 'done', 'its turn really ended');
  assert.equal(member.state, 'done');
  assert.equal(member.lastReportKind, 'progress');
  assert.match(full.output, /Last progress report:\\nItems 1-3 committed/);
  assert.deepEqual(
    full.body.news.map((e: Record<string, unknown>) => [e.kind, e.progress]),
    [['report', true]],
  );
  assert.equal(member.awaitingJob, true);
  const compact = await r.call(r.lead, 'team_status', { verbose: false });
  void (assert.equal(compact.body.workers[0].lastReportKind, 'progress'), assert.equal(compact.body.workers[0].awaitingJob, true), assert.match(compact.output, /Pixel \(sub1\) done \(not finished: awaiting job\)/));
  const got = await r.call(r.lead, 'team_report_get', { worker: 'Pixel' });
  void (assert.equal(got.body.report.progress, true), assert.match(got.output, /Progress report \(not finished\) team:floor:\d+ from Pixel/), r.set('sub1', 'working'), r.set('sub1', 'done'));
  const woken = await r.status({ name: 'Pixel', detail: 'full' });
  void (assert.equal(woken.body.workers[0].lastReportKind, 'progress', 'its last report is still the progress report'), assert.equal(woken.body.workers[0].awaitingJob, undefined));
  assert.doesNotMatch(woken.output, /Not finished/);
  const wokenCompact = await r.call(r.lead, 'team_status', { verbose: false });
  void (assert.equal(wokenCompact.body.workers[0].awaitingJob, undefined), assert.doesNotMatch(wokenCompact.output, /not finished: awaiting job/), r.set('sub1', 'working'));
  const final = await r.call(sub, 'team_report', { text: 'Rebuild passed; all four items done.' });
  void (assert.match(final.output, /Reported to Nibble\./), assert.equal(final.body.progress, undefined), r.set('sub1', 'done'));
  const after = await r.status({ name: 'Pixel', detail: 'full' });
  void (assert.equal(after.body.workers[0].lastReportKind, 'report'), assert.doesNotMatch(after.output, /Not finished/), assert.match(after.output, /Last report:\\nRebuild passed/));
});
test('status delivers questions, finished turns, stops and departures without waiting or duplicating news', async (t) => {
  const r = await rig(t);
  await r.hire();
  const sub = await r.connect('sub1');
  void (assert.match((await r.call(sub, 'team_report', { text: 'Which branch?', question: true })).output, /Asked Nibble/), r.set('sub1', 'done'), r.set('sub1', 'working'), r.set('sub1', 'exited', { exitCode: 1 }));
  void (r.people.delete('sub1'), r.team.onWorkerGone('sub1'), (r.settings.on = false));
  assert.ok(
    (await r.lead.listTools()).tools.some((tool) => tool.name === 'team'),
    'final news remains readable after the last subagent leaves and hiring is off',
  );
  const result = await r.status({ detail: 'full' });
  void (assert.deepEqual(result.body.workers, []),
  assert.deepEqual(
    result.body.news.map((e: Record<string, unknown>) => e.kind),
    ['question', 'done', 'stopped', 'left'],
  ));
  void (assert.match(result.output, /Worker question from Pixel/), assert.match(result.output, /finished its turn without reporting/), assert.match(result.output, /exit code 1/));
  void (assert.match(result.output, /left the floor/), assert.ok(!(await r.lead.listTools()).tools.some((tool) => tool.name === 'team'), 'the former lead loses team access after draining final news'));
  void ((r.settings.on = true), assert.deepEqual((await r.status()).body.news, []), assert.deepEqual(r.prompts, [], 'Wake the lead is off'));
});
test('message and dismiss enforce ownership and give readable delivery and cleanup results', async (t) => {
  const r = await rig(t);
  await r.hire();
  const message = await r.call(r.lead, 'team', { action: 'message', name: 'Pixel', text: 'Use v2.\nKeep $HOME literal.' });
  void (assert.match(message.output, /Sent to Pixel/), assert.match(r.prompts[0][1], /message from your lead Nibble/), assert.match(r.prompts[0][1], /Keep \$HOME literal/), r.set('sub1', 'offline'));
  void (await r.call(r.lead, 'team', { action: 'message', name: 'Pixel', text: 'Continue' }), assert.equal(r.resumed[0][0], 'sub1'), r.set('sub1', 'needs_input', { activity: 'Allow edit?' }));
  void (assert.match((await r.call(r.lead, 'team', { action: 'message', name: 'Pixel', text: 'yes' })).output, /own terminal/), r.set('sub1', 'starting'));
  assert.match((await r.call(r.lead, 'team', { action: 'message', name: 'Pixel', text: 'hi' })).output, /still starting up/);
  for (const args of [{ action: 'message' }, { action: 'dismiss' }, { action: 'message', name: 'Pixel' }, { action: 'message', name: 'Pixel', text: 'hi', lines: 1 }, { action: 'status', text: 'hi' }, { action: 'dismiss', name: 'Gizmo' }])
    assert.equal((await r.call(r.lead, 'team', args)).isError, true);
  const gone = await r.call(r.lead, 'team', { action: 'dismiss', name: 'Pixel' });
  void (assert.match(gone.output, /Sent Pixel home.*Kept its worktree/), assert.equal(r.people.has('sub1'), false));
  const after = (await r.status()).output;
  void (assert.doesNotMatch(after, /Pixel left the floor/), assert.match(after, /No team news/));
});
test('status says when the owner sent a subagent home', async (t) => {
  const r = await rig(t);
  void (await r.hire(), r.team.sendingHome('sub1', 'owner', () => void (r.people.delete('sub1'), r.team.onWorkerGone('sub1'))));
  assert.match((await r.status({ detail: 'full' })).output, /Office status: Pixel was sent home by the owner\./);
});
test('hire reports runtime capacity refusal and non-git worktree guidance', async (t) => {
  const r = await rig(t);
  r.refuse('Every desk is taken: ask the person to send someone home');
  const result = await r.hire();
  void (assert.equal(result.isError, true), assert.match(result.output, /ask the person/));
  const plain = await rig(t, { git: false });
  const noTree = await plain.hire({ worktree: true });
  void (assert.equal(noTree.isError, true), assert.match(noTree.output, /set worktree: false/), assert.equal((await plain.hire({ worktree: false })).isError, undefined));
  assert.equal((await plain.hire()).isError, undefined, 'a non-git floor needs no worktree argument');
});
test("hire without worktree follows the owner's Subagents setting", async (t) => {
  const r = await rig(t);
  void ((r.settings.worktree = false), await r.hire(), assert.equal(r.hired[0][3], false, "Lead's checkout is kept when the lead leaves worktree out"), (r.settings.worktree = true), await r.hire());
  assert.equal(r.hired[1][3], true);
});
test('team tool schemas reject missing text and unsupported values before hiring or delivery', async (t) => {
  const r = await rig(t);
  for (const args of [{ brief: '' }, { title: '' }, { effort: 'huge' }, { worktree: 'true' }, { brief: 'x'.repeat(20_001) }]) assert.equal((await r.hire(args)).isError, true);
  void (assert.equal((await r.call(r.lead, 'team_hire', { brief: 'No title' })).isError, true), assert.equal(r.hired.length, 0), await r.hire());
  const sub = await r.connect('sub1');
  void (assert.equal((await r.call(sub, 'team_report', { text: '' })).isError, true), assert.equal((await r.call(sub, 'team_report', { text: 'Which?', question: 'true' })).isError, true));
  void (assert.equal((await r.call(r.lead, 'team', { action: 'wait' })).isError, true), assert.deepEqual((await r.status()).body.news, []));
});
test('MCP team_report surfaces structured results across status and report_get', async (t) => {
  const r = await rig(t);
  await r.hire();
  const sub = await r.connect('sub1');
  r.set('sub1', 'working');
  const reported = await r.call(sub, 'team_report', {
    text: 'Implemented WorkerResult and ran tests.',
    result: {
      status: 'partial',
      summary: 'Core done; one edge case left',
      artifacts: { prUrl: 'https://github.com/nikships/droid-office/pull/410', prNumber: 410, files: ['src/server/team.ts'] },
      remaining: ['Add edge-case test'],
      conflicts: [{ path: 'src/shared/prompts.ts', hunks: [{ header: '@@ -1,3 +1,3 @@', ours: 'a', theirs: 'b' }] }],
    },
  });
  void (assert.equal(reported.isError, undefined), assert.equal(reported.body.result.status, 'partial'), r.set('sub1', 'done'));
  const compact = await r.call(r.lead, 'team_status', { verbose: false });
  void (assert.equal(compact.body.workers[0].resultStatus, 'partial'), assert.equal(compact.body.workers[0].result, undefined), assert.match(compact.output, /Last report \(partial\)/));
  const got = await r.call(r.lead, 'team_report_get', { worker: 'Pixel' });
  void (assert.equal(got.body.report.result.status, 'partial'), assert.match(got.output, /Result \(partial\): Core done; one edge case left/));
  void (assert.match(got.output, /Remaining: Add edge-case test/), assert.match(got.output, /Conflicts \(1\): src\/shared\/prompts\.ts/), r.set('sub1', 'working'));
  await r.call(sub, 'team_report', {
    text: 'All tests passing and conflict resolved.',
    result: { status: 'ok', summary: 'All checks green', artifacts: { prUrl: 'https://github.com/nikships/droid-office/pull/410', prNumber: 410, files: ['src/server/team.ts', 'tests/team.test.ts'] } },
  });
  r.set('sub1', 'done');
  const fullStatus = await r.call(r.lead, 'team_status', { detail: 'full' });
  void (assert.equal(fullStatus.body.workers[0].result.status, 'ok'), r.set('sub1', 'working', { pr: { number: 409, url: 'https://github.com/nikships/droid-office/pull/409' } }));
  const mcpTopUrl = await r.call(sub, 'team_report', { text: 'New PR', prUrl: 'https://github.com/nikships/droid-office/pull/413' });
  void (assert.equal(mcpTopUrl.body.result.artifacts.prNumber, 413), assert.equal((await r.call(r.lead, 'team_status', { include: ['reports'] })).body.workers[0].result.artifacts.prNumber, 413));
  const mcpArtifactUrl = await r.call(sub, 'team_report', { text: 'New PR via artifacts', result: { status: 'ok', summary: 'Artifacts URL', artifacts: { prUrl: 'https://github.com/nikships/droid-office/pull/414' } } });
  void (assert.equal(mcpArtifactUrl.body.result.artifacts.prNumber, 414), assert.equal((await r.call(r.lead, 'team_report_get', { worker: 'Pixel' })).body.report.result.artifacts.prNumber, 414));
});
test('Office MCP authenticates SSH workers without exposing local hiring or file operations', async (t) => {
  const r = await rig(t);
  r.people.set('remote', worker('remote', { name: 'Remote', ssh: { computerId: 'computer-1', computerName: 'orb', cwd: '/remote/checkout' } }));
  const client = await r.connect('remote');
  const tools = await client.listTools();
  void (assert.equal(
    tools.tools.some((tool) => tool.name === 'team_hire'),
    false,
  ),
  assert.equal(
    tools.tools.some((tool) => tool.name === 'whiteboard_card'),
    true,
  ));
  const who = await r.call(client, 'office_whoami');
  void (assert.equal(who.isError, undefined), assert.equal(who.body.canHire, false), assert.equal(who.body.cwd, '/remote/checkout'), assert.equal(who.body.cardFolder, undefined));
  assert.doesNotMatch(who.output, /Card folder/);
  const hire = await r.call(client, 'team_hire', { title: 'Nested', brief: 'Must not run locally.' });
  void (assert.equal(hire.isError, true), assert.equal(hire.body.code, 'permission_denied'), assert.equal(r.hired.length, 0));
  const card = await r.call(client, 'whiteboard_card', { action: 'create', title: 'Remote report', source: { markdown: '# Remote report\nVerified over SSH.' } });
  assert.equal(card.isError, undefined);
  const file = await r.call(client, 'whiteboard_card', { action: 'create', title: 'Remote file', source: { path: 'report.md' } });
  void (assert.equal(file.isError, true), assert.match(file.output, /cannot read remote files/));
  const apply = await r.call(client, 'whiteboard_apply', { ops: [{ op: 'card.linkTo', card: 'card-1', path: '/remote/checkout/report.html' }] });
  void (assert.equal(apply.isError, true), assert.match(apply.output, /cannot read files from the remote checkout/));
});
