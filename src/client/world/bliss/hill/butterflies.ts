import * as THREE from 'three';
import { BEND_GLSL } from './grass';
import { LIGHT_GLSL, type LightUniforms } from './light';

/** Metres of meadow each butterfly keeps to itself, and how many of those lie either way of the eye. */
const RANGE = 5.5;
const REACH = 3;

/** Two pairs of wings and a body, a metre across and facing +z. `wing` is -1, 1 or 0 for the body, and how far out it is. */
function shape(): THREE.InstancedBufferGeometry {
  const position: number[] = [];
  const wing: number[] = [];
  const outline = [
    [0.03, -0.02],
    [0.05, 0.24],
    [0.3, 0.44],
    [0.5, 0.4],
    [0.44, 0.16],
    [0.3, 0.02],
    [0.36, -0.16],
    [0.27, -0.36],
    [0.1, -0.3],
  ] as const;
  for (const side of [-1, 1])
    for (let i = 1; i < outline.length - 1; i++)
      for (const [x, z] of [outline[0], outline[i], outline[i + 1]]) {
        position.push(x * side, 0, z);
        wing.push(side, x / 0.5);
      }
  for (const turn of [0, 1])
    for (const [a, b] of [
      [-0.22, -0.02],
      [0, 0.024],
      [0.2, 0],
    ] as const) {
      position.push(turn ? b : 0, turn ? 0 : b, a);
      wing.push(0, 0);
    }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('wing', new THREE.Float32BufferAttribute(wing, 2));
  geometry.instanceCount = (REACH * 2 + 1) ** 2;
  return geometry;
}

const vertex = /* glsl */ `#define IN_VERTEX
attribute vec2 wing;
uniform float plenty;
varying vec3 vWorld, vUp, vColor;
varying vec2 vWing, vAt;
${LIGHT_GLSL}
${BEND_GLSL}
vec4 dice(vec2 p) {
  vec4 q = fract(vec4(p.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099));
  q += dot(q, q.wzxy + 33.33);
  return fract((q.xxyz + q.yzzw) * q.zywx);
}
/** Where it is after so many seconds: from flower to flower, never straight. */
vec3 at(vec2 home, vec4 lot, float t) {
  float w = 0.31 + 0.2 * lot.x;
  vec2 p = home + 1.7 * vec2(sin(t * w + lot.y * 6.3), cos(t * w * 0.83 + lot.z * 6.3)) + 0.42 * vec2(sin(t * 1.9 + lot.w * 9.0), cos(t * 2.3 + lot.x * 9.0));
  float bob = 0.5 + 0.5 * sin(t * 0.7 + lot.w * 6.3);
  return vec3(p.x, 0.34 + 0.95 * bob * bob + 0.06 * sin(t * 7.0 + lot.y * 5.0), p.y);
}
void main() {
  const float reach = ${REACH.toFixed(1)};
  float n = float(gl_InstanceID);
  float across = reach * 2.0 + 1.0;
  vec2 cell = floor(cameraPosition.xz / ${RANGE.toFixed(1)}) + vec2(mod(n, across), floor(n / across)) - reach;
  vec4 lot = dice(cell + 91.0);
  vec2 home = (cell + 0.2 + 0.6 * lot.xy) * ${RANGE.toFixed(1)};
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  if (lot.z > 0.62 * plenty) return;
  vec3 p = at(home, lot, clock);
  vec3 way = at(home, lot, clock + 0.08) - p;
  float land = groundAt(p.xz).r;
  p.y += land;
  // They let nobody near.
  vec3 from = p - cameraPosition + vec3(0.0, 0.5, 0.0);
  float near = length(from);
  p += from / max(near, 0.01) * 1.5 * exp(-near * near * 0.9);
  vec3 ahead = normalize(vec3(way.x, 0.0, way.z) + 1e-4);
  vec3 right = vec3(ahead.z, 0.0, -ahead.x);
  float beat = clock * (9.0 + 4.0 * lot.w) + lot.x * 6.3;
  // A few strokes, then a glide.
  float flap = mix(0.35, 0.35 + 0.95 * sin(beat * 3.0), smoothstep(-0.5, 0.1, sin(clock * 1.7 + lot.y * 6.3)));
  vec3 q = position * (0.062 + 0.022 * lot.w);
  float out1 = abs(q.x);
  vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 world = p + ahead * q.z + right * wing.x * out1 * cos(flap) + up * (out1 * sin(flap) + q.y) + right * q.x * (1.0 - abs(wing.x));
  vUp = normalize(up * cos(flap) - right * wing.x * sin(flap));
  vWorld = world;
  vWing = wing;
  vAt = position.xz;
  float kind = fract(lot.w * 7.7);
  vColor = kind < 0.4 ? vec3(0.9, 0.9, 0.84) : kind < 0.72 ? vec3(0.98, 0.72, 0.08) : vec3(0.16, 0.34, 0.95);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;
const fragment = /* glsl */ `
varying vec3 vWorld, vUp, vColor;
varying vec2 vWing, vAt;
${LIGHT_GLSL}
void main() {
  vec3 dir = normalize(vWorld - cameraPosition);
  vec3 n = normalize(vUp);
  if (dot(n, dir) > 0.0) n = -n;
  float rim = smoothstep(0.72, 0.9, length(vec2(abs(vAt.x) - 0.02, vAt.y * 0.8)) * 1.75);
  float veins = 0.88 + 0.12 * smoothstep(0.2, 0.5, abs(fract(atan(vAt.y, abs(vAt.x)) * 3.4) - 0.5) * 2.0);
  float eyeSpot = smoothstep(0.045, 0.03, distance(vec2(abs(vAt.x), vAt.y), vec2(0.33, 0.27)));
  vec3 c = vColor * veins;
  c = mix(c, vec3(0.035, 0.025, 0.03), max(rim * 0.9, eyeSpot));
  c = mix(vec3(0.05, 0.04, 0.035), c, step(0.5, abs(vWing.x)));
  float key = max(dot(n, sunDir), 0.0), through = max(dot(-n, sunDir), 0.0);
  vec3 lit = c * (sunColor * (0.7 * key + 0.5 * through) + fillColor * 0.75);
  gl_FragColor = vec4(throughAir(lit, vWorld), 1.0);
}`;

/** Butterflies over the meadow, one here and there, always a little out of reach. */
export function buildButterflies(u: LightUniforms, plenty: { value: number }) {
  const mesh = new THREE.Mesh(shape(), new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, side: THREE.DoubleSide, uniforms: { ...u, plenty } }));
  mesh.frustumCulled = false;
  return mesh;
}
