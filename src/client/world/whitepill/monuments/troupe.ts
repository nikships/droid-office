import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getWorkerModel, setWorkerModel, WORKER_PIVOTS, type WorkerModel } from '../../character/worker-model';
import { loadPropManifest, preloadProps, propScene } from '../../props';
import type { WorkerPart } from '../../worker-parts';
import type { Quarry } from './materials';

const JOINTS = ['body', 'neck', 'armL', 'armR', 'forearmL', 'forearmR', 'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR', 'eyes'] as const;
export type Joint = (typeof JOINTS)[number];
const PARENT: Partial<Record<Joint, Joint>> = {
  neck: 'body',
  eyes: 'neck',
  armL: 'body',
  armR: 'body',
  forearmL: 'armL',
  forearmR: 'armR',
  thighL: 'body',
  thighR: 'body',
  shinL: 'thighL',
  shinR: 'thighR',
  footL: 'shinL',
  footR: 'shinR',
};
const HIPS = new THREE.Vector3(0, WORKER_PIVOTS.thighL.y, WORKER_PIVOTS.thighL.z);
const PIVOT: Record<Joint, THREE.Vector3> = { ...WORKER_PIVOTS, body: HIPS, eyes: new THREE.Vector3(0, WORKER_PIVOTS.eyeL.y, WORKER_PIVOTS.eyeL.z) };

type Turn3 = readonly [x: number, y: number, z: number];
/** Joint angles in radians, applied X then Y then Z about the office droid's own pivots. */
export type Pose = Partial<Record<Exclude<Joint, 'eyes'>, Turn3>> & {
  /** Raise or lower the hips. */
  lift?: number;
  /** 1 is open, 0 is a blink. */
  eyes?: number;
};
export type Place = { x: number; y: number; z: number; turn?: number; tilt?: number; roll?: number; size?: number; color: THREE.ColorRepresentation };

/** The office's droids are 1.3 m tall. */
export const DROID_HEIGHT = 1.303;

async function model(): Promise<WorkerModel> {
  if (!getWorkerModel()) {
    await loadPropManifest();
    await preloadProps(['droid-worker']);
    setWorkerModel(propScene('droid-worker')!);
  }
  return getWorkerModel()!;
}

const partsOf = (m: WorkerModel): [Joint, WorkerPart[], THREE.Vector3][] => {
  const plain = (geo: THREE.BufferGeometry, mat: THREE.MeshToonMaterial | 'skin'): WorkerPart => ({ geo, mat });
  const eye = m.pupilL[0].mat as THREE.MeshToonMaterial;
  const white = eye.clone();
  white.color.set('#eef9ff');
  white.emissive.set('#a2c8ed');
  return [
    ['body', [...m.body, plain(m.skin, 'skin')], new THREE.Vector3()],
    ['body', m.rotor, WORKER_PIVOTS.rotor],
    ['neck', m.head, WORKER_PIVOTS.neck],
    ['neck', [plain(m.browL, 'skin')], WORKER_PIVOTS.browL],
    ['neck', [plain(m.browR, 'skin')], WORKER_PIVOTS.browR],
    ['neck', [plain(m.mouth, white)], WORKER_PIVOTS.mouth],
    ['neck', [plain(m.bulb, 'skin')], WORKER_PIVOTS.bulb],
    ['eyes', [plain(m.eyeL, white)], WORKER_PIVOTS.eyeL],
    ['eyes', [plain(m.eyeR, white)], WORKER_PIVOTS.eyeR],
    ['eyes', m.pupilL, WORKER_PIVOTS.pupilL],
    ['eyes', m.pupilR, WORKER_PIVOTS.pupilR],
    ...(['armL', 'armR', 'forearmL', 'forearmR', 'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR'] as const).map((joint): [Joint, WorkerPart[], THREE.Vector3] => [joint, m[joint], WORKER_PIVOTS[joint]]),
  ];
};

/** The droid's whole body as one geometry that remembers which joint and which paint each vertex has. */
export async function costume(): Promise<THREE.BufferGeometry> {
  const m = await model();
  const pieces: THREE.BufferGeometry[] = [];
  for (const [joint, parts, at] of partsOf(m))
    for (const { geo, mat } of parts) {
      const piece = geo.index ? geo.toNonIndexed() : geo.clone();
      piece.translate(at.x, at.y, at.z);
      const count = piece.getAttribute('position').count;
      const own = piece.getAttribute('color') as THREE.BufferAttribute | undefined;
      const paint = mat === 'skin' ? new THREE.Color(1, 1, 1) : mat.color;
      const glow = mat === 'skin' ? 0 : Math.min(1, mat.emissive.r + mat.emissive.g + mat.emissive.b);
      const color = new Float32Array(count * 3);
      const flags = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        color.set([paint.r * (own?.getX(i) ?? 1), paint.g * (own?.getY(i) ?? 1), paint.b * (own?.getZ(i) ?? 1)], i * 3);
        flags.set([JOINTS.indexOf(joint), mat === 'skin' ? 1 : 0, glow], i * 3);
      }
      for (const name of Object.keys(piece.attributes)) if (name !== 'position' && name !== 'normal') piece.deleteAttribute(name);
      piece.setAttribute('aPaint', new THREE.BufferAttribute(color, 3));
      piece.setAttribute('aPart', new THREE.BufferAttribute(flags, 3));
      pieces.push(piece);
    }
  const merged = mergeGeometries(pieces)!;
  for (const piece of pieces) piece.dispose();
  return merged;
}

const bones = /* glsl */ `
attribute vec3 aPaint; attribute vec3 aPart; attribute vec3 aCoat;
uniform highp sampler2D tBones;
mat4 bone() {
  ivec2 at = ivec2(int(aPart.x + 0.5) * 3, gl_InstanceID);
  vec4 a = texelFetch(tBones, at, 0), b = texelFetch(tBones, at + ivec2(1, 0), 0), c = texelFetch(tBones, at + ivec2(2, 0), 0);
  return mat4(a.x, b.x, c.x, 0.0, a.y, b.y, c.y, 0.0, a.z, b.z, c.z, 0.0, a.w, b.w, c.w, 1.0);
}`;

const local = new THREE.Matrix4();
const euler = new THREE.Euler();
const spin = new THREE.Quaternion();
const at = new THREE.Vector3();
const size = new THREE.Vector3();
const coat = new THREE.Color();

/** Any number of posed office droids in one draw call. Rewrite every slot each frame, then `commit`. */
export class Troupe {
  readonly mesh: THREE.InstancedMesh;
  private readonly data: Float32Array;
  private readonly texture: THREE.DataTexture;
  private readonly coat: THREE.InstancedBufferAttribute;
  private readonly places: THREE.Matrix4[];
  private readonly locals: THREE.Matrix4[][];

  constructor(
    readonly count: number,
    droid: THREE.BufferGeometry,
    quarry: Quarry,
  ) {
    const geometry = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(droid.attributes)) geometry.setAttribute(name, attribute);
    this.data = new Float32Array(JOINTS.length * 3 * count * 4);
    this.texture = new THREE.DataTexture(this.data, JOINTS.length * 3, count, THREE.RGBAFormat, THREE.FloatType);
    this.coat = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    geometry.setAttribute('aCoat', this.coat);
    this.places = Array.from({ length: count }, () => new THREE.Matrix4());
    this.locals = Array.from({ length: count }, () => JOINTS.map(() => new THREE.Matrix4()));
    const uniforms = { tBones: { value: this.texture } };
    const rig = (shader: THREE.WebGLProgramParametersWithUniforms) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${bones}\nvarying vec3 vPaint; varying vec2 vKind;`)
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = mat3(bone()) * objectNormal;')
        .replace('#include <begin_vertex>', 'vec3 transformed = (bone() * vec4(position, 1.0)).xyz;\nvPaint = mix(aPaint, aPaint * aCoat, aPart.y); vKind = aPart.yz;');
    };
    const material = quarry.keep(new THREE.MeshPhysicalMaterial({ roughness: 0.36, metalness: 0.08, clearcoat: 0.55, clearcoatRoughness: 0.25, envMap: quarry.sky, envMapIntensity: 0.6 }));
    material.onBeforeCompile = (shader) => {
      rig(shader);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vPaint; varying vec2 vKind;')
        .replace('#include <color_fragment>', 'diffuseColor.rgb *= vPaint;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vPaint * vKind.y * 0.75;');
    };
    material.customProgramCacheKey = () => 'whitepill-troupe';
    const depth = quarry.keep(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
    depth.onBeforeCompile = rig;
    depth.customProgramCacheKey = () => 'whitepill-troupe-depth';
    this.mesh = new THREE.InstancedMesh(geometry, material, count);
    this.mesh.customDepthMaterial = depth;
    this.mesh.name = 'Troupe';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
  }

  set(slot: number, place: Place, pose: Pose) {
    const scale = place.size ?? 1;
    const matrix = this.places[slot].compose(at.set(place.x, place.y, place.z), spin.setFromEuler(euler.set(place.tilt ?? 0, place.turn ?? 0, place.roll ?? 0, 'YXZ')), size.setScalar(scale));
    this.mesh.setMatrixAt(slot, matrix);
    coat.set(place.color);
    this.coat.setXYZ(slot, coat.r, coat.g, coat.b);
    const joints = this.locals[slot];
    for (const [i, joint] of JOINTS.entries()) {
      const pivot = PIVOT[joint];
      const angles = joint === 'eyes' ? undefined : pose[joint];
      const out = joints[i].makeTranslation(pivot);
      if (angles) out.multiply(local.makeRotationFromEuler(euler.set(angles[0], angles[1], angles[2], 'XYZ')));
      if (joint === 'eyes') out.multiply(local.makeScale(1, Math.max(0.06, pose.eyes ?? 1), 1));
      out.multiply(local.makeTranslation(-pivot.x, -pivot.y + (joint === 'body' ? (pose.lift ?? 0) : 0), -pivot.z));
      const parent = PARENT[joint];
      if (parent) out.premultiply(joints[JOINTS.indexOf(parent)]);
      const e = out.elements;
      this.data.set([e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]], (slot * JOINTS.length + i) * 12);
    }
  }

  hide(slot: number) {
    this.mesh.setMatrixAt(slot, this.places[slot].makeScale(0, 0, 0));
  }

  /** Where a joint has carried its share of the droid, for things a droid wears or holds. */
  joint(slot: number, joint: Joint, into: THREE.Matrix4): THREE.Matrix4 {
    return into.multiplyMatrices(this.places[slot], this.locals[slot][JOINTS.indexOf(joint)]);
  }

  commit() {
    this.texture.needsUpdate = true;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.coat.needsUpdate = true;
  }

  dispose() {
    this.texture.dispose();
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}

/** One stride per beat, feet landing on it. `beat` may be offset per droid. */
export function jog(beat: number, effort = 1): Pose {
  const swing = Math.sin(beat * Math.PI) * effort;
  const cross = Math.cos(beat * Math.PI) * effort;
  const knee = (s: number) => 0.35 + 0.95 * Math.max(0, s) ** 1.2;
  return {
    lift: 0.07 * effort * Math.abs(cross) - 0.05,
    body: [0.14, 0.12 * swing, 0.03 * swing],
    neck: [-0.08, -0.1 * swing, 0],
    armL: [0.75 * swing - 0.1, 0, -0.16],
    armR: [-0.75 * swing - 0.1, 0, 0.16],
    forearmL: [-1.45, 0, 0.2],
    forearmR: [-1.45, 0, -0.2],
    thighL: [-0.72 * swing - 0.22, 0, 0],
    thighR: [0.72 * swing - 0.22, 0, 0],
    shinL: [knee(cross), 0, 0],
    shinR: [knee(-cross), 0, 0],
    footL: [-0.12 + 0.25 * Math.max(0, -swing), 0, 0],
    footR: [-0.12 + 0.25 * Math.max(0, swing), 0, 0],
  };
}

/** A small happy bounce on the beat with both arms up. `rise` is 0 to 1. */
export function cheer(beat: number, rise: number, lean = 0): Pose {
  const hop = Math.abs(Math.sin(beat * Math.PI)) * rise;
  const wave = Math.sin(beat * Math.PI * 2) * 0.22 * rise;
  return {
    lift: 0.14 * hop - 0.02,
    body: [0, lean, 0.05 * Math.sin(beat * Math.PI)],
    neck: [-0.22 * rise, 0, wave * 0.4],
    armL: [-2.75 * rise, 0, -0.32 + wave],
    armR: [-2.75 * rise, 0, 0.32 + wave],
    forearmL: [-0.35, 0, 0],
    forearmR: [-0.35, 0, 0],
    thighL: [-0.25 * hop, 0, 0],
    thighR: [-0.25 * hop, 0, 0],
    shinL: [0.5 * hop, 0, 0],
    shinR: [0.5 * hop, 0, 0],
  };
}
