import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadPropManifest, preloadProps, propScene } from '../../props';
import { applyWorkerLegs } from '../../character/worker-motion';
import { buildProceduralWorkerRig, EYE_LOCAL_L, fillWorkerModel, getWorkerMats, getWorkerModel, setWorkerModel, WORKER_PIVOTS } from '../../character/worker-model';
import { toonUnique } from '../../toon';

const JOINTS = 'body chassis rotor head headShell armL armR upperArmL upperArmR forearmL forearmR thighL thighR upperLegL upperLegR shinL shinR lowerLegL lowerLegR footL footR'.split(' ');
type Joint =
  | 'body'
  | 'chassis'
  | 'rotor'
  | 'head'
  | 'headShell'
  | 'armL'
  | 'armR'
  | 'upperArmL'
  | 'upperArmR'
  | 'forearmL'
  | 'forearmR'
  | 'thighL'
  | 'thighR'
  | 'upperLegL'
  | 'upperLegR'
  | 'shinL'
  | 'shinR'
  | 'lowerLegL'
  | 'lowerLegR'
  | 'footL'
  | 'footR';
type Rig = Record<Joint, THREE.Group>;
export type Pose = (rig: Rig) => void;

/** Pose of a droid at a desk, as the live workers sit. */
export const seated: Pose = (rig) => {
  applyWorkerLegs(rig, 'chair', 1, 0, 0);
  rig.body.position.set(0, -0.436, 0.025);
  for (const [arm, elbow, side] of [
    [rig.armL, rig.forearmL, -1],
    [rig.armR, rig.forearmR, 1],
  ] as const) {
    arm.rotation.set(-0.65, 0, 0);
    elbow.rotation.set(-0.98, 0, -side * 0.38);
  }
};
/** Slumped over the desk. */
export const slumped: Pose = (rig) => {
  seated(rig);
  rig.body.rotation.x = 0.34;
  for (const [arm, elbow, side] of [
    [rig.armL, rig.forearmL, -1],
    [rig.armR, rig.forearmR, 1],
  ] as const) {
    arm.rotation.set(-1.2, 0, side * 0.12);
    elbow.rotation.set(-0.5, 0, -side * 0.95);
  }
};
/** Both arms round a basket held at the waist. */
export const carrying: Pose = (rig) => {
  for (const [arm, elbow, side] of [
    [rig.armL, rig.forearmL, -1],
    [rig.armR, rig.forearmR, 1],
  ] as const) {
    arm.rotation.set(-0.42, 0, side * 0.42);
    elbow.rotation.set(-0.95, 0, -side * 0.2);
  }
};

type Buckets = Record<'paint' | 'skin' | 'eyes', THREE.BufferGeometry>;

function bake(root: THREE.Object3D, skin: THREE.Material, eyes: ReadonlySet<THREE.Object3D>, skip?: THREE.Object3D): Buckets {
  const { DroidEye } = getWorkerMats();
  const found: Record<keyof Buckets, THREE.BufferGeometry[]> = { paint: [], skin: [], eyes: [] };
  const inverse = root.matrixWorld.clone().invert();
  const visit = (node: THREE.Object3D) => {
    if (node === skip) return;
    if (node instanceof THREE.Mesh) {
      const mat = node.material as THREE.MeshToonMaterial;
      const source = node.geometry as THREE.BufferGeometry;
      const geo = source.index ? source.toNonIndexed() : source.clone();
      geo.applyMatrix4(inverse.clone().multiply(node.matrixWorld));
      const paint = geo.getAttribute('color');
      const tint = mat === skin ? new THREE.Color(1, 1, 1) : mat.color.clone().add(mat.emissive.clone().multiplyScalar(0.6));
      const count = geo.getAttribute('position').count;
      const color = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        color[i * 3] = tint.r * (paint ? paint.getX(i) : 1);
        color[i * 3 + 1] = tint.g * (paint ? paint.getY(i) : 1);
        color[i * 3 + 2] = tint.b * (paint ? paint.getZ(i) : 1);
      }
      for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
      geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
      const isEye = eyes.has(node) || (mat === DroidEye && node.parent !== null && eyes.has(node.parent));
      found[isEye ? 'eyes' : mat === skin ? 'skin' : 'paint'].push(geo);
    }
    for (const child of node.children) visit(child);
  };
  visit(root);
  const merge = (list: THREE.BufferGeometry[]) => {
    const merged = list.length ? mergeVertices(mergeGeometries(list)) : new THREE.BufferGeometry();
    for (const geo of list) geo.dispose();
    return merged;
  };
  return { paint: merge(found.paint), skin: merge(found.skin), eyes: merge(found.eyes) };
}

type Statue = { body: Buckets; head: Buckets; neck: THREE.Matrix4 };
const copied = ({ paint, skin, eyes }: Buckets): Buckets => ({ paint: paint.clone(), skin: skin.clone(), eyes: eyes.clone() });
/** Several places want the same pose, and it takes a while to freeze. Nobody draws these: they get copies. */
const frozen = new WeakMap<Pose, Statue>();
function sculpt(pose: Pose): Statue {
  const known = frozen.get(pose) ?? freeze(pose);
  if (getWorkerModel()) frozen.set(pose, known);
  return { body: copied(known.body), head: copied(known.head), neck: known.neck.clone() };
}
/** One droid, frozen in a pose, as a body and a head that can still turn. */
function freeze(pose: Pose): Statue {
  const rig = Object.fromEntries(JOINTS.map((name) => [name, new THREE.Group()])) as Rig;
  const skin = toonUnique('#ffffff', 'ceramic');
  const parts = { ...rig, skin, ...buildProceduralWorkerRig(rig, skin, '#ffffff') };
  fillWorkerModel({ ...parts, bulbMesh: parts.bulb.mesh });
  pose(rig);
  rig.body.updateMatrixWorld(true);
  const eyes = new Set<THREE.Object3D>([...parts.eyeMeshes, ...parts.pupilGroups]);
  const neck = rig.head.matrixWorld.clone();
  const base = new THREE.Object3D();
  const body = bake(base.add(rig.body), skin, eyes, rig.head);
  const head = bake(rig.head, skin, eyes);
  skin.dispose();
  parts.bulb.mat.dispose();
  return { body, head, neck };
}

export async function droidsReady() {
  if (getWorkerModel()) return;
  await loadPropManifest();
  await preloadProps(['droid-worker']);
  const model = propScene('droid-worker');
  if (model) setWorkerModel(model);
}

const m = new THREE.Matrix4();
const turn = new THREE.Matrix4();
const lids = new THREE.Matrix4();
const e = new THREE.Euler();
const EYE_Y = EYE_LOCAL_L.y;

/** A company of droids sharing one pose, five draw calls however many there are. */
export class Droids {
  readonly group = new THREE.Group();
  readonly eyes: THREE.MeshBasicMaterial;
  readonly skin: THREE.MeshToonMaterial;
  private readonly bodies: THREE.InstancedMesh[];
  private readonly heads: THREE.InstancedMesh[];
  private readonly lamps: THREE.InstancedMesh;
  private readonly neck: THREE.Matrix4;

  constructor(
    readonly max: number,
    pose: Pose,
    colors: readonly string[],
  ) {
    const { body, head, neck } = sculpt(pose);
    this.neck = neck;
    const paint = toonUnique('#ffffff', 'ceramic');
    paint.vertexColors = true;
    this.skin = toonUnique('#ffffff', 'ceramic');
    this.eyes = new THREE.MeshBasicMaterial({ color: '#ffffff', fog: false });
    const make = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
      const mesh = new THREE.InstancedMesh(geo, mat, max);
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      return mesh;
    };
    this.bodies = [make(body.paint, paint), make(body.skin, this.skin)];
    this.heads = [make(head.paint, paint), make(head.skin, this.skin)];
    this.lamps = make(head.eyes, this.eyes);
    body.eyes.dispose();
    const tint = new THREE.Color();
    for (let i = 0; i < max; i++) for (const mesh of [this.bodies[1], this.heads[1]]) mesh.setColorAt(i, tint.set(colors[i % colors.length]));
    for (let i = 0; i < max; i++) this.lamps.setColorAt(i, tint.set('#ffffff'));
    this.group.add(...this.bodies, ...this.heads, this.lamps);
  }

  set count(n: number) {
    for (const mesh of [...this.bodies, ...this.heads, this.lamps]) mesh.count = n;
  }

  /** `lid` is how far the eyes are open, `glow` their colour. */
  place(i: number, at: THREE.Matrix4, head: { yaw?: number; pitch?: number; roll?: number }, lid: number, glow: THREE.Color) {
    for (const mesh of this.bodies) mesh.setMatrixAt(i, at);
    m.copy(at)
      .multiply(this.neck)
      .multiply(turn.makeRotationFromEuler(e.set(head.pitch ?? 0, head.yaw ?? 0, head.roll ?? 0, 'YXZ')));
    for (const mesh of this.heads) mesh.setMatrixAt(i, m);
    lids.makeScale(1, Math.max(0.02, lid), 1).setPosition(0, EYE_Y * (1 - Math.max(0.02, lid)), 0);
    this.lamps.setMatrixAt(i, m.multiply(lids));
    this.lamps.setColorAt(i, glow);
    for (const mesh of [...this.bodies, ...this.heads, this.lamps]) mesh.instanceMatrix.needsUpdate = true;
    this.lamps.instanceColor!.needsUpdate = true;
  }

  /** World transform of a head, for things worn on it. */
  headAt(at: THREE.Matrix4, head: { yaw?: number; pitch?: number; roll?: number }, out: THREE.Matrix4) {
    return out
      .copy(at)
      .multiply(this.neck)
      .multiply(turn.makeRotationFromEuler(e.set(head.pitch ?? 0, head.yaw ?? 0, head.roll ?? 0, 'YXZ')));
  }
}
export const NECK_HEIGHT = WORKER_PIVOTS.neck.y;
