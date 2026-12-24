import * as THREE from 'three';
import type { Copies } from '../performer';
import { ramp, type Cue } from '../score';
import { BEGINS, EVERY } from './strokes';
import { T } from './way';

/** How many pairs stand in each ring, and how far out it is. */
const RINGS = [
  { away: 12.5, count: 5 },
  { away: 19, count: 9 },
  { away: 28, count: 12 },
  { away: 40, count: 14 },
] as const;
/** Radians either side of straight ahead that stay clear in the nearer rings, for the two who dance with the owner. */
const CLEAR = 0.62;
const APART = 0.95;
/** Seconds of light behind each hand. */
const TAIL = 1.7;
const ALONG = 72;
const STRANDS = 3;
const TINTS = [
  [1.55, 0.5, 0.11],
  [0.42, 0.72, 1.35],
  [1.25, 0.42, 0.85],
  [0.35, 1.2, 0.85],
  [1.3, 0.95, 0.45],
] as const;

const wander = (n: number) => {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
};
const PAIRS = RINGS.flatMap(({ away, count }, ring) =>
  Array.from({ length: count }, (_, i) => {
    const n = ring * 20 + i;
    const keep = ring < 2 ? CLEAR : 0;
    const angle = keep + ((i + 0.5 + 0.5 * (wander(n) - 0.5)) / count) * (Math.PI * 2 - keep * 2);
    return {
      angle,
      away: away * (0.92 + 0.16 * wander(n + 0.3)),
      phase: wander(n + 0.7) * Math.PI * 2,
      spin: (i % 2 ? 1 : -1) * (0.9 + 0.5 * wander(n + 0.1)),
      /** They light up outwards from the owner on "talking", and go up in no order at all on "That's". */
      lights: T.talking - 0.1 + ring * 0.23 + 0.2 * wander(n + 0.5),
      goes: T.mine + 0.75 * wander(n + 0.9),
      tint: n,
    };
  }),
);
export const DANCING = PAIRS.length * 2;
/** Seconds that one of them takes to go up. */
const UP = 0.55;

/** Everybody else who got talking: pairs all the way to the horizon, each drawing on the dark with their own hands. */
export class Pairs {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly uniforms: Record<'tHands' | 'uTime' | 'uCentre' | 'uYaw' | 'uGain' | 'uPixel', THREE.IUniform>;
  private readonly m = new THREE.Matrix4();
  private readonly at = new THREE.Vector3();
  private readonly size = new THREE.Vector3();
  private readonly turned = new THREE.Quaternion();
  private readonly tints = TINTS.map(([r, g, b]) => new THREE.Color(0.5 + 0.35 * r, 0.5 + 0.35 * g, 0.5 + 0.35 * b));

  /** `hands` is where both hands of somebody dancing on the spot are, left then right, sixty times a second from `BEGINS`. */
  constructor(hands: THREE.DataTexture) {
    this.uniforms = { tHands: { value: hands }, uTime: { value: 0 }, uCentre: { value: new THREE.Vector3() }, uYaw: { value: 0 }, uGain: { value: 1 }, uPixel: { value: 0.001 } };
    const geometry = new THREE.InstancedBufferGeometry();
    const strip = new Float32Array(ALONG * 2 * 3);
    const index = new Uint16Array((ALONG - 1) * 6);
    for (let i = 0; i < ALONG; i++) {
      strip.set([i / (ALONG - 1), -1, 0, i / (ALONG - 1), 1, 0], i * 6);
      if (i < ALONG - 1) index.set([i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2], i * 6);
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(strip, 3));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    const lines = PAIRS.flatMap((pair) => [1, -1].flatMap((side) => [0, 1].flatMap((hand) => Array.from({ length: STRANDS }, (_, s) => ({ ...pair, side, hand, strand: s / (STRANDS - 1) - 0.5 })))));
    const each = (name: string, size: number, of: (line: (typeof lines)[number]) => readonly number[]) => geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(lines.flatMap(of)), size));
    each('stand', 4, ({ angle, away, phase, spin }) => [angle, away, phase, spin]);
    each('part', 4, ({ side, hand, strand, tint }) => [side, hand, strand, wander(tint)]);
    each('when', 2, ({ lights, goes }) => [lights, goes]);
    each('tint', 3, ({ tint, side }) => TINTS[(tint + (side > 0 ? 0 : 1)) % TINTS.length]);
    geometry.instanceCount = lines.length;
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        vertexShader: VERTEX,
        fragmentShader: /* glsl */ `
varying float vAcross, vLight;
varying vec3 vTint;
void main() {
  float core = max(1.0 - vAcross * vAcross, 0.0);
  gl_FragColor = vec4((vTint + 0.2 * core * core) * core * vLight, 1.0);
}`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  /** `centre` and `yaw` are where the owner stood and looked when the floor went black. Poses the dancers in `copies`. */
  show(cue: Cue, centre: THREE.Vector3, yaw: number, copies: Copies, pixel: number) {
    const { time } = cue;
    const { uniforms: u, m, at, size, turned } = this;
    u.uTime.value = time;
    u.uCentre.value.copy(centre);
    u.uYaw.value = yaw;
    u.uPixel.value = pixel;
    u.uGain.value = 1 + (cue.soft ? 0 : 0.5 * cue.kick);
    let n = 0;
    for (const { angle, away, phase, spin, lights, goes, tint } of PAIRS) {
      const come = ramp(time, lights, lights + 0.3);
      const gone = ramp(time, goes, goes + UP);
      if (!come || gone >= 1) continue;
      const a = phase + spin * (time - T.talking);
      for (const side of [1, -1]) {
        at.set(centre.x - Math.sin(yaw + angle) * away + side * APART * Math.cos(a), 6 * gone * gone, centre.z - Math.cos(yaw + angle) * away + side * APART * Math.sin(a));
        const thin = (1 - gone) ** 2;
        size.set(thin, come * (1 + 3 * gone * gone), thin);
        turned.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.atan2(-side * Math.cos(a), -side * Math.sin(a)));
        copies.set(n++, { matrix: m.compose(at, turned, size), move: 'groove', beat: cue.beat, night: 1, turn: n, tint: this.tints[(tint + (side > 0 ? 0 : 1)) % TINTS.length] });
      }
    }
    copies.commit(n, time, 1.5);
  }

  dispose() {
    this.uniforms.tHands.value.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

const VERTEX = /* glsl */ `
attribute vec4 stand, part;
attribute vec2 when;
attribute vec3 tint;
uniform highp sampler2D tHands;
uniform float uTime, uYaw, uGain, uPixel;
uniform vec3 uCentre;
varying float vAcross, vLight;
varying vec3 vTint;
vec3 place(float u) {
  float laid = max(uTime - (1.0 - u) * ${TAIL.toFixed(2)}, when.x);
  float at = max((laid - ${BEGINS.toFixed(4)}) / ${EVERY.toFixed(6)}, 0.0);
  int last = textureSize(tHands, 0).x - 1, i = min(int(at), last);
  vec3 hand = mix(texelFetch(tHands, ivec2(i, int(part.y)), 0).xyz, texelFetch(tHands, ivec2(min(i + 1, last), int(part.y)), 0).xyz, fract(at));
  float a = stand.z + stand.w * (laid - ${T.talking.toFixed(4)});
  vec2 out_ = part.x * vec2(cos(a), sin(a));
  // Facing the other one: local +z runs back through the middle of the pair.
  vec2 z = -out_, x = vec2(z.y, -z.x);
  float way = uYaw + stand.x, age = uTime - laid;
  vec2 middle = uCentre.xz - vec2(sin(way), cos(way)) * stand.y;
  vec3 p = vec3(middle.x, 0.0, middle.y);
  p.xz += out_ * ${APART.toFixed(2)} + x * hand.x + z * hand.z;
  p.y = max(hand.y + 0.16 * age + part.z * (0.05 + 0.3 * age), 0.02);
  float up = clamp((uTime - when.y) / ${UP.toFixed(2)}, 0.0, 2.0);
  // The light they drew goes up ahead of them, in one tall line.
  float k = min(up, 1.0);
  p.xz = mix(p.xz, middle + out_ * 0.25 + part.z * 0.2, k * k);
  p.y = mix(p.y, u * u * 46.0 * up, k * k);
  return p;
}
void main() {
  float u = position.x, step_ = 1.0 / ${ALONG - 1}.0;
  vec3 here = (viewMatrix * vec4(place(u), 1.0)).xyz;
  vec3 ahead = (viewMatrix * vec4(place(min(u + step_, 1.0)), 1.0)).xyz;
  vec3 behind = (viewMatrix * vec4(place(max(u - step_, 0.0)), 1.0)).xyz;
  vec3 side = cross(ahead - behind, here);
  float size = length(side);
  side = size > 1e-6 ? side / size : vec3(0.0);
  float away = max(-here.z, 0.05);
  float up = clamp((uTime - when.y) / ${UP.toFixed(2)}, 0.0, 2.0);
  float want = mix(0.026, 0.05, min(up, 1.0));
  float wide = max(want, uPixel * away * 1.1);
  gl_Position = projectionMatrix * vec4(here + side * position.y * wide, 1.0);
  float age = (1.0 - u) * ${TAIL.toFixed(2)};
  float drawn = step(when.x, uTime - 0.01) * exp(-age * 1.5) * smoothstep(0.0, 0.12, u);
  vLight = uGain * mix(0.85 * drawn, 0.9 * sin(3.1416 * u), min(up, 1.0)) * smoothstep(2.0, 0.9, up) * min(1.0, want / wide) * smoothstep(0.3, 1.5, away);
  vTint = tint;
  vAcross = position.y;
}`;
