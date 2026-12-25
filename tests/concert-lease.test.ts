import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import * as score from '../src/client/world/bliss/score.js';
import { look, type Act } from '../src/client/world/concert/act.js';
import { Lease } from '../src/client/world/concert/office/lease.js';
import { host, idleRenderer } from './helpers/concert.js';
import { loadModelsFromDisk } from './helpers/models.js';

loadModelsFromDisk();
const { direct } = await import('../src/client/world/concert/director.js');

const noop = () => {};
const failure = new Error('lights out');

function stage() {
  const scene = new THREE.Scene();
  const lamp = new THREE.PointLight();
  const cloth = new THREE.MeshBasicMaterial();
  const desk = new THREE.Mesh(new THREE.BoxGeometry(), cloth);
  scene.add(lamp, desk);
  const lease = new Lease();
  const set = {
    begin() {
      lease.set(lamp, 'intensity', 0);
      lease.set(desk, 'material', new THREE.MeshBasicMaterial());
    },
    end: () => lease.restore(),
  };
  const gi = { paused: false };
  const renderer = {
    ...idleRenderer(),
    getContext: () => ({ fenceSync: () => null }),
    compileAsync: async () => {},
  };
  const size = { width: 320, height: 240 };
  const remaster = {
    ...host.remaster,
    sizes: () => ({ render: size, output: size }),
    gi,
    resolution: 1,
    composite: (_vertex: string, _fragment: string, uniforms: Record<string, THREE.IUniform>) => new THREE.ShaderMaterial({ uniforms }),
    renderInto: noop,
    finish: noop,
    concertForeground: noop,
  };
  const act: Act = {
    id: 'desk',
    scene,
    look: look(),
    spawn: () => ({ at: new THREE.Vector3() }),
    focus: (_, out) => out.set(0, 0, -5),
    venue: () => ({ ground: () => 0 }),
    update: set.begin,
    drawn: set.end,
    dispose: noop,
  };
  const clock = { currentTime: 1 };
  let freed = false;
  const build = (breakKit = false) =>
    direct(
      {
        order: [{ id: act.id, from: 1, title: 'Desk', make: () => act, seam: 'cut', lead: 0, tail: 0 }],
        score,
        end: 2,
        shadows: false,
        throwable: () => ({ group: new THREE.Group(), show: noop, dispose: () => void (freed = true) }),
        kit: async () => {
          if (breakKit) throw failure;
          return { dispose: noop };
        },
      },
      { ...host, renderer, workers: [], remaster } as never,
      clock,
      { soft: false },
    );
  function restored() {
    assert.equal(lamp.intensity, 1);
    assert.equal(desk.material, cloth);
    assert.deepEqual(scene.children, [lamp, desk]);
    assert.equal(gi.paused, false);
    assert.equal(renderer.shadowMap.enabled, true);
    assert.ok(freed);
  }
  return { act, set, remaster, build, restored };
}

test('a kit that fails before the first rehearsal releases the parts built so far', async () => {
  const { build, restored } = stage();
  await assert.rejects(build(true), failure);
  restored();
});

for (const point of ['rehearsal', 'update', 'draw']) {
  test(`the director gives the office back when ${point} throws after set.begin()`, async () => {
    const { act, set, remaster, build, restored } = stage();
    const broken = () => {
      set.begin();
      throw failure;
    };
    if (point === 'rehearsal') {
      act.update = broken;
      await assert.rejects(build(), failure);
    } else {
      const show = await build();
      show.step(0.01);
      if (point === 'update') act.update = broken;
      else
        remaster.renderInto = () => {
          throw failure;
        };
      assert.throws(() => show.draw(), failure);
      show.dispose();
    }
    restored();
  });
}
