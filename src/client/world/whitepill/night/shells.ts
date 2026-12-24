import * as THREE from 'three';
import type { Deed } from '../../concert/owner';
import { clamp01, seeded } from '../stage/kit';

/** How many can be in the air at once. */
const MAX = 12;
const PUFFS = 9;
/** Seconds one lasts, smoke and all. */
const LASTS = 3.6;
/** Metres from the middle of a shell to its ends, and across it. */
const LONG = 13;
const ROUND = 6.5;

const RED = new THREE.Color('#ff3d2a');
const BLUE = new THREE.Color('#3f8cff');
const WHITE = new THREE.Color('#fff1dc');
const GOLD = new THREE.Color('#ffb23e');
/** The two halves of each, in turn. */
const HALVES = [
  [RED, WHITE],
  [BLUE, WHITE],
  [WHITE, GOLD],
  [RED, BLUE],
] as const;

/**
 * Pills that burst round somebody on their way down, near enough to fall through. Each lights its own smoke and that of
 * the others, so the sky they come out of has a shape. A `shell` deed says where, when, and which.
 */
export function buildShells(soft: boolean, noise: THREE.Texture) {
  const group = new THREE.Group();
  const random = seeded(2204);
  const each = soft ? 420 : 1100;
  const uniforms = {
    uTime: { value: 0 },
    uPixels: { value: 1 },
    uNoise: { value: noise },
    /** Where each is, and how long ago it burst. */
    uAt: { value: Array.from({ length: MAX }, () => new THREE.Vector4(0, 0, 0, -1)) },
    /** The way each lies, and how bright it still is. */
    uAxis: { value: Array.from({ length: MAX }, () => new THREE.Vector4(0, 1, 0, 0)) },
    uLeft: { value: Array.from({ length: MAX }, () => new THREE.Color()) },
    uRight: { value: Array.from({ length: MAX }, () => new THREE.Color()) },
  };
  const shared = /* glsl */ `
#define MAX ${MAX}
uniform float uTime, uPixels; uniform vec4 uAt[MAX], uAxis[MAX]; uniform vec3 uLeft[MAX], uRight[MAX];`;

  const geometry = new THREE.BufferGeometry();
  const at = new Float32Array(MAX * each * 3);
  const dice = new Float32Array(MAX * each * 4);
  for (let i = 0; i < MAX * each; i++) {
    // Evenly over the skin of a pill lying along x, with a band round its waist.
    const waist = random() < 0.13;
    const straight = LONG - ROUND;
    const share = straight / (straight + ROUND);
    const a = random() * Math.PI * 2;
    const x = waist ? 0 : random() * 2 - 1;
    const side = Math.sign(x) || 1;
    const over = Math.max(0, (Math.abs(x) - share) / (1 - share));
    const r = Math.sqrt(Math.max(0, 1 - over * over)) * ROUND;
    at.set([waist ? (random() - 0.5) * 0.5 : Math.min(1, Math.abs(x) / share) * straight * side + over * ROUND * side, Math.cos(a) * r, Math.sin(a) * r], i * 3);
    dice.set([Math.floor(i / each), random(), random(), waist ? 1 : 0], i * 4);
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(at, 3));
  geometry.setAttribute('aDice', new THREE.BufferAttribute(dice, 4));
  const sparks = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `${shared}
attribute vec4 aDice; varying vec3 vTone;
void main() {
  int shell = int(aDice.x);
  float t = uAt[shell].w;
  vec3 ax = uAxis[shell].xyz;
  vec3 up = normalize(abs(ax.y) > 0.9 ? cross(ax, vec3(1.0, 0.0, 0.0)) : cross(ax, vec3(0.0, 1.0, 0.0)));
  vec3 across = cross(ax, up);
  float open = 1.0 - exp(-4.2 * t);
  vec3 q = position * open * (0.97 + 0.07 * aDice.y);
  vec3 p = uAt[shell].xyz + ax * q.x + up * q.y + across * q.z;
  p.y -= 1.5 * t * t * (0.6 + 0.8 * aDice.z);
  float life = 1.0 - smoothstep(0.9 + 0.7 * aDice.y, 1.5 + 1.2 * aDice.y, t);
  float flick = mix(1.0, 0.45 + 0.55 * sin(uTime * 30.0 + aDice.z * 90.0), smoothstep(0.7, 1.4, t));
  vec3 tone = aDice.w > 0.5 ? vec3(1.0, 0.9, 0.72) : position.x < 0.0 ? uLeft[shell] : uRight[shell];
  vec4 view = viewMatrix * vec4(p, 1.0);
  vTone = tone * life * flick * (1.3 + 3.5 * exp(-6.0 * t)) * open * step(0.0, t) * smoothstep(1.2, 4.0, -view.z);
  gl_Position = dot(vTone, vec3(1.0)) < 0.004 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * view;
  gl_PointSize = clamp(uPixels * (0.16 + 0.14 * aDice.z) / -view.z, uPixels * 0.0022, uPixels * 0.012);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vTone;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(vTone * (smoothstep(0.55, 0.1, r) * 1.4 + 0.5 * pow(max(0.0, 1.0 - r), 2.0)), 1.0);
}`,
    }),
  );
  const puff = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(2, 2);
  puff.index = quad.index;
  puff.setAttribute('position', quad.attributes.position);
  puff.setAttribute(
    'aDice',
    new THREE.InstancedBufferAttribute(
      Float32Array.from({ length: MAX * PUFFS * 4 }, (_, i) => (i % 4 ? random() : Math.floor(i / 4 / PUFFS))),
      4,
    ),
  );
  puff.instanceCount = MAX * PUFFS;
  const smoke = new THREE.Mesh(
    puff,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `${shared}
attribute vec4 aDice; varying vec2 vAt; varying vec3 vLit; varying float vThick, vTurn;
void main() {
  int shell = int(aDice.x);
  float t = uAt[shell].w;
  float a = aDice.y * 6.2832;
  vec3 ax = uAxis[shell].xyz;
  float along = (aDice.z * 2.0 - 1.0) * ${(LONG * 0.85).toFixed(2)};
  float open = 1.0 - exp(-2.6 * t);
  vec3 p = uAt[shell].xyz + (ax * along + vec3(cos(a), 0.6 * sin(a * 3.0), sin(a)) * ${(ROUND * 0.75).toFixed(2)}) * open;
  p.y += 0.5 * t;
  // Its own light goes out at once. What bursts next door lights it again from that side.
  vec3 lit = vec3(0.0);
  for (int i = 0; i < MAX; i++) {
    float glow = uAxis[i].w;
    if (glow <= 0.0) continue;
    float d = distance(p, uAt[i].xyz);
    lit += mix(uLeft[i], uRight[i], 0.5 + 0.5 * clamp(dot(p - uAt[i].xyz, uAxis[i].xyz) / 6.0, -1.0, 1.0)) * glow / (1.0 + d * d * 0.006);
  }
  vLit = lit;
  float size = (4.5 + 6.0 * aDice.w) * (0.35 + 0.65 * open) * (1.0 + 0.12 * t);
  vec4 view = viewMatrix * vec4(p, 1.0);
  float near = smoothstep(3.0, 16.0, -view.z - size * 0.5);
  vThick = step(0.0, t) * smoothstep(0.0, 0.16, t) * (1.0 - smoothstep(1.6, ${LASTS.toFixed(1)}, t)) * near * 0.5;
  vAt = position.xy;
  vTurn = a + 0.15 * t;
  view.xy += position.xy * size;
  gl_Position = vThick < 0.003 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * view;
}`,
      fragmentShader: /* glsl */ `
uniform sampler2D uNoise;
varying vec2 vAt; varying vec3 vLit; varying float vThick, vTurn;
void main() {
  float r = length(vAt);
  float c = cos(vTurn), s = sin(vTurn);
  vec2 q = mat2(c, s, -s, c) * vAt * 0.21 + vTurn;
  float cloud = texture2D(uNoise, q).r * 0.65 + texture2D(uNoise, q * 2.3).g * 0.35;
  float a = vThick * smoothstep(1.0, 0.25, r + (0.5 - cloud) * 0.9);
  if (a < 0.004) discard;
  vec3 tone = vec3(0.05, 0.05, 0.11) + vLit * (0.25 + 0.75 * cloud) * (0.55 + 0.45 * smoothstep(-0.8, 0.8, vAt.y));
  gl_FragColor = vec4(tone, a);
}`,
    }),
  );
  smoke.renderOrder = 17;
  sparks.renderOrder = 19;
  for (const mesh of [smoke, sparks]) {
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  const live: Deed[] = [];
  const mean = new THREE.Color();
  const glowAt = (t: number) => (t < 0 || t > LASTS ? 0 : Math.min(1, t / 0.03) * Math.exp(-2.4 * t));
  return {
    group,
    update(time: number, shells: readonly Deed[], pixels: number) {
      live.length = 0;
      for (const shell of shells) if (time >= shell.time && time - shell.time < LASTS) live.push(shell);
      group.visible = live.length > 0;
      uniforms.uTime.value = time;
      uniforms.uPixels.value = pixels;
      for (const slot of uniforms.uAt.value) slot.w = -1;
      for (const slot of uniforms.uAxis.value) slot.w = 0;
      for (const { strength, at: where, toward, time: born } of live.slice(-MAX)) {
        const i = strength % MAX;
        const [left, right] = HALVES[strength % HALVES.length];
        uniforms.uAt.value[i].set(where.x, where.y, where.z, time - born);
        uniforms.uAxis.value[i].set(toward.x, toward.y, toward.z, 2.6 * glowAt(time - born));
        uniforms.uLeft.value[i].copy(left);
        uniforms.uRight.value[i].copy(right);
      }
    },
    /** The `n`th newest one, for the light it throws on everything else, or null. */
    light(time: number, n: number, out: THREE.Color): THREE.Vector3 | null {
      const shell = live.at(-1 - n);
      if (!shell) return null;
      const [left, right] = HALVES[shell.strength % HALVES.length];
      out.copy(mean.copy(left).lerp(right, 0.5)).multiplyScalar(glowAt(time - shell.time) * clamp01((LASTS - (time - shell.time)) / 0.5));
      return shell.at;
    },
  };
}
