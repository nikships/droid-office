import * as THREE from 'three';
import { floorChunk, type Page, pageChunk } from './page';

/** How far round its middle the floor can come apart, in metres. */
export const REACH = 17;
/** How fast it comes apart, and how fast a knock runs through it, in metres a second. */
const TEARS = 38;
const RUNS = 19;
const THICK = 0.16;
const CORNERS = 64;

/** Metres the floor gives under a knock that began `age` seconds ago, `away` metres off. */
export const dip = (away: number, age: number) => -0.075 * Math.exp(-(((away - age * RUNS) / 1.7) ** 2)) * Math.exp(-age * 1.6) * Math.min(1, Math.max(0, age) * 30);
/** The moment the floor goes from under a point `away` metres from where it was struck. */
export const goes = (away: number, struck: number) => struck + away / TEARS;

type Point = readonly [x: number, z: number];
/** The part of a convex outline nearer to `a` than to `b`. */
function nearer(outline: readonly Point[], a: Point, b: Point): Point[] {
  const nx = b[0] - a[0];
  const nz = b[1] - a[1];
  const middle = (nx * (a[0] + b[0]) + nz * (a[1] + b[1])) / 2;
  const kept: Point[] = [];
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length];
    const dp = nx * p[0] + nz * p[1] - middle;
    const dq = nx * q[0] + nz * q[1] - middle;
    if (dp <= 0) kept.push(p);
    if (dp < 0 !== dq < 0 && dp !== dq) kept.push([p[0] + ((q[0] - p[0]) * dp) / (dp - dq), p[1] + ((q[1] - p[1]) * dp) / (dp - dq)]);
  });
  return kept;
}

/** Flat plates that fit together into a disc, small in the middle and larger further out. */
export function shards(): Point[][] {
  const seeds: Point[] = [];
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let r = 0.35, ring = 0; r < REACH + 1.4; ring++) {
    const wide = 0.72 + r * 0.07;
    const count = Math.max(1, Math.round((Math.PI * 2 * r) / wide));
    for (let i = 0; i < count; i++) {
      const a = ((i + (ring % 2) * 0.5 + (random() - 0.5) * 0.7) / count) * Math.PI * 2;
      const d = r + (random() - 0.5) * wide * 0.7;
      seeds.push([Math.cos(a) * d, Math.sin(a) * d]);
    }
    r += wide;
  }
  const disc = Array.from({ length: CORNERS }, (_, i): Point => [Math.cos((i / CORNERS) * Math.PI * 2) * REACH, Math.sin((i / CORNERS) * Math.PI * 2) * REACH]);
  return seeds
    .map((a) => {
      let outline: Point[] = disc;
      for (const b of seeds) if (b !== a && outline.length && Math.hypot(a[0] - b[0], a[1] - b[1]) < 6) outline = nearer(outline, a, b);
      return outline;
    })
    .filter((outline) => outline.length > 2);
}

function plates() {
  const position: number[] = [];
  const normal: number[] = [];
  const middle: number[] = [];
  const edge: number[] = [];
  for (const outline of shards()) {
    const cx = outline.reduce((sum, [x]) => sum + x, 0) / outline.length;
    const cz = outline.reduce((sum, [, z]) => sum + z, 0) / outline.length;
    const put = (x: number, y: number, z: number, n: readonly number[], in_: number) => {
      position.push(x, y, z);
      normal.push(...n);
      middle.push(cx, cz);
      edge.push(in_);
    };
    outline.forEach((p, i) => {
      const q = outline[(i + 1) % outline.length];
      const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (long < 1e-5) return;
      const out = [(q[1] - p[1]) / long, 0, -(q[0] - p[0]) / long];
      const inside = Math.abs((cx - p[0]) * out[0] + (cz - p[1]) * out[2]);
      const up = [0, 1, 0];
      put(cx, 0, cz, up, inside);
      put(q[0], 0, q[1], up, 0);
      put(p[0], 0, p[1], up, 0);
      const down = [0, -1, 0];
      put(cx, -THICK, cz, down, inside);
      put(p[0], -THICK, p[1], down, 0);
      put(q[0], -THICK, q[1], down, 0);
      for (const [a, y] of [
        [p, 0],
        [q, 0],
        [q, -THICK],
        [p, 0],
        [q, -THICK],
        [p, -THICK],
      ] as const)
        put(a[0], y, a[1], out, 0);
    });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('middle', new THREE.Float32BufferAttribute(middle, 2));
  geometry.setAttribute('edge', new THREE.Float32BufferAttribute(edge, 1));
  return geometry;
}

export type Break = {
  /** The middle of the part that can come apart. */
  x: number;
  z: number;
  /** Where it was struck. */
  from: Point;
  /** How far the splits have run from there, and how bright the light in them is. */
  run: number;
  bright: number;
  /** Seconds since the last knock, for the dip that runs out from it. */
  knocked: number;
  /** Seconds since it gave way. Negative while it holds. */
  gone: number;
  /** What comes up through the splits. */
  glow: THREE.Color;
};

/** The page round one spot, cut into plates that split, let light through and fall. */
export function buildPlates(page: Page) {
  const uniforms = {
    ...page.uniforms,
    uMiddle: { value: new THREE.Vector2() },
    uFrom: { value: new THREE.Vector2() },
    uSplit: { value: new THREE.Vector2() },
    uKnocked: { value: 99 },
    uGone: { value: -1 },
    uGlow: { value: new THREE.Color() },
  };
  const mesh = new THREE.Mesh(
    plates(),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      vertexShader: /* glsl */ `
attribute vec2 middle;
attribute float edge;
uniform vec2 uMiddle, uFrom;
uniform float uGone, uKnocked;
varying vec3 vPlace, vRest, vNormal;
varying float vEdge, vFall;
float chance(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec2 centre = middle + uMiddle;
  float away = distance(centre, uFrom);
  float t = max(0.0, uGone - away / ${TEARS.toFixed(1)} - 0.05 * chance(middle));
  vec3 p = position - vec3(middle.x, 0.0, middle.y);
  float turn = chance(middle + 4.0) * 6.283;
  vec3 axis = vec3(cos(turn), 0.0, sin(turn));
  float angle = t * (1.2 + 3.4 * chance(middle + 9.0)) + t * t * 2.0;
  float c = cos(angle), s = sin(angle);
  mat3 roll = mat3(c + axis.x * axis.x * (1.0 - c), axis.z * s, axis.x * axis.z * (1.0 - c), -axis.z * s, c, axis.x * s, axis.x * axis.z * (1.0 - c), -axis.x * s, c + axis.z * axis.z * (1.0 - c));
  vRest = vec3(position.x + uMiddle.x, 0.0, position.z + uMiddle.y);
  vNormal = roll * normal;
  float ring = (away - uKnocked * ${RUNS.toFixed(1)}) / 1.7;
  float dip = -0.075 * exp(-ring * ring) * exp(-uKnocked * 1.6) * min(1.0, uKnocked * 30.0);
  vPlace = roll * p + vec3(centre.x, dip + t * (0.5 + 1.6 * chance(middle + 2.0)) - 7.5 * t * t, centre.y);
  vEdge = edge;
  vFall = t;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPlace, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vPlace, vRest, vNormal;
varying float vEdge, vFall;
uniform vec2 uFrom, uSplit;
uniform vec3 uGlow;
${pageChunk}
${floorChunk}
void main() {
  vec3 n = normalize(vNormal);
  float loose = smoothstep(0.0, 0.12, vFall);
  vec4 c = floorAt(vRest);
  float away = distance(vRest.xz, uFrom);
  // The splits run out unevenly, further along some lines than others.
  vec2 way = (vRest.xz - uFrom) / max(away, 0.01);
  float reach = 1.0 - smoothstep(uSplit.x * 0.45, max(uSplit.x, 0.01), away * (1.0 + 0.3 * sin(atan(way.y, way.x) * 7.0 + 1.0)));
  float wide = 0.008 + 0.03 * reach + length(vPlace - cameraPosition) * 0.0011;
  float gap = reach * uSplit.y * (2.4 * smoothstep(wide, wide * 0.25, vEdge) + 0.55 * exp(-vEdge * 11.0));
  vec3 under = uGlow * (0.75 + 0.5 * n.y);
  c.rgb = mix(c.rgb + uGlow * gap * (1.0 - loose * 0.6), mix(c.rgb * (0.72 + 0.28 * n.y), under, 0.5 - 0.5 * n.y), loose);
  gl_FragColor = vec4(c.rgb, mix(c.a, 1.0, loose));
}`,
    }),
  );
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  return {
    mesh,
    /** Null puts the plain floor back. */
    update(broken: Break | null) {
      mesh.visible = !!broken;
      page.uniforms.uHole.value.set(broken?.x ?? 0, broken?.z ?? 0, broken ? REACH * Math.cos(Math.PI / CORNERS) : -1);
      if (!broken) return;
      uniforms.uMiddle.value.set(broken.x, broken.z);
      uniforms.uFrom.value.set(...broken.from);
      uniforms.uSplit.value.set(broken.run, broken.bright);
      uniforms.uKnocked.value = broken.knocked;
      uniforms.uGone.value = broken.gone;
      uniforms.uGlow.value.copy(broken.glow);
    },
    dispose() {
      mesh.geometry.dispose();
      mesh.material.dispose();
    },
  };
}
