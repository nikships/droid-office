import * as THREE from 'three';
import type { Performer } from '../performer';
import { cueAt } from '../score';

/** Metres across the patch that is measured, at the headliner's own size, and cells each way. */
const PATCH = 0.3;
const CELLS = 60;
/** How far behind the wrists the patch starts. */
const BEHIND = 0.05;
const STAGES = 12;
const HAND = /^(hand|index|middle|ring|pinky|thumb)/;

export type Palms = {
  /** Where the wrists are with the hands `raised` from in front of its chest to over its head: height, and metres in front of it. */
  wrists(raised: number): { y: number; z: number };
  /** Height over the wrists of the floor the hands make, `x` to its left and `z` in front of the wrists. -Infinity beside them. */
  floor(x: number, z: number): number;
  /** Metres in front of the wrists that the middle of the floor is. */
  middle: number;
};

/** Every triangle of the hands, posed, as heights on a grid. */
function survey(group: THREE.Group, wrist: THREE.Vector3): Float32Array {
  const heights = new Float32Array(CELLS * CELLS).fill(-Infinity);
  const cell = PATCH / CELLS;
  const point = new THREE.Vector3();
  group.traverse((mesh) => {
    if (!(mesh instanceof THREE.SkinnedMesh) || !mesh.geometry.index) return;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    const { index } = mesh.geometry;
    const own = mesh.skeleton.bones.map(({ name }) => HAND.test(name));
    const at = new Float32Array(position.count * 3).fill(Number.NaN);
    for (let i = 0; i < position.count; i++) {
      let share = 0;
      for (let k = 0; k < 4; k++) if (own[skinIndex.getComponent(i, k)]) share += skinWeight.getComponent(i, k);
      if (share < 0.6) continue;
      mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
      at.set([(point.x + PATCH / 2) / cell, point.y - wrist.y, (point.z - wrist.z + BEHIND) / cell], i * 3);
    }
    for (let i = 0; i < index.count; i += 3) {
      const [a, b, c] = [index.getX(i) * 3, index.getX(i + 1) * 3, index.getX(i + 2) * 3];
      const [ax, az, bx, bz, cx, cz] = [at[a], at[a + 2], at[b], at[b + 2], at[c], at[c + 2]];
      const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
      if (!Number.isFinite(area) || Math.abs(area) < 1e-9) continue;
      const last = CELLS - 1;
      for (let z = Math.max(0, Math.floor(Math.min(az, bz, cz))); z <= Math.min(last, Math.max(az, bz, cz)); z++)
        for (let x = Math.max(0, Math.floor(Math.min(ax, bx, cx))); x <= Math.min(last, Math.max(ax, bx, cx)); x++) {
          const u = ((bx - x) * (cz - z) - (cx - x) * (bz - z)) / area;
          const v = ((cx - x) * (az - z) - (ax - x) * (cz - z)) / area;
          if (u < -0.02 || v < -0.02 || u + v > 1.02) continue;
          const cellAt = z * CELLS + x;
          heights[cellAt] = Math.max(heights[cellAt], u * at[a + 1] + v * at[b + 1] + (1 - u - v) * at[c + 1]);
        }
    }
  });
  return heights;
}

/** Where one hand lies against the other there is a floor too. */
function join(heights: Float32Array): Float32Array {
  const half = CELLS / 2;
  for (let z = 0; z < CELLS; z++) {
    const row = heights.subarray(z * CELLS, (z + 1) * CELLS);
    const right = row.findLastIndex((h, x) => x < half && h > -Infinity);
    const left = row.findIndex((h, x) => x >= half && h > -Infinity);
    if (right < 0 || left < 0) continue;
    for (let x = right + 1; x < left; x++) row[x] = row[right] + ((row[left] - row[right]) * (x - right)) / (left - right);
  }
  return heights;
}

/** Closes the gaps between the fingers and rounds off the knuckles, or somebody the size of a thumbnail could not walk there. */
function level(heights: Float32Array, fill: number, passes: number): Float32Array {
  let from = heights;
  const near = (x: number, z: number) => {
    let sum = 0;
    let n = 0;
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const [i, j] = [x + dx, z + dz];
        const h = i < 0 || j < 0 || i >= CELLS || j >= CELLS ? -Infinity : from[j * CELLS + i];
        if (h === -Infinity) continue;
        sum += h;
        n++;
      }
    return n ? sum / n : -Infinity;
  };
  for (let pass = 0; pass < fill + passes; pass++) {
    const to = new Float32Array(from);
    for (let z = 0; z < CELLS; z++)
      for (let x = 0; x < CELLS; x++) {
        const empty = from[z * CELLS + x] === -Infinity;
        if (empty === pass < fill) to[z * CELLS + x] = near(x, z);
      }
    from = to;
  }
  return from;
}

/** Poses the headliner once, while the place is built, and takes the measure of its two open hands. */
export function measure({ group, update }: Performer): Palms {
  const kept = { position: group.position.clone(), rotation: group.rotation.clone(), scale: group.scale.clone() };
  group.position.set(0, 0, 0);
  group.rotation.set(0, 0, 0);
  group.scale.setScalar(1);
  const cue = cueAt(100, true);
  const wrist = new THREE.Vector3();
  const path = Array.from({ length: STAGES + 1 }, (_, i) => {
    update(cue, { move: 'raise', was: 'cup', blend: i / STAGES, energy: 0 });
    group.updateMatrixWorld(true);
    group.getObjectByName('handL')!.getWorldPosition(wrist);
    return { y: wrist.y, z: wrist.z };
  });
  update(cue, { move: 'cup', energy: 0 });
  group.updateMatrixWorld(true);
  wrist.set(0, path[0].y, path[0].z);
  const heights = level(join(survey(group, wrist)), 3, 3);
  group.position.copy(kept.position);
  group.rotation.copy(kept.rotation);
  group.scale.copy(kept.scale);

  let [sum, n] = [0, 0];
  for (let i = 0; i < heights.length; i++) if (heights[i] > -Infinity) void ((sum += Math.floor(i / CELLS)), n++);
  return {
    middle: (sum / Math.max(1, n) / CELLS) * PATCH - BEHIND,
    wrists(raised) {
      const f = Math.min(STAGES - 1e-6, Math.max(0, raised * STAGES));
      const [a, b, k] = [path[Math.floor(f)], path[Math.floor(f) + 1], f % 1];
      return { y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k };
    },
    floor(x, z) {
      const u = ((x + PATCH / 2) / PATCH) * CELLS;
      const v = ((z + BEHIND) / PATCH) * CELLS;
      const [i, j] = [Math.floor(u), Math.floor(v)];
      if (i < 0 || j < 0 || i >= CELLS - 1 || j >= CELLS - 1) return -Infinity;
      const [a, b, c, d] = [heights[j * CELLS + i], heights[j * CELLS + i + 1], heights[(j + 1) * CELLS + i], heights[(j + 1) * CELLS + i + 1]];
      if (Math.min(a, b, c, d) === -Infinity) return -Infinity;
      const [s, t] = [u - i, v - j];
      return (a + (b - a) * s) * (1 - t) + (c + (d - c) * s) * t;
    },
  };
}
