import * as THREE from 'three';
import { getWorkerMats, getWorkerModel, WORKER_PIVOTS as PIVOT, type WorkerModel } from '../../character/worker-model';
import { propScene } from '../../props';
import type { WorkerPart } from '../../worker-parts';
import { atOnce, inTurns } from '../turns';

/** Which joint moves a vertex. The pose shader switches on these. */
export const BONE = { body: 0, rotor: 1, head: 2, armL: 3, armR: 4, foreL: 5, foreR: 6, thighL: 7, thighR: 8, shinL: 9, shinR: 10, footL: 11, footR: 12, eye: 13, chair: 14 } as const;
/** How a vertex is coloured: its own paint, the droid's colour, or something that glows. */
const PAINT = { plain: 0, skin: 1, led: 2, eye: 3, bulb: 4 } as const;

type Chunk = { bone: number; kind: number; color: THREE.Color; corners: number[]; normals: number[] };

function read(geometry: THREE.BufferGeometry, pivot: THREE.Vector3 | null, bone: number, kind: number, flat: THREE.Color): Chunk[] {
  const { position, normal, color } = geometry.attributes;
  const index = geometry.index;
  const count = index ? index.count : position.count;
  const chunks = new Map<string, Chunk>();
  for (let i = 0; i < count; i += 3) {
    const first = index ? index.getX(i) : i;
    const paint = color ? new THREE.Color(color.getX(first), color.getY(first), color.getZ(first)) : flat;
    const key = paint.getHexString();
    let chunk = chunks.get(key);
    if (!chunk) chunks.set(key, (chunk = { bone, kind, color: paint, corners: [], normals: [] }));
    for (let k = 0; k < 3; k++) {
      const v = index ? index.getX(i + k) : i + k;
      chunk.corners.push(position.getX(v) + (pivot?.x ?? 0), position.getY(v) + (pivot?.y ?? 0), position.getZ(v) + (pivot?.z ?? 0));
      chunk.normals.push(normal.getX(v), normal.getY(v), normal.getZ(v));
    }
  }
  return [...chunks.values()];
}

function chunksOf(model: WorkerModel): Chunk[] {
  const mats = getWorkerMats();
  const out: Chunk[] = [];
  const white = new THREE.Color(1, 1, 1);
  const add = (parts: readonly WorkerPart[], pivot: THREE.Vector3 | null, bone: number) => {
    for (const { geo, mat } of parts) {
      const kind = mat === 'skin' ? PAINT.skin : mat === mats.DroidOrange ? PAINT.led : mat === mats.DroidEye ? PAINT.eye : PAINT.plain;
      out.push(...read(geo, pivot, bone, kind, mat === 'skin' ? white : mat.color));
    }
  };
  add([{ geo: model.skin, mat: 'skin' }], null, BONE.body);
  add(model.body, null, BONE.body);
  add(model.rotor, PIVOT.rotor, BONE.rotor);
  add(model.head, PIVOT.neck, BONE.head);
  add(model.armL, PIVOT.armL, BONE.armL);
  add(model.armR, PIVOT.armR, BONE.armR);
  add(model.forearmL, PIVOT.forearmL, BONE.foreL);
  add(model.forearmR, PIVOT.forearmR, BONE.foreR);
  add(model.thighL, PIVOT.thighL, BONE.thighL);
  add(model.thighR, PIVOT.thighR, BONE.thighR);
  add(model.shinL, PIVOT.shinL, BONE.shinL);
  add(model.shinR, PIVOT.shinR, BONE.shinR);
  add(model.footL, PIVOT.footL, BONE.footL);
  add(model.footR, PIVOT.footR, BONE.footR);
  add([{ geo: model.eyeL, mat: mats.DroidEye }], PIVOT.eyeL, BONE.eye);
  add([{ geo: model.eyeR, mat: mats.DroidEye }], PIVOT.eyeR, BONE.eye);
  add(model.pupilL, PIVOT.pupilL, BONE.eye);
  add(model.pupilR, PIVOT.pupilR, BONE.eye);
  add([{ geo: model.browL, mat: 'skin' }], PIVOT.browL, BONE.head);
  add([{ geo: model.browR, mat: 'skin' }], PIVOT.browR, BONE.head);
  add([{ geo: model.mouth, mat: mats.DroidEye }], PIVOT.mouth, BONE.head);
  out.push(...read(model.bulb, PIVOT.bulb, BONE.head, PAINT.bulb, white));
  return out;
}

/** Cosine of the sharpest corner that is still shaded round. */
const CREASE = 0.6;
// Snap a part's vertices to a grid and drop what collapses. Each cell keeps its
// outermost real vertex, not an average, so flat panels stay flat and corners stay put.
// It also keeps the way the real surface faced there, so a round helmet is still shaded round.
function coarsen(chunk: Chunk, cell: number): Chunk | null {
  const { corners } = chunk;
  const middle = new THREE.Box3().setFromArray(corners).getCenter(new THREE.Vector3());
  const cells = new Map<string, number>();
  const at: number[] = [];
  const list: THREE.Vector3[] = [];
  const faced: THREE.Vector3[] = [];
  const p = new THREE.Vector3();
  const facing = new THREE.Vector3();
  for (let i = 0; i < corners.length; i += 3) {
    p.fromArray(corners, i);
    facing.fromArray(chunk.normals, i);
    const key = p
      .clone()
      .sub(middle)
      .divideScalar(cell)
      .toArray()
      .map((x) => Math.sign(x) * Math.round(Math.abs(x)) + 0)
      .join();
    const id = cells.get(key);
    if (id === undefined) {
      cells.set(key, list.length);
      at.push(list.length);
      list.push(p.clone());
      faced.push(facing.clone());
      continue;
    }
    at.push(id);
    faced[id].add(facing);
    if (p.distanceToSquared(middle) > list[id].distanceToSquared(middle)) list[id].copy(p);
  }
  for (const normal of faced) normal.normalize();
  const seen = new Set<string>();
  const out: Chunk = { ...chunk, corners: [], normals: [] };
  const n = new THREE.Vector3();
  const e = new THREE.Vector3();
  for (let i = 0; i < at.length; i += 3) {
    const ids = [at[i], at[i + 1], at[i + 2]];
    if (ids[0] === ids[1] || ids[1] === ids[2] || ids[0] === ids[2]) continue;
    const key = [...ids].sort((a, b) => a - b).join();
    if (seen.has(key)) continue;
    seen.add(key);
    const [a, b, c] = ids.map((id) => list[id]);
    n.subVectors(b, a).cross(e.subVectors(c, a));
    if (n.lengthSq() < 1e-12) continue;
    n.normalize();
    for (const id of ids) {
      const round = faced[id].dot(n) > CREASE ? faced[id] : n;
      out.corners.push(...list[id].toArray());
      out.normals.push(round.x, round.y, round.z);
    }
  }
  return out.corners.length ? out : null;
}

type Slab = [bone: number, kind: number, color: string, x: number, y: number, z: number, w: number, h: number, d: number, taper?: number];
// The whole droid in a dozen boxes, measured from the GLB. From forty metres it is the same silhouette.
const SLABS: readonly Slab[] = [
  [BONE.body, PAINT.plain, '#222a38', 0, 0.84, 0, 0.36, 0.3, 0.3, 0.8],
  [BONE.body, PAINT.skin, '#ffffff', -0.15, 0.86, 0.01, 0.1, 0.2, 0.32],
  [BONE.body, PAINT.skin, '#ffffff', 0.15, 0.86, 0.01, 0.1, 0.2, 0.32],
  [BONE.head, PAINT.skin, '#ffffff', 0, 1.13, -0.005, 0.45, 0.26, 0.29, 0.88],
  [BONE.head, PAINT.plain, '#9aaec7', 0, 1.11, -0.01, 0.5, 0.1, 0.1],
  [BONE.head, PAINT.bulb, '#ffffff', 0, 1.355, 0, 0.07, 0.07, 0.07],
];
const LIMBS: readonly Slab[] = [
  [BONE.armL, PAINT.skin, '#ffffff', 0.26, 0.89, 0, 0.09, 0.11, 0.12],
  [BONE.armL, PAINT.plain, '#45536a', 0.24, 0.78, 0, 0.065, 0.2, 0.07],
  [BONE.foreL, PAINT.skin, '#d8d8d8', 0.245, 0.62, 0.01, 0.085, 0.16, 0.085],
  [BONE.foreL, PAINT.plain, '#f0f6ff', 0.237, 0.48, 0.025, 0.06, 0.09, 0.06],
  [BONE.thighL, PAINT.skin, '#ffffff', 0.118, 0.54, 0.03, 0.115, 0.25, 0.12],
  [BONE.shinL, PAINT.plain, '#45536a', 0.118, 0.28, 0.02, 0.095, 0.22, 0.1],
  [BONE.footL, PAINT.plain, '#222a38', 0.118, 0.12, 0.045, 0.12, 0.09, 0.19],
];
function slabs(whole: readonly Slab[], limbs: readonly Slab[], open: boolean): Chunk[] {
  const mirrored = limbs.flatMap(([bone, kind, color, x, ...rest]): Slab[] => [
    [bone, kind, color, -x, ...rest],
    [bone + 1, kind, color, x, ...rest],
  ]);
  const out = [...whole, ...mirrored].map(([bone, kind, color, x, y, z, w, h, d, taper = 1]) => {
    const box = new THREE.BoxGeometry(w, h, d);
    // Faces come in sixes, +y and -y third and fourth.
    if (open && bone !== BONE.head) box.setIndex([...box.index!.array].filter((_, i) => i < 12 || i >= 24));
    const p = box.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * taper, p.getY(i), p.getZ(i) * taper);
    box.computeVertexNormals();
    const [chunk] = read(box, new THREE.Vector3(x, y, z), bone, kind, new THREE.Color(color));
    box.dispose();
    return chunk;
  });
  const face = (kind: number, bone: number, color: string, x: number, y: number, z: number, w: number, h: number, back = false) => {
    const plane = new THREE.PlaneGeometry(w, h);
    if (back) plane.rotateY(Math.PI);
    out.push(...read(plane, new THREE.Vector3(x, y, z), bone, kind, new THREE.Color(color)));
    plane.dispose();
  };
  face(PAINT.plain, BONE.head, '#091c37', 0, 1.107, 0.15, 0.36, 0.2);
  face(PAINT.plain, BONE.head, '#222a38', 0, 1.1, -0.156, 0.32, 0.19, true);
  if (!open) face(PAINT.led, BONE.body, '#ee6018', 0, 0.85, -0.156, 0.09, 0.09, true);
  for (const side of [-1, 1]) face(PAINT.eye, BONE.eye, '#ecf9ff', side * 0.084, 1.106, 0.156, 0.086, 0.1);
  if (!open) face(PAINT.plain, BONE.body, '#f0f6ff', 0.045, 0.842, 0.166, 0.07, 0.07);
  return out;
}

// Past forty-odd metres a droid is fifty pixels tall: ten boxes, open where two of them meet.
const SPECK: readonly Slab[] = [
  [BONE.body, PAINT.skin, '#c8c8c8', 0, 0.83, 0, 0.38, 0.32, 0.29, 0.92],
  [BONE.head, PAINT.skin, '#ffffff', 0, 1.13, -0.005, 0.46, 0.27, 0.29, 0.88],
];
const SPECK_LIMBS: readonly Slab[] = [
  [BONE.armL, PAINT.skin, '#b0b0b0', 0.25, 0.81, 0, 0.09, 0.24, 0.1],
  [BONE.foreL, PAINT.plain, '#8592a6', 0.24, 0.57, 0.015, 0.075, 0.25, 0.075],
  [BONE.thighL, PAINT.skin, '#c0c0c0', 0.118, 0.54, 0.03, 0.115, 0.3, 0.12],
  [BONE.shinL, PAINT.plain, '#2c3648', 0.118, 0.24, 0.025, 0.105, 0.32, 0.13],
];

/** The chest pinwheel as six blades on its housing, for levels that can't afford the real one. */
function emblem(): Chunk[] {
  const { x, y } = PIVOT.rotor;
  const out: Chunk[] = [];
  const add = (shape: THREE.BufferGeometry, z: number, kind: number, color: string) => {
    out.push(...read(shape, new THREE.Vector3(x, y, z), BONE.rotor, kind, new THREE.Color(color)));
    shape.dispose();
  };
  add(new THREE.CircleGeometry(0.052, 10), 0.168, PAINT.led, '#ee6018');
  add(new THREE.CircleGeometry(0.044, 10), 0.17, PAINT.plain, '#222a38');
  for (let i = 0; i < 6; i++) add(new THREE.CircleGeometry(0.04, 1, (i * Math.PI) / 3, 0.5), 0.172, PAINT.plain, '#f0f6ff');
  return out;
}

function discs(): Chunk[] {
  const out = emblem();
  for (const side of [-1, 1])
    for (const [kind, color, size, z] of [
      [PAINT.eye, '#ecf9ff', 0.05, 0.181],
      [PAINT.plain, '#0b1932', 0.032, 0.185],
    ] as const) {
      const disc = new THREE.CircleGeometry(size, 9).scale(0.92, 1.1, 1);
      out.push(...read(disc, new THREE.Vector3(side * 0.084, 1.106, z), BONE.eye, kind, new THREE.Color(color)));
      disc.dispose();
    }
  return out;
}

function assemble(chunks: readonly Chunk[]): THREE.BufferGeometry {
  const total = chunks.reduce((sum, chunk) => sum + chunk.corners.length / 3, 0);
  const position = new Float32Array(total * 3);
  const normal = new Int8Array(total * 4);
  const paint = new Uint8Array(total * 4);
  const joint = new Uint8Array(total * 4);
  // Hash whole vertices so shared corners are transformed once.
  const known = new Map<string, number>();
  const index: number[] = [];
  let n = 0;
  for (const { bone, kind, color, corners, normals } of chunks) {
    const rgb = [color.r, color.g, color.b].map((c) => Math.round(Math.sqrt(Math.min(1, c)) * 255));
    for (let i = 0; i < corners.length; i += 3) {
      const key = `${bone},${kind},${rgb},${[corners[i], corners[i + 1], corners[i + 2]].map((v) => Math.round(v * 5000))},${[normals[i], normals[i + 1], normals[i + 2]].map((v) => Math.round(v * 60))}`;
      let v = known.get(key);
      if (v === undefined) {
        v = n++;
        known.set(key, v);
        position.set([corners[i], corners[i + 1], corners[i + 2]], v * 3);
        normal.set([normals[i] * 127, normals[i + 1] * 127, normals[i + 2] * 127, 0], v * 4);
        paint.set([...rgb, kind], v * 4);
        joint.set([bone, 0, 0, 0], v * 4);
      }
      index.push(v);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position.slice(0, n * 3), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal.slice(0, n * 4), 4, true));
  geometry.setAttribute('aPaint', new THREE.BufferAttribute(paint.slice(0, n * 4), 4));
  geometry.setAttribute('aJoint', new THREE.BufferAttribute(joint.slice(0, n * 4), 4));
  geometry.setIndex(index);
  return geometry;
}

/** The levels of a model, which every place with a crowd wants and which take a while to thin out. Nobody draws these: they get copies. */
const thinned = new WeakMap<WorkerModel, THREE.BufferGeometry[]>();
function* thin(model: WorkerModel): Generator<void, THREE.BufferGeometry[]> {
  const known = thinned.get(model);
  if (known) return known;
  const far = assemble(slabs(SLABS, LIMBS, false));
  const speck = assemble(slabs(SPECK, SPECK_LIMBS, true));
  const full = chunksOf(model);
  yield;
  const size = (chunk: Chunk) => {
    const box = new THREE.Box3().setFromArray(chunk.corners);
    return box.getSize(new THREE.Vector3()).length();
  };
  // Thin arms would collapse on the grid that suits a helmet.
  const fine = (chunk: Chunk, cell: number) => {
    const { x, y, z } = new THREE.Box3().setFromArray(chunk.corners).getSize(new THREE.Vector3());
    return Math.min(cell, Math.max(0.02, 0.55 * [x, y, z].sort((a, b) => a - b)[1]));
  };
  // Faces are what the stage sees, so eyes never go through the grid.
  const coarse = (cell: number, least: number, eyes: readonly Chunk[]) =>
    assemble([...full.filter((chunk) => chunk.bone !== BONE.eye && chunk.bone !== BONE.rotor && size(chunk) > least).flatMap((chunk) => coarsen(chunk, fine(chunk, cell)) ?? []), ...eyes]);
  const whole = assemble(full);
  yield;
  const near = coarse(0.031, 0.08, [...full.filter((chunk) => chunk.bone === BONE.eye), ...emblem()]);
  yield;
  const levels = [whole, near, coarse(0.085, 0.17, discs()), far, speck];
  thinned.set(model, levels);
  return levels;
}
/** Takes the droid apart between the office's frames, so that the first place with a crowd need not. */
export async function readyDroid() {
  const model = getWorkerModel();
  if (model) await inTurns(thin(model));
}

/** The office droid with nothing left out, or its silhouette while the model is still loading. */
export function droidWhole(): THREE.BufferGeometry {
  const model = getWorkerModel();
  return model ? atOnce(thin(model))[0].clone() : assemble(slabs(SLABS, LIMBS, false));
}

/** The office droid at five levels of detail, posed by joint id in the vertex shader. */
export function droidLods(): THREE.BufferGeometry[] {
  const model = getWorkerModel();
  if (model) return atOnce(thin(model)).map((level) => level.clone());
  const far = assemble(slabs(SLABS, LIMBS, false));
  return [far.clone(), far.clone(), far.clone(), far, assemble(slabs(SPECK, SPECK_LIMBS, true))];
}

/** The office's task chair under a seated droid, or null while the model is still loading. It turns with its droid but bends with none of it. */
export function chairFor(): THREE.BufferGeometry | null {
  const root = propScene('task-chair');
  if (!root) return null;
  root.updateMatrixWorld(true);
  const chunks: Chunk[] = [];
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const geometry = (node.geometry as THREE.BufferGeometry).clone().applyMatrix4(node.matrixWorld);
    const { name, color } = node.material as THREE.MeshStandardMaterial;
    chunks.push(...read(geometry, new THREE.Vector3(0, 0.06, -0.02), BONE.chair, name === 'ChairFabric' ? PAINT.skin : PAINT.plain, name === 'ChairFabric' ? new THREE.Color(1, 1, 1) : color));
    geometry.dispose();
  });
  return assemble(chunks.flatMap((chunk) => coarsen(chunk, 0.045) ?? []));
}
