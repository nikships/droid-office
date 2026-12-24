import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { seeded } from '../../concert/crowd/seating';
import { GALAXY_GLSL } from './heavens';
import { KERB, lawnAt } from './plan';

/** Two rings of lamps, evenly spaced, so a shader can find the nearest without a loop. */
export const RINGS = [
  { count: 26, radius: KERB + 3 },
  { count: 12, radius: 38 },
] as const;
export const LAMP_TALL = 4.3;

export const LAMPLIGHT = /* glsl */ `
uniform float uLamps[2];
float poolOf(vec2 p, float count, float radius, float on) {
  float turn = 6.2831853 / count;
  float a = atan(p.x, p.y);
  float cell = floor(a / turn);
  float sum = 0.0;
  // The neighbours too, or a lamp coming on stops dead halfway to the next.
  for (float i = -1.0; i < 1.5; i++) {
    float near = (cell + i + 0.5) * turn;
    vec2 d = p - vec2(sin(near), cos(near)) * radius;
    float order = fract(near / 6.2831853 + 1.0);
    float edge = 1.0 - smoothstep(0.75, 1.5, abs(a - near) / turn);
    sum += smoothstep(0.0, 0.04, on * 1.04 - order) * edge / (1.0 + dot(d, d) * 0.06);
  }
  return sum;
}
float lampAt(vec2 p) { return poolOf(p, ${RINGS[0].count.toFixed(1)}, ${RINGS[0].radius.toFixed(1)}, uLamps[0]) + poolOf(p, ${RINGS[1].count.toFixed(1)}, ${RINGS[1].radius.toFixed(1)}, uLamps[1]); }
const vec3 WARM = vec3(1.0, 0.69, 0.34);
`;
const LAWN = /* glsl */ `
float smooth1(float a, float b, float x) { float k = clamp((x - a) / (b - a), 0.0, 1.0); return k * k * (3.0 - 2.0 * k); }
float lawnAt(vec2 p) {
  float away = length(p);
  return (1.0 - smooth1(${(KERB - 26).toFixed(1)}, ${(KERB - 2).toFixed(1)}, away)) * (0.75 * sin(p.x * 0.061 + 0.7) * cos(p.y * 0.052) + 0.35 * sin(p.x * 0.13 - p.y * 0.09) + 0.9);
}
float hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y); }
`;

type Uniforms = Record<string, THREE.IUniform>;

function floor(uniforms: Uniforms): THREE.Mesh {
  const rings: number[] = [0];
  for (let r = 2; r < KERB; r += 2) rings.push(r);
  rings.push(KERB - 0.01, KERB, KERB + 6, 700);
  const around = 128;
  const position: number[] = [];
  const index: number[] = [];
  rings.forEach((r, i) => {
    for (let a = 0; a <= around; a++) {
      const x = Math.sin((a / around) * Math.PI * 2) * r;
      const z = Math.cos((a / around) * Math.PI * 2) * r;
      position.push(x, i < rings.length - 3 ? lawnAt(x, z) : -0.14, z);
      if (!i || a === around) continue;
      const at = i * (around + 1) + a;
      index.push(at - around - 1, at, at + 1, at - around - 1, at + 1, at - around);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `varying vec3 vAt; void main() { vAt = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
varying vec3 vAt;
uniform vec3 uAir, uHigh;
uniform float uTown, uDusk, uStars, uKick, uTime;
${GALAXY_GLSL}
vec3 mirrored(vec3 d) { vec3 way = galaxyAt(d); return way * 0.9 + crowded(d, way, 260.0) * 1.6 + crowded(d.yzx, way * 0.4, 120.0) * 1.2; }
${LAMPLIGHT}
${LAWN}
void main() {
  float away = length(vAt.xz);
  float far = distance(vAt, cameraPosition);
  float fine = 1.0 - smoothstep(20.0, 90.0, far);
  float lamp = lampAt(vAt.xz) * (0.9 + 0.35 * uKick);
  vec3 light = uHigh * 1.1 + uAir * 0.35 + WARM * (lamp * 1.9 + uTown * 0.05 * smoothstep(20.0, 110.0, away)) + vec3(0.1, 0.14, 0.2) * uStars;
  vec3 c;
  if (away < ${KERB.toFixed(1)}) {
    float mottled = noise2(vAt.xz * 0.21) * 0.6 + noise2(vAt.xz * 1.3) * 0.4;
    float stripe = smoothstep(-0.15, 0.15, sin(vAt.x * 0.52));
    c = mix(vec3(0.035, 0.11, 0.022), vec3(0.075, 0.2, 0.035), mottled * 0.7 + stripe * 0.3) * (1.0 + 0.5 * fine * (noise2(vAt.xz * vec2(23.0, 19.0)) - 0.5));
  } else {
    vec2 slab1 = abs(fract(vAt.xz / 1.6) - 0.5);
    float joint = smoothstep(0.5 - 0.02 - 0.012 * far * 0.1, 0.5, max(slab1.x, slab1.y)) * fine;
    c = mix(vec3(0.15, 0.16, 0.19), vec3(0.19, 0.185, 0.19), hash2(floor(vAt.xz / 1.6))) * (1.0 - 0.6 * joint);
  }
  c *= light;
  // Up the avenue runs a canal: the windows lie in it until they go out, and then the stars do.
  float bank = max(abs(vAt.x) - 15.0, vAt.z + ${(KERB + 13).toFixed(1)});
  if (bank < 0.0) {
    vec2 w = vAt.xz;
    float calm = 0.35 + 0.65 * smoothstep(400.0, 40.0, far);
    vec2 ripple = (vec2(noise2(w * vec2(0.9, 0.35) + uTime * 0.5), noise2(w * vec2(0.8, 0.3) - uTime * 0.4 + 7.0)) - 0.5) * 0.05 + (vec2(noise2(w * 3.1 + uTime), noise2(w * 2.7 - uTime + 3.0)) - 0.5) * 0.018;
    vec3 back = normalize(reflect(normalize(vAt - cameraPosition), normalize(vec3(ripple.x * calm, 1.0, ripple.y * calm))));
    vec3 seen = mix(uHigh, uAir, exp(-back.y * 3.2)) + uDusk * vec3(1.0, 0.62, 0.24) * exp(-back.y * 15.0) * 0.4 + mirrored(back) * uStars * 1.15;
    float t = (sign(back.x) * 27.0 - vAt.x) / (abs(back.x) < 1e-3 ? 1e-3 : back.x);
    vec2 wall = vec2(vAt.z + back.z * t, back.y * t);
    float block1 = floor(wall.x / 40.0);
    float tall = 60.0 + 80.0 * hash2(vec2(block1, sign(back.x)));
    if (t > 0.0 && wall.y < tall && fract(wall.x / 40.0) > 0.34) {
      vec2 cell = floor(wall / vec2(3.4, 3.6));
      vec2 in1 = abs(fract(wall / vec2(3.4, 3.6)) - 0.5);
      seen = mix(uAir * 0.35, vec3(1.0, 0.66, 0.31) * 0.8, uTown * step(0.12, hash2(cell)) * (1.0 - smoothstep(0.3, 0.42, max(in1.x, in1.y))));
    }
    c = mix(vec3(0.006, 0.014, 0.026), seen, 0.35 + 0.6 * pow(1.0 - max(0.0, normalize(cameraPosition - vAt).y), 3.0));
  } else if (bank < 0.9 && vAt.z < 0.0) c = vec3(0.3, 0.31, 0.35) * light;
  c = mix(c, uAir * 0.8, bank < 0.0 ? 0.0 : 0.7 * (1.0 - exp(-max(0.0, far - 60.0) / 420.0)));
  gl_FragColor = vec4(c, 1.0);
}`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

const FIELD = 26;
/** Blades in a square that follows the camera; each keeps its place in the world. */
function blades(uniforms: Uniforms, count: number): THREE.Mesh {
  const random = seeded(5);
  const blade = new THREE.InstancedBufferGeometry();
  blade.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, -0.36, 0.5, 0, 0.36, 0.5, 0, 0, 1, 0], 3));
  blade.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  const at = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) at.set([random() * FIELD, random() * FIELD, random(), random()], i * 4);
  blade.setAttribute('aAt', new THREE.InstancedBufferAttribute(at, 4));
  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
attribute vec4 aAt;
uniform float uTime, uKick, uStars, uTown;
uniform vec3 uMiddle, uAir, uHigh;
varying vec3 vC;
${LAMPLIGHT}
${LAWN}
void main() {
  vec2 p = uMiddle.xz + mod(aAt.xy - uMiddle.xz, ${FIELD.toFixed(1)}) - ${(FIELD / 2).toFixed(1)};
  vec2 off = p - uMiddle.xz;
  float edge = 1.0 - smoothstep(0.72, 1.0, max(abs(off.x), abs(off.y)) / ${(FIELD / 2).toFixed(1)});
  float tall = (0.07 + 0.11 * aAt.z) * edge * step(length(p), ${(KERB - 0.12).toFixed(2)});
  float turn = aAt.w * 6.2831853;
  float lean = 0.35 * (aAt.z - 0.3) + 0.12 * sin(uTime * 1.3 + p.x * 0.7 + p.y * 0.4);
  float y = position.y;
  vec3 v = vec3(position.x * 0.012, y * tall, 0.0);
  v.z = lean * tall * y * y;
  float c1 = cos(turn), s1 = sin(turn);
  v.xz = vec2(c1 * v.x + s1 * v.z, -s1 * v.x + c1 * v.z);
  vec3 world = vec3(p.x, lawnAt(p), p.y) + v;
  vec3 light = uHigh * 1.1 + uAir * 0.35 + WARM * (lampAt(p) * 2.2 * (0.9 + 0.35 * uKick)) + vec3(0.1, 0.14, 0.2) * uStars;
  vC = mix(vec3(0.028, 0.09, 0.016), mix(vec3(0.13, 0.33, 0.05), vec3(0.24, 0.36, 0.08), aAt.w), y) * light * 1.35;
  gl_Position = tall < 0.004 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(world, 1.0);
}`,
    fragmentShader: /* glsl */ `varying vec3 vC; void main() { gl_FragColor = vec4(vC, 1.0); }`,
  });
  const mesh = new THREE.Mesh(blade, material);
  mesh.frustumCulled = false;
  return mesh;
}

function lamps(uniforms: Uniforms): THREE.Object3D[] {
  const profile = [
    [0, 0],
    [0.24, 0],
    [0.24, 0.12],
    [0.15, 0.2],
    [0.11, 0.55],
    [0.075, 0.72],
    [0.055, 1.6],
    [0.05, 3.55],
    [0.09, 3.62],
    [0.06, 3.7],
    [0.14, 3.82],
    [0.2, 3.9],
    [0.21, 3.96],
    [0, 3.96],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const post = new THREE.LatheGeometry(profile, 14);
  const bulb = new THREE.LatheGeometry(
    Array.from({ length: 13 }, (_, i) => new THREE.Vector2(Math.sin((i / 12) * Math.PI) * 0.3 * (1 - 0.14 * Math.cos((i / 12) * Math.PI)), LAMP_TALL - Math.cos((i / 12) * Math.PI) * 0.36)),
    16,
  );
  const spots = RINGS.flatMap(({ count, radius }, ring) =>
    Array.from({ length: count }, (_, i) => {
      const turn = ((i + 0.5) / count) * Math.PI * 2;
      const x = Math.sin(turn) * radius;
      const z = Math.cos(turn) * radius;
      return { x, y: lawnAt(x, z), z, order: turn / (Math.PI * 2), ring };
    }),
  );
  const instanced = (from: THREE.BufferGeometry) => {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = from.index;
    for (const [name, attribute] of Object.entries(from.attributes)) geometry.setAttribute(name, attribute);
    geometry.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(spots.flatMap((s) => [s.x, s.y, s.z])), 3));
    geometry.setAttribute('aLit', new THREE.InstancedBufferAttribute(new Float32Array(spots.flatMap((s) => [s.ring, s.order])), 2));
    return geometry;
  };
  const head = /* glsl */ `attribute vec3 aAt; attribute vec2 aLit; uniform float uLamps[2]; uniform float uKick; varying float vOn; varying vec3 vN, vAt;
void light() { vOn = smoothstep(0.0, 0.04, (aLit.x < 0.5 ? uLamps[0] : uLamps[1]) * 1.04 - aLit.y) * (0.85 + 0.4 * uKick); vN = normal; vAt = aAt + position; }`;
  const iron = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `${head}\nvoid main() { light(); gl_Position = projectionMatrix * modelViewMatrix * vec4(vAt, 1.0); }`,
    fragmentShader: /* glsl */ `varying float vOn; varying vec3 vN, vAt; uniform vec3 uHigh, uAir;
void main() { vec3 n = normalize(vN); vec3 eye = normalize(cameraPosition - vAt); float edge = pow(1.0 - max(0.0, dot(n, eye)), 3.0);
float h = fract(vAt.y * 0.0); gl_FragColor = vec4(vec3(0.03, 0.045, 0.05) * (0.4 + 0.6 * n.y) + uAir * edge * 0.35 + vec3(1.0, 0.68, 0.34) * vOn * (0.1 + 0.5 * max(0.0, n.y)) * 0.22, 1.0); }`,
  });
  const milk = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `${head}\nvoid main() { light(); gl_Position = projectionMatrix * modelViewMatrix * vec4(vAt, 1.0); }`,
    fragmentShader: /* glsl */ `varying float vOn; varying vec3 vN, vAt; uniform vec3 uAir;
void main() { float f = max(0.0, dot(normalize(vN), normalize(cameraPosition - vAt))); gl_FragColor = vec4(vec3(0.16, 0.2, 0.28) * (0.5 + uAir) + mix(vec3(1.0, 0.6, 0.26) * 1.3, vec3(1.0, 0.86, 0.62) * 3.2, f * f) * vOn, 1.0); }`,
  });
  const halo = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `${head}\nvarying vec2 vQ; void main() { light(); vQ = position.xy * 2.0; vec4 v = viewMatrix * vec4(aAt + vec3(0.0, ${LAMP_TALL.toFixed(2)}, 0.0), 1.0); v.xy += position.xy * 7.0; v.z += 0.4; gl_Position = vOn < 0.01 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * v; }`,
    fragmentShader: /* glsl */ `varying vec2 vQ; varying float vOn; void main() { float d = length(vQ); float k = max(0.0, 1.0 - d); gl_FragColor = vec4(vec3(1.0, 0.64, 0.3) * (0.42 * k * k * k + 0.05 * k) * vOn, 1.0); }`,
  });
  const card = new THREE.PlaneGeometry(1, 1);
  const meshes = [new THREE.Mesh(instanced(post), iron), new THREE.Mesh(instanced(bulb), milk), new THREE.Mesh(instanced(card), halo)];
  meshes[2].renderOrder = 5;
  for (const mesh of meshes) mesh.frustumCulled = false;
  return meshes;
}

/** Planes with their bark, boughs and a couple of thousand leaves each. */
function trees(uniforms: Uniforms): THREE.Mesh {
  const random = seeded(12);
  const parts: THREE.BufferGeometry[] = [];
  const limb = (a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number) => {
    const long = a.distanceTo(b);
    const g = new THREE.CylinderGeometry(r1, r0, long, 7, 3).translate(0, long / 2, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * (1 + 0.12 * Math.sin(p.getY(i) * 5 + p.getZ(i) * 9)), p.getY(i), p.getZ(i));
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize())).translate(a.x, a.y, a.z);
    g.deleteAttribute('uv');
    g.setAttribute('aLeaf', new THREE.BufferAttribute(new Float32Array(p.count * 2), 2));
    parts.push(g.toNonIndexed());
  };
  const clumps: { at: THREE.Vector3; r: number }[] = [];
  const crotch = new THREE.Vector3(0.1, 3.4, 0);
  limb(new THREE.Vector3(0, -0.2, 0), crotch, 0.36, 0.24);
  for (let i = 0; i < 7; i++) {
    const turn = i * 2.4;
    const out = 1.5 + random() * 1.8;
    const tip = new THREE.Vector3(Math.sin(turn) * out, 5.4 + random() * 3.4, Math.cos(turn) * out);
    limb(crotch, tip, 0.17, 0.05);
    clumps.push({ at: tip, r: 1.35 + random() * 0.8 });
  }
  clumps.push({ at: new THREE.Vector3(0, 9.3, 0), r: 1.7 }, { at: new THREE.Vector3(0.3, 7, 0.2), r: 2.1 });
  const position: number[] = [];
  const normal: number[] = [];
  const leaf: number[] = [];
  const u = new THREE.Vector3();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (const { at, r } of clumps)
    for (let i = 0; i < 150 * r; i++) {
      n.randomDirection();
      n.set(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1).normalize();
      c.copy(n)
        .multiplyScalar(r * (0.55 + 0.5 * random() ** 0.5))
        .multiply(new THREE.Vector3(1.15, 0.8, 1.15))
        .add(at);
      u.set(random() - 0.5, random() - 0.5, random() - 0.5)
        .cross(n)
        .normalize();
      v.crossVectors(n, u)
        .addScaledVector(n, 0.6 * (random() - 0.5))
        .normalize();
      const size = 0.16 + 0.13 * random();
      const corners = [c.clone().addScaledVector(v, -size), c.clone().addScaledVector(u, size * 0.52), c.clone().addScaledVector(v, size * 1.1), c.clone().addScaledVector(u, -size * 0.52)];
      const tone = random();
      for (const k of [0, 1, 2, 0, 2, 3]) {
        position.push(...corners[k].toArray());
        normal.push(n.x, n.y, n.z);
        leaf.push(1, tone);
      }
    }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  leaves.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  leaves.setAttribute('aLeaf', new THREE.Float32BufferAttribute(leaf, 2));
  parts.push(leaves);
  const tree = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  const geometry = new THREE.InstancedBufferGeometry();
  for (const [name, attribute] of Object.entries(tree.attributes)) geometry.setAttribute(name, attribute);
  const at: number[] = [];
  const TREES = 40;
  for (let i = 0; i < TREES; i++) {
    const turn = ((i + 0.5 + (random() - 0.5) * 0.4) / TREES) * Math.PI * 2;
    // Leave the way north open.
    if (Math.abs(turn - Math.PI) < 0.24) continue;
    const away = KERB + 8 + random() * 7;
    at.push(Math.sin(turn) * away, Math.cos(turn) * away, random() * 6.28, 0.8 + random() * 0.55);
  }
  geometry.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
attribute vec4 aAt; attribute vec2 aLeaf;
uniform float uTime;
varying vec3 vAt, vN; varying vec2 vLeaf; varying float vLow;
void main() {
  float c = cos(aAt.z), s = sin(aAt.z);
  mat3 turn = mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
  vec3 p = position;
  p += aLeaf.x * 0.05 * sin(uTime * vec3(1.7, 2.3, 1.9) + position.yzx * 2.0 + aAt.z);
  vAt = turn * p * aAt.w + vec3(aAt.x, -0.14, aAt.y);
  vN = turn * normal; vLeaf = aLeaf; vLow = 1.0 - clamp((position.y - 3.0) / 6.0, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(vAt, 1.0);
}`,
    fragmentShader: /* glsl */ `
varying vec3 vAt, vN; varying vec2 vLeaf; varying float vLow;
uniform vec3 uAir, uHigh; uniform float uStars, uKick, uTown;
${LAMPLIGHT}
void main() {
  vec3 n = normalize(vN);
  vec3 base = vLeaf.x > 0.5 ? mix(vec3(0.03, 0.1, 0.025), vec3(0.1, 0.2, 0.04), vLeaf.y) : vec3(0.09, 0.075, 0.06);
  float lamp = lampAt(vAt.xz) * (0.9 + 0.35 * uKick);
  vec3 c = base * (uHigh * (1.2 + n.y) + uAir * 0.5 + vec3(0.06, 0.09, 0.14) * uStars * (0.6 + 0.4 * n.y) + WARM * (lamp * (0.5 + 1.5 * vLow) * (0.75 - 0.45 * n.y) * 1.6 + 0.12 * uTown));
  gl_FragColor = vec4(c, 1.0);
}`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

const SHOES = 900;
/** Everybody's, side by side along the kerb, toes to the grass. */
function shoes(uniforms: Uniforms): THREE.Mesh {
  // One trainer, lofted heel to toe: half width, sole and top at each station.
  const stations = [
    [-0.1, 0.034, 0.012, 0.13],
    [-0.088, 0.054, 0.0, 0.15],
    [-0.035, 0.06, 0.0, 0.146],
    [0.005, 0.06, 0.0, 0.124],
    [0.05, 0.066, 0.0, 0.092],
    [0.1, 0.066, 0.002, 0.076],
    [0.135, 0.048, 0.01, 0.062],
    [0.15, 0.024, 0.018, 0.05],
  ];
  const around = 12;
  const SOLE = 0.03;
  const position: number[] = [];
  const part: number[] = [];
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, tilt: number) => {
    const solid = new THREE.BoxGeometry(w, h, d).rotateX(tilt).translate(x, y, z).toNonIndexed();
    position.push(...solid.attributes.position.array);
    for (let i = 0; i < solid.attributes.position.count; i++) part.push(1);
    solid.dispose();
  };
  for (const foot of [-1, 1]) {
    const mid = foot * 0.085;
    const at = (s: number, a: number) => {
      const [z, half, low, high] = stations[s];
      const t = ((a % around) / around) * Math.PI * 2;
      const y = Math.sin(t);
      const sunk = (s === 1 || s === 2) && y > 0.8;
      const x = Math.cos(t) * half * (y < -0.01 ? 1.14 : 1 - 0.3 * Math.max(0, y));
      return { p: [mid + x + foot * 0.01 * (z > 0.05 ? 1 : 0), y < 0 ? low + SOLE * (1 + y) : low + SOLE + (high - low - SOLE) * y - (sunk ? 0.07 : 0), z], y, sunk };
    };
    for (let s = 0; s < stations.length - 1; s++) {
      for (let a = 0; a < around; a++) {
        const [here, on, next, far] = [at(s, a), at(s + 1, a), at(s, a + 1), at(s + 1, a + 1)];
        for (const face of [
          [here, on, next],
          [next, on, far],
        ]) {
          const paint = face.some((v) => v.sunk) ? 2 : s >= 5 || face.every((v) => v.y < 0.01) ? 1 : 0;
          for (const v of face) {
            position.push(...v.p);
            part.push(paint);
          }
        }
      }
    }
    for (const [z, y] of [
      [0.022, 0.117],
      [0.044, 0.1],
      [0.066, 0.09],
    ])
      box(0.062, 0.008, 0.011, mid, y, z, 0.6);
    box(0.022, 0.04, 0.012, mid, 0.128, -0.1, 0);
  }
  const pair = new THREE.BufferGeometry();
  pair.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  pair.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  pair.computeVertexNormals();
  const geometry = new THREE.InstancedBufferGeometry();
  for (const [name, attribute] of Object.entries(pair.attributes)) geometry.setAttribute(name, attribute);
  const random = seeded(33);
  const colors = ['#3f8fe8', '#e8eef7', '#b4e33f', '#7fe3f5', '#7b5bd6', '#ffd23e', '#d8456b', '#3c9f38', '#d9e0ea'].map((c) => new THREE.Color(c));
  const at: number[] = [];
  const tint: number[] = [];
  for (let i = 0; i < SHOES; i++) {
    const turn = ((i + (random() - 0.5) * 0.28) / SHOES) * Math.PI * 2;
    const away = KERB + 0.34 + random() * 0.09 + (random() < 0.12 ? 0.42 : 0);
    at.push(Math.sin(turn) * away, Math.cos(turn) * away, turn + Math.PI + (random() - 0.5) * 0.35, random());
    const c = colors[Math.floor(random() * colors.length)];
    tint.push(c.r, c.g, c.b);
  }
  geometry.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
  geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(tint), 3));
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
attribute vec4 aAt; attribute vec3 aTint; attribute float aPart;
uniform float uShoes;
varying vec3 vC, vN, vAt;
void main() {
  float in1 = clamp((uShoes * 1.1 - aAt.w) / 0.1, 0.0, 1.0);
  float drop = (1.0 - in1) * (1.0 - in1);
  float c = cos(aAt.z), s = sin(aAt.z);
  mat3 turn = mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
  vAt = turn * (position * 1.25 * smoothstep(0.0, 0.3, in1)) + vec3(aAt.x, -0.14 + drop * 0.35, aAt.y);
  vN = turn * normal;
  vC = aPart > 1.5 ? vec3(0.012, 0.014, 0.02) : aPart > 0.5 ? vec3(0.78, 0.8, 0.82) : aTint;
  gl_Position = in1 <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vAt, 1.0);
}`,
    fragmentShader: /* glsl */ `
varying vec3 vC, vN, vAt;
uniform vec3 uAir, uHigh; uniform float uKick, uStars;
${LAMPLIGHT}
void main() {
  vec3 n = normalize(vN);
  vec3 eye = normalize(cameraPosition - vAt);
  float lamp = lampAt(vAt.xz) * (0.9 + 0.35 * uKick);
  vec3 to = normalize(vec3(-vAt.x * 0.02, 1.0, -vAt.z * 0.02));
  float shine = pow(max(0.0, dot(n, normalize(eye + to))), 40.0);
  vec3 c = vC * (uHigh * (1.0 + 0.6 * n.y) + uAir * 0.4 + WARM * lamp * (0.35 + 0.9 * max(0.0, dot(n, to))) * 1.3) + (WARM * lamp * 0.6 + uAir * 0.2) * shine;
  gl_FragColor = vec4(c, 1.0);
}`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

/** They blink on the beat, half of them on the off beat. */
function fireflies(uniforms: Uniforms, count: number): THREE.Points {
  const random = seeded(8);
  const at = new Float32Array(count * 3);
  const dice = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const turn = random() * Math.PI * 2;
    const away = Math.sqrt(random()) * (KERB - 2);
    const x = Math.sin(turn) * away;
    const z = Math.cos(turn) * away;
    at.set([x, lawnAt(x, z) + 0.35 + 3.4 * random() ** 2, z], i * 3);
    dice.set([random(), random(), random(), random()], i * 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(at, 3));
  geometry.setAttribute('aDice', new THREE.BufferAttribute(dice, 4));
  const points = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
attribute vec4 aDice; uniform float uTime, uBeat, uFlies, uTall, uLoose; varying vec3 vC;
void main() {
  vec3 p = position;
  p.y -= 3.2 * exp(-uLoose * (1.2 + 2.0 * aDice.y));
  p += vec3(sin(uTime * 0.5 + aDice.x * 40.0) + 0.5 * sin(uTime * 1.3 + aDice.y * 20.0), 0.35 * sin(uTime * 0.8 + aDice.z * 30.0), cos(uTime * 0.45 + aDice.w * 40.0)) * 0.9;
  vec4 v = viewMatrix * vec4(p, 1.0);
  float phase = fract(uBeat * 0.5 + (aDice.x < 0.5 ? 0.0 : 0.5) + aDice.y * 0.05);
  float on = (0.1 + exp(-phase * 5.0)) * smoothstep(0.0, 0.1, uFlies * 1.1 - aDice.z) * smoothstep(0.0, 0.25, p.y);
  gl_Position = on < 0.02 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * v;
  gl_PointSize = clamp(0.16 * projectionMatrix[1][1] * uTall / -v.z, 2.0 * uTall / 1000.0, 34.0 * uTall / 1000.0);
  vC = mix(vec3(0.75, 1.0, 0.25), vec3(1.0, 0.85, 0.35), aDice.w) * on * 2.2;
}`,
      fragmentShader: /* glsl */ `varying vec3 vC; void main() { float d = length(gl_PointCoord * 2.0 - 1.0); gl_FragColor = vec4(vC * (exp(-d * d * 14.0) * 1.6 + exp(-d * d * 3.5) * 0.35) * smoothstep(1.0, 0.7, d), 1.0); }`,
    }),
  );
  points.frustumCulled = false;
  points.renderOrder = 6;
  return points;
}

export type Park = { group: THREE.Group; blades: THREE.Object3D; shoes: THREE.Object3D; flies: THREE.Object3D };
export function buildPark(uniforms: Uniforms): Park {
  const group = new THREE.Group();
  const park = { group, blades: blades(uniforms, 60000), shoes: shoes(uniforms), flies: fireflies(uniforms, 1500) };
  group.add(floor(uniforms), park.blades, ...lamps(uniforms), trees(uniforms), park.shoes, park.flies);
  return park;
}
