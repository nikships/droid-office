import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';
import { INDOORS_GLSL, type Indoors, indoorUniforms, MAX_SPROUTS, setIndoors } from '../hill/light';

type Height = (x: number, z: number) => number;
export type Sprout = { at: THREE.Vector3; radius: number };

/** Metres of ground one picture of it covers, and how far out it is laid. */
const TILE = 4;
const REACH = 24;
const HASH = /* glsl */ `
vec2 hash(vec2 p) { p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return fract(sin(p) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i).x, hash(i + vec2(1, 0)).x, f.x), mix(hash(i + vec2(0, 1)).x, hash(i + vec2(1, 1)).x, f.x), f.y); }`;

/** Baked earth split into plates, lit by a high sun and photographed once, so that it costs one look-up for the rest of the show. */
function photographEarth(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const target = new THREE.WebGLRenderTarget(2048, 2048, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, type: THREE.HalfFloatType });
  target.texture.anisotropy = 8;
  const sheet = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
varying vec2 vUv;
${HASH}
/** Noise that meets itself at the edges of the tile. */
float round_(vec2 p, float n) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(mod(i, n)).x, hash(mod(i + vec2(1, 0), n)).x, f.x), mix(hash(mod(i + vec2(0, 1), n)).x, hash(mod(i + vec2(1, 1), n)).x, f.x), f.y); }
/** How far from the nearest split, which way it is, and which plate this is. */
vec4 plates(vec2 p, float n) {
  vec2 i = floor(p), f = fract(p), near, from; float best = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y), r = g + 0.12 + 0.76 * hash(mod(i + g, n)) - f; float d = dot(r, r); if (d < best) { best = d; near = r; from = g; } }
  float edge = 9.0; vec2 way = vec2(0.0);
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) { vec2 g = from + vec2(x, y), r = g + 0.12 + 0.76 * hash(mod(i + g, n)) - f; if (dot(near - r, near - r) > 1e-4) { vec2 q = normalize(r - near); float d = dot(0.5 * (near + r), q); if (d < edge) { edge = d; way = q; } } }
  return vec4(edge, way, hash(mod(i + from, n)).y);
}
void main() {
  vec2 q = vUv;
  vec2 wander = (vec2(round_(q * 96.0, 96.0), round_(q * 96.0 + 9.0, 96.0)) - 0.5) * 0.008;
  vec4 big = plates((q + wander) * 22.0, 22.0), small = plates((q + wander * 0.6) * 104.0, 104.0);
  float grain = round_(q * 768.0, 768.0), broad = round_(q * 14.0, 14.0);
  float split = smoothstep(0.035, 0.09, big.x), hair = smoothstep(0.0, 0.06, small.x), lip = smoothstep(0.26, 0.06, big.x) * split;
  // Plates curl up as they dry, so their edges catch the sun on one side.
  vec3 n = normalize(vec3(0.0, 1.0, 0.0) + vec3(-big.y, 0.0, -big.z) * lip * 0.85 + vec3(grain - 0.5, 0.0, broad - 0.5) * 0.3);
  vec3 c = mix(vec3(0.20, 0.125, 0.080), vec3(0.44, 0.31, 0.20), big.w * 0.55 + broad * 0.45) * (0.78 + 0.4 * grain);
  c *= 0.4 + 0.95 * max(dot(n, normalize(vec3(0.45, 0.72, 0.3))), 0.0) + 0.25 * lip;
  c *= mix(0.09, 1.0, split) * mix(0.70, 1.0, hair);
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
  );
  sheet.frustumCulled = false;
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.render(sheet, new THREE.Camera());
  renderer.setRenderTarget(before);
  sheet.geometry.dispose();
  sheet.material.dispose();
  return target;
}

/** The dead ground under all those windows: split earth, the straw that was grass, and the paper that has come down on it. */
export function buildDeadTurf(at: THREE.Vector3, height: Height, renderer: THREE.WebGLRenderer, mist: { color: THREE.Color; thick: number }) {
  const random = seeded(77);
  const group = new THREE.Group();
  group.position.copy(at);
  const picture = photographEarth(renderer);
  const uniforms = {
    earth: { value: picture.texture },
    mist: { value: mist.color },
    thick: { value: mist.thick },
    sprouts: { value: Array.from({ length: MAX_SPROUTS }, () => new THREE.Vector3(0, 0, -9)) },
    /** Seconds since the owner landed. */
    age: { value: -1 },
    ...indoorUniforms(),
  };
  const LIVING = /* glsl */ `
uniform vec3 sprouts[${MAX_SPROUTS}];
/** How far inside the living grass this is, in metres. */
float living(vec2 p) { float g = -9.0; for (int i = 0; i < ${MAX_SPROUTS}; i++) g = max(g, sprouts[i].z - distance(p, sprouts[i].xy)); return g; }`;
  const rings = new THREE.RingGeometry(0.0001, REACH, 128, 64).rotateX(-Math.PI / 2);
  const p = rings.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const r = Math.hypot(p.getX(i), p.getZ(i)) / REACH;
    // Most of the rings are near the feet.
    const x = p.getX(i) * r;
    const z = p.getZ(i) * r;
    p.setXYZ(i, x, height(at.x + x, at.z + z) - at.y + 0.004, z);
  }
  const earth = new THREE.Mesh(
    rings,
    new THREE.ShaderMaterial({
      transparent: true,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -12,
      uniforms,
      vertexShader: 'varying vec3 vWorld; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `
varying vec3 vWorld;
uniform sampler2D earth;
uniform vec3 mist;
uniform float thick;
${HASH}
${LIVING}
${INDOORS_GLSL}
void main() {
  vec2 q = vWorld.xz - vec2(${at.x.toFixed(3)}, ${at.z.toFixed(3)});
  float reach = length(q), broad = noise(q * 0.9), wide = noise(q * 0.23 + 7.0);
  // Laid twice at an angle, so that nobody finds the seams.
  vec3 a_ = texture2D(earth, q / ${TILE.toFixed(1)}).rgb, b_ = texture2D(earth, mat2(0.80, 0.60, -0.60, 0.80) * q / ${(TILE * 1.37).toFixed(3)} + 0.31).rgb;
  vec3 c = mix(a_, b_, smoothstep(0.42, 0.58, wide)) * (0.72 + 0.5 * broad);
  c = mix(mist, indoors(c, vWorld), exp(-thick * length(vWorld - cameraPosition)));
  float a = 1.0 - smoothstep(${(REACH * 0.55).toFixed(1)}, ${REACH.toFixed(1)}, reach);
  gl_FragColor = vec4(c, a * smoothstep(0.25, -0.1, living(vWorld.xz) + (broad - 0.5) * 0.5));
}`,
    }),
  );
  earth.renderOrder = 2;

  const count = 2600;
  const blade = new THREE.PlaneGeometry(1, 1, 1, 5).translate(0, 0.5, 0);
  const root = new Float32Array(count * 3);
  const looks = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    // Straw grows in tufts, never in an even scatter.
    const tuft = Math.floor(random() * 90);
    const r = 0.8 + 11 * ((tuft * 0.618034) % 1) ** 0.8;
    const x = Math.cos(tuft * 2.399) * r + (random() - 0.5) * 0.34;
    const z = Math.sin(tuft * 2.399) * r + (random() - 0.5) * 0.34;
    root.set([at.x + x, height(at.x + x, at.z + z), at.z + z], i * 3);
    looks.set([random() * Math.PI * 2, 0.05 + 0.15 * random() ** 2, 0.5 + 1.3 * random(), random()], i * 4);
  }
  blade.setAttribute('root', new THREE.InstancedBufferAttribute(root, 3));
  blade.setAttribute('look', new THREE.InstancedBufferAttribute(looks, 4));
  const straw = new THREE.InstancedMesh(
    blade,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms,
      vertexShader: /* glsl */ `
attribute vec3 root; attribute vec4 look;
varying vec2 vK;
varying vec3 vWorld;
${LIVING}
void main() {
  float k = position.y, a = look.z * k, tall = look.y * smoothstep(0.3, -0.1, living(root.xz));
  vec3 p = vec3(position.x * 0.0055 * (1.0 - k * k), cos(a) * k * tall, sin(a) * k * tall);
  float c = cos(look.x), s = sin(look.x);
  p.xz = mat2(c, s, -s, c) * p.xz;
  vK = vec2(k, look.w);
  vWorld = root + p;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`,
      fragmentShader: `varying vec2 vK; varying vec3 vWorld; ${INDOORS_GLSL} void main() { gl_FragColor = vec4(indoors(mix(vec3(0.20, 0.13, 0.05), mix(vec3(0.62, 0.47, 0.20), vec3(0.78, 0.66, 0.36), vK.y), vK.x) * 0.95, vWorld), 1.0); }`,
    }),
    count,
  );
  straw.frustumCulled = false;

  const sheets = 520;
  const paper = new THREE.PlaneGeometry(0.3, 0.42, 3, 4).rotateX(-Math.PI / 2);
  const lies = new Float32Array(sheets * 3);
  const own = new Float32Array(sheets * 3);
  for (let i = 0; i < sheets; i++) {
    const r = 1.6 + 32 * random() ** 0.75;
    const a = random() * Math.PI * 2;
    const x = at.x + Math.cos(a) * r;
    const z = at.z + Math.sin(a) * r;
    lies.set([x, height(x, z) + 0.02, z], i * 3);
    own.set([random() * Math.PI * 2, random(), random()], i * 3);
  }
  paper.setAttribute('lies', new THREE.InstancedBufferAttribute(lies, 3));
  paper.setAttribute('own', new THREE.InstancedBufferAttribute(own, 3));
  const litter = new THREE.InstancedMesh(
    paper,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms,
      vertexShader: /* glsl */ `
attribute vec3 lies, own;
uniform float age;
varying vec2 vUv;
varying vec3 vWorld;
varying float vLit, vKind;
${LIVING}
void main() {
  vUv = uv; vKind = own.z;
  // The last of what was in the air: each sheet slides down its own bit of it and lies still.
  float left = max(0.35 + own.y * 1.5 - age, 0.0), sway = sin(left * 5.0 + own.x) * min(left, 1.0);
  float c = cos(own.x + sway * 0.8), s = sin(own.x + sway * 0.8), lean = sway * 0.7;
  vec3 p = position;
  p.y += 0.05 * sin(position.x * 9.0 + own.x * 4.0) * position.z * 4.0 + 0.025 + p.x * lean;
  p.xz = mat2(c, s, -s, c) * p.xz;
  vec3 at = lies + vec3(sway * 0.9, left * 4.2 * step(0.0, age), cos(left * 3.1 + own.x) * min(left, 1.0));
  float whole = smoothstep(0.7, 0.2, living(lies.xz)) * step(0.0, age);
  vLit = 0.82 + 0.3 * lean + 0.12 * sin(position.x * 9.0 + own.x * 4.0);
  vec4 w = vec4(at + p * whole, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
      fragmentShader: /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld;
varying float vLit, vKind;
uniform vec3 mist;
uniform float thick;
${INDOORS_GLSL}
void main() {
  float line = step(0.5, fract(vUv.y * 11.0)) * step(0.14, vUv.x) * step(vUv.x, 0.84 - 0.3 * step(0.7, fract(vUv.y * 2.7))) * step(0.12, vUv.y) * step(vUv.y, 0.88);
  vec3 c = mix(vec3(0.95, 0.96, 1.0), vec3(0.45, 0.55, 0.78), line * 0.5);
  if (vKind > 0.85) c = vKind > 0.95 ? vec3(0.55, 0.88, 0.95) : vKind > 0.9 ? vec3(1.0, 0.86, 0.3) : vec3(0.72, 0.9, 0.3);
  gl_FragColor = vec4(mix(mist, indoors(c * vLit, vWorld), exp(-thick * length(vWorld - cameraPosition))), 1.0);
}`,
    }),
    sheets,
  );
  litter.frustumCulled = false;
  group.add(earth);
  const all = new THREE.Group();
  all.add(group, straw, litter);
  return {
    group: all,
    update(age: number, sprouts: readonly Sprout[], indoors: Indoors) {
      uniforms.age.value = age;
      setIndoors(uniforms, indoors);
      uniforms.sprouts.value.forEach((slot, i) => {
        const sprout = sprouts[i];
        if (sprout) slot.set(sprout.at.x, sprout.at.z, sprout.radius);
        else slot.z = -9;
      });
    },
    dispose() {
      picture.dispose();
      for (const mesh of [earth, straw, litter]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      straw.dispose();
      litter.dispose();
    },
  };
}

/** How many puffs of seeds can be in the air at once. */
export const PUFFS = 8;
/** Dandelion seeds, thrown up from where somebody lands and left to drift. */
export function buildSeeds(each: number) {
  const count = each * PUFFS;
  const random = seeded(5);
  const quad = new THREE.PlaneGeometry(1, 1);
  const way = new Float32Array(count * 4).map(() => random());
  quad.setAttribute('way', new THREE.InstancedBufferAttribute(way, 4));
  quad.setAttribute(
    'puff',
    new THREE.InstancedBufferAttribute(
      new Float32Array(count).map((_, i) => i % PUFFS),
      1,
    ),
  );
  /** Where each came up, and how long ago. */
  const uniforms = { puffs: { value: Array.from({ length: PUFFS }, () => new THREE.Vector4(0, 0, 0, -1)) } };
  const mesh = new THREE.InstancedMesh(
    quad,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms,
      vertexShader: /* glsl */ `
attribute vec4 way;
attribute float puff;
uniform vec4 puffs[${PUFFS}];
varying vec2 vUv;
varying float vShow;
void main() {
  vUv = uv * 2.0 - 1.0;
  vec3 at = puffs[int(puff + 0.5)].xyz;
  float age = puffs[int(puff + 0.5)].w;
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
  vShow = age > 0.0 ? smoothstep(0.0, 0.08, t) * smoothstep(7.0, 4.0, age) : 0.0;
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
    /** Each keeps to its own share of the seeds by its `id`, so an old one going never disturbs the rest. */
    update(puffs: readonly { id: number; at: THREE.Vector3; age: number }[]) {
      for (const slot of uniforms.puffs.value) slot.w = -1;
      for (const { id, at, age } of puffs) if (age > 0 && age < 7) uniforms.puffs.value[id % PUFFS].set(at.x, at.y, at.z, age);
      mesh.visible = uniforms.puffs.value.some(({ w }) => w > 0);
    },
    dispose() {
      quad.dispose();
      mesh.material.dispose();
      mesh.dispose();
    },
  };
}
