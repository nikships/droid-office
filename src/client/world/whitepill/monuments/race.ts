import * as THREE from 'three';
import { PALETTE } from '../act';
import type { Cue } from '../score';
import { seeded, thud } from '../stage/kit';
import type { Assets } from './assets';
import { cloth } from './cloth';
import { flurry } from './flurry';
import { newTurn } from './materials';
import { exp, max, sin } from './motion';
import type { Monument } from './monument';
import { cheer, Troupe, type Place, type Pose } from './troupe';

const RUNNERS = 15;
const COATS = ['#ee6018', '#35c6e6', '#a673ff', '#ff6399', '#9fd65a', '#ffc861', '#e8e4da', '#4d7cff'];
const TAPE = { z: 7.5, y: 2.1, half: 7.2 };
const STRIDE = 7.4;

/** The gate at the end of days, which is a finish line. */
export function buildGate({ quarry, prints, model }: Assets) {
  const group = new THREE.Group();
  group.name = 'race';
  const turn = newTurn(34);
  group.add(model('race', { Basalt: quarry.stone(turn, { scale: 1.6 }), Inlay: quarry.inlay(turn) }));

  const banner = cloth(quarry, 18.2, 4.6, 'banner', { map: prints.finish });
  banner.mesh.position.set(0, 24.7, 3.2);
  group.add(banner.mesh);
  const batten = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 18.6, 16).rotateZ(Math.PI / 2), quarry.paint({ color: '#7c4a22', roughness: 0.5, baked: false }));
  batten.position.set(0, 24.75, 3.2);
  group.add(batten);

  const pole = quarry.paint({ color: '#2b2025', roughness: 0.45, metalness: 0.4, baked: false });
  const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.2, 0.26, 25, 14).translate(0, 12.5, 0), pole, 2);
  const flags = [-1, 1].map((side) => {
    poles.setMatrixAt((side + 1) / 2, new THREE.Matrix4().makeTranslation(side * 16.86, 0.5, 8.9));
    const flag = cloth(quarry, 9.6, 5.8, 'flag', { checks: true });
    flag.mesh.position.set(side * 16.86, 25.2, 8.9);
    // Both flags fly outward, so the gate stays symmetrical.
    flag.mesh.rotation.y = side < 0 ? Math.PI : 0;
    group.add(flag.mesh);
    return flag;
  });
  poles.castShadow = true;
  group.add(poles);

  const confetti = flurry(quarry, { shape: 'paper', count: 620, colors: [PALETTE.red, PALETTE.blue, PALETTE.white, PALETTE.gold, PALETTE.white], box: [30, 1, 3], size: 0.3, throw: [9, 6], fall: 2.6, over: 0.5, seed: 4 });
  confetti.mesh.position.set(0, 9, 9);
  const embers = flurry(quarry, { shape: 'spark', count: 160, colors: ['#ff3a12', '#ff7a2a'], box: [30, 2, 14], size: 0.11, throw: [1.2, 3], fall: -2.4, over: 6, loop: 6, seed: 8 });
  embers.mesh.position.set(0, 0, 6);
  group.add(confetti.mesh, embers.mesh);

  return {
    group,
    /** `turned` is stone to finish line, `out` the banner and flags unrolled, `since` seconds since the tape broke. */
    show(cue: Cue, turned: number, out: number, since: number) {
      turn.turn.value = turned;
      turn.ember.value = 0.65 + 0.5 * cue.bass + 0.35 * sin(cue.time * 3.1);
      banner.set(out, cue.time);
      for (const flag of flags) flag.set(out, cue.time);
      embers.set(cue.time, 1 - turned);
      confetti.set(since, 1);
    },
    /** Moves the burst to whoever broke the tape, in the gate's own metres. */
    burst: (x: number, y: number, z: number) => void confetti.mesh.position.set(x, y, z),
  };
}

/** Droids in numbered bibs. */
export function buildRunners({ quarry, prints, droid }: Assets, count: number) {
  const troupe = new Troupe(count, droid, quarry);
  const bibs = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.36, 0.25, 6, 1), quarry.paint({ map: prints.bibs, roughness: 0.8, baked: false }), count);
  const uv = bibs.geometry.getAttribute('uv');
  const bow = bibs.geometry.getAttribute('position');
  for (let i = 0; i < bow.count; i++) bow.setZ(i, -1.1 * bow.getX(i) ** 2);
  bibs.geometry.computeVertexNormals();
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 4, uv.getY(i) / 3);
  const cell = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) cell.set([(i % 4) / 4, 1 - (Math.floor(i / 4) % 3) / 3 - 1 / 3], i * 2);
  bibs.geometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(cell, 2));
  (bibs.material as THREE.Material).onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aCell;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv += aCell;');
  };
  (bibs.material as THREE.Material).customProgramCacheKey = () => 'whitepill-bibs';
  bibs.frustumCulled = false;
  const worn = new THREE.Matrix4();
  const pinned = new THREE.Matrix4().makeTranslation(0, 0.79, 0.215);

  return {
    meshes: [troupe.mesh, bibs],
    set(i: number, place: Omit<Place, 'color'>, pose: Pose) {
      troupe.set(i, { ...place, color: COATS[i % COATS.length] }, pose);
      bibs.setMatrixAt(i, troupe.joint(i, 'body', worn).multiply(pinned));
    },
    commit() {
      troupe.commit();
      bibs.instanceMatrix.needsUpdate = true;
    },
    dispose: () => troupe.dispose(),
  };
}

/** The whole race over and won, for the finale. */
export function buildRace(assets: Assets): Monument {
  const { quarry } = assets;
  const gate = buildGate(assets);
  const { group } = gate;
  const runners = buildRunners(assets, RUNNERS);
  group.add(...runners.meshes);

  const tapes = [-1, 1].map((side) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(TAPE.half, 0.26, 40, 1), quarry.paint({ color: PALETTE.red, roughness: 0.4, side: THREE.DoubleSide, baked: false }));
    mesh.frustumCulled = false;
    group.add(mesh);
    return { side, mesh };
  });
  const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.1, 0.13, 2.5, 12).translate(0, 1.25, 0), quarry.paint({ color: PALETTE.white, roughness: 0.4, baked: false }), 2);
  for (const side of [0, 1]) posts.setMatrixAt(side, new THREE.Matrix4().makeTranslation((side * 2 - 1) * TAPE.half, 0, TAPE.z));
  group.add(posts);

  const random = seeded(12);
  // An arrowhead: the leader in the middle, everyone else a stride or two behind.
  const field = Array.from({ length: RUNNERS }, (_, i) => {
    const rank = Math.ceil(i / 2);
    const side = i === 0 ? 0 : i % 2 ? -1 : 1;
    return { x: side * (1.3 + ((rank * 1.9) % 6.4)) + (random() - 0.5) * 0.5, back: rank * 1.35 + random() * 0.8, step: Math.floor(random() * 2) + random() * 0.18, size: 2.05 + random() * 0.15 };
  });

  function show(cue: Cue, sinceTape: number) {
    for (const [i, runner] of field.entries()) runners.set(i, { x: runner.x, y: 0, z: TAPE.z + 3 + runner.back * 1.2, size: runner.size }, cheer(cue.beat + runner.step, 1));
    runners.commit();
    const broken = max(0, sinceTape);
    for (const { side, mesh } of tapes) {
      const p = mesh.geometry.getAttribute('position');
      for (let n = 0; n <= 40; n++) {
        const k = n / 40;
        // Taut until the leader's chest reaches it, then each half whips free of the middle.
        const free = 1 - exp(-broken * 5);
        const x = side * TAPE.half * (k + (1 - k) * free * 0.55);
        const stretch = sinceTape < 0 ? 0 : (1 - k) * STRIDE * 0.32 * broken * exp(-broken * 1.4);
        const wave = free * (1 - k) * sin(k * 9 - broken * 13) * 0.5;
        const drop = free * (1 - k) ** 1.3 * (0.2 + 1.1 * (1 - exp(-broken * 1.3)));
        for (const row of [0, 1]) p.setXYZ(row * 41 + n, x, max(0.06, TAPE.y - drop + wave * 0.6 + (row ? -0.14 : 0.14)), TAPE.z + stretch * 2 + wave);
      }
      p.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
    }
  }

  return {
    group,
    pose(k, cue) {
      const since = k > 0 ? (cue.time % 8) + 0.3 : -1;
      gate.show(cue, k, thud(k), since);
      show(cue, since);
    },
    dispose: () => runners.dispose(),
  };
}
