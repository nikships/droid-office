import * as THREE from 'three';
import { inTurns } from '../../concert/turns';
import { AIR, SUNSET } from './dusk';
import { DECK, START } from './arc';

/** Cloud has filled the park to the brim and spills out over its edge. Metres. */
const PARK = { x: 0, z: 36, wide: 122, deep: 126 } as const;
/** Heaps of heaps: how far apart each size of billow is, and how high. */
const HEAPS = [
  { apart: 19, high: 5.4 },
  { apart: 7.1, high: 2.2 },
  { apart: 2.6, high: 0.72 },
] as const;
const CALM = 11;
const { smoothstep } = THREE.MathUtils;

export const dice = (i: number, j: number, seed: number) => {
  const n = Math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453;
  return n - Math.floor(n);
};
/** 1 at the crown of a billow and 0 in the crease between two. */
function crown(x: number, z: number, seed: number) {
  const [i, j] = [Math.floor(x), Math.floor(z)];
  let near = 9;
  for (let a = i - 1; a <= i + 1; a++)
    for (let b = j - 1; b <= j + 1; b++) {
      const dx = a + 0.15 + 0.7 * dice(a, b, seed) - x;
      const dz = b + 0.15 + 0.7 * dice(a, b, seed + 5) - z;
      near = Math.min(near, dx * dx + dz * dz);
    }
  return Math.max(0, 1 - near);
}
/** The mound with no billows on it. It draws back at the head of the avenue, where the swings go over its lip. */
export function mound(x: number, z: number) {
  const notch = z < START.z ? 0.05 * Math.exp(-((x / 21) ** 4)) : 0;
  const q = notch * smoothstep(START.z - z, 0, 8) + Math.sqrt(Math.hypot(((x - PARK.x) / PARK.wide) ** 2, ((z - PARK.z) / PARK.deep) ** 2));
  return DECK * (1 - smoothstep(q, 0.9, 1));
}
/** Height of the cloud. It lies quieter where the owner stands. */
export function bankAt(x: number, z: number): number {
  const base = mound(x, z);
  if (base <= 0) return -4;
  const away = Math.hypot(x - START.x, z - START.z);
  const rough = 0.12 + 0.88 * smoothstep(away, CALM * 0.5, CALM * 2);
  const edge = Math.min(1, base / 9);
  let up = 0;
  HEAPS.forEach(({ apart, high }, i) => {
    up += high * (crown(x / apart + i * 3.7, z / apart, i) - 0.55) * (i === 2 ? 0.25 + 0.75 * rough : rough);
  });
  return base + up * edge;
}

const RINGS = { first: 0.26, grows: 0.0175, out: 225 } as const;
const AROUND = 432;

function* shape() {
  const radii = [0];
  while (radii.at(-1)! < RINGS.out) radii.push(radii.at(-1)! + Math.max(RINGS.first, radii.at(-1)! * RINGS.grows));
  const count = radii.length * AROUND;
  const position = new Float32Array(count * 3);
  /** How deep in a crease, and how much of the sun gets there. */
  const light = new Float32Array(count * 2);
  // Long low shadows are taken from a coarser copy, or they would take a second to work out.
  const GRID = 180;
  const SPAN = 300;
  const coarse = new Float32Array(GRID * GRID);
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) coarse[j * GRID + i] = bankAt((i / (GRID - 1) - 0.5) * SPAN, (j / (GRID - 1) - 0.5) * SPAN + PARK.z);
    yield;
  }
  const quick = (x: number, z: number) => {
    const u = Math.min(GRID - 1.001, Math.max(0, (x / SPAN + 0.5) * (GRID - 1)));
    const v = Math.min(GRID - 1.001, Math.max(0, ((z - PARK.z) / SPAN + 0.5) * (GRID - 1)));
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [a, b] = [u - i, v - j];
    return (coarse[j * GRID + i] * (1 - a) + coarse[j * GRID + i + 1] * a) * (1 - b) + (coarse[(j + 1) * GRID + i] * (1 - a) + coarse[(j + 1) * GRID + i + 1] * a) * b;
  };
  for (const [r, radius] of radii.entries()) {
    for (let s = 0; s < AROUND; s++) {
      const n = r * AROUND + s;
      const turn = ((s + (r % 2) * 0.5) / AROUND) * Math.PI * 2;
      const x = START.x + Math.sin(turn) * radius;
      const z = START.z + Math.cos(turn) * radius;
      const y = bankAt(x, z);
      position.set([x, y, z], n * 3);
      let open = 1;
      for (let k = 1; k <= 7; k++) {
        const far = 1.6 * k * k * 0.7;
        open = Math.min(open, 1 - smoothstep(quick(x + SUNSET.x * far, z + SUNSET.z * far) - y - SUNSET.y * 1.7 * far, -1.2, 2.2));
      }
      light.set([Math.min(1, (quick(x + 2.4, z) + quick(x - 2.4, z) + quick(x, z + 2.4) + quick(x, z - 2.4)) / 4 - y + 1), open], n * 2);
    }
    yield;
  }
  const index = new Uint32Array((radii.length - 1) * AROUND * 6);
  let n = 0;
  for (let r = 0; r < radii.length - 1; r++)
    for (let s = 0; s < AROUND; s++) {
      const [a, b] = [r * AROUND + s, r * AROUND + ((s + 1) % AROUND)];
      const [c, d] = [a + AROUND, b + AROUND];
      const face = r % 2 ? [a, d, b, a, c, d] : [a, c, b, b, c, d];
      index.set(face, n);
      n += 6;
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('aLight', new THREE.BufferAttribute(light, 2));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeVertexNormals();
  return geometry;
}

/** A tile of small billows, as a slope and a height, for whatever the mesh is too coarse to have. */
function* curls() {
  const SIZE = 256;
  const CELLS = 9;
  const high = new Float32Array(SIZE * SIZE);
  const wrap = (v: number, n: number) => ((v % n) + n) % n;
  for (let j = 0; j < SIZE; j++) {
    yield;
    for (let i = 0; i < SIZE; i++)
      for (const [cells, share] of [
        [CELLS, 0.62],
        [CELLS * 3, 0.27],
        [CELLS * 7, 0.11],
      ]) {
        const [x, z] = [(i / SIZE) * cells, (j / SIZE) * cells];
        const [a, b] = [Math.floor(x), Math.floor(z)];
        let near = 9;
        for (let u = a - 1; u <= a + 1; u++)
          for (let v = b - 1; v <= b + 1; v++) {
            const [k, l] = [wrap(u, cells), wrap(v, cells)];
            near = Math.min(near, (u + 0.15 + 0.7 * dice(k, l, 21) - x) ** 2 + (v + 0.15 + 0.7 * dice(k, l, 27) - z) ** 2);
          }
        high[j * SIZE + i] += share * Math.max(0, 1 - near);
      }
  }
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let j = 0; j < SIZE; j++)
    for (let i = 0; i < SIZE; i++) {
      const at = (x: number, z: number) => high[wrap(z, SIZE) * SIZE + wrap(x, SIZE)];
      const byte = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);
      data.set([byte(0.5 + (at(i + 1, j) - at(i - 1, j)) * 3), byte(0.5 + (at(i, j + 1) - at(i, j - 1)) * 3), byte(high[j * SIZE + i]), 255], (j * SIZE + i) * 4);
    }
  const texture = new THREE.DataTexture(data, SIZE, SIZE);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/** How cloud looks in this light, for the bank and for whatever else is made of it. */
export const CLOUD_GLSL = /* glsl */ `
uniform vec3 uSun, uAir, uHigh;
vec3 cloudy(vec3 n, vec3 eye, float crease, float sun, float high) {
  float face = dot(n, uSun);
  // Light goes a long way into a cloud, so the far side of a billow is dim and never black.
  float lit = sun * smoothstep(-0.35, 0.95, face);
  float through = sun * pow(max(0.0, dot(eye, uSun)), 3.0) * pow(1.0 - max(0.0, -dot(eye, n)), 2.0);
  vec3 shade = mix(vec3(0.17, 0.13, 0.36), vec3(0.3, 0.33, 0.72), 0.5 + 0.5 * n.y) * (0.5 + 0.5 * high);
  shade += vec3(0.5, 0.2, 0.2) * 0.32 * (0.5 - 0.5 * n.y);
  vec3 c = shade * mix(1.0, 0.42, crease) + vec3(1.18, 0.5, 0.3) * lit * mix(1.0, 0.62, crease) + vec3(1.3, 0.62, 0.36) * through;
  return c;
}`;

/** The sun is so low that the city keeps it off the foot of the bank, where the street lamps are. */
export const REACHED_GLSL = /* glsl */ `
float reached(vec3 p, float high) { return smoothstep(9.0, 27.0, p.y + 7.0 * (high - 0.5) + 2.5 * sin(p.x * 0.07 + 1.0)); }
vec3 footlit(vec3 p, vec3 n) { return vec3(1.0, 0.52, 0.2) * (0.1 + 0.62 * max(0.0, -n.y) + 0.16 * max(0.0, -n.z)) * smoothstep(21.0, 0.0, p.y); }`;

export async function buildBank() {
  const texture = await inTurns(curls());
  const uniforms = {
    uSun: { value: SUNSET },
    uAir: { value: AIR.air },
    uHigh: { value: AIR.high },
    tCurls: { value: texture },
    /** What trod on it: where, how long ago, and how hard. */
    uTrod: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 9, 0)) },
    uGlow: { value: new THREE.Vector4() },
  };
  const mesh = new THREE.Mesh(
    await inTurns(shape()),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
attribute vec2 aLight;
uniform vec4 uTrod[4];
varying vec3 vAt, vN;
varying vec2 vLight;
void main() {
  vec3 p = position;
  // It gives under a landing and rolls away from it.
  for (int i = 0; i < 4; i++) {
    float d = length(p.xz - uTrod[i].xy), age = uTrod[i].z;
    p.y += uTrod[i].w * exp(-age * 3.2) * (0.3 * sin(d * 2.4 - age * 13.0) - 0.5 * exp(-d * d * 1.4)) * exp(-d * 0.55) * smoothstep(0.0, 0.05, age);
  }
  vAt = p; vN = normal; vLight = aLight;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vAt, vN;
varying vec2 vLight;
uniform sampler2D tCurls;
uniform vec4 uGlow;
${CLOUD_GLSL}
${REACHED_GLSL}
void main() {
  vec3 to = vAt - cameraPosition;
  float far = length(to);
  vec3 n = normalize(vN);
  // Laid on along whichever side the billow shows, or its walls would be smeared.
  vec3 share = abs(n); share = share * share; share /= share.x + share.y + share.z;
  vec3 bump = vec3(0.0); float high = 0.0;
  for (int i = 0; i < 2; i++) {
    float size = i == 0 ? 0.21 : 0.71, much = i == 0 ? 0.62 : 0.42 * (1.0 - smoothstep(4.0, 16.0, far));
    if (much < 0.01) continue;
    vec3 a = texture2D(tCurls, vAt.xz * size).rgb, b = texture2D(tCurls, vAt.xy * size).rgb, c = texture2D(tCurls, vAt.zy * size).rgb;
    bump += much * (share.y * vec3(a.x - 0.5, 0.0, a.y - 0.5) + share.z * vec3(b.x - 0.5, b.y - 0.5, 0.0) + share.x * vec3(0.0, c.y - 0.5, c.x - 0.5));
    high += much * dot(share, vec3(c.z, a.z, b.z));
  }
  n = normalize(n - bump * 2.4);
  float crease = clamp(smoothstep(0.75, 1.9, vLight.x) + 0.55 * (0.62 - high), 0.0, 1.0);
  vec3 c = cloudy(n, to / far, crease, vLight.y * reached(vAt, high), clamp(vAt.y / 34.0, 0.0, 1.0));
  // The street lamps under it, and whatever is shining on it from close by.
  c += footlit(vAt, n);
  float near = length(vAt - uGlow.xyz);
  c += vec3(1.0, 0.86, 0.72) * uGlow.w * exp(-near * near * 0.16) * (0.5 + 0.5 * n.y);
  c = mix(c, uAir + vec3(0.2, 0.09, 0.05), 0.75 * (1.0 - exp(-max(0.0, far - 30.0) / 260.0)));
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
  );
  mesh.frustumCulled = false;
  return { mesh, uniforms, texture };
}

/** A ball of cloud about one across, `fine` being how many times each side of it is cut. */
export function billow(fine: number) {
  const ball = new THREE.IcosahedronGeometry(1, fine);
  const place = ball.getAttribute('position');
  for (let i = 0; i < place.count; i++) {
    const [px, py, pz] = [place.getX(i), place.getY(i), place.getZ(i)];
    const turn = Math.atan2(px, pz);
    const up = Math.asin(py);
    const out = 0.82 + 0.2 * crown(turn * 2.1 + 9, up * 2.4, 3) + 0.08 * crown(turn * 5.4 + 9, up * 6, 4);
    place.setXYZ(i, px * out, py * out, pz * out);
  }
  ball.computeVertexNormals();
  return ball;
}

/** What the ropes come down out of: a heap of cloud over the avenue, higher than any of the towers. */
export function buildCanopy(texture: THREE.Texture, y: number, z: number) {
  const ball = billow(24);
  const COUNT = 46;
  const material = new THREE.ShaderMaterial({
    uniforms: { uSun: { value: SUNSET }, uAir: { value: AIR.air }, uHigh: { value: AIR.high }, tCurls: { value: texture } },
    vertexShader: 'varying vec3 vAt, vN, vOwn; void main() { vOwn = position; vec4 w = instanceMatrix * vec4(position, 1.0); vAt = w.xyz; vN = normalize(mat3(instanceMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: /* glsl */ `
varying vec3 vAt, vN, vOwn;
uniform sampler2D tCurls;
${CLOUD_GLSL}
void main() {
  vec3 to = vAt - cameraPosition;
  float far = length(to);
  vec3 n = normalize(vN);
  vec3 a = texture2D(tCurls, vAt.xz * 0.045).rgb, b = texture2D(tCurls, vAt.xy * 0.045 + 0.3).rgb;
  vec3 bump = mix(vec3(b.x - 0.5, b.y - 0.5, 0.0), vec3(a.x - 0.5, 0.0, a.y - 0.5), n.y * n.y);
  n = normalize(n - bump * 1.7);
  float under = smoothstep(${(y + 12).toFixed(1)}, ${(y - 12).toFixed(1)}, vAt.y);
  vec3 c = cloudy(n, to / far, 0.3 * under, 1.0 - 0.55 * under, 0.7);
  // The whole lit city is shining up at it.
  c += vec3(1.0, 0.56, 0.3) * 0.22 * max(0.0, -n.y);
  c = mix(c, uAir + vec3(0.2, 0.09, 0.05), 0.5 * (1.0 - exp(-far / 420.0)));
  gl_FragColor = vec4(c, 1.0);
}`,
  });
  const poses: THREE.Matrix4[] = [];
  const q = new THREE.Quaternion();
  const euler = new THREE.Euler();
  for (let i = 0; i < COUNT; i++) {
    const [a, b, c, d] = [0, 1, 2, 3].map((k) => dice(i, k, 40));
    const along = (a - 0.5) * 2;
    const across = (b - 0.5) * 2;
    const size = (13 + 15 * c) * (1 - 0.45 * Math.abs(along) ** 2) * (1 - 0.3 * Math.abs(across));
    poses.push(
      new THREE.Matrix4().compose(
        new THREE.Vector3(across * 46, y + size * 0.36 + 14 * d * (1 - along * along) * (1 - across * across), z + along * 96),
        q.setFromEuler(euler.set(a * 6, b * 6, 0)),
        new THREE.Vector3(size * 1.25, size * (0.62 + 0.3 * d), size * 1.25),
      ),
    );
  }
  return drifts(ball, material, poses);
}

/** A whole bank spans the view even when nearly every billow is behind the eyes, or above the mirror. */
export function drifts(geometry: THREE.BufferGeometry, material: THREE.ShaderMaterial, poses: THREE.Matrix4[]) {
  const group = new THREE.Group();
  const patches = new Map<string, THREE.Matrix4[]>();
  for (const pose of poses) {
    const key = `${Math.floor(pose.elements[12] / 40)},${Math.floor(pose.elements[14] / 40)}`;
    const patch = patches.get(key) ?? [];
    patch.push(pose);
    patches.set(key, patch);
  }
  for (const patch of patches.values()) {
    const mesh = new THREE.InstancedMesh(geometry, material, patch.length);
    patch.forEach((pose, i) => mesh.setMatrixAt(i, pose));
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}
