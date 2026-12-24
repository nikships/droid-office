import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import type { Night } from '../src/client/world/bliss/ex/night.js';
import { loadModelsFromDisk } from './helpers/models.js';

loadModelsFromDisk();
const { buildCopies } = await import('../src/client/world/bliss/performer/copies.js');
const { buildCage } = await import('../src/client/world/bliss/ex/cage.js');
const { buildSmoke, heart } = await import('../src/client/world/bliss/ex/smoke.js');

test('a BLISS copy keeps dancing for as long as it is left, without a jump where its loop joins', async () => {
  const moves = ['groove', 'walk', 'jump'] as const;
  const copies = await buildCopies(2, moves);
  const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: '', fragmentShader: '' };
  (copies.mesh.material as THREE.Material).onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
  const { data, width, height } = shader.uniforms.bones.value.image as { data: Float32Array; width: number; height: number };
  const state = copies.mesh.geometry.getAttribute('copyState');
  const matrix = new THREE.Matrix4();

  const loop = height / moves.length;
  const bone = (row: number, texel: number) => data.subarray((row * width + texel) * 4, (row * width + texel) * 4 + 4);
  /** How far any bone turns or travels between two frames of the bank. */
  const moved = (a: number, b: number) => {
    let most = 0;
    for (let texel = 0; texel < width; texel++) most = Math.max(most, Math.hypot(...bone(a, texel).map((value, i) => value - bone(b, texel)[i])));
    return most;
  };
  for (const [m, move] of moves.entries()) {
    copies.set(0, { matrix, move, beat: 20.3 });
    copies.set(1, { matrix, move, beat: 20.3 + 48 });
    assert.equal(state.getX(0), state.getX(1), `${move}: a copy forgets where it was after three loops`);
    assert.ok(Math.floor(state.getX(0) / loop) === m, `${move}: plays another move`);
    const steps = Array.from({ length: loop - 1 }, (_, f) => moved(m * loop + f, m * loop + f + 1));
    assert.ok(Math.max(...steps) > 0.01, `${move}: stands still`);
    const join = moved(m * loop + loop - 1, m * loop);
    assert.ok(join <= Math.max(...steps) * 1.25, `${move}: jumps ${join} where it loops, ${Math.max(...steps)} elsewhere`);
  }
  assert.throws(() => copies.set(0, { matrix, move: 'sleep', beat: 0 }), /not built with/);
  copies.commit(9, 0);
  assert.equal(copies.mesh.count, 2);
  copies.dispose();
});

test('the BLISS selection box puts a handle on every corner, whichever way it is drawn', () => {
  const cage = buildCage({ thick: 0.013, handle: 0.075 });
  const [a, b] = [new THREE.Vector3(4, 0, -2), new THREE.Vector3(-1, 6, 3)];
  const handles = cage.group.children.find((part): part is THREE.InstancedMesh => part instanceof THREE.InstancedMesh && part.count === 8)!;
  const corners = () => {
    const matrix = new THREE.Matrix4();
    return Array.from({ length: 8 }, (_, i) => {
      handles.getMatrixAt(i, matrix);
      return new THREE.Vector3().setFromMatrixPosition(matrix).toArray().join();
    }).sort();
  };
  const wanted = [a.x, b.x].flatMap((x) => [a.y, b.y].flatMap((y) => [a.z, b.z].map((z) => [x, y, z].join()))).sort();
  cage.update(a, b, 1, 0);
  assert.deepEqual(corners(), wanted);
  cage.update(b, a, 1, 0);
  assert.deepEqual(corners(), wanted);
  cage.update(a, a, 1, 0);
  assert.equal(cage.group.visible, false);
});

test('the BLISS rocket smoke gathers into a heart, lets go, and is always drawn from the back', () => {
  const night = { uniforms: { uGrain: { value: null } } } as unknown as Night;
  const middle = new THREE.Vector3(0, 40, -30);
  const facing = new THREE.Vector3(0, 0, 1);
  const smoke = buildSmoke(night, { pad: new THREE.Vector3(), heart: middle, size: 8, facing });
  const camera = new THREE.Vector3(0, 2, 12);
  const outline = Array.from({ length: 400 }, (_, i) => heart(i / 400).multiplyScalar(8));
  const plume = (age: number, k: number, loose: number) => {
    smoke.update({ age, heart: k, loose, jet: new THREE.Vector3(0, 90, -30), power: 1, camera, time: age });
    const place = smoke.mesh.geometry.getAttribute('place');
    const puffs = Array.from({ length: place.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(place, i));
    for (let i = 1; i < puffs.length; i++) assert.ok(puffs[i].distanceTo(camera) <= puffs[i - 1].distanceTo(camera) + 1e-3, 'a far puff is drawn over a near one');
    return puffs.filter((puff) => puff.y > 25);
  };
  /** The share of the puffs that are on the heart's outline. */
  const shaped = (puffs: THREE.Vector3[]) =>
    puffs.filter((puff) => {
      const x = (puff.x - middle.x) * new THREE.Vector3(0, 1, 0).cross(facing).x;
      return Math.min(...outline.map((at) => Math.hypot(at.x - x, at.y - (puff.y - middle.y)))) < 1;
    }).length / puffs.length;
  smoke.update({ age: -1, heart: 0, loose: 0, jet: new THREE.Vector3(), power: 0, camera, time: 0 });
  assert.equal(smoke.mesh.visible, false);
  const [column, valentine, gone] = [shaped(plume(2, 0, 0)), shaped(plume(2.5, 1, 0)), shaped(plume(4, 1, 1.5))];
  assert.ok(valentine > 0.7, `only ${valentine} of the heart is a heart`);
  assert.ok(column < 0.4 && gone < 0.4, `a heart too early (${column}) or too late (${gone})`);
});
