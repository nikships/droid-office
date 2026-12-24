import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';
import { AIR } from './material';
import type { PaneLight } from './index';

export type Break = {
  at: THREE.Vector3;
  /** Seconds since. Below 0 there is nothing yet. */
  age: number;
  /** Metres a second the pieces were already travelling. */
  way?: THREE.Vector3;
  /** How wide the sheet was that broke, and which way it faced. */
  half: readonly [x: number, y: number];
  turn: THREE.Quaternion;
  /** Metres a second the pieces fly apart. */
  force?: number;
  /** Metres across the bigger pieces are. */
  size?: number;
  /** Share of gravity left to them. */
  weight?: number;
  /** The height of whatever stops them. They fall for ever unless given. */
  floor?: number;
  color: THREE.Color;
  seed?: number;
};
const SLOTS = 8;
const EACH = 150;

/** Sheets of glass that have just been gone through: clear pieces that turn over and flash in the light. The newest few are drawn. */
export function buildShards(light: Pick<PaneLight, 'sun' | 'sunColor' | 'zenith' | 'ground' | 'haze' | 'fog' | 'hazeSun'>) {
  const random = seeded(404);
  const piece = new THREE.BufferGeometry();
  const corners = [0.1, 2.0, 3.7, 5.2].map((a, i) => [Math.cos(a) * (0.55 + 0.45 * ((i * 0.618) % 1)), Math.sin(a) * (0.6 + 0.4 * ((i * 0.37) % 1))]);
  // Thin, with a bright ground edge that says glass from any side.
  const thick = 0.035;
  const position: number[] = [];
  const normal: number[] = [];
  const edge: number[] = [];
  const face = (z: number, n: number) => {
    for (const t of [
      [0, 1, 2],
      [0, 2, 3],
    ])
      for (const i of n > 0 ? t : [...t].reverse()) {
        position.push(corners[i][0], corners[i][1], z);
        normal.push(0, 0, n);
        edge.push(0);
      }
  };
  face(thick, 1);
  face(-thick, -1);
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % corners.length];
    const n = [b[1] - a[1], a[0] - b[0]];
    for (const [p, z] of [
      [a, -thick],
      [b, -thick],
      [b, thick],
      [a, -thick],
      [b, thick],
      [a, thick],
    ] as const) {
      position.push(p[0], p[1], z);
      normal.push(n[0], n[1], 0);
      edge.push(1);
    }
  });
  piece.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  piece.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  piece.setAttribute('edge', new THREE.Float32BufferAttribute(edge, 1));
  piece.setAttribute('dice', new THREE.InstancedBufferAttribute(new Float32Array(SLOTS * EACH * 4).map(random), 4));
  const slots = Array.from({ length: SLOTS }, () => ({ at: new THREE.Vector4(0, 0, 0, -1), way: new THREE.Vector4(), turn: new THREE.Vector4(0, 0, 0, 1), sheet: new THREE.Vector4(), tint: new THREE.Vector4(), floor: -1e6 }));
  const list = (key: Exclude<keyof (typeof slots)[number], 'floor'>) => ({ value: slots.map((slot) => slot[key]) });
  const uniforms: Record<string, THREE.IUniform> = {
    ...Object.fromEntries((['sun', 'sunColor', 'zenith', 'ground', 'haze', 'fog', 'hazeSun'] as const).map((key) => [key, { value: light[key] }])),
    at: list('at'),
    way: list('way'),
    turn: list('turn'),
    sheet: list('sheet'),
    tint: list('tint'),
    floors: { value: slots.map(({ floor }) => floor) },
  };
  const mesh = new THREE.InstancedMesh(
    piece,
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.DoubleSide,
      transparent: true,
      vertexShader: /* glsl */ `
attribute vec4 dice;
attribute float edge;
/** Middle and age; speed and size; which way it faced; half its size, force and weight; colour and seed. */
uniform vec4 at[${SLOTS}], way[${SLOTS}], turn[${SLOTS}], sheet[${SLOTS}], tint[${SLOTS}];
uniform float floors[${SLOTS}];
varying vec3 vWorld, vN, vTint;
varying float vEdge, vShow;
vec3 spun(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
  int s = gl_InstanceID / ${EACH};
  float age = at[s].w;
  gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
  if (age < 0.0 || age > 1.6) return;
  vec4 d = fract(dice + tint[s].w * vec4(0.37, 0.61, 0.83, 0.29));
  vec2 q = d.xy * 2.0 - 1.0;
  float big = way[s].w * (0.18 + 0.82 * d.w * d.w * d.w);
  vec3 out_ = vec3(q * vec2(0.7, 0.7) + (d.zw - 0.5) * 0.5, (d.z - 0.32) * 1.5);
  float gone = 1.0 - exp(-2.6 * age);
  vec3 c = vec3(q * sheet[s].xy, 0.0) + out_ * sheet[s].z * gone * (0.4 + d.w);
  c = at[s].xyz + way[s].xyz * age + spun(turn[s], c);
  c.y -= 9.0 * sheet[s].w * age * age;
  // Off the ground again, less far and further out.
  float under = floors[s] - c.y;
  if (under > 0.0) { c.y = floors[s] + 0.04 + 0.42 * under * exp(-under * 0.42); c.xz += (d.xy - 0.5) * min(under, 5.0) * 0.8; }
  float a = (d.x * 13.0 - 6.0) * age + d.y * 6.28 * min(age * 8.0, 1.0), b = (d.z * 15.0 - 7.0) * age;
  mat3 X = mat3(1, 0, 0, 0, cos(a), sin(a), 0, -sin(a), cos(a)), Y = mat3(cos(b), 0, -sin(b), 0, 1, 0, sin(b), 0, cos(b));
  mat3 T = Y * X;
  vec3 p = position * vec3(big, big, min(big, 0.6) + 0.12);
  vShow = 1.0 - smoothstep(0.9, 1.6, age);
  vec4 w = vec4(c + spun(turn[s], T * p) * vShow, 1.0);
  vN = spun(turn[s], T * normal);
  vWorld = w.xyz; vEdge = edge; vTint = tint[s].rgb;
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
      fragmentShader: /* glsl */ `
varying vec3 vWorld, vN, vTint;
varying float vEdge, vShow;
uniform vec3 sun, sunColor, zenith, ground, haze;
uniform float hazeSun, fog;
${AIR}
void main() {
  vec3 to = vWorld - cameraPosition, v = normalize(to), n = normalize(vN);
  if (dot(n, v) > 0.0) n = -n;
  vec3 r = reflect(v, n);
  float graze = pow(1.0 - max(dot(-v, n), 0.0), 3.0);
  float glint = pow(max(dot(r, sun), 0.0), 40.0) * 3.0 + pow(max(dot(r, normalize(vec3(0.3, 0.9, 0.2))), 0.0), 24.0) * 0.9;
  vec3 c = air(r) * (0.35 + graze) + sunColor * glint + vTint * mix(0.12, 1.0, vEdge);
  float veil = exp(-fog * length(to));
  gl_FragColor = vec4(mix(air(v), c, veil), mix(clamp(0.16 + graze * 0.7 + glint * 0.5, 0.0, 0.9), 1.0, vEdge) * vShow * veil);
}`,
    }),
    SLOTS * EACH,
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return {
    mesh,
    update(breaks: readonly Break[]) {
      const now = breaks.filter(({ age }) => age >= 0 && age < 1.6).slice(-SLOTS);
      mesh.visible = now.length > 0;
      slots.forEach((slot, i) => {
        const one = now[i];
        if (!one) return void (slot.at.w = -1);
        slot.at.set(one.at.x, one.at.y, one.at.z, one.age);
        slot.way.set(one.way?.x ?? 0, one.way?.y ?? 0, one.way?.z ?? 0, one.size ?? 0.6);
        slot.turn.set(one.turn.x, one.turn.y, one.turn.z, one.turn.w);
        slot.sheet.set(one.half[0], one.half[1], one.force ?? 6, one.weight ?? 1);
        slot.tint.set(one.color.r, one.color.g, one.color.b, one.seed ?? 0);
        uniforms.floors.value[i] = one.floor ?? -1e6;
      });
    },
    dispose() {
      piece.dispose();
      mesh.material.dispose();
      mesh.dispose();
    },
  };
}
