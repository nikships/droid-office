import * as THREE from 'three';
import { mix, seeded } from '../../whitepill/stage/kit';
import { inTurns } from '../../concert/turns';
import { melt, skin } from './skin';

/** Coats of fluff over the body of a cloud. */
const COATS = 4;
const CELL = 0.13;
/** Where the feet of somebody standing on one are, under its highest billows. */
export const SINKS = 0.3;

const hash = (x: number, y: number, z: number, n: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + n * 53.3) * 43758.5453;
  return s - Math.floor(s);
};
/** Round bulges with sharp creases between them, 0 to 1. */
function billow(x: number, y: number, z: number) {
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  let near = 1;
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++)
      for (let c = -1; c <= 1; c++) {
        const [u, v, w] = [i + a, j + b, k + c];
        const d = (u + hash(u, v, w, 0) - x) ** 2 + (v + hash(u, v, w, 1) - y) ** 2 + (w + hash(u, v, w, 2) - z) ** 2;
        if (d < near) near = d;
      }
  return 1 - Math.sqrt(near);
}

/** A heap of billows on a flat floor, five metres long, its top at height 0. */
async function heap(seed: number) {
  const random = seeded(seed);
  const lumps = Array.from({ length: 11 }, (_, i) => {
    const a = i * 2.4 + random() * 0.6;
    const out = Math.sqrt(i / 11);
    const r = mix(1.05, 0.62, out) * (0.85 + 0.3 * random());
    return { x: Math.cos(a) * out * 2.05, y: -0.2 - r - 0.35 * out * random(), z: Math.sin(a) * out * 1.45, r };
  });
  const rounded = (x: number, y: number, z: number) => lumps.reduce((d, lump) => melt(d, Math.hypot(x - lump.x, y - lump.y, z - lump.z) - lump.r, 0.35), 9);
  const far = (x: number, y: number, z: number) => {
    let d = rounded(x, y, z);
    if (Math.abs(d) < 0.7) d -= 0.42 * (billow(x * 1.15 + seed, y * 1.15, z * 1.15) - 0.42) + 0.17 * (billow(x * 2.7, y * 2.7 + seed, z * 2.7) - 0.4);
    // Its floor is flat, as a cloud's is, with a soft edge.
    return -melt(-d, y + 1.75, 0.5);
  };
  const made = await inTurns(skin(far, [-3.6, -2.3, -3], [3.6, 0.7, 3], CELL));
  const { position, normal } = made.attributes;
  const open = new Float32Array(position.count);
  for (let i = 0; i < open.length; i++) open[i] = THREE.MathUtils.clamp(rounded(position.getX(i) + normal.getX(i) * 0.7, position.getY(i) + normal.getY(i) * 0.7, position.getZ(i) + normal.getZ(i) * 0.7) / 0.7, 0, 1);
  made.setAttribute('open', new THREE.BufferAttribute(open, 1));
  return made;
}

const VERTEX = /* glsl */ `
attribute float open;
varying vec3 vAt, vNormal, vBody;
varying float vOpen, vCoat;
uniform float coats;
void main() {
  mat3 turned = mat3(instanceMatrix);
  float coat = coats > 0.0 ? float(gl_InstanceID % ${COATS}) + 1.0 : 0.0;
  vCoat = coat / ${COATS.toFixed(1)};
  vBody = position + normal * coat * 0.052;
  vNormal = normalize(turned * normal);
  vOpen = open;
  vec4 at = modelMatrix * instanceMatrix * vec4(vBody, 1.0);
  vAt = at.xyz;
  gl_Position = projectionMatrix * viewMatrix * at;
}`;
const FRAGMENT = /* glsl */ `
varying vec3 vAt, vNormal, vBody;
varying float vOpen, vCoat;
uniform float coats, clock;
uniform vec3 sunDir, sunColor, fillColor, turf;
float grain(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec4 h = vec4(0.0, 57.0, 113.0, 170.0) + dot(i, vec3(1.0, 57.0, 113.0));
  #define H(n) fract(sin(n) * 43758.5453)
  return mix(mix(mix(H(h.x), H(h.x + 1.0), f.x), mix(H(h.y), H(h.y + 1.0), f.x), f.y), mix(mix(H(h.z), H(h.z + 1.0), f.x), mix(H(h.w), H(h.w + 1.0), f.x), f.y), f.z);
}
void main() {
  vec3 toEye = normalize(cameraPosition - vAt);
  vec3 drift = vec3(0.10, 0.05, 0.07) * clock;
  float fine = grain(vBody * 5.5 - drift) * 0.62 + grain(vBody * 12.0 - drift * 2.0) * 0.38;
  vec3 n = normalize(vNormal + (fine - 0.5) * 0.35);
  float facing = dot(normalize(vNormal), toEye);
  float alpha = 1.0;
  if (coats > 0.0) {
    alpha = smoothstep(vCoat * 0.72, vCoat * 0.72 + 0.34, fine + 0.1) * smoothstep(0.02, 0.5, facing) * (1.0 - 0.45 * vCoat);
    if (alpha < 0.01) discard;
  }
  float key = clamp(dot(n, sunDir) * 0.62 + 0.38, 0.0, 1.0);
  // Light that has been about inside it comes out everywhere but in the creases.
  float inside = mix(0.42, 1.0, vOpen);
  vec3 c = sunColor * key * inside * 0.43;
  c += fillColor * (0.6 + 0.18 * n.y) * mix(0.62, 1.0, vOpen);
  c += turf * clamp(-n.y, 0.0, 1.0) * 0.14;
  // Against the sun its edges burn.
  float against = pow(max(dot(-toEye, sunDir), 0.0), 5.0);
  c += sunColor * against * pow(1.0 - clamp(facing, 0.0, 1.0), 2.0) * 0.55;
  gl_FragColor = vec4(c, alpha);
}`;

export type Clouds = Awaited<ReturnType<typeof buildClouds>>;
/** Clouds near enough to touch: a white body, and coats of fluff over it so that no edge is hard. */
export async function buildClouds(count: number, sun: THREE.DirectionalLight) {
  const kinds = [await heap(3), await heap(8)];
  const light = { clock: { value: 0 }, sunDir: { value: new THREE.Vector3() }, sunColor: { value: new THREE.Color() }, fillColor: { value: new THREE.Color('#9cc4f7') }, turf: { value: new THREE.Color('#5d9a34') } };
  const paint = (coats: number) => new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: { ...light, coats: { value: coats } }, transparent: coats > 0, depthWrite: coats === 0 });
  const [body, fluff] = [paint(0), paint(1)];
  const group = new THREE.Group();
  const sets = kinds.map((shape, kind) => {
    const many = Math.ceil((count - kind) / kinds.length);
    const solid = new THREE.InstancedMesh(shape, body, many);
    const soft = new THREE.InstancedMesh(shape, fluff, many * COATS);
    solid.castShadow = true;
    for (const mesh of [solid, soft]) mesh.frustumCulled = false;
    group.add(solid, soft);
    return { solid, soft };
  });
  return {
    group,
    /** Stands cloud `i` somewhere. */
    set(i: number, at: THREE.Matrix4) {
      const { solid, soft } = sets[i % kinds.length];
      const n = Math.floor(i / kinds.length);
      solid.setMatrixAt(n, at);
      for (let coat = 0; coat < COATS; coat++) soft.setMatrixAt(n * COATS + coat, at);
    },
    update(time: number) {
      light.clock.value = time;
      light.sunDir.value.copy(sun.position).sub(sun.target.position).normalize();
      light.sunColor.value.copy(sun.color).multiplyScalar(sun.intensity * 0.5);
      for (const { solid, soft } of sets) solid.instanceMatrix.needsUpdate = soft.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      for (const { solid, soft } of sets) for (const mesh of [solid, soft]) mesh.dispose();
      for (const item of [...kinds, body, fluff]) item.dispose();
    },
  };
}
