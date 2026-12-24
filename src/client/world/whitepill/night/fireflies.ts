import * as THREE from 'three';
import { seeded } from '../stage/kit';
import { COINS, DRAWINGS, FALL, ROW } from './drawings';

/** Metres each way that the loose ones repeat over the field. */
const TILE = 26;
/** The same for those that lie dark in the wheat until something wakes them. */
const BED = 56;
/** Handfuls that can be called to the owner, one for each clap and step. */
export const HANDFULS = 24;
/** Metres from the owner's eyes and hands that they keep clear of. */
const PARTS = 0.85;

/** Where a drawing stands: the ground under the middle of it, the yaw it is turned to, and when it began. */
export type Stood = { at: THREE.Vector3; yaw: number; began: number };
export type Flight = { from: number; to: number /** Between the two, 0 to 1. */; k: number; stood: readonly [Stood, Stood] };
export const LOOSE = -1;
/** All of them in a ring on the ground, closing in. */
export const RING = -2;
/** All of them in the palm of a hand. */
export const PALM = -3;

const coins = (() => {
  const random = seeded(81);
  return Array.from({ length: COINS }, () => {
    const a = random() * Math.PI * 2;
    const r = FALL.near + (FALL.far - FALL.near) * random() ** 0.8;
    return new THREE.Vector4(Math.sin(a) * r, Math.cos(a) * r, random() * FALL.high, 0.8 + 0.5 * random());
  });
})();
/** Whether a coin comes down past a point `reach` across at this moment, where the point is given from the middle of the rain. */
export function coinAt(age: number, x: number, y: number, z: number, reach: number): number {
  return coins.findIndex((coin) => Math.hypot(coin.x - x, FALL.high - ((age * FALL.speed * coin.w + coin.z) % FALL.high) - y, coin.y - z) < reach);
}

/**
 * Fireflies that draw, and that come when they are called. Every drawing is a row of a float texture, so a flight between
 * two of them is one read each and a seek lands exactly where playback would.
 */
export function fireflies(soft: boolean) {
  const drawing = soft ? 3600 : 5400;
  const called = HANDFULS * (soft ? 6 : 12);
  const idle = soft ? 1100 : 3400;
  const count = drawing + called + idle;
  const random = seeded(214);
  const data = new Float32Array(drawing * DRAWINGS.length * 4);
  DRAWINGS.forEach(({ dots, copies, away, high }, row) => {
    const each = Math.floor(drawing / copies);
    const spots = dots(each, random);
    // Dealt out of order, or a drawing would pour into the next from one end.
    for (let i = each - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [spots[i], spots[j]] = [spots[j], spots[i]];
    }
    for (let i = 0; i < drawing; i++) {
      const [x, y, z, part] = spots[i % each];
      const turn = (Math.floor(i / each) / copies) * Math.PI * 2;
      const deep = z - away;
      const at = copies > 1 ? [x * Math.cos(turn) + deep * Math.sin(turn), y + high, deep * Math.cos(turn) - x * Math.sin(turn), part] : [x, y, z, part];
      data.set(at, (row * drawing + i) * 4);
    }
  });
  const map = new THREE.DataTexture(data, drawing, DRAWINGS.length, THREE.RGBAFormat, THREE.FloatType);
  map.needsUpdate = true;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute(
    'aSeed',
    new THREE.BufferAttribute(
      new Float32Array(count * 4).map(() => random()),
      4,
    ),
  );
  /** What it is for: which of a drawing's lights, or which handful (from 100), or -1 for one that never comes. */
  const roles = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) roles.set(i < drawing ? [i, 0] : [0, i < drawing + called ? 100 + ((i - drawing) % HANDFULS) : -1], i * 2);
  geometry.setAttribute('aRole', new THREE.BufferAttribute(roles, 2));
  const uniforms = {
    uMap: { value: map },
    uTime: { value: 0 },
    uBeat: { value: 0 },
    uFrom: { value: 0 },
    uTo: { value: 0 },
    uK: { value: 0 },
    uGlow: { value: 1 },
    uPixels: { value: 1 },
    uRing: { value: 1 },
    /** Rings running out through the wheat: where from, how wide, how bright. */
    uWaves: { value: [new THREE.Vector4(), new THREE.Vector4()] },
    uStood: { value: [new THREE.Vector4(), new THREE.Vector4()] },
    uAges: { value: new THREE.Vector2() },
    uCoins: { value: coins },
    uMiddle: { value: new THREE.Vector3() },
    uEye: { value: new THREE.Vector3() },
    uPalm: { value: new THREE.Vector3() },
    /** Where those that were called gather, and how wide. */
    uHome: { value: [new THREE.Vector4(), new THREE.Vector4()] },
    uCalls: { value: new Array<number>(HANDFULS).fill(1e9) },
    uColors: { value: [new THREE.Color(), new THREE.Color()] },
  };
  const points = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
#define BED ${BED.toFixed(1)}
#define TILE ${TILE.toFixed(1)}
attribute vec4 aSeed; attribute vec2 aRole; varying vec3 vColor; varying float vOn;
uniform sampler2D uMap; uniform float uTime, uBeat, uFrom, uTo, uK, uGlow, uPixels, uRing; uniform vec3 uColors[2], uMiddle, uEye, uPalm;
uniform vec2 uAges; uniform vec4 uStood[2], uWaves[2], uHome[2], uCoins[${COINS}]; uniform float uCalls[${HANDFULS}];
vec3 loose() {
  vec2 cell = aSeed.xz * TILE;
  vec2 p = cell + floor((uMiddle.xz - cell) / TILE + 0.5) * TILE;
  float t = uTime * (0.5 + 0.6 * aSeed.w);
  vec3 drift = vec3(sin(t + aSeed.x * 50.0), 0.4 * sin(t * 1.4 + aSeed.y * 50.0), cos(t * 0.9 + aSeed.z * 50.0)) * 0.8;
  return vec3(p.x, uMiddle.y + 0.9 + 2.6 * aSeed.y * aSeed.y, p.y) + drift;
}
vec3 abed() {
  vec2 cell = aSeed.xz * BED;
  vec2 p = cell + floor((uMiddle.xz - cell) / BED + 0.5) * BED;
  float t = uTime * (0.4 + 0.5 * aSeed.w);
  return vec3(p.x + 0.3 * sin(t + aSeed.y * 40.0), uMiddle.y + 0.5 + 0.75 * aSeed.y + 0.1 * sin(t * 1.7 + aSeed.x * 40.0), p.y + 0.3 * cos(t + aSeed.z * 40.0));
}
float woken(vec3 p) {
  float sum = 0.0;
  for (int i = 0; i < 2; i++) {
    float behind = uWaves[i].z - distance(p.xz, uWaves[i].xy);
    sum += uWaves[i].w * (behind > 0.0 ? exp(-behind * 0.42) : exp(behind * 2.0));
  }
  return min(1.0, sum);
}
vec3 ringed() {
  float a = aSeed.x * 6.2832 + uTime * (1.2 + 5.0 * (1.0 - uRing)) * (0.8 + 0.4 * aSeed.w);
  float r = mix(0.35, 7.5, uRing) * (0.8 + 0.35 * aSeed.z);
  return uMiddle + vec3(cos(a) * r, 0.25 + 0.9 * aSeed.y * aSeed.y * (0.4 + uRing), sin(a) * r);
}
vec3 cupped() {
  float a = uTime * (2.0 + 3.0 * aSeed.y) * (aSeed.z > 0.5 ? 1.0 : -1.0) + aSeed.x * 6.2832;
  float r = 0.02 + 0.13 * aSeed.w * aSeed.w;
  return uPalm + vec3(cos(a) * r, 0.05 + 0.14 * aSeed.y * aSeed.w + 0.03 * sin(a * 1.3), sin(a) * r);
}
vec3 drawn(float row, vec4 stood, float age) {
  vec4 q = texelFetch(uMap, ivec2(int(aRole.x), int(row)), 0);
  if (row == ${ROW.eye.toFixed(1)}) {
    // The lids part, and it blinks once. The iris comes round to whoever is there.
    float open = smoothstep(0.75, 1.25, age) * (1.0 - 0.92 * exp(-pow((age - 1.9) * 9.0, 2.0)));
    q.y = 1.75 + (q.y - 1.75) * mix(0.05, 1.0, open) + q.w * 0.05 * sin(age * 3.0);
    q.x += q.w * 0.1 * sin(age * 2.2);
  } else if (row == ${ROW.socks.toFixed(1)}) {
    // First one and then the other, on the beat.
    float hop = max(0.0, sin(3.14159 * (uBeat + q.w)));
    q.y += 0.34 * hop;
  } else if (row == ${ROW.coins.toFixed(1)}) {
    vec4 coin = uCoins[int(q.w)];
    float turn = age * (2.0 + 2.0 * coin.w) + q.w * 1.7;
    q.xyz = vec3(coin.x + q.x * cos(turn), ${FALL.high.toFixed(1)} - mod(age * ${FALL.speed.toFixed(1)} * coin.w + coin.z, ${FALL.high.toFixed(1)}) + q.y, coin.y + q.x * sin(turn));
  } else if (row == ${ROW.bell.toFixed(1)}) q.y *= smoothstep(0.1, 1.2, age);
  float c = cos(stood.w), s = sin(stood.w);
  return stood.xyz + vec3(q.x * c + q.z * s, q.y, q.z * c - q.x * s);
}
vec3 at(float row, vec4 stood, float age) { return row < -2.5 ? cupped() : row < -1.5 ? ringed() : row < 0.0 ? loose() : drawn(row, stood, age); }
// Whoever walks through them parts them like a curtain.
vec3 parted(vec3 p, out float near) {
  vec3 d = p - uEye;
  d.y *= 0.62;
  float far = max(length(d), 1e-3);
  near = 1.0 - smoothstep(0.45, 1.5, far);
  float shove = max(0.0, ${PARTS.toFixed(2)} - far);
  return p + d / far * shove;
}
void main() {
  float blink = 0.55 + 0.45 * sin(uTime * (2.0 + 3.0 * aSeed.y) + aSeed.z * 60.0);
  float dim = blink * step(aSeed.w, 0.4);
  float size = 0.036 + 0.04 * aSeed.w * aSeed.w;
  vec3 p; float on;
  vColor = uColors[1];
  if (aRole.y < 50.0 && aRole.y >= 0.0) {
    // Each one leaves at its own moment and flies an arc, so one drawing pours into the next.
    float k = smoothstep(0.0, 1.0, clamp(uK * 1.7 - aSeed.x * 0.7, 0.0, 1.0));
    p = mix(at(uFrom, uStood[0], uAges.x), at(uTo, uStood[1], uAges.y), k);
    p += sin(k * 3.14159) * vec3(sin(aSeed.y * 40.0 + uTime * 2.0), 0.7 * cos(aSeed.z * 40.0 + uTime * 1.6), sin(aSeed.w * 40.0)) * (0.3 + 0.6 * aSeed.w);
    p += 0.012 * sin(uTime * 5.0 + aSeed.xyz * 60.0);
    vColor = mix(uColors[0], uColors[1], k);
    float away = mix(uFrom == -1.0 ? 1.0 : 0.0, uTo == -1.0 ? 1.0 : 0.0, k);
    // Most of the swarm is dark at any moment. A drawing needs all of them lit.
    on = mix(0.72 + 0.28 * blink, dim, away);
    // In a palm they are one light, not five thousand.
    float held = mix(uFrom == -3.0 ? 1.0 : 0.0, uTo == -3.0 ? 1.0 : 0.0, k);
    on *= mix(1.0, step(aSeed.w, 0.16), held);
    float near;
    p = parted(p, near);
    on *= 1.0 + 0.8 * near;
    size *= mix(1.0, 0.45, max(near, held));
  } else if (aRole.y >= 100.0) {
    float since = uTime - uCalls[int(aRole.y) - 100] - 0.5 * aSeed.w;
    float k = smoothstep(0.0, 1.3, since);
    float a = uTime * (1.1 + 1.6 * aSeed.y) * (aSeed.z > 0.5 ? 1.0 : -1.0) + aSeed.x * 6.2832;
    vec4 home = uHome[aSeed.x > 0.5 ? 1 : 0];
    float r = home.w * (0.3 + 0.9 * aSeed.w);
    vec3 hand = home.xyz + vec3(cos(a) * r, home.w * (0.5 * sin(a * 1.7 + aSeed.y * 9.0) + 0.4 * aSeed.z), sin(a) * r);
    p = mix(loose(), uTo == -2.0 ? mix(hand, ringed(), smoothstep(0.0, 1.0, uK)) : hand, k);
    p.y += 0.7 * sin(k * 3.14159);
    on = mix(dim, 0.6 + 0.4 * blink, k);
    size *= mix(1.0, 0.3, k);
    vColor = vec3(1.0, 0.72, 0.34);
  } else {
    vec3 bed = abed();
    p = uTo == -2.0 ? mix(bed, ringed(), smoothstep(0.0, 1.0, uK * 1.5 - 0.5 * aSeed.x)) : bed;
    on = max(blink * step(aSeed.w, 0.09), woken(bed));
    on = uTo == -2.0 ? max(on, uK * step(aSeed.w, 0.6)) : on;
    size *= 1.1;
  }
  vOn = uGlow * on;
  vec4 view = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * view;
  // One that flies past an eye is a spark, never a lamp.
  vOn *= smoothstep(0.18, 0.5, -view.z);
  gl_PointSize = clamp(uPixels * size / -view.z, 1.5, uPixels * 0.02);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vColor; varying float vOn;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float core = smoothstep(0.45, 0.1, r), halo = pow(max(0.0, 1.0 - r), 2.2);
  gl_FragColor = vec4((vColor * (core * 1.7 + halo * 0.6) + core * 0.35) * vOn, 1.0);
}`,
    }),
  );
  points.frustumCulled = false;
  // In front of the clouds, which are see-through too and sort by their distant centre.
  points.renderOrder = 20;
  const loose = new THREE.Color('#ffc76a');
  const hues = DRAWINGS.map(({ color }) => new THREE.Color(color));
  return {
    points,
    /** The colour of what they are drawing, for the light it throws. */
    tint: (row: number) => hues[row] ?? loose,
    /**
     * `middle` is on the ground under the owner and `home` where those that were called to them gather, and how widely.
     * `calls` is when each handful was called. `waves` run out through the wheat and wake what they pass: x, z, radius,
     * brightness. `ring` is how wide the last ring still is, 1 to 0.
     */
    update(
      { time, beat }: { time: number; beat: number },
      { from, to, k, stood }: Flight,
      { middle, eye, palm, home }: { middle: THREE.Vector3; eye: THREE.Vector3; palm: THREE.Vector3; home: readonly [THREE.Vector4, THREE.Vector4] },
      calls: readonly number[],
      waves: readonly [THREE.Vector4, THREE.Vector4],
      ring: number,
      glow: number,
      pixels: number,
    ) {
      points.visible = glow > 0.001;
      uniforms.uTime.value = time;
      uniforms.uBeat.value = beat;
      uniforms.uFrom.value = from;
      uniforms.uTo.value = to;
      uniforms.uK.value = k;
      uniforms.uAges.value.set(time - stood[0].began, time - stood[1].began);
      uniforms.uMiddle.value.copy(middle);
      uniforms.uEye.value.copy(eye);
      uniforms.uPalm.value.copy(palm);
      for (const i of [0, 1] as const) {
        const { at, yaw } = stood[i];
        uniforms.uStood.value[i].set(at.x, at.y, at.z, yaw);
        uniforms.uHome.value[i].copy(home[i]);
        uniforms.uWaves.value[i].copy(waves[i]);
      }
      for (let i = 0; i < HANDFULS; i++) uniforms.uCalls.value[i] = calls[i] ?? 1e9;
      uniforms.uRing.value = ring;
      uniforms.uGlow.value = glow;
      uniforms.uPixels.value = pixels;
      uniforms.uColors.value[0].copy(hues[from] ?? loose);
      uniforms.uColors.value[1].copy(hues[to] ?? loose);
    },
  };
}
