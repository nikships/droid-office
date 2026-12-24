import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FOOT_LOCAL_L, getWorkerModel, SHIN_LOCAL_L, WORKER_PIVOTS, type WorkerModel } from '../../character/worker-model';
import { type PaintBox, painted, type Patch } from './paint';

const { sin, cos, PI, atan2, acos, hypot, abs } = Math;
const { clamp } = THREE.MathUtils;

const JOINTS = ['body', 'head', 'armL', 'armR', 'forearmL', 'forearmR', 'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR', 'rotor', 'eyeL', 'eyeR', 'pupilL', 'pupilR', 'browL', 'browR', 'mouth', 'bulb'] as const;
type Joint = (typeof JOINTS)[number];
const PARENT: Partial<Record<Joint, Joint>> = {
  head: 'body',
  armL: 'body',
  armR: 'body',
  thighL: 'body',
  thighR: 'body',
  rotor: 'body',
  forearmL: 'armL',
  forearmR: 'armR',
  shinL: 'thighL',
  shinR: 'thighR',
  footL: 'shinL',
  footR: 'shinR',
  eyeL: 'head',
  eyeR: 'head',
  pupilL: 'head',
  pupilR: 'head',
  browL: 'head',
  browR: 'head',
  mouth: 'head',
  bulb: 'head',
};
const PIVOT: Record<Joint, THREE.Vector3> = { ...WORKER_PIVOTS, head: WORKER_PIVOTS.neck, body: new THREE.Vector3() };

type Triple = readonly [x: number, y: number, z: number];
/** One droid's whole pose. Angles are radians; feet are ankle targets in the droid's own frame. */
export type Stance = {
  /** Where it stands. */
  at: Triple;
  yaw?: number;
  scale?: number;
  /** Height of the hips above `at`. Standing is 0.585. */
  hips?: number;
  /** Hips pushed sideways and forward. */
  shift?: readonly [number, number];
  lean?: number;
  roll?: number;
  twist?: number;
  armL?: Triple;
  armR?: Triple;
  elbowL?: Triple;
  elbowR?: Triple;
  footL?: Triple;
  footR?: Triple;
  toe?: number;
  head?: Triple;
  /** 1 open, 0 shut. */
  eyes?: number;
  brow?: number;
  /** Size of the smile. */
  smile?: number;
  /** Turns of the chest pinwheel. */
  rotor?: number;
  bulb?: number;
  /** 0 removes the droid. */
  present?: number;
};

let shared: { geometry: THREE.BufferGeometry; users: number } | null = null;

/** The office droid as one mesh, with each vertex knowing which joint carries it. */
function bake(model: WorkerModel): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (joint: Joint, geometry: THREE.BufferGeometry, material: THREE.MeshToonMaterial | 'skin' | 'eye') => {
    const metal = typeof material !== 'string' && material.userData.remasterFinish === 'metal';
    const glow = material === 'eye' ? 0.55 : typeof material !== 'string' && material.emissive.getHex() ? 0.8 : 0;
    const color = typeof material === 'string' ? '#ffffff' : `#${material.color.getHexString()}`;
    const part = painted(geometry, [material === 'eye' ? '#ecf9ff' : color, material === 'skin' ? 0.3 : metal ? 0.42 : 0.28, metal ? 0.55 : 0, glow, material === 'skin' ? 0.12 : 0.06], 1);
    const baked = geometry.attributes.color;
    const paint = part.attributes.aPaint;
    if (baked && typeof material !== 'string' && material.vertexColors) for (let i = 0; i < paint.count; i++) paint.setXYZ(i, baked.getX(i), baked.getY(i), baked.getZ(i));
    const index = JOINTS.indexOf(joint);
    const tag = new Float32Array(paint.count * 2);
    for (let i = 0; i < paint.count; i++) tag.set([index, material === 'skin' ? 1 : 0], i * 2);
    part.setAttribute('aJoint', new THREE.BufferAttribute(tag, 2));
    parts.push(part);
  };
  add('body', model.skin, 'skin');
  for (const joint of ['body', 'head', 'armL', 'armR', 'forearmL', 'forearmR', 'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR', 'rotor', 'pupilL', 'pupilR'] as const) for (const part of model[joint]) add(joint, part.geo, part.mat);
  add('eyeL', model.eyeL, 'eye');
  add('eyeR', model.eyeR, 'eye');
  add('mouth', model.mouth, 'eye');
  add('browL', model.browL, 'skin');
  add('browR', model.browR, 'skin');
  add('bulb', model.bulb, 'skin');
  const geometry = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return geometry;
}

const thighLength = SHIN_LOCAL_L.length();
const shinLength = FOOT_LOCAL_L.length();
const thighRest = atan2(-SHIN_LOCAL_L.z, -SHIN_LOCAL_L.y);
const shinRest = atan2(-FOOT_LOCAL_L.z, -FOOT_LOCAL_L.y);
const hips = new THREE.Vector3(0, WORKER_PIVOTS.thighL.y, WORKER_PIVOTS.thighL.z);
const REST: Triple = [0, 0, 0];

/** A company of office droids drawn in one call. Every pose is set from scratch each frame. */
export class Troupe {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  private readonly bones: THREE.DataTexture;
  private readonly data: Float32Array;
  private readonly root = new THREE.Object3D();
  private readonly joints = {} as Record<Joint, THREE.Object3D>;
  private readonly heads: THREE.Matrix4[];
  private readonly hands: [THREE.Matrix4, THREE.Matrix4][];

  constructor(box: PaintBox, colors: readonly THREE.ColorRepresentation[]) {
    const model = getWorkerModel();
    if (!model) throw new Error('WHITEPILL needs the droid worker model before its cast is built');
    shared ??= { geometry: bake(model), users: 0 };
    shared.users++;
    const count = colors.length;
    const geometry = new THREE.InstancedBufferGeometry();
    for (const [name, attribute] of Object.entries(shared.geometry.attributes)) geometry.setAttribute(name, attribute);
    geometry.setIndex(shared.geometry.index);
    geometry.instanceCount = count;
    const skins = new Float32Array(count * 3);
    colors.forEach((color, i) => new THREE.Color(color).toArray(skins, i * 3));
    geometry.setAttribute('iSkin', new THREE.InstancedBufferAttribute(skins, 3));
    this.data = new Float32Array(count * JOINTS.length * 12);
    this.bones = new THREE.DataTexture(this.data, JOINTS.length * 3, count, THREE.RGBAFormat, THREE.FloatType);
    this.bones.needsUpdate = true;
    const patch: Patch = {
      key: 'troupe',
      uniforms: { uBones: { value: this.bones } },
      declare: 'attribute vec2 aJoint; attribute vec3 iSkin; uniform highp sampler2D uBones;',
      bend: /* glsl */ `{
        int j = int(aJoint.x + 0.5) * 3;
        vec4 a = texelFetch(uBones, ivec2(j, gl_InstanceID), 0), b = texelFetch(uBones, ivec2(j + 1, gl_InstanceID), 0), c = texelFetch(uBones, ivec2(j + 2, gl_InstanceID), 0);
        vec4 p = vec4(transformed, 1.0);
        transformed = vec3(dot(a, p), dot(b, p), dot(c, p));
        objectNormal = vec3(dot(a.xyz, objectNormal), dot(b.xyz, objectNormal), dot(c.xyz, objectNormal));
      }`,
      dye: 'vPaint.rgb = mix(vPaint.rgb, iSkin, aJoint.y);',
    };
    this.mesh = new THREE.Mesh(geometry, box.paint(patch));
    this.mesh.customDepthMaterial = box.depth(patch);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.name = 'Troupe';
    for (const joint of JOINTS) {
      const node = (this.joints[joint] = new THREE.Object3D());
      const parent = PARENT[joint];
      node.position.copy(PIVOT[joint]);
      if (parent) node.position.sub(PIVOT[parent]);
      node.rotation.order = joint === 'body' ? 'YXZ' : 'XYZ';
      (parent ? this.joints[parent] : this.root).add(node);
    }
    this.heads = colors.map(() => new THREE.Matrix4());
    this.hands = colors.map(() => [new THREE.Matrix4(), new THREE.Matrix4()]);
  }

  private leg(side: 'L' | 'R', target: Triple, toe: number) {
    const { body } = this.joints;
    const thigh = this.joints[`thigh${side}`];
    const shin = this.joints[`shin${side}`];
    const foot = this.joints[`foot${side}`];
    hip.copy(thigh.position).applyQuaternion(body.quaternion).add(body.position);
    const dx = target[0] - hip.x;
    const dy = target[1] - hip.y;
    const dz = target[2] - hip.z;
    const d = clamp(hypot(dx, dy, dz), abs(thighLength - shinLength) + 0.001, thighLength + shinLength - 0.0005);
    const bend = acos(clamp((d * d - thighLength ** 2 - shinLength ** 2) / (2 * thighLength * shinLength), -1, 1));
    const roll = atan2(dx, hypot(dy, dz)) * (dy < 0 ? 1 : 1);
    const pitch = atan2(-dz, -dy) - atan2(shinLength * sin(bend), thighLength + shinLength * cos(bend)) - thighRest;
    orientation.setFromEuler(joint.set(pitch, 0, roll, 'XYZ'));
    thigh.quaternion.copy(body.quaternion).invert().multiply(orientation);
    shin.rotation.set(bend + thighRest - shinRest, 0, 0);
    orientation.multiply(shin.quaternion).invert();
    foot.quaternion.setFromEuler(joint.set(toe, (side === 'L' ? -1 : 1) * 0.12, 0, 'YXZ')).premultiply(orientation);
  }

  pose(i: number, s: Stance) {
    const { root, joints } = this;
    root.position.set(...s.at);
    root.rotation.set(0, s.yaw ?? 0, 0);
    root.scale.setScalar(Math.max(1e-4, (s.scale ?? 1) * (s.present ?? 1)));
    const { body, head } = joints;
    body.rotation.set(s.lean ?? 0, s.twist ?? 0, s.roll ?? 0);
    body.position.copy(hips).applyQuaternion(body.quaternion).negate();
    body.position.x += s.shift?.[0] ?? 0;
    body.position.y += s.hips ?? 0.585;
    body.position.z += s.shift?.[1] ?? 0;
    this.leg('L', s.footL ?? [-0.15, 0.08, 0.01], s.toe ?? 0);
    this.leg('R', s.footR ?? [0.15, 0.08, 0.01], s.toe ?? 0);
    joints.armL.rotation.set(...(s.armL ?? ([0.05, 0, -0.12] as const)));
    joints.armR.rotation.set(...(s.armR ?? ([0.05, 0, 0.12] as const)));
    joints.forearmL.rotation.set(...(s.elbowL ?? ([-0.22, 0, 0] as const)));
    joints.forearmR.rotation.set(...(s.elbowR ?? ([-0.22, 0, 0] as const)));
    head.rotation.set(...(s.head ?? REST));
    const lid = Math.max(0.07, s.eyes ?? 1);
    for (const eye of ['eyeL', 'eyeR', 'pupilL', 'pupilR'] as const) joints[eye].scale.y = lid;
    joints.browL.rotation.z = s.brow ?? 0.1;
    joints.browR.rotation.z = -(s.brow ?? 0.1);
    joints.mouth.scale.set(1 + 0.7 * (s.smile ?? 0.4), 1 + 0.9 * (s.smile ?? 0.4), 1);
    joints.rotor.rotation.z = (s.rotor ?? 0) * PI * 2;
    joints.bulb.scale.setScalar(s.bulb ?? 1);
    root.updateMatrixWorld(true);
    JOINTS.forEach((name, j) => {
      const m = joints[name].matrixWorld.elements;
      const o = (i * JOINTS.length + j) * 12;
      for (let row = 0; row < 3; row++) for (let c = 0; c < 4; c++) this.data[o + row * 4 + c] = m[c * 4 + row];
    });
    this.heads[i].copy(head.matrixWorld);
    this.hands[i][0].copy(joints.forearmL.matrixWorld);
    this.hands[i][1].copy(joints.forearmR.matrixWorld);
    this.bones.needsUpdate = true;
  }

  /** Head and hand frames after `pose`, in the troupe's parent space. */
  head = (i: number) => this.heads[i];
  hand = (i: number, side: 0 | 1) => this.hands[i][side];

  dispose() {
    this.bones.dispose();
    if (shared && --shared.users === 0) {
      shared.geometry.dispose();
      shared = null;
    }
  }
}
const hip = new THREE.Vector3();
const orientation = new THREE.Quaternion();
const joint = new THREE.Euler();
