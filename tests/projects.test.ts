import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ProjectAgents } from '../src/server/project-agents.js';
import { ProjectStore } from '../src/server/projects.js';
import { createHttpHandler } from '../src/server/server-runtime/http.js';
import { applyProjectCanvas } from '../src/shared/project-canvas.js';

test('Project owner edits require the current revision, survive restart and never cross same-floor projects', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'projects-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new ProjectStore(dir);
  const agents = new ProjectAgents(store, () => undefined);
  const lead = { name: 'Offline drafts', goal: 'Keep edits', floorId: 'home', leadId: 'one', members: [] };
  const first = store.create(lead);
  const other = store.create({ ...lead, leadId: 'two' });
  const handler = createHttpHandler({ projects: agents, cfg: { trustProxy: false }, companion: { on: true }, access: () => ({ ok: true }) } as unknown as Parameters<typeof createHttpHandler>[0]);
  const server = createServer(handler).listen(0, '127.0.0.1');
  t.after(() => {
    server.close();
  });
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const url = `${origin}/api/projects`;
  const post = async (type: string, fields: Record<string, unknown> = {}, status = 200, from = origin) => {
    const body = JSON.stringify({ type, revision: store.get(first.id)!.revision, ...fields });
    const response = await fetch(`${url}/${first.id}`, { method: 'POST', headers: { origin: from }, body });
    assert.equal(response.status, status, await response.text());
  };
  const tag = (await fetch(url)).headers.get('etag')!;
  const poll = () => fetch(url, { headers: { 'if-none-match': tag } });
  assert.equal((await poll()).status, 304);
  await post('archive', {}, 403, 'https://other.example');
  await post('review', {}, 400);
  await post('accept', {}, 400);
  assert.deepEqual(store.get(first.id), first);
  store.update(first.id, (p) => {
    applyProjectCanvas(p, { kind: 'publish', html: '<b>Editor</b>' });
  });
  assert.equal((await poll()).status, 200);
  await post('canvas', { action: { kind: 'publish', html: 'unauthorized' } }, 400);
  await post('canvas', { action: { kind: 'save', key: 'draft', value: 'first wording' } });
  const long = `${'a'.repeat(63996)}tail`;
  await post('canvas', { action: { kind: 'save', key: 'draft', value: long } });
  await post('canvas', { action: { kind: 'save', key: 'draft', value: 'wording' } });
  assert.ok((await (await fetch(url)).text()).length < 4096);
  assert.ok(readFileSync(join(dir, 'projects.json')).length < 4096);
  assert.equal((await fetch(`${url}/${other.id}/history/2`)).status, 404);
  assert.deepEqual(await (await fetch(`${url}/${first.id}/history/2`)).json(), { text: `Saved draft at revision 4\n${long}` });
  const leadReview = () =>
    store.update(first.id, (p) => {
      p.status = 'review';
      p.history.push({ kind: 'review', text: 'Verified the current workspace', workerId: p.leadId, at: Date.now() });
    });
  leadReview();
  await post('canvas', { action: { kind: 'decision', text: 'Preserve wording on reconnect' } });
  await post('accept', {}, 400);
  await post('goal', { revision: 2, goal: 'overwrite' }, 409);
  await post('goal', { name: 'New brief', goal: 'Allow offline editing' });
  leadReview();
  await post('revise', { text: 'Include reconnect' });
  await post('review', {}, 400);
  await post('accept', {}, 400);
  leadReview();
  await post('accept');
  await post('archive');
  await post('reopen', {}, 400);
  await post('restore');
  assert.equal(store.get(first.id)?.status, 'accepted');
  await post('reopen');
  await post('archive');
  await post('restore');
  assert.equal(store.get(first.id)?.status, 'paused');
  await post('message', { text: 'blocked' }, 400);
  await post('resume');
  store.update(first.id, (draft) => applyProjectCanvas(draft, { kind: 'publish', html: '<b>New page</b>' }));
  assert.doesNotMatch(await (await fetch(url)).text(), /<b>(Editor|New page)<\/b>/);
  assert.doesNotMatch(readFileSync(join(dir, 'projects.json'), 'utf8'), /<b>(Editor|New page)<\/b>/);
  assert.equal((await fetch(`${url}/${other.id}/canvases/2`)).status, 404);
  assert.deepEqual(await (await fetch(`${url}/${first.id}/canvases/2`)).json(), { revision: 2, html: '<b>Editor</b>' });
  await post('restoreCanvas', { canvasRevision: 999, html: 'spoof' }, 400);
  await post('restoreCanvas', { canvasRevision: 2 });
  const reopened = new ProjectStore(dir);
  assert.equal(reopened.historyText(first.id, 2), `Saved draft at revision 4\n${long}`);
  assert.equal(reopened.canvas(first.id, 2)?.html, '<b>Editor</b>');
  const p = reopened.get(first.id)!;
  assert.equal(p.status, 'active');
  assert.equal(p.name, 'New brief');
  assert.equal(p.goalRevision, 2);
  assert.equal(reopened.canvas(p.id, p.canvas?.revision)?.html, '<b>Editor</b>');
  assert.equal(p.data.draft, 'wording');
  assert.ok(p.history.some((e) => e.kind === 'save' && e.text.endsWith('\nfirst wording')));
  assert.deepEqual(
    p.history.filter((e) => e.kind === 'goal' || e.kind === 'decision').map((e) => e.text),
    ['Keep edits', 'Preserve wording on reconnect', 'Allow offline editing'],
  );
  assert.deepEqual(reopened.get(other.id), other);
  await post('message', { text: 'Keep the offline copy' }, 400);
  assert.deepEqual(
    new ProjectStore(dir)
      .get(first.id)
      ?.history.slice(-2)
      .map((event) => event.kind),
    ['message', 'delivery_error'],
  );
});

test('Duplicate staffing and aborted edits never replace a saved project; corrupt files are not silently reset', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'project-store-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new ProjectStore(dir);
  const input = { name: 'Test', goal: 'Original goal', floorId: 'a', leadId: 'manager', members: [{ workerId: 'worker', assignment: 'Test' }] };
  const p = store.create(input);
  assert.throws(() => store.create({ ...input, leadId: 'worker', members: [] }), /one project/);
  assert.throws(
    () =>
      store.update(p.id, (draft) => {
        draft.goal = 'partial';
        throw new Error('abort');
      }),
    /abort/,
  );
  store.list()[0]!.members.length = 0;
  assert.deepEqual(store.forWorker('worker'), p);
  assert.deepEqual(new ProjectStore(dir).list(), [p]);
  const path = join(dir, 'projects.json');
  writeFileSync(path, '[{');
  assert.throws(() => new ProjectStore(dir).create(input), /Recover/);
  assert.equal(readFileSync(path, 'utf8'), '[{');
});
