import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type Page, pageChunk } from './page';

/** What lies about on the page: white until the paint gets there. Metres. */
const PENCILS = [
  { x: 27, z: -9, turn: 0.32, long: 44, r: 1.5, color: '#ffc21a' },
  { x: -34, z: 6, turn: -0.5, long: 38, r: 1.3, color: '#3f6bff' },
  { x: 4, z: 34, turn: 1.45, long: 40, r: 1.4, color: '#ff4f86' },
] as const;
const RUBBER = { x: 24, z: 24, turn: 0.6, size: [9, 3.4, 5] } as const;
/** Crumpled pages: where, and how big. */
const BALLS = [
  [-17, -4, 1.9],
  [15.5, 7, 1.4],
  [-15, 17, 2.6],
  [8, 19, 1.7],
  [-26, 26, 3],
  [38, 8, 2.4],
  [-19, -15, 1.2],
  [19, -30, 2],
] as const;
const FLOCK = 16;
/** Darts with somebody on them. */
export const RIDDEN = 4;

/** The folds and corners of a thing as thin rods, for the pen that drew it. Their paint is less than nothing, which the shader takes for ink. */
function penned(geometry: THREE.BufferGeometry, angle: number, wide: number) {
  const edges = new THREE.EdgesGeometry(geometry, angle);
  const ends = edges.getAttribute('position');
  const position: number[] = [];
  const [a, b, along, u, v] = Array.from({ length: 5 }, () => new THREE.Vector3());
  const corner = (from: THREE.Vector3, k: number) => {
    const turn = (k / 3) * Math.PI * 2;
    return from
      .clone()
      .addScaledVector(u, Math.cos(turn) * wide)
      .addScaledVector(v, Math.sin(turn) * wide)
      .toArray();
  };
  for (let i = 0; i < ends.count; i += 2) {
    along.subVectors(b.fromBufferAttribute(ends, i + 1), a.fromBufferAttribute(ends, i)).normalize();
    u.set(Math.abs(along.y) > 0.9 ? 1 : 0, Math.abs(along.y) > 0.9 ? 0 : 1, 0)
      .cross(along)
      .normalize();
    v.crossVectors(along, u);
    for (let k = 0; k < 3; k++) {
      const [p, q, r, s] = [corner(a, k), corner(a, k + 1), corner(b, k + 1), corner(b, k)];
      position.push(...p, ...q, ...r, ...p, ...r, ...s);
    }
  }
  edges.dispose();
  const count = position.length / 3;
  const rods = new THREE.BufferGeometry();
  rods.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  rods.setAttribute('paint', new THREE.BufferAttribute(new Float32Array(count * 3).fill(-1), 3));
  rods.computeVertexNormals();
  return rods;
}

const tinted = (geometry: THREE.BufferGeometry, color: (x: number) => string, angle = 40, wide = 0.05) => {
  const lines = penned(geometry, angle, wide);
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  if (flat !== geometry) geometry.dispose();
  flat.deleteAttribute('uv');
  flat.deleteAttribute('normal');
  const { array, count } = flat.getAttribute('position');
  const paint = new Float32Array(count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < count; i += 3) {
    c.set(color((array[i * 3] + array[i * 3 + 3] + array[i * 3 + 6]) / 3));
    for (let k = 0; k < 3; k++) c.toArray(paint, (i + k) * 3);
  }
  flat.setAttribute('paint', new THREE.BufferAttribute(paint, 3));
  flat.computeVertexNormals();
  const whole = mergeGeometries([flat, lines]);
  flat.dispose();
  lines.dispose();
  return whole;
};

function lying() {
  const all: THREE.BufferGeometry[] = [];
  const put = (geometry: THREE.BufferGeometry, x: number, y: number, z: number, turn: number) => geometry.applyMatrix4(new THREE.Matrix4().makeRotationY(turn).setPosition(x, y, z));
  for (const { x, z, turn, long, r, color } of PENCILS) {
    const part = (from: number, to: number, a: number, b: number, sides: number, c: string) => {
      const piece = new THREE.CylinderGeometry(b, a, to - from, sides, 1)
        .rotateY(Math.PI / 6)
        .translate(0, (from + to) / 2 - long / 2, 0)
        .rotateX(-Math.PI / 2);
      return put(
        tinted(piece, () => c),
        x,
        r * 0.87,
        z,
        turn,
      );
    };
    const tip = long - r * 4.4;
    all.push(
      part(0, 2.2, r * 0.98, r * 0.98, 12, '#ff8fa8'),
      part(2.2, 4, r * 1.04, r * 1.04, 12, '#c9d3df'),
      part(4, tip, r, r, 6, color),
      part(tip, long - r * 1.2, r, r * 0.27, 6, '#f0cf9a'),
      part(long - r * 1.2, long, r * 0.27, 0.02, 6, color),
    );
  }
  const { x, z, turn, size } = RUBBER;
  const rubber = tinted(new THREE.BoxGeometry(size[0], size[1], size[2], 9, 1, 1), (px) => (px > size[0] * 0.1 ? '#4f7dff' : '#ffffff'));
  all.push(put(rubber, x, size[1] / 2, z, turn));
  for (const [bx, bz, r] of BALLS) {
    const ball = new THREE.IcosahedronGeometry(r, 2);
    const at = ball.getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      const [px, py, pz] = [at.getX(i), at.getY(i), at.getZ(i)];
      // The same point of two faces has to go the same way.
      const dent = 0.74 + 0.34 * Math.abs(Math.sin(Math.round(px * 90) * 1.7 + Math.round(py * 90) * 2.3 + Math.round(pz * 90) * 3.1 + bx));
      at.setXYZ(i, px * dent, py * dent * 0.9, pz * dent);
    }
    all.push(
      put(
        tinted(ball, () => '#ffffff', 34, 0.012 * r),
        bx,
        r * 0.72,
        bz,
        bx,
      ),
    );
  }
  const merged = mergeGeometries(all);
  for (const geometry of all) geometry.dispose();
  return merged;
}

/** A dart folded from one sheet, its nose at -z. */
function dart() {
  const p = [
    [0, 0, -1.5],
    [-1, 0.16, 0.9],
    [-0.14, 0.1, 0.9],
    [0, 0, -1.5],
    [0.14, 0.1, 0.9],
    [1, 0.16, 0.9],
    [0, 0, -1.5],
    [-0.14, 0.1, 0.9],
    [0, -0.5, 0.9],
    [0, 0, -1.5],
    [0, -0.5, 0.9],
    [0.14, 0.1, 0.9],
  ].flat();
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geometry.computeVertexNormals();
  geometry.setAttribute(
    'id',
    new THREE.InstancedBufferAttribute(
      Float32Array.from({ length: FLOCK + RIDDEN }, (_, i) => i),
      1,
    ),
  );
  geometry.instanceCount = FLOCK + RIDDEN;
  return geometry;
}

/** Somebody on a dart: their feet, the way it goes, and how far it leans. */
export type Flight = { at: THREE.Vector3; yaw: number; bank: number };

const PAPERY = /* glsl */ `
vec3 papery(vec3 n, vec3 paint, float wetness) {
  float up = n.y * 0.5 + 0.5;
  vec3 shade = mix(vec3(0.42, 0.54, 0.86), vec3(1.02), smoothstep(0.1, 0.9, up + 0.25 * dot(n, vec3(0.3, 0.0, -0.5))));
  return uPaper * mix(vec3(1.0), paint, wetness) * shade + uSunny * 0.2 * max(dot(n, SUNWARD), 0.0);
}`;

/** Pencils, a rubber and pages that went wrong, as big as they are to somebody on the paper, and folded darts over it all. */
export function buildLitter(page: Page) {
  const things = lying();
  const plane = dart();
  const uniforms = { ...page.uniforms, uTime: { value: 0 }, uMiddle: { value: new THREE.Vector3() }, uRidden: { value: Array.from({ length: RIDDEN }, () => new THREE.Vector4()) }, uBanks: { value: new THREE.Vector4() } };
  const solid = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
attribute vec3 paint;
varying vec3 vPlace, vNormal, vPaint;
void main() {
  vPlace = position;
  vNormal = normal;
  vPaint = paint;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: /* glsl */ `
varying vec3 vPlace, vNormal, vPaint;
${pageChunk}
${PAPERY}
void main() {
  if (vPaint.r < 0.0) {
    gl_FragColor = vec4(0.05, 0.08, 0.17, 1.0);
    return;
  }
  // The paint climbs a thing from the foot once it gets there.
  float wetness = uWash.w * smoothstep(0.0, 9.0, uWash.z - length(vPlace.xz - uWash.xy) - vPlace.y * 1.4 + 5.0 * (cloudy(vPlace.xz + vPlace.y) - 0.5));
  gl_FragColor = vec4(papery(normalize(vNormal), vPaint, wetness) * (0.75 + 0.25 * smoothstep(0.0, 0.8, vPlace.y)), 1.0);
}`,
  });
  const airy = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
attribute float id;
uniform float uTime;
uniform vec3 uMiddle;
uniform vec4 uRidden[${RIDDEN}], uBanks;
varying vec3 vNormal, vPlace;
varying float vId;
vec3 way(float t) {
  float r = 20.0 + 5.0 * mod(id * 7.0, 9.0);
  float a = id * 2.4 + t * (mod(id, 2.0) < 0.5 ? 1.0 : -1.0) * (9.0 + mod(id * 3.0, 5.0)) / r;
  return uMiddle + vec3(sin(a) * r, 13.0 + mod(id * 5.0, 11.0) + 2.5 * sin(t * 0.9 + id * 1.9), cos(a) * r);
}
void main() {
  vec3 at = way(uTime);
  vec3 f = normalize(way(uTime + 0.06) - at);
  // They lean into the turn they are always in.
  float leans = mod(id, 2.0) < 0.5 ? -0.55 : 0.55;
  float size = 1.1 + 0.5 * mod(id * 0.37, 1.0);
  int seat = int(id) - ${FLOCK};
  if (seat >= 0) {
    at = uRidden[seat].xyz;
    f = vec3(-sin(uRidden[seat].w), 0.0, -cos(uRidden[seat].w));
    leans = uBanks[seat];
    size = 1.5;
  }
  vec3 s = normalize(cross(f, vec3(0.0, 1.0, 0.0)));
  vec3 u = normalize(cross(s, f) + s * leans);
  s = normalize(cross(f, u));
  mat3 turn = mat3(s, u, -f);
  vNormal = turn * normal;
  vPlace = at + turn * position * size;
  vId = id;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPlace, 1.0);
}`,
    fragmentShader: /* glsl */ `
varying vec3 vNormal, vPlace;
varying float vId;
${pageChunk}
${PAPERY}
void main() {
  vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 paint = mix(vec3(1.0), 0.55 + 0.45 * cos(vId * 1.7 + vec3(0.0, 2.1, 4.2)), 0.75);
  gl_FragColor = vec4(papery(n, paint, smoothstep(0.35, 0.8, uSky)), 1.0);
}`,
  });
  const group = new THREE.Group();
  const meshes = [new THREE.Mesh(things, solid), new THREE.Mesh(plane, airy)];
  for (const mesh of meshes) mesh.frustumCulled = false;
  group.add(...meshes);
  return {
    group,
    /** The darts keep going round over whoever is there, except the ones somebody stands on. */
    update(time: number, over: THREE.Vector3, ridden: readonly Flight[]) {
      uniforms.uTime.value = time;
      uniforms.uMiddle.value.copy(over);
      ridden.forEach(({ at, yaw, bank }, i) => {
        uniforms.uRidden.value[i].set(at.x, at.y - 0.16, at.z, yaw);
        uniforms.uBanks.value.setComponent(i, bank);
      });
    },
    dispose() {
      things.dispose();
      plane.dispose();
      solid.dispose();
      airy.dispose();
    },
  };
}
