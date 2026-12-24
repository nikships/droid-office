import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';

type Height = (x: number, z: number) => number;

/** Dead turf round the one live blade: baked earth split into plates, with straw where the grass was. */
export function buildDeadTurf(at: THREE.Vector3, height: Height) {
  const random = seeded(77);
  const group = new THREE.Group();
  group.position.copy(at);
  const uniforms = { green: { value: 0 }, sun: { value: new THREE.Vector3(0, 1, 0) } };
  const REACH = 7;
  const rings = new THREE.RingGeometry(0.0001, REACH, 96, 40).rotateX(-Math.PI / 2);
  const p = rings.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const r = Math.hypot(p.getX(i), p.getZ(i)) / REACH;
    // Most of the rings are near the blade, where the camera is.
    const x = p.getX(i) * r * r;
    const z = p.getZ(i) * r * r;
    p.setXYZ(i, x, height(at.x + x, at.z + z) - at.y + 0.0015 + 0.004 * r, z);
  }
  const earth = new THREE.Mesh(
    rings,
    new THREE.ShaderMaterial({
      transparent: true,
      uniforms,
      vertexShader: 'varying vec3 vAt, vWorld; void main() { vAt = position; vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `
varying vec3 vAt, vWorld;
uniform vec3 sun;
uniform float green;
vec2 hash(vec2 p) { p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return fract(sin(p) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i).x, hash(i + vec2(1, 0)).x, f.x), mix(hash(i + vec2(0, 1)).x, hash(i + vec2(1, 1)).x, f.x), f.y); }
/** How far from the nearest split, which way it is, and which plate this is. */
vec4 plates(vec2 p) {
  vec2 i = floor(p), f = fract(p), near, from; float best = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y), r = g + 0.12 + 0.76 * hash(i + g) - f; float d = dot(r, r); if (d < best) { best = d; near = r; from = g; } }
  float edge = 9.0; vec2 way = vec2(0.0);
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) { vec2 g = from + vec2(x, y), r = g + 0.12 + 0.76 * hash(i + g) - f; if (dot(near - r, near - r) > 1e-4) { vec2 n = normalize(r - near); float d = dot(0.5 * (near + r), n); if (d < edge) { edge = d; way = n; } } }
  return vec4(edge, way, hash(i + from).y);
}
void main() {
  vec2 q = vAt.xz;
  float far = length(vWorld - cameraPosition);
  vec2 wander = (vec2(noise(q * 34.0), noise(q * 34.0 + 9.0)) - 0.5) * 0.022;
  vec4 big = plates((q + wander) * 13.0), small = plates((q + wander * 0.6) * 41.0 + 3.0);
  float grain = noise(q * 420.0) * 0.6 + noise(q * 1100.0) * 0.4, broad = noise(q * 5.0);
  float soft = clamp(far * 0.10, 0.02, 0.4);
  float split = smoothstep(0.035 + soft * 0.4, 0.075 + soft, big.x), hair = smoothstep(0.0, 0.05 + soft, small.x);
  float lip = smoothstep(0.26, 0.06, big.x) * split;
  // Plates curl up as they dry, so their edges catch the sun on one side.
  vec3 n = normalize(vec3(0.0, 1.0, 0.0) + vec3(-big.y, 0.0, -big.z) * lip * 0.75 + vec3(grain - 0.5, 0.0, broad - 0.5) * 0.25);
  vec3 c = mix(vec3(0.17, 0.098, 0.055), vec3(0.36, 0.235, 0.135), big.w * 0.55 + broad * 0.45) * (0.78 + 0.4 * grain);
  c = mix(c, vec3(0.42, 0.34, 0.15), smoothstep(0.62, 0.8, noise(q * vec2(90.0, 14.0)) * 0.6 + broad * 0.4) * 0.5);
  c *= 0.35 + 1.05 * max(dot(n, sun), 0.0) + 0.22 * lip;
  c *= mix(0.10, 1.0, split) * mix(0.72, 1.0, hair);
  float reach = length(q);
  float a = (1.0 - smoothstep(2.0, ${REACH.toFixed(1)}, reach)) * smoothstep(green - 0.05, green + 0.25, reach + (broad - 0.5) * 0.3);
  if (green <= 0.0) a = 1.0 - smoothstep(2.0, ${REACH.toFixed(1)}, reach);
  gl_FragColor = vec4(c, a);
}`,
    }),
  );
  earth.renderOrder = 2;

  const count = 900;
  const blade = new THREE.PlaneGeometry(1, 1, 1, 5).translate(0, 0.5, 0);
  const root = new Float32Array(count * 3);
  const look = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const r = 0.03 + 3.2 * random() ** 2.4;
    // Straw grows in tufts, never in an even scatter.
    const a = Math.floor(random() * 23) * 2.399 + (random() - 0.5) * 0.35;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    root.set([x, height(at.x + x, at.z + z) - at.y, z], i * 3);
    look.set([random() * Math.PI * 2, 0.012 + 0.03 * random() ** 2, 0.7 + 1.5 * random(), random()], i * 4);
  }
  blade.setAttribute('root', new THREE.InstancedBufferAttribute(root, 3));
  blade.setAttribute('look', new THREE.InstancedBufferAttribute(look, 4));
  const straw = new THREE.InstancedMesh(
    blade,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms,
      vertexShader: /* glsl */ `
attribute vec3 root; attribute vec4 look;
uniform float green;
varying vec2 vK;
void main() {
  float k = position.y, a = look.z * k, tall = look.y * (1.0 - smoothstep(-0.1, 0.3, green - length(root.xz)) * step(1e-4, green));
  vec3 p = vec3(position.x * 0.0021 * (1.0 - k * k), cos(a) * k * tall, sin(a) * k * tall);
  float c = cos(look.x), s = sin(look.x);
  p.xz = mat2(c, s, -s, c) * p.xz;
  vK = vec2(k, look.w);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(root + p, 1.0);
}`,
      fragmentShader: 'varying vec2 vK; void main() { gl_FragColor = vec4(mix(vec3(0.20, 0.13, 0.05), mix(vec3(0.62, 0.47, 0.20), vec3(0.78, 0.66, 0.36), vK.y), vK.x) * 0.95, 1.0); }',
    }),
    count,
  );
  straw.frustumCulled = false;
  group.add(earth, straw);
  return {
    group,
    /** `green` is how far the living grass has spread, in metres. */
    update(green: number, sun: THREE.Vector3) {
      uniforms.green.value = green;
      uniforms.sun.value.copy(sun);
      group.visible = green < REACH;
    },
    dispose() {
      for (const mesh of [earth, straw]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      straw.dispose();
    },
  };
}

/** Tall grass along the foot of the last window. It is thrown flat, outwards, when the window lands. */
export function buildVerge(centre: THREE.Vector3, width: number, height: Height, soft: boolean) {
  const random = seeded(31);
  const count = 15_000;
  const blade = new THREE.PlaneGeometry(1, 1, 1, 4).translate(0, 0.5, 0);
  const root = new Float32Array(count * 3);
  const look = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const x = (random() - 0.5) * (width + 5);
    const z = (random() < 0.8 ? 1 : -1) * (0.2 + 13 * random() ** 1.9);
    root.set([centre.x + x, height(centre.x + x, centre.z + z) - 0.05, centre.z + z], i * 3);
    look.set([random() * Math.PI * 2, (0.9 + 1.5 * random()) * (1 - Math.abs(z) / 17), random(), Math.sign(z)], i * 4);
  }
  blade.setAttribute('root', new THREE.InstancedBufferAttribute(root, 3));
  blade.setAttribute('look', new THREE.InstancedBufferAttribute(look, 4));
  const uniforms = { age: { value: -1 }, clock: { value: 0 }, sill: { value: centre.z } };
  const mesh = new THREE.InstancedMesh(
    blade,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms,
      vertexShader: /* glsl */ `
attribute vec3 root; attribute vec4 look;
uniform float age, clock, sill;
varying vec3 vC;
void main() {
  float k = position.y, late = age - abs(root.z - sill) / 20.0;
  float hit = late > 0.0 ? (1.0 - exp(-late * 24.0)) * exp(-late * 1.25) * (0.72 + 0.28 * cos(late * 11.0)) * exp(-abs(root.z - sill) * 0.05) : 0.0;
  float own = 0.25 + 0.35 * look.z + 0.10 * sin(clock * 1.7 + root.x * 0.4 + look.z * 6.0);
  vec2 way = normalize(mix(vec2(sin(look.x), cos(look.x)), vec2((look.z - 0.5) * 0.7, look.w), clamp(hit * 1.6, 0.0, 1.0)) + 1e-4);
  float a = (own + 1.25 * hit) * mix(0.4, 1.0, k);
  vec3 p = vec3(way.x * sin(a), cos(a), way.y * sin(a)) * k * look.y;
  p.xz += vec2(cos(look.x), -sin(look.x)) * position.x * 0.11 * (1.0 - k * k);
  // Thrown over, a blade shows its pale underside.
  vC = mix(vec3(0.045, 0.16, 0.012), mix(vec3(0.17, 0.43, 0.035), vec3(0.27, 0.55, 0.05), look.z), k) * 1.25;
  vC = mix(vC, vec3(0.66, 1.0, 0.27), clamp(hit * 1.2, 0.0, 1.0) * k);
  gl_Position = projectionMatrix * viewMatrix * vec4(root + p, 1.0);
}`,
      fragmentShader: 'varying vec3 vC; void main() { gl_FragColor = vec4(vC, 1.0); }',
    }),
    count,
  );
  mesh.frustumCulled = false;
  return {
    mesh,
    update(age: number, time: number) {
      uniforms.age.value = soft ? age * 0.6 : age;
      uniforms.clock.value = time;
    },
    dispose() {
      blade.dispose();
      mesh.material.dispose();
      mesh.dispose();
    },
  };
}

/** Dandelion seeds, thrown up from where somebody lands and left to drift. */
export function buildSeeds(count: number) {
  const random = seeded(5);
  const quad = new THREE.PlaneGeometry(1, 1);
  const way = new Float32Array(count * 4).map(() => random());
  quad.setAttribute('way', new THREE.InstancedBufferAttribute(way, 4));
  const uniforms = { age: { value: -1 }, at: { value: new THREE.Vector3() } };
  const mesh = new THREE.InstancedMesh(
    quad,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms,
      vertexShader: /* glsl */ `
attribute vec4 way;
uniform float age;
uniform vec3 at;
varying vec2 vUv;
varying float vShow;
void main() {
  vUv = uv * 2.0 - 1.0;
  float t = max(age - way.w * 0.12, 0.0), turn = way.x * 6.2832, blown = 1.0 - exp(-t * 3.4);
  // A low dome that opens as it climbs, thickest in the middle.
  float wide = way.y * way.z, up = pow(fract(way.x * 7.3 + way.w), 1.5);
  vec3 c = at + vec3(cos(turn) * way.y * 0.7, 0.1, sin(turn) * way.y * 0.9);
  c += vec3(cos(turn) * (0.2 + 2.1 * wide), 0.35 + 2.1 * up * (1.0 - 0.45 * wide), sin(turn) * (0.2 + 1.7 * wide)) * blown;
  c += vec3(0.62, 0.16, -0.1) * t * (0.5 + way.x) + vec3(sin(t * 2.0 + turn), cos(t * 1.6 + turn), 0.0) * 0.07 * t;
  float tip = turn + sin(t * 1.4 + way.z * 9.0) * 0.6, s = 0.05 + 0.055 * way.y;
  vec2 q = mat2(cos(tip), sin(tip), -sin(tip), cos(tip)) * position.xy * s;
  vec4 v = viewMatrix * vec4(c, 1.0);
  v.xy += q;
  vShow = age > 0.0 ? smoothstep(0.0, 0.08, t) : 0.0;
  gl_Position = vShow > 0.0 ? projectionMatrix * v : vec4(0.0, 0.0, 2.0, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec2 vUv;
varying float vShow;
void main() {
  vec2 q = vUv - vec2(0.0, 0.25);
  float r = length(q), a = atan(q.x, q.y);
  float hairs = smoothstep(0.55, 0.95, abs(cos(a * 5.0))) * smoothstep(0.72, 0.1, r) * step(-0.25, q.y + r * 0.25);
  float stalk = smoothstep(0.05, 0.02, abs(vUv.x)) * step(-0.8, vUv.y) * step(vUv.y, 0.25);
  float seed = smoothstep(0.12, 0.07, length((vUv - vec2(0.0, -0.8)) * vec2(1.6, 0.8)));
  float alpha = max(max(hairs * 0.8, stalk * 0.7), max(seed, smoothstep(0.5, 0.0, r) * 0.35));
  gl_FragColor = vec4(mix(vec3(1.0, 1.0, 0.97), vec3(0.42, 0.28, 0.12), seed), alpha * vShow);
}`,
    }),
    count,
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return {
    mesh,
    update(at: THREE.Vector3, age: number) {
      uniforms.at.value.copy(at);
      uniforms.age.value = age;
      mesh.visible = age > 0;
    },
    dispose() {
      quad.dispose();
      mesh.material.dispose();
      mesh.dispose();
    },
  };
}
