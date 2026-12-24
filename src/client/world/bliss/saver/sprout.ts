import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';
import type { Hill, Touch } from '../hill';
import { material, solid, type Atmosphere } from './gloss';
import { turned, type Run } from './pipes';
import { CAP } from './ride';
import { BEAT, TURNS, type Way } from './way';

/** Where pipes come out of the grass round the owner, in the ride's metres, and on which beat. */
const SPOTS = [
  [-6.5, -8, 0.12, '#b4e33f'],
  [7.5, -10, 0.25, '#ff5f8f'],
  [-10, 5, 0.38, '#7fe3f5'],
  [9, 7, 0.5, '#fff04a'],
  [0.5, -19, 0.5, '#2f6bff'],
  [2, 13, 0.62, '#b4e33f'],
  [-17, -16, 0.75, '#ff5f8f'],
  [18, -20, 0.88, '#7fe3f5'],
  [21, 3, 1, '#7c5cff'],
  [-22, -2, 1.12, '#fff04a'],
  [-14, 21, 1.25, '#2f6bff'],
  [15, 24, 1.38, '#ff5f8f'],
  [-6, -34, 1, '#fbfdff'],
  [14, -38, 1.25, '#b4e33f'],
  [-30, -27, 1.4, '#7fe3f5'],
  [33, -14, 1.5, '#fff04a'],
] as const;

export const sprouts = (): Run[] => {
  const random = seeded(4);
  return SPOTS.map(([x, z, from, color], i): Run => {
    const at = new THREE.Vector3(x, -14, z);
    const points = [at.clone()];
    const climb = (up: number) => points.push(at.setY(at.y + up).clone());
    const out = Math.abs(x) > Math.abs(z) ? 0 : 2;
    const go = (axis: 0 | 2, by: number) => points.push(at.setComponent(axis, at.getComponent(axis) + by).clone());
    const away = (axis: 0 | 2) => Math.sign(at.getComponent(axis) || 1);
    climb(21 + 9 * random());
    go(out, away(out) * (6 + 6 * random()));
    climb(8 + 9 * random());
    go(out ? 0 : 2, away(out ? 0 : 2) * (6 + 8 * random()));
    climb(9 + 12 * random());
    go(out, away(out) * (8 + 8 * random()));
    climb(10 + 10 * random());
    return { points, radius: 0.75 + 0.75 * random(), color, from, joint: i % 3 === 2 ? 'ball' : 'elbow' };
  });
};

/** The grass opening for each of them, and the wave that runs out from where the owner stood. */
export function holes(hill: Hill, shift: THREE.Vector3, beat: number): Touch[] {
  return [[0, 0, 0] as const, ...SPOTS]
    .filter(([, , from]) => beat >= from)
    .slice(0, 5)
    .map(([x, z, from], i) => ({ at: new THREE.Vector3(x + shift.x, hill.heightAt(x + shift.x, z + shift.z), z + shift.z), radius: i ? 3 : 5.5, age: (beat - from) * BEAT, bright: i ? 1 : 2 }));
}

/** The first pipe of all comes up under the owner's own feet, and its cap is what throws them. */
export function lift(way: Way, air: Atmosphere) {
  const uniforms = { uTop: { value: 0 }, uBeat: { value: 0 }, uKick: { value: 0 } };
  const cap = turned(
    [
      [-60, 2.35],
      [-1.75, 2.35],
      [-1.75, CAP + 0.12],
      [-1.55, CAP + 0.3],
      [-0.22, CAP + 0.3],
      [0, CAP + 0.06],
      [0, CAP - 0.3],
      [-0.08, CAP - 0.38],
      [-0.08, 0],
    ],
    56,
  ).rotateZ(Math.PI / 2);
  const mesh = solid(
    cap,
    material(
      air,
      uniforms,
      /* glsl */ `uniform float uTop; varying vec3 vN, vP; varying vec3 vOwn;
void main() { vN = normal; vOwn = position; vP = position + vec3(0.0, uTop, 0.0); gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0); }`,
      /* glsl */ `varying vec3 vN, vP; varying vec3 vOwn; uniform float uBeat, uKick;
void main() {
  vec3 toEye = cameraPosition - vP, v = normalize(toEye), n = normalize(vN);
  float r = length(vOwn.xz);
  vec3 c;
  if (vOwn.y > -1.7 && r > ${(CAP - 0.4).toFixed(2)}) c = candy(vec3(0.86, 0.9, 0.96), n, v, 1.0);
  else if (n.y > 0.5) {
    // A button, and somebody has pressed it from underneath.
    vec3 skin = vec3(1.0, 0.07, 0.34);
    float ring = fract(r * 0.75 - uBeat * 2.0);
    c = candy(skin, n, v, 0.0) + skin * 0.35 + vec3(1.0, 0.8, 0.9) * smoothstep(0.12, 0.0, abs(ring - 0.5)) * 0.8;
  } else c = candy(vec3(1.0, 0.07, 0.34), n, v, 0.0);
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
    ),
  );
  const at = new THREE.Vector3();
  return {
    mesh,
    update(beat: number, kick: number) {
      const x = Math.max(0, beat - TURNS.thrown);
      // Recoils once it has let go of them, and rings.
      uniforms.uTop.value = way.at(Math.min(beat, TURNS.thrown), at).y - 0.02 - 2.2 * Math.exp(-2.5 * x) * Math.sin(6 * x);
      uniforms.uBeat.value = beat;
      uniforms.uKick.value = kick;
      mesh.visible = beat > 0;
    },
  };
}
