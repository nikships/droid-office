import * as THREE from 'three';
import { seeded } from '../stage/kit';
import { DRAWINGS } from './drawings';

/** The same drawing stands on every side, so there is one in front of them whichever way they turn. */
const SIDES = 4;
/** Metres from the middle to a drawing, and from the ground to the middle of it. */
export const ROUND = 7.2;
export const HIGH = 3;
/** Metres each way that the loose ones repeat over the field. */
const TILE = 30;
const GRID = 192;
/** Handfuls that can be called to the owner's hands, one for each clap and step. */
export const HANDFULS = 24;

export type Flight = { from: number; to: number /** Between the two, 0 to 1. */; k: number /** The yaw each of them is turned to. */; faces: readonly [number, number] };
export const LOOSE = -1;
/** All of them in a ring on the ground, closing in. */
export const RING = -2;

/** Where a drawing has ink, in -1..1 with y up, evenly and in a repeatable order. */
function sample(draw: (c: CanvasRenderingContext2D) => void, count: number, random: () => number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = GRID;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.translate(GRID / 2, GRID / 2);
  c.scale(GRID / 2, -GRID / 2);
  c.fillStyle = c.strokeStyle = '#fff';
  c.lineWidth = 0.04;
  c.lineCap = c.lineJoin = 'round';
  draw(c);
  const { data } = c.getImageData(0, 0, GRID, GRID);
  const ink: number[] = [];
  for (let i = 0; i < GRID * GRID; i++) if (data[i * 4 + 3] > 110) ink.push(i);
  return Array.from({ length: count }, (_, n) => {
    const i = ink[Math.floor(((n + random()) / count) * ink.length)];
    return [(((i % GRID) + random()) / GRID) * 2 - 1, 1 - ((Math.floor(i / GRID) + random()) / GRID) * 2] as const;
  });
}

/**
 * Fireflies that draw, and that come when they are called. Every drawing is a row of a float texture, so a flight between
 * two of them is one read each and a seek lands exactly where playback would.
 */
export function fireflies(soft: boolean) {
  const each = soft ? 480 : 860;
  const drawing = each * SIDES;
  const called = HANDFULS * (soft ? 6 : 12);
  const idle = 420;
  const count = drawing + called + idle;
  const random = seeded(214);
  const data = new Float32Array(each * DRAWINGS.length * 4);
  DRAWINGS.forEach(({ draw, size = 1 }, row) => {
    const spots = sample(draw, each, random);
    // Dealt out of order, or a drawing would pour into the next from the top down.
    for (let i = each - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [spots[i], spots[j]] = [spots[j], spots[i]];
    }
    spots.forEach(([x, y], i) => data.set([x * 1.85 * size, y * 1.85 * size, (random() - 0.5) * 0.3, 1], (row * each + i) * 4));
  });
  const map = new THREE.DataTexture(data, each, DRAWINGS.length, THREE.RGBAFormat, THREE.FloatType);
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
  /** What it is for: which of a drawing's points and on which side, or which handful (from 100), or -1 for one that never comes. */
  const roles = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) roles.set(i < drawing ? [i % each, Math.floor(i / each)] : [0, i < drawing + called ? 100 + ((i - drawing) % HANDFULS) : -1], i * 2);
  geometry.setAttribute('aRole', new THREE.BufferAttribute(roles, 2));
  const uniforms = {
    uMap: { value: map },
    uTime: { value: 0 },
    uFrom: { value: 0 },
    uTo: { value: 0 },
    uK: { value: 0 },
    uGlow: { value: 1 },
    uPixels: { value: 1 },
    uRing: { value: 1 },
    uFaces: { value: new THREE.Vector2() },
    uMiddle: { value: new THREE.Vector3() },
    uHands: { value: [new THREE.Vector3(), new THREE.Vector3()] },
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
attribute vec4 aSeed; attribute vec2 aRole; varying vec3 vColor; varying float vOn;
uniform sampler2D uMap; uniform float uTime, uFrom, uTo, uK, uGlow, uPixels, uRing; uniform vec3 uColors[2], uMiddle, uHands[2];
uniform vec2 uFaces; uniform float uCalls[${HANDFULS}];
vec3 loose() {
  vec2 cell = aSeed.xz * ${TILE.toFixed(1)};
  vec2 p = cell + floor((uMiddle.xz - cell) / ${TILE.toFixed(1)} + 0.5) * ${TILE.toFixed(1)};
  float t = uTime * (0.5 + 0.6 * aSeed.w);
  vec3 drift = vec3(sin(t + aSeed.x * 50.0), 0.4 * sin(t * 1.4 + aSeed.y * 50.0), cos(t * 0.9 + aSeed.z * 50.0)) * 0.8;
  return vec3(p.x, uMiddle.y + 0.9 + 2.6 * aSeed.y * aSeed.y, p.y) + drift;
}
vec3 ringed() {
  float a = aSeed.x * 6.2832 + uTime * (1.2 + 5.0 * (1.0 - uRing)) * (0.8 + 0.4 * aSeed.w);
  float r = mix(0.35, 9.5, uRing) * (0.8 + 0.35 * aSeed.z);
  return uMiddle + vec3(cos(a) * r, 0.25 + 0.9 * aSeed.y * aSeed.y * (0.4 + uRing), sin(a) * r);
}
vec3 drawn(float row, float face) {
  vec3 q = texelFetch(uMap, ivec2(int(aRole.x), int(row)), 0).xyz;
  float a = face + aRole.y * ${(Math.PI / 2).toFixed(6)} - q.x / ${ROUND.toFixed(2)};
  float r = ${ROUND.toFixed(2)} + q.z;
  return uMiddle + vec3(-sin(a) * r, ${HIGH.toFixed(2)} + q.y, -cos(a) * r);
}
vec3 at(float row, float face) { return row < -1.5 ? ringed() : row < 0.0 ? loose() : drawn(row, face); }
void main() {
  float blink = 0.55 + 0.45 * sin(uTime * (2.0 + 3.0 * aSeed.y) + aSeed.z * 60.0);
  float dim = blink * step(aSeed.w, 0.45);
  float size = 0.05 + 0.05 * aSeed.w * aSeed.w;
  vec3 p; float on;
  vColor = uColors[1];
  if (aRole.y < 50.0 && aRole.y >= 0.0) {
    // Each one leaves at its own moment and flies an arc, so one drawing pours into the next.
    float k = smoothstep(0.0, 1.0, clamp(uK * 1.7 - aSeed.x * 0.7, 0.0, 1.0));
    p = mix(at(uFrom, uFaces.x), at(uTo, uFaces.y), k);
    p += sin(k * 3.14159) * vec3(sin(aSeed.y * 40.0 + uTime * 2.0), 0.7 * cos(aSeed.z * 40.0 + uTime * 1.6), sin(aSeed.w * 40.0)) * (0.5 + aSeed.w);
    p += 0.02 * sin(uTime * 5.0 + aSeed.xyz * 60.0);
    vColor = mix(uColors[0], uColors[1], k);
    float away = mix(uFrom == -1.0 ? 1.0 : 0.0, uTo == -1.0 ? 1.0 : 0.0, k);
    // Most of the swarm is dark at any moment. A drawing needs all of them lit.
    on = mix(0.72 + 0.28 * blink, dim, away);
  } else if (aRole.y >= 100.0) {
    float since = uTime - uCalls[int(aRole.y) - 100] - 0.5 * aSeed.w;
    float k = smoothstep(0.0, 1.3, since);
    float a = uTime * (1.1 + 1.6 * aSeed.y) * (aSeed.z > 0.5 ? 1.0 : -1.0) + aSeed.x * 6.2832;
    float r = 0.1 + 0.34 * aSeed.w;
    vec3 hand = uHands[aSeed.x > 0.5 ? 1 : 0] + vec3(cos(a) * r, 0.05 + 0.16 * sin(a * 1.7 + aSeed.y * 9.0) + 0.12 * aSeed.z, sin(a) * r);
    p = mix(loose(), uTo == -2.0 ? mix(hand, ringed(), smoothstep(0.0, 1.0, uK)) : hand, k);
    p.y += 0.7 * sin(k * 3.14159);
    on = mix(dim, 0.6 + 0.4 * blink, k);
    size *= mix(1.0, 0.22, k);
    vColor = vec3(1.0, 0.72, 0.34);
  } else {
    p = uTo == -2.0 ? mix(loose(), ringed(), smoothstep(0.0, 1.0, uK * 1.5 - 0.5 * aSeed.x)) : loose();
    on = dim;
  }
  vOn = uGlow * on;
  vec4 view = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * view;
  // One that flies past an eye is a spark, never a lamp.
  vOn *= smoothstep(0.18, 0.5, -view.z);
  gl_PointSize = clamp(uPixels * size / -view.z, 1.5, uPixels * 0.024);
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
     * `middle` is on the ground between the two of them, `hands` the owner's own, and `calls` when each handful was
     * called to them. `ring` is how wide the last ring still is, 1 to 0.
     */
    update(time: number, { from, to, k, faces }: Flight, middle: THREE.Vector3, hands: readonly [THREE.Vector3, THREE.Vector3], calls: readonly number[], ring: number, glow: number, pixels: number) {
      points.visible = glow > 0.001;
      uniforms.uTime.value = time;
      uniforms.uFrom.value = from;
      uniforms.uTo.value = to;
      uniforms.uK.value = k;
      uniforms.uFaces.value.set(...faces);
      uniforms.uMiddle.value.copy(middle);
      for (const [i, hand] of hands.entries()) uniforms.uHands.value[i].copy(hand);
      for (let i = 0; i < HANDFULS; i++) uniforms.uCalls.value[i] = calls[i] ?? 1e9;
      uniforms.uRing.value = ring;
      uniforms.uGlow.value = glow;
      uniforms.uPixels.value = pixels;
      uniforms.uColors.value[0].copy(hues[from] ?? loose);
      uniforms.uColors.value[1].copy(hues[to] ?? loose);
    },
  };
}
