import assert from 'node:assert/strict';
import test from 'node:test';
import { applyProjectCanvas, parseCanvasRequest, projectCanvasData } from '../src/shared/project-canvas.js';
import type { Project } from '../src/shared/projects.js';

function project(): Project {
  return {
    id: 'one',
    floorId: 'shared',
    leadId: 'lead',
    name: 'Editor',
    goal: 'Keep edits offline',
    status: 'active',
    archived: false,
    goalRevision: 1,
    revision: 3,
    createdAt: 1,
    updatedAt: 2,
    members: [{ workerId: 'a', assignment: 'Sync', status: 'blocked', dependencies: ['b'], evidence: 'Lost text after reconnect' }],
    history: [{ at: 2, kind: 'decision', text: 'Retain until sent' }],
    data: {},
    canvases: [],
  };
}

test('restoring source creates a new revision without rolling back work or losing newer views', () => {
  const p = project();
  applyProjectCanvas(p, { kind: 'publish', html: '<input data-key="edit">' });
  p.revision++;
  applyProjectCanvas(p, { kind: 'save', key: 'edit', value: 'unfinished' });
  p.revision++;
  applyProjectCanvas(p, { kind: 'publish', html: '<svg></svg>' });
  p.revision++;
  const reopened = JSON.parse(JSON.stringify(p)) as Project;
  applyProjectCanvas(reopened, { kind: 'restore', revision: 4 });
  const restored = { revision: 7, html: '<input data-key="edit">' };
  assert.deepEqual(reopened, { ...p, canvas: restored, canvases: [...p.canvases, restored] });
  assert.deepEqual(reopened.data, { edit: 'unfinished' });
});

test('publication rejects a decision masquerading as an options widget without replacing the working canvas', () => {
  const p = project();
  const working = `<button data-key="hold">Hold</button><script>
    const choose = text => canvas.decision(text);
    canvas.onEvent = e => { if (e.type === 'click' && e.key === 'hold') choose('Hold replies'); };
  </script>`;
  applyProjectCanvas(p, { kind: 'publish', html: working });
  p.revision++;
  const before = structuredClone(p);
  for (const script of [
    `canvas.decision({ question: 'After reconnect?', options: [{ id: 'automatic' }, { id: 'manual' }] });`,
    `canvas.decision('Automatic');`,
    `canvas.onEvent = e => canvas.decision ( { question: 'When?', options: [] } );`,
    `canvas.save('mode', 'manual');`,
  ]) {
    const html = `<textarea data-key="notes"></textarea><p>Pick a mode below.</p><script>${script}</script>`;
    assert.throws(() => applyProjectCanvas(p, { kind: 'publish', html }), /canvas\.onEvent/);
    assert.deepEqual(p, before);
  }
  applyProjectCanvas(p, { kind: 'publish', html: '<p>Documentation: canvas.decision({}) is invalid.</p>' });
});

test('publication requires handler assignment even for local interactions without project writes', () => {
  const p = project();
  const publish = (script: string) => applyProjectCanvas(p, { kind: 'publish', html: `<button data-key="auto">Auto</button><script>${script}</script>` });
  publish(`canvas.onEvent = event => { if (event.type === 'click') canvas.render(event.key); };`);
  p.revision++;
  const before = structuredClone(p);
  for (const script of [`canvas.onEvent(function (event) { canvas.render(event.key); });`, `canvas . onEvent (event => canvas.decision(event.key));`]) {
    assert.throws(() => publish(script), /canvas\.onEvent = event =>/);
    assert.deepEqual(p, before);
  }
});

test('the bridge exposes assignment evidence but no host fields or authority to manage a project', () => {
  const p = project();
  Object.assign(p.members[0], { token: 'private' });
  Object.assign(p.history[0], { path: '/private' });
  applyProjectCanvas(p, { kind: 'publish', html: 'private source' });
  const snapshot = projectCanvasData(p);
  assert.equal(snapshot.members[0].evidence, 'Lost text after reconnect');
  assert.doesNotMatch(JSON.stringify(snapshot), /private|floorId|leadId|canvases/);
  for (const kind of ['publish', 'restore', 'message', 'hire', 'archive']) assert.equal(parseCanvasRequest({ kind, revision: 4, html: 'replacement' }), undefined);
  assert.deepEqual(parseCanvasRequest({ kind: 'decision', projectId: 'two', text: '  Keep local  ', workerId: 'b' }), { kind: 'decision', text: 'Keep local' });
});

test('rejected writes leave source, data and history intact, including UTF-8 and aggregate limits', () => {
  const p = project();
  applyProjectCanvas(p, { kind: 'publish', html: '🟢'.repeat(65536) });
  applyProjectCanvas(p, { kind: 'save', key: 'edit', value: '文'.repeat(64000) });
  const before = structuredClone(p);
  for (const invalid of [
    { kind: 'publish', html: `${'🟢'.repeat(65536)}a` },
    { kind: 'restore', revision: 42 },
    { kind: 'decision', text: '  ' },
    { kind: 'save', key: 'extra', value: '文'.repeat(30000) },
    { kind: 'save', key: '__proto__', value: 'bad' },
    { kind: 'save', key: 'edit', value: {} },
  ]) {
    assert.throws(() => applyProjectCanvas(p, invalid));
    assert.deepEqual(p, before);
  }
});
