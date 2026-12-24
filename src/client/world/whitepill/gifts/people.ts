import * as THREE from 'three';
import { WORKER_PIVOTS as P } from '../../character/worker-model';
import { droidLods } from '../../concert/crowd/droid';
import type { Owner } from '../../concert/owner';
import { inFlight, whereabouts } from '../../concert/thrown';
import type { Model, PaintBox } from '../abundance/paint';
import type { Cue } from '../score';

const { abs, hypot, max, PI } = Math;

/** One droid for one frame. Everything but its place may be left out. */
export type Person = {
  x: number;
  y: number;
  z: number;
  yaw: number;
  size?: number;
  coat: readonly number[];
  /** 0 to 1: legs running, both arms up, a deep bow, sitting, arms and legs thrown out, one hand up. */
  run?: number;
  arms?: number;
  bow?: number;
  sit?: number;
  star?: number;
  hand?: number;
  /** Radians head over heels, and sideways. */
  tumble?: number;
  roll?: number;
  /** Beats behind everybody else. */
  late?: number;
  /** How far over their head their crown still is, or null for none. */
  crown?: number | null;
};

/** Metres round something bursting within which everybody jumps, and how high right beside it. */
const SCARED = { reach: 8, high: 1.7 };
/** Metres from the eye at which each plainer droid will do. */
const FAR = [4, 10, 30, 80];
const f = (x: number) => x.toFixed(5);
const joint = ({ x, y, z }: THREE.Vector3) => `vec3(side * ${f(abs(x))}, ${f(y)}, ${f(z)})`;
const middle = ({ y, z }: THREE.Vector3) => `vec3(0.0, ${f(y)}, ${f(z)})`;

const POSE = /* glsl */ `
#ifndef PI
#define PI 3.14159265
#endif
attribute vec4 aPaint, aJoint, aSpot, aDo, aCoat, aAct, aLimb;
uniform float uBeat;
varying vec3 vPaint;
varying float vGlow;
mat3 rx(float a) { float s = sin(a), c = cos(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 ry(float a) { float s = sin(a), c = cos(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 rz(float a) { float s = sin(a), c = cos(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
void turn(inout vec3 p, inout vec3 n, vec3 pivot, mat3 m) { p = m * (p - pivot) + pivot; n = m * n; }
void person(inout vec3 p, inout vec3 n) {
  int bone = int(aJoint.x + 0.5);
  float side = p.x < 0.0 ? -1.0 : 1.0;
  float run = aDo.x, arms = aDo.y, b = uBeat + aDo.z;
  float bow = aAct.x, sit = aAct.y, star = aAct.z, hand = side > 0.0 ? aAct.w : 0.0;
  float swing = sin(b * 2.0 * PI) * run, cross_ = cos(b * 2.0 * PI) * run;
  float hop = abs(sin(b * PI)) * arms * (1.0 - run) * (1.0 - sit) * (1.0 - star);
  if (bone >= 7 && bone <= 12) {
    if (bone >= 11) turn(p, n, ${joint(P.footR)}, rx((-0.12 + 0.25 * max(0.0, side * swing)) * run + 0.5 * star));
    if (bone >= 9) turn(p, n, ${joint(P.shinR)}, rx((0.35 + 0.95 * pow(max(0.0, -side * cross_), 1.2)) * run + 0.5 * hop + 1.35 * sit + 0.35 * star));
    turn(p, n, ${joint(P.thighR)}, rx(side * 0.72 * swing - 0.22 * run - 0.25 * hop - 1.45 * sit - 0.25 * star) * rz(side * (0.62 * star + 0.12 * sit)));
  } else {
    if (bone == 1) turn(p, n, ${middle(P.rotor)} + vec3(${f(P.rotor.x)}, 0.0, 0.0), rz(-uBeat));
    if (bone >= 3 && bone <= 6) {
      float flail = 0.22 * sin(b * 4.0 * PI + side) * arms * (1.0 - star);
      float up = max(arms, hand);
      if (bone >= 5) turn(p, n, ${joint(P.forearmR)}, rx(mix(mix(-0.2 - 1.25 * run, -1.3, bow * step(0.0, side)), -0.3, max(up, star))) * rz(-side * 0.2 * (1.0 - up)));
      float fore = mix(-side * 0.75 * swing - 0.1 - 0.5 * bow * step(0.0, side), -2.75 + flail, up);
      turn(p, n, ${joint(P.armR)}, rx(mix(fore, -0.35, star)) * rz(side * mix(mix(0.14, 0.34 - 0.2 * hand, up), 1.95 + 0.35 * sin(b * 4.0 * PI + side), star) + flail));
    }
    if (bone == 2 || bone == 13) turn(p, n, ${middle(P.neck)}, rx(-0.08 * run - 0.2 * arms - 0.25 * hand + 0.35 * bow - 0.3 * star) * rz(0.1 * sin(b * PI) * (1.0 - bow)));
    turn(p, n, ${middle(P.thighL)}, rx(0.17 * run + 1.05 * bow) * ry(0.12 * swing));
  }
  p.y += 0.07 * abs(cross_) - 0.05 * run + 0.16 * hop - 0.52 * sit;
  turn(p, n, vec3(0.0, 0.7, 0.0), rz(aLimb.x) * rx(aCoat.w));
  mat3 facing = ry(aSpot.w);
  p = facing * p * aDo.w + aSpot.xyz;
  n = facing * n;
}`;

type Tier = { geometry: THREE.InstancedBufferGeometry; lists: THREE.InstancedBufferAttribute[]; count: number };

/** Everybody in the act but the owner's own friends: one light droid at five levels of detail, posed on the graphics card. */
export function buildPeople(box: PaintBox, castle: Model, most: number) {
  const group = new THREE.Group();
  const uniforms = { uBeat: { value: 0 } };
  const rig = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${POSE}`)
      .replace('#include <beginnormal_vertex>', 'vec3 posed = position, objectNormal = normal;\nperson(posed, objectNormal);')
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = posed;
        vec3 ink = aPaint.rgb / 255.0;
        ink *= ink;
        float kind = floor(aPaint.a + 0.5);
        vPaint = kind == 1.0 ? ink * aCoat.rgb : kind == 4.0 ? aCoat.rgb : ink;
        vGlow = kind > 1.5 ? 1.0 : 0.0;`,
      );
  };
  const make = (metal: boolean) => {
    const material = new THREE.MeshStandardMaterial({ roughness: metal ? 0.22 : 0.4, metalness: metal ? 1 : 0.08, envMap: box.room.texture, envMapIntensity: metal ? 1.1 : 0.55 });
    material.onBeforeCompile = (shader) => {
      rig(shader);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vPaint;\nvarying float vGlow;')
        .replace('#include <color_fragment>', 'diffuseColor.rgb *= vPaint;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vPaint * vGlow * 0.8;');
    };
    material.customProgramCacheKey = () => 'whitepill-people';
    box.shared.add(material);
    return material;
  };
  const [plain, gold] = [make(false), make(true)];
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (shader) => {
    rig(shader);
    shader.vertexShader = shader.vertexShader.replace('vec3 transformed = posed;', 'vec3 transformed = position, unlit = vec3(0.0, 1.0, 0.0);\nperson(transformed, unlit);');
  };
  depth.customProgramCacheKey = () => 'whitepill-people-depth';
  box.shared.add(depth);

  const tier = (source: THREE.BufferGeometry, count: number, material: THREE.Material, shadow: boolean): Tier => {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(source.index);
    for (const [name, attribute] of Object.entries(source.attributes)) geometry.setAttribute(name, attribute);
    const lists = ['aSpot', 'aDo', 'aCoat', 'aAct', 'aLimb'].map((name) => {
      const list = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
      list.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, list);
      return list;
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.customDepthMaterial = depth;
    mesh.frustumCulled = false;
    mesh.castShadow = shadow;
    mesh.receiveShadow = shadow;
    group.add(mesh);
    return { geometry, lists, count: 0 };
  };
  const tiers = droidLods().map((droid, level) => tier(droid, most, plain, level < 2));

  // A crown is one more part of the head, so it goes wherever the head goes.
  const crown = castle.part('Crown').geometry.clone().scale(0.66, 0.66, 0.66).translate(0, 1.315, -0.005);
  const { count } = crown.attributes.position;
  const paint = new Float32Array(count * 4);
  const bones = new Float32Array(count * 4);
  const from = crown.attributes.aPaint;
  for (let i = 0; i < count; i++) {
    paint.set([Math.sqrt(from.getX(i)) * 255, Math.sqrt(from.getY(i)) * 255, Math.sqrt(from.getZ(i)) * 255, 0], i * 4);
    bones[i * 4] = 2;
  }
  for (const name of ['aFinish', 'aShade', 'uv']) crown.deleteAttribute(name);
  crown.setAttribute('aPaint', new THREE.BufferAttribute(paint, 4));
  crown.setAttribute('aJoint', new THREE.BufferAttribute(bones, 4));
  const crowns = tier(crown, most, gold, true);

  const all = [...tiers, crowns];
  const eye = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const bursts: { at: THREE.Vector3; since: number }[] = [];
  const write = (into: Tier, who: Person, lift: number, size: number, jump: number) => {
    const slot = into.count++;
    if (slot >= most) return;
    const [spots, does, coats, acts, limbs] = into.lists;
    spots.setXYZW(slot, who.x, who.y + lift, who.z, who.yaw);
    does.setXYZW(slot, who.run ?? 0, who.arms ?? 0, who.late ?? 0, size);
    coats.setXYZW(slot, who.coat[0], who.coat[1], who.coat[2], who.tumble ?? 0);
    acts.setXYZW(slot, who.bow ?? 0, who.sit ?? 0, max(who.star ?? 0, jump), who.hand ?? 0);
    limbs.setXYZW(slot, who.roll ?? 0, 0, 0, 0);
  };
  return {
    group,
    begin(cue: Cue, owner: Owner) {
      uniforms.uBeat.value = cue.beat;
      bursts.length = 0;
      for (const thrown of inFlight(owner.deeds, cue)) {
        const since = cue.time - thrown.burst;
        if (since > 0 && since < 1.2) bursts.push({ at: whereabouts(thrown, thrown.burst - thrown.at, new THREE.Vector3()).multiplyScalar(thrown.size), since });
      }
      for (const one of all) one.count = 0;
      eye.copy(owner.eye);
      ahead.copy(owner.ahead);
    },
    add(who: Person) {
      const [dx, dy, dz] = [who.x - eye.x, who.y + 0.7 - eye.y, who.z - eye.z];
      const reach = hypot(dx, dy, dz);
      // Well past the edge of the widest window, or in the way of their own shadow.
      if (dx * ahead.x + dz * ahead.z < (reach < 10 ? -6 : 0.2 * hypot(dx, dz) - 2)) return;
      const size = who.size ?? 1.15;
      const level = FAR.findIndex((far) => reach < far);
      let jump = 0;
      for (const { at, since } of bursts) {
        const away = hypot(who.x - at.x, who.y + 0.7 - at.y, who.z - at.z);
        const k = (since - 0.03 * away) / 0.62;
        if (away < SCARED.reach && k > 0 && k < 1) jump = max(jump, (1 - away / SCARED.reach) * 4 * k * (1 - k));
      }
      const lift = SCARED.high * jump;
      write(tiers[level < 0 ? 4 : level], who, lift, size, jump);
      if (who.crown !== undefined && who.crown !== null) write(crowns, who, who.crown + 1.3 * lift, size, jump);
    },
    end() {
      for (const { geometry, lists, count: n } of all) {
        geometry.instanceCount = Math.min(n, most);
        for (const list of lists) {
          list.clearUpdateRanges();
          list.addUpdateRange(0, Math.min(n, most) * 4);
          list.needsUpdate = n > 0;
        }
      }
    },
  };
}
export type People = ReturnType<typeof buildPeople>;

/** Which way to turn to face something. The droids face +z. */
export const facing = (x: number, z: number, to: { x: number; z: number }) => Math.atan2(to.x - x, to.z - z);
export const about = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
export const TAU = 2 * PI;
