import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';
import { LIGHT_GLSL, MAX_FEET, SHADOW_GLSL, type LightUniforms } from './light';
import { PLOT } from './shape';

/** `tile` metres of something surround the camera. It fades in from the eye and out again between its two fades. */
export type Reach = { tile: number; near: readonly [number, number]; far: readonly [number, number] };
type Ring = Reach & { side: number; blades: number; joints: number; width: number; tall: number; fine?: true };
/** A crowd standing on the grass from `clear` metres round `at` outwards. Past `beyond` metres from the camera nobody sees the blades between their feet. */
export type Trodden = { at: THREE.Vector3; clear: number; beyond: number };
const RINGS: readonly Ring[] = [
  { tile: 5.2, side: 64, blades: 9, joints: 5, width: 0.0029, tall: 0.2, near: [-2, -1], far: [1.5, 2.6], fine: true },
  { tile: 16, side: 96, blades: 13, joints: 2, width: 0.0056, tall: 0.21, near: [1.3, 2.6], far: [5.5, 9.5] },
  { tile: 52, side: 112, blades: 8, joints: 2, width: 0.013, tall: 0.22, near: [5, 10], far: [18, 33] },
  { tile: 132, side: 144, blades: 12, joints: 1, width: 0.026, tall: 0.24, near: [14, 32], far: [44, 66] },
  { tile: 132, side: 144, blades: 5, joints: 1, width: 0.046, tall: 0.25, near: [44, 66], far: [66, 112] },
];

/** Rings that begin nearer than this part round feet. */
const TREADS = 12;

/** The bend, wind and touch of one blade, shared by blades, dew and flowers. Expects `root`, `seed` and `turn`. */
export const BEND_GLSL = /* glsl */ `
vec4 groundAt(vec2 p) { return textureLod(heightMap, p / PLOT + 0.5, 0.0) + vec4(moundAt(p), 0.0); }
#ifdef TREAD
uniform vec4 feet[MAX_FEET];
uniform vec2 trodden[MAX_FEET];
uniform vec3 trampled;
uniform int standing;
/** Which way feet have pushed whatever is rooted here, and how far. */
vec2 partedAt(vec2 root) {
  vec2 push = vec2(0.0);
  if (standing < 1 || distance(root, trampled.xy) > trampled.z) return push;
  for (int i = 0; i < standing; i++) {
    vec2 along = feet[i].zw - feet[i].xy;
    vec2 to = root - feet[i].xy;
    vec2 away = to - along * clamp(dot(to, along) / max(dot(along, along), 1e-5), 0.0, 1.0);
    float d = length(away) / trodden[i].x;
    if (d > 2.6) continue;
    // Beside a leg it is pushed aside, under a sole it goes the way of the step.
    vec2 way = away / max(length(away), 1e-3) + normalize(along + 1e-4) * 0.7 * (1.0 - smoothstep(0.0, 0.8, d));
    push += way * trodden[i].y * exp(-d * d);
  }
  return push;
}
#endif
/** Which way and how far, in radians, something rooted here leans. */
vec3 leanAt(vec2 root, float seed, float turn, float gust, vec2 wave) {
  float comb = textureLod(noiseMap, root * 0.045 + 0.4, 0.0).r - 0.5;
  vec2 dir = WIND + vec2(-WIND.y, WIND.x) * comb * 1.6;
  vec2 own = vec2(cos(turn), sin(turn));
  float flutter = sin(clock * (3.1 + seed * 2.0) + seed * 40.0 + dot(root, vec2(1.7, 0.9))) * (0.05 + 0.22 * gust) * wind;
  vec2 push = dir * (0.34 + 1.05 * gust + flutter) + own * (0.62 + 0.4 * seed);
  for (int i = 0; i < touches; i++) {
    vec2 away = root - touchAt[i].xy;
    float d = length(away);
    away /= max(d, 0.001);
    float r = touchAt[i].z;
    // Pressed flat under it, combed outward round its edge.
    push += away * touchAt[i].w * 2.6 * exp(-pow(d / max(r, 0.01), 2.0) * 1.3);
    push += away * min(wave.x, 1.5) * 0.75;
  }
  if (kick.w > 0.0) push += normalize(root - kick.xy + 1e-4) * kickAt(root) * 0.9;
  #ifdef TREAD
  vec2 parted = partedAt(root);
  push = mix(push, vec2(0.0), min(length(parted), 1.0) * 0.8) + parted * 2.2;
  #endif
  float much = length(push);
  return vec3(push / max(much, 0.001), min(much, 1.9));
}`;

const vertex = /* glsl */ `#define IN_VERTEX
attribute vec2 strip;
attribute vec4 blade;
uniform highp sampler2D spotMap;
uniform vec4 plots[MAX_PLOTS];
uniform float width, tall;
uniform vec2 nearFade, farFade;
uniform mat4 shadowMatrix;
varying vec3 vColor;
#ifdef FINE
varying vec3 vWorld, vNormal2, vAcross;
varying vec4 vMade;
varying vec4 vShade;
varying float vBead;
#endif
${LIGHT_GLSL}
${BEND_GLSL}
#ifndef FINE
${SHADOW_GLSL}
#endif
void main() {
  vec4 plot = plots[gl_InstanceID / PER_PLOT];
  vec4 spot = texelFetch(spotMap, ivec2(gl_InstanceID % PER_PLOT, int(plot.z)), 0);
  vec2 cell = plot.xy + spot.xy * plot.w;
  float c = cos(spot.w), s = sin(spot.w);
  vec2 root = cell + mat2(c, s, -s, c) * blade.xy;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  if (max(abs(root.x), abs(root.y)) > PLOT * 0.49) return;
  vec4 land = groundAt(root);
  vec3 base = vec3(root.x, land.r, root.y);
  vec4 clip = projectionMatrix * viewMatrix * vec4(base, 1.0);
  float room = clip.w + 0.5;
  if (clip.w < -0.4 || abs(clip.x) > room * 1.12 || clip.y > room * 1.1 || clip.y < -room * 1.35) return;
  float seed = fract(blade.z + spot.z);
  float turn = blade.w + spot.w;
  float d = distance(base, cameraPosition);
  // Blades leave one at a time, each by sinking, so there is no line where they stop.
  float lot = fract(seed * 7.31);
  float grow = smoothstep(nearFade.x, nearFade.y, d + lot * (nearFade.y - nearFade.x) * 0.8 - (nearFade.y - nearFade.x) * 0.4) * (1.0 - smoothstep(farFade.x, farFade.y, d * (0.86 + 0.28 * lot)));
  if (grow < 0.02) return;
  float growth = growthAt(root);
  if (growth < 0.03) return;
  float gust = gustAt(root);
  vec2 wave = waveAt(root);
  float thick = textureLod(noiseMap, root * 0.071, 0.0).g;
  float reach = tall * (0.55 + 0.75 * seed * seed + 0.55 * (thick - 0.35)) * smoothstep(0.0, 0.6, grow) * smoothstep(0.03, 0.9, growth) * (1.0 + 0.18 * wave.y);
  vec3 lean = leanAt(root, seed, turn, gust, wave);
  float h = strip.y;
  float a = max(lean.z, 0.05);
  vec2 arc = vec2(1.0 - cos(a * h), sin(a * h)) * reach / a;
  vec3 bent = vec3(lean.x, 0.0, lean.y);
  vec3 up = normalize(vec3(land.g * 0.5, 1.0, land.b * 0.5));
  vec3 p = base + bent * arc.x + up * arc.y;
  vec3 along = normalize(bent * sin(a * h) + up * cos(a * h));
  // Half turned to the eye: a blade is never lost edge on.
  vec3 side = normalize(cross(along, normalize(vec3(cos(turn * 1.7), 0.35, sin(turn * 1.7)))));
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  side = normalize(mix(side, right * (dot(side, right) < 0.0 ? -1.0 : 1.0), 0.55));
  float taper = (1.0 - pow(h, 2.2)) * (0.72 + 0.5 * h);
  float wide = max(width * (0.65 + 0.7 * lot), d * 0.00050) * mix(1.0, taper, 0.97) * smoothstep(0.0, 0.5, grow);
  p += side * strip.x * wide - up * 0.012;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);

  vec3 n0 = normalize(vec3(land.g, 1.0, land.b));
  vec3 facing = normalize(cross(side, along));
  vec3 dir = normalize(p - cameraPosition);
  if (dot(facing, dir) > 0.0) facing = -facing;
  vec3 color = fieldAt(root);
  float close = 1.0 - smoothstep(6.0, 60.0, d);
  color *= 1.0 + (0.7 * fract(seed * 13.7) - 0.35) * (0.7 + 0.3 * close);
  color = mix(color, vec3(0.30, 0.36, 0.09), step(0.965, fract(seed * 5.13)) * 0.55 * close);
  color *= mix(0.86, 1.0, close);
  color = awake(color, wave) * underfoot(root);
  float depth = mix(mix(0.76, 1.14, h), mix(0.24, 1.32, pow(h, 0.8)), close);
  float shade = cloudShade(root);
#ifdef FINE
  vColor = color; vWorld = p; vNormal2 = mix(facing, n0, 0.35); vAcross = side;
  vMade = vec4(strip.x, h, depth, shade);
  vShade = shadowMatrix * vec4(p + n0 * 0.03, 1.0);
  vBead = lot;
#else
  shade *= sunAt(shadowMatrix * vec4(p + n0 * 0.05, 1.0));
  vec3 n = normalize(mix(n0, facing, 0.06 + 0.24 * close));
  vec3 lit = color * lightOn(n, shade) * depth;
  lit += color * LEAF_GLOW * sunColor * throughLeaf(dir) * (0.45 + 0.6 * h) * shade * 0.75;
  // Polished backs of blades that have gone over in the wind.
  vec3 half1 = normalize(sunDir - dir);
  float gloss = pow(max(1.0 - abs(dot(along, half1)), 0.0), 3.0) * h;
  lit += (sunColor * 0.10 * shade + fillColor * 0.06) * gloss * (0.5 + 1.4 * gust) * (0.25 + 0.75 * close);
  lit += CREST * lightOn(n0, shade) * wave.x * 0.30 * h;
  lit += rimLight(n0, dir, 0.3 + 0.9 * h);
  vColor = throughAir(lit, p);
#endif
}`;

const fragment = /* glsl */ `
varying vec3 vColor;
#ifdef FINE
varying vec3 vWorld, vNormal2, vAcross;
varying vec4 vMade;
varying vec4 vShade;
varying float vBead;
${LIGHT_GLSL}
${SHADOW_GLSL}
#endif
void main() {
#ifdef FINE
  float x = vMade.x, h = vMade.y;
  float sun = vMade.w * sunAt(vShade);
  // A blade is a shallow gutter with a pale rib and fine veins.
  vec3 n = normalize(vNormal2 + vAcross * x * 0.75);
  vec3 dir = normalize(vWorld - cameraPosition);
  float vein = 0.5 + 0.5 * sin(x * 21.0);
  float rib = exp(-x * x * 60.0);
  vec3 color = vColor * (0.90 + 0.12 * vein + 0.25 * rib) * (1.0 + 0.22 * abs(x));
  color = mix(color, vec3(0.30, 0.58, 0.07), smoothstep(0.35, 1.0, h) * 0.45);
  vec3 lit = color * lightOn(n, sun) * vMade.z;
  float back = max(dot(-n, sunDir), 0.0);
  lit += color * LEAF_GLOW * sunColor * (throughLeaf(dir) * 1.0 + back * 0.55) * sun * (0.2 + 0.9 * h);
  vec3 half1 = normalize(sunDir - dir);
  float gloss = pow(max(dot(n, half1), 0.0), 46.0);
  float grazing = pow(1.0 - max(dot(n, -dir), 0.0), 4.0);
  lit += sunColor * gloss * 0.34 * sun * h + fillColor * grazing * 0.28 * h;
  // Dew: beads strung along the blade, each a tiny lens with the sun in one side and the sky in the other.
  float near = 1.0 - smoothstep(0.7, 1.8, distance(vWorld, cameraPosition));
  if (near > 0.0 && vBead > 0.55) {
    vec2 q = vec2(x * 0.5, (h - 0.2) * 9.0 + vBead * 31.0);
    float cell = floor(q.y);
    float on = step(0.5, fract(sin(cell * 91.7 + vBead * 311.0) * 4375.5));
    vec2 b = vec2(q.x - 0.22 * sin(cell * 5.1), fract(q.y) - 0.5) / vec2(0.27, 0.075);
    float r2 = dot(b, b);
    if (on > 0.0 && r2 < 1.0) {
      vec3 bead = normalize(vNormal2 * sqrt(1.0 - r2) + vAcross * b.x);
      // A lens turns the world over: dark at the top, the lit meadow glowing at the foot.
      vec3 drop = color * sunColor * mix(1.9, 0.35, smoothstep(-0.8, 0.8, b.y)) + skyAt(reflect(dir, bead)) * (0.06 + 0.5 * r2 * r2);
      drop += sunColor * pow(max(dot(bead, half1), 0.0), 90.0) * 5.0 * sun;
      lit = mix(lit, drop, near * smoothstep(1.0, 0.8, r2));
    }
  }
  lit += rimLight(n, dir, h);
  gl_FragColor = vec4(throughAir(lit, vWorld), 1.0);
#else
  gl_FragColor = vec4(vColor, 1.0);
#endif
}`;

function clump(blades: number, joints: number, spread: number, random: () => number): THREE.InstancedBufferGeometry {
  const strip: number[] = [];
  const blade: number[] = [];
  const index: number[] = [];
  for (let b = 0; b < blades; b++) {
    const own = [(random() - 0.5) * spread, (random() - 0.5) * spread, random(), random() * Math.PI * 2];
    const first = strip.length / 2;
    for (let j = 0; j < joints; j++) {
      const h = (j / joints) ** 0.9;
      strip.push(-1, h, 1, h);
      blade.push(...own, ...own);
      const a = first + j * 2;
      if (j < joints - 1) index.push(a, a + 1, a + 3, a, a + 3, a + 2);
      else index.push(a, a + 1, a + 2);
    }
    strip.push(0, 1);
    blade.push(...own);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('strip', new THREE.Float32BufferAttribute(strip, 2));
  geometry.setAttribute('blade', new THREE.Float32BufferAttribute(blade, 4));
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((strip.length / 2) * 3), 3));
  geometry.setIndex(index);
  return geometry;
}

/** Plots along one side of a ring's tile, clumps along one side of a plot, and how many plots differ before they repeat. */
export const PLOTS = 16;
const KINDS = 64;
export const MAX_PLOTS = PLOTS * PLOTS;

/** A jittered grid leaves no bald spots, which white noise would. One row for each kind of plot. */
export function spotTexture(side: number, random: () => number): THREE.DataTexture {
  const data = new Float32Array(side * side * KINDS * 4);
  for (let i = 0; i < side * side * KINDS; i++) {
    const k = i % (side * side);
    data.set([((k % side) + random()) / side, (Math.floor(k / side) + random()) / side, random(), random() * Math.PI * 2], i * 4);
  }
  const texture = new THREE.DataTexture(data, side * side, KINDS, THREE.RGBAFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
}

const view = new THREE.Frustum();
const matrix = new THREE.Matrix4();
const ball = new THREE.Sphere();
const eye = new THREE.Vector3();
/** Whether the ground between here and the eye hides a point. */
function behindTheHill(x: number, y: number, z: number, height: (x: number, z: number) => number): boolean {
  for (let i = 1; i < 12; i++) {
    const k = i / 12;
    if (eye.y + (y - eye.y) * k < height(eye.x + (x - eye.x) * k, eye.z + (z - eye.z) * k) - 0.12) return true;
  }
  return false;
}
/** Fill `plots` with the squares of ground this camera can see blades of. Each keeps its place in the world. */
export function survey(ring: Reach, camera: THREE.Camera, plots: THREE.Vector4[], height: (x: number, z: number) => number, trodden?: Trodden): number {
  const size = ring.tile / PLOTS;
  view.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  eye.setFromMatrixPosition(camera.matrixWorld);
  const m = camera.matrixWorld.elements;
  const [cx, cz] = [eye.x - m[8] * ring.tile * 0.4, eye.z - m[10] * ring.tile * 0.4];
  const [i0, j0] = [Math.round(cx / size) - PLOTS / 2, Math.round(cz / size) - PLOTS / 2];
  const nearest = ring.near[0] - (ring.near[1] - ring.near[0]) * 0.4;
  const furthest = ring.far[1] / 0.86;
  let count = 0;
  for (let j = j0; j < j0 + PLOTS; j++)
    for (let i = i0; i < i0 + PLOTS; i++) {
      const [x, z] = [(i + 0.5) * size, (j + 0.5) * size];
      if (Math.max(Math.abs(x), Math.abs(z)) > PLOT / 2) continue;
      ball.center.set(x, height(x, z), z);
      ball.radius = size * 0.95 + 0.5;
      const d = ball.center.distanceTo(eye);
      if (d + ball.radius < nearest || d - ball.radius > furthest || !view.intersectsSphere(ball)) continue;
      if (d > 9 && behindTheHill(x, ball.center.y + 0.5 + size * 0.45, z, height)) continue;
      if (trodden && d > trodden.beyond && Math.hypot(x - trodden.at.x, z - trodden.at.z) > trodden.clear + size) continue;
      const kind = (((Math.imul(i, 73856093) ^ Math.imul(j, 19349663)) >>> 3) >>> 0) % KINDS;
      plots[count++].set(i * size, j * size, kind, size);
    }
  return count;
}

/** Draws only this share of every clump's blades, each wider to make up for it. */
export function thin(grass: THREE.Group, share: number) {
  grass.children.forEach((mesh, i) => {
    const { geometry, material } = mesh as THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
    const { blades, joints, width } = RINGS[i];
    const kept = Math.max(1, Math.round(blades * share));
    geometry.setDrawRange(0, kept * (joints * 2 - 1) * 3);
    material.uniforms.width.value = width * (blades / kept) ** 0.7;
  });
}

export function buildGrass(u: LightUniforms, height: (x: number, z: number) => number) {
  const group = new THREE.Group();
  let trodden: Trodden | undefined;
  const random = seeded(2001);
  for (const ring of RINGS) {
    const side = Math.round(ring.side / PLOTS);
    const geometry = clump(ring.blades, ring.joints, (ring.tile / ring.side) * 1.7, random);
    const plots = Array.from({ length: MAX_PLOTS }, () => new THREE.Vector4());
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        vertexShader: vertex,
        fragmentShader: fragment,
        side: THREE.DoubleSide,
        defines: { MAX_PLOTS, PER_PLOT: side * side, ...(ring.fine ? { FINE: '' } : {}), ...(ring.near[0] < TREADS ? { TREAD: '', MAX_FEET } : {}) },
        uniforms: {
          ...u,
          spotMap: { value: spotTexture(side, random) },
          plots: { value: plots },
          width: { value: ring.width },
          tall: { value: ring.tall },
          nearFade: { value: new THREE.Vector2(...ring.near) },
          farFade: { value: new THREE.Vector2(...ring.far) },
        },
      }),
    );
    mesh.frustumCulled = false;
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      geometry.instanceCount = survey(ring, camera, plots, height, trodden) * side * side;
    };
    group.add(mesh);
  }
  return { group, tread: (where: Trodden | undefined) => void (trodden = where) };
}
