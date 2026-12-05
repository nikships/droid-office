import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OWNER_AUTHOR, applyOps, emptyBoard, type Op } from '../src/shared/whiteboard.js';
import type { WhiteboardRendererStatus } from '../src/shared/protocol.js';
import { WhiteboardStore, renderInfo, type PinnedCard } from '../src/server/whiteboard.js';
import { CANVAS_MARGIN, RenderEngine, canvasPlan, capRenderMediaRange, type Capture, type CaptureOptions, type FloorRenderer, type RenderEngineOptions } from '../src/server/whiteboard-render.js';

const AGENT = { kind: 'worker', id: 'w1', name: 'Pixel', color: '#ff8800' } as const;
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** A store on a fresh folder with a floor of `engine`, recording what the floor hears. */
function rig(t: { after(fn: () => unknown): void }, opts: RenderEngineOptions) {
  const root = mkdtempSync(path.join(tmpdir(), 'droid-office-wb-render-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const statuses: WhiteboardRendererStatus[] = [];
  const engine = new RenderEngine({ launch: async () => ({}) as never, ...opts, onStatus: (s) => statuses.push(s) });
  const rendered: string[] = [];
  let store: WhiteboardStore | undefined;
  const floor = engine.floor('f1', { onRendered: (id) => rendered.push(id), resolveMarks: (id, key, marks) => store?.resolveMarks(id, key, marks) });
  store = new WhiteboardStore(root, { renderer: floor });
  const s = store;
  t.after(async () => {
    s.stop();
    await engine.close();
  });
  const epoch = s.issueEpoch();
  let seq = 0;
  const apply = (actor: 'owner' | 'agent', ...ops: Op[]) => {
    const r = s.apply({ epoch, seq: ++seq, ops }, actor === 'owner' ? OWNER_AUTHOR : AGENT, actor === 'owner' ? 'window' : 'agent');
    assert.equal(r.kind, 'ack', JSON.stringify(r));
  };
  return { root, store: s, engine, floor: floor as FloorRenderer, statuses, rendered, apply };
}

const page = (card: string, html: string): Op => ({ op: 'card.create', card, kind: 'html', title: card, content: { load: { html } } }) as unknown as Op;

function fakeCapture() {
  const calls: { card: string; rev: number; signal: AbortSignal }[] = [];
  const gates = new Map<number, Promise<void>>();
  const capture = async (pin: PinnedCard, o: CaptureOptions): Promise<Capture> => {
    calls.push({ card: pin.card.id, rev: pin.rev, signal: o.signal });
    await (gates.get(pin.rev) ?? Promise.resolve());
    return { width: 1280, height: 100, tiles: [PNG1], tileHeight: 2048, thumb: PNG1, marks: [], verdicts: [] };
  };
  return { capture, calls, gates };
}

test('a slow old render never overwrites a newer image, and a read gets its own snapshot', async (t) => {
  const fake = fakeCapture();
  const { store, apply, floor, rendered } = rig(t, { capture: fake.capture, debounceMs: 10_000 });
  apply('agent', page('a', '<p>a</p>'));
  let slowDone!: () => void;
  fake.gates.set(
    1,
    new Promise<void>((r) => {
      slowDone = r;
    }),
  );
  const old = store.pin('a')!;
  const slow = floor.render(old, { timeoutMs: 10_000 });
  apply('owner', { op: 'state.set', card: 'a', path: ['x'], value: 1 });
  const fresh = store.pin('a')!;
  const quick = await floor.render(fresh, { timeoutMs: 10_000 });
  assert.equal(quick.ok && quick.image.rev, 2);
  slowDone();
  const late = await slow;
  assert.equal(late.ok && late.image.rev, 1, 'the read still gets the image of its own snapshot');
  assert.equal(floor.latest('a').image?.rev, 2, 'the newer image stays the latest');
  old.release();
  fresh.release();

  const again = store.pin('a')!;
  const calls = fake.calls.length;
  const cached = await floor.render(again, { timeoutMs: 1000 });
  again.release();
  assert.equal(cached.ok && cached.image.rev, 2);
  assert.equal(fake.calls.length, calls);
  assert.deepEqual(renderInfo(floor, store.board.cards[0], 'a'), { rev: 2, at: floor.latest('a').image!.at, current: true });
  assert.ok(rendered.includes('a'));
});

test("a render's verdict on detached marks goes to the board, only while the card still looks like it", async (t) => {
  let verdict = true;
  const capture = async (pin: PinnedCard): Promise<Capture> => ({
    width: 1280,
    height: 100,
    tiles: [PNG1],
    tileHeight: 2048,
    marks: [],
    verdicts: pin.card.stickies.map((s) => ({ id: s.id, detached: verdict })),
  });
  const { store, apply, floor } = rig(t, { capture, debounceMs: 10_000 });
  apply('agent', page('a', '<p id="x">a</p>'), { op: 'sticky.add', card: 'a', id: 's1', anchor: { kind: 'element', selector: '#gone', offset: { x: 0, y: 0 }, point: { x: 5, y: 5 } }, text: 'hi' });
  const rev = store.board.rev;
  const p = store.pin('a')!;
  await floor.render(p, { timeoutMs: 5000 });
  assert.equal(store.board.cards[0].stickies[0].detached, true);
  assert.equal(store.board.rev, rev + 1, 'one marks.resolve batch');
  const p2 = store.pin('a')!;
  await floor.render(p2, { timeoutMs: 5000 });
  assert.equal(store.board.rev, rev + 1);
  verdict = false;
  apply('owner', { op: 'state.set', card: 'a', path: ['x'], value: 1 });
  await floor.render(p, { timeoutMs: 5000 });
  assert.equal(store.board.cards[0].stickies[0].detached, true);
  p.release();
  p2.release();
  assert.equal(store.resolveMarks('nope', p.key, [{ id: 's1', detached: false }]), undefined);
});

test('canvasPlan places marks with the renderer margin, not the window fit', () => {
  let board = emptyBoard();
  const applied = applyOps(
    board,
    [
      { op: 'card.create', card: 'c', kind: 'canvas', title: 'Sketch' },
      { op: 'sticky.add', card: 'c', id: 's1', anchor: { kind: 'point', point: { x: 100, y: 100 } }, box: { w: 200, h: 160 }, color: 'pink', text: 'one' },
      { op: 'sticky.add', card: 'c', id: 's2', anchor: { kind: 'point', point: { x: 600, y: 400 } }, box: { w: 200, h: 160 }, color: 'blue', text: 'two' },
    ],
    OWNER_AUTHOR,
    1,
    1,
  );
  assert.equal(applied.ok, true);
  if (!applied.ok) return;
  board = applied.board;
  const plan = canvasPlan(board.cards[0]);
  assert.deepEqual({ x: plan.x, y: plan.y, w: plan.w, h: plan.h }, { x: 100 - CANVAS_MARGIN, y: 100 - CANVAS_MARGIN, w: 700 + 2 * CANVAS_MARGIN, h: 460 + 2 * CANVAS_MARGIN });
  assert.equal(CANVAS_MARGIN, 48);
  assert.deepEqual(
    plan.marks.map((m) => [m.id, m.x, m.y, m.w, m.h]),
    [
      ['s1', CANVAS_MARGIN, CANVAS_MARGIN, 200, 160],
      ['s2', CANVAS_MARGIN + 500, CANVAS_MARGIN + 300, 200, 160],
    ],
  );
  assert.deepEqual(canvasPlan({ ...board.cards[0], stickies: [], threads: [], pictures: [] }), { x: 0, y: 0, w: 1280, h: 800, scale: 1, marks: [] });
});

test('capRenderMediaRange bounds open-ended video Range headers to 2 MiB chunks', () => {
  const twoMb = 2 * 1024 * 1024;
  assert.equal(capRenderMediaRange(undefined, 'video/mp4'), `bytes=0-${twoMb - 1}`);
  assert.equal(capRenderMediaRange('bytes=0-', 'video/mp4'), `bytes=0-${twoMb - 1}`);
  assert.equal(capRenderMediaRange('bytes=1000-', 'audio/ogg'), `bytes=1000-${1000 + twoMb - 1}`);
  assert.equal(capRenderMediaRange('bytes=100-499', 'video/mp4'), 'bytes=100-499');
  assert.equal(capRenderMediaRange('bytes=0-', 'text/html'), 'bytes=0-');
  assert.equal(capRenderMediaRange(undefined, 'image/png'), undefined);
});
