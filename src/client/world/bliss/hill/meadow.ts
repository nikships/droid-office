import * as THREE from 'three';
import { breathe } from '../../concert/turns';
import { seeded } from '../../whitepill/stage/kit';
import { buildButterflies } from './butterflies';
import { BEND_GLSL, MAX_PLOTS, PLOTS, type Reach, spotTexture, survey } from './grass';
import { LIGHT_GLSL, MAX_FEET, SHADOW_GLSL, type LightUniforms } from './light';

// What grows between the blades: clover, daisies, buttercups, seed heads and clocks, each in drifts of its own.

/** A plant is triangles in metres, rooted at the origin and growing up y. */
class Plant {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly tint: number[] = [];
  readonly index: number[] = [];

  /** A vertex. `thin` is how much sun comes through it, 0 to 1. */
  point(at: THREE.Vector3, normal: THREE.Vector3, color: THREE.Color, thin: number) {
    this.position.push(at.x, at.y, at.z);
    this.normal.push(normal.x, normal.y, normal.z);
    this.tint.push(color.r, color.g, color.b, thin);
    return this.position.length / 3 - 1;
  }

  /** A sheet of `m` by `n` cells. `at` gives a place for 0 to 1 either way, `color` its colour and how thin it is. */
  sheet(m: number, n: number, at: (u: number, v: number, out: THREE.Vector3) => void, color: (u: number, v: number, out: THREE.Color) => number) {
    const [here, right, up, normal, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Color()];
    const e = 1e-3;
    const row: number[][] = [];
    for (let j = 0; j <= n; j++) {
      row.push([]);
      for (let i = 0; i <= m; i++) {
        const [u, v] = [i / m, j / n];
        at(u, v, here);
        at(Math.min(1, u + e), v, right);
        at(Math.max(0, u - e), v, normal);
        right.sub(normal);
        at(u, Math.min(1, v + e), up);
        at(u, Math.max(0, v - e), normal);
        up.sub(normal);
        normal.crossVectors(right, up);
        if (normal.lengthSq() < 1e-18) normal.set(0, 1, 0);
        row[j].push(this.point(here, normal.normalize(), c, color(u, v, c)));
      }
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < m; i++) this.index.push(row[j][i], row[j][i + 1], row[j + 1][i + 1], row[j][i], row[j + 1][i + 1], row[j + 1][i]);
  }

  /** A stalk through two points, bowed out by `bow`. */
  stalk(from: THREE.Vector3, to: THREE.Vector3, thick: number, color: THREE.Color, joints = 4, bow = 0, sides = joints > 2 ? 4 : 2) {
    const way = to.clone().sub(from);
    const aside = new THREE.Vector3(-way.z, 0, way.x);
    if (aside.lengthSq() < 1e-8) aside.set(1, 0, 0);
    aside.normalize();
    const across = new THREE.Vector3().crossVectors(aside, way).normalize();
    this.sheet(
      sides,
      joints,
      (u, v, out) => {
        const a = u * Math.PI * 2;
        const r = thick * (1 - 0.35 * v);
        out
          .copy(from)
          .addScaledVector(way, v)
          .addScaledVector(across, Math.cos(a) * r + bow * Math.sin(v * Math.PI))
          .addScaledVector(aside, Math.sin(a) * r);
      },
      (_, v, out) => {
        out.copy(color).multiplyScalar(0.6 + 0.5 * v);
        return 0.25;
      },
    );
  }

  build(): THREE.InstancedBufferGeometry {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('tint', new THREE.Float32BufferAttribute(this.tint, 4));
    geometry.setIndex(this.index);
    return geometry;
  }
}

const GREEN = new THREE.Color(0.16, 0.37, 0.035);
const PALE = new THREE.Color(0.4, 0.58, 0.2);
const WHITE = new THREE.Color(0.86, 0.86, 0.82);
const YOLK = new THREE.Color(0.95, 0.52, 0.02);
const BUTTER = new THREE.Color(0.98, 0.68, 0.015);
const BLUSH = new THREE.Color(0.86, 0.52, 0.62);
const STRAW = new THREE.Color(0.5, 0.47, 0.17);
const { lerp, smoothstep } = THREE.MathUtils;
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** A ring of petals round `at`, each `long` metres, standing up by `lift` radians and curling by `curl` towards its tip. */
function petals(plant: Plant, at: THREE.Vector3, count: number, long: number, wide: number, lift: number, curl: number, color: (out: THREE.Color, v: number, u: number) => number, fine: number, random: () => number) {
  for (let i = 0; i < count; i++) {
    const turn = ((i + 0.3 * (random() - 0.5)) / count) * Math.PI * 2;
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const own = lift + 0.22 * (random() - 0.5);
    const reach = long * (0.88 + 0.2 * random());
    plant.sheet(
      fine > 1 ? 2 : 1,
      fine > 1 ? 4 : fine > 0 ? 2 : 1,
      (u, v, out) => {
        const across = (u - 0.5) * wide * Math.sin(Math.min(1, 0.22 + v * 1.05) * Math.PI * 0.82) * 1.12;
        const rise = own + curl * v;
        const r = 0.1 * long + reach * v * Math.cos(rise);
        // A shallow gutter down the middle, and a notch in the end.
        const y = reach * v * Math.sin(rise) + Math.abs(u - 0.5) ** 2 * wide * 0.7 - (v > 0.96 ? 0.03 * long * (1 - Math.abs(u - 0.5) * 2) : 0);
        out.set(at.x + c * r - s * across, at.y + y, at.z + s * r + c * across);
      },
      (u, v, out) => color(out, v, u),
    );
  }
}

/** The button in the middle of a daisy. */
function button(plant: Plant, at: THREE.Vector3, radius: number, high: number, color: THREE.Color, fine: number) {
  plant.sheet(
    fine > 1 ? 10 : 5,
    fine > 1 ? 3 : 1,
    (u, v, out) => {
      const a = -u * Math.PI * 2;
      const r = radius * Math.sin((v * Math.PI) / 2);
      out.set(at.x + Math.cos(a) * r, at.y + high * Math.cos((v * Math.PI) / 2), at.z + Math.sin(a) * r);
    },
    (u, v, out) => {
      out.copy(color).multiplyScalar(0.72 + 0.4 * v + (fine > 1 ? 0.14 * Math.sin(u * 88) * Math.sin(v * 21) : 0));
      return 0.1;
    },
  );
}

/** Three heart-shaped leaves on a stalk, each with its pale mark. */
function trefoil(plant: Plant, root: THREE.Vector3, top: THREE.Vector3, size: number, turn: number, fine: number) {
  if (fine > 0) plant.stalk(root, top, 0.0011, GREEN, fine > 1 ? 2 : 1);
  for (let i = 0; i < 3; i++) {
    const a = turn + (i / 3) * Math.PI * 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    plant.sheet(
      fine > 0 ? 2 * fine : 1,
      fine > 1 ? 4 : fine > 0 ? 2 : 1,
      (u, v, out) => {
        const x = u * 2 - 1;
        const broad = Math.sin(Math.min(1, v * 0.8 + 0.1) * Math.PI * 0.72) * 0.62;
        const r = size * (v * (1 - 0.16 * (1 - Math.abs(x)) * v * v));
        const across = x * broad * size;
        out.set(top.x + c * r - s * across, top.y + size * (0.1 * Math.abs(x) + 0.16 * v - 0.2 * v * v), top.z + s * r + c * across);
      },
      (u, v, out) => {
        const x = Math.abs(u * 2 - 1);
        const mark = Math.exp(-(((v - 0.52 - 0.18 * (1 - x)) / 0.09) ** 2));
        out.copy(GREEN).multiplyScalar(0.72 + 0.35 * v);
        out.lerp(PALE, fine > 1 ? 0.55 * mark : 0.12);
        return 0.7;
      },
    );
  }
}

function clover(fine: number, random: () => number) {
  const plant = new Plant();
  const leaves = [3, 5, 7][fine];
  for (let i = 0; i < leaves; i++) {
    const [a, r] = [i * 2.4, 0.016 + 0.052 * Math.sqrt(i / leaves)];
    const tall = 0.065 + 0.06 * random();
    trefoil(plant, v3(Math.cos(a) * r * 0.3, 0, Math.sin(a) * r * 0.3), v3(Math.cos(a) * r, tall, Math.sin(a) * r), 0.02 + 0.007 * random(), random() * 6, fine);
  }
  // One blossom over them: a ball of little tongues, white above and pink where it is going over.
  const at = v3(0.006, 0.165, -0.004);
  plant.stalk(v3(0, 0, 0), at, 0.0014, GREEN, 1 + fine);
  const tongues = [5, 14, 52][fine];
  for (let i = 0; i < tongues; i++) {
    const y = 1 - (2 * (i + 0.5)) / tongues;
    const a = i * 2.39996;
    const flat = Math.sqrt(1 - y * y);
    const out = v3(Math.cos(a) * flat, y * 0.92, Math.sin(a) * flat);
    const side = v3(-Math.sin(a), 0, Math.cos(a));
    const long = 0.0095;
    plant.sheet(
      1,
      fine > 1 ? 2 : 1,
      (u, v, p) => {
        p.copy(at)
          .addScaledVector(out, 0.0045 + long * v)
          .addScaledVector(side, (u - 0.5) * [0.016, 0.0095, 0.0048][fine] * (1 - 0.6 * v));
        p.y += 0.003 * v * v;
      },
      (_, v, c) => {
        c.copy(PALE)
          .lerp(WHITE, smoothstep(v, 0, 0.6))
          .lerp(BLUSH, 0.65 * smoothstep(-y, -0.3, 0.9));
        return 0.6;
      },
    );
  }
  return plant.build();
}

function daisy(fine: number, random: () => number) {
  const plant = new Plant();
  const heads: readonly (readonly [number, number, number, number])[] =
    fine > 1
      ? [
          [0.012, 0.235, 0.008, 1],
          [-0.052, 0.17, 0.03, 0.82],
          [0.045, 0.125, -0.045, 0.66],
        ]
      : [
          [0.012, 0.235, 0.008, 1.12],
          [-0.052, 0.18, 0.03, 0.95],
        ];
  for (const [x, y, z, size] of heads) {
    const top = v3(x, y, z);
    plant.stalk(v3(x * 0.15, 0, z * 0.15), top, 0.0016, GREEN, [1, 2, 4][fine], 0.012 * (random() - 0.5));
    petals(
      plant,
      top,
      [5, 9, 19][fine],
      0.019 * size,
      [0.026, 0.0135, 0.0068][fine] * size,
      0.2,
      -0.3,
      (out, v) => {
        out
          .copy(WHITE)
          .lerp(PALE, 0.3 * (1 - smoothstep(v, 0, 0.35)))
          .lerp(BLUSH, 0.16 * smoothstep(v, 0.8, 1));
        return 0.75;
      },
      fine,
      random,
    );
    button(plant, top, 0.0075 * size, 0.0052 * size, YOLK, fine);
  }
  // A rosette of spoons lies flat round the foot.
  if (fine > 1)
    petals(
      plant,
      v3(0, 0.006, 0),
      8,
      0.055,
      0.02,
      0.35,
      -0.4,
      (out, v) => {
        out.copy(GREEN).multiplyScalar(0.6 + 0.4 * v);
        return 0.5;
      },
      fine,
      random,
    );
  return plant.build();
}

function buttercup(fine: number, random: () => number) {
  const plant = new Plant();
  for (const [x, y, z] of fine > 0
    ? [
        [0.02, 0.3, 0.01],
        [-0.05, 0.245, -0.03],
        [0.055, 0.2, -0.04],
      ]
    : [
        [0.02, 0.3, 0.01],
        [-0.05, 0.25, -0.03],
      ]) {
    const top = v3(x, y, z);
    plant.stalk(v3(0, 0, 0), top, 0.0013, GREEN, [1, 2, 4][fine], 0.02 * (random() - 0.5));
    petals(
      plant,
      top,
      5,
      0.0145,
      fine > 1 ? 0.0165 : 0.019,
      0.35,
      0.6,
      (out, v) => {
        out.copy(BUTTER).multiplyScalar(0.7 + 0.35 * v);
        return 0.55;
      },
      fine,
      random,
    );
    button(plant, top, 0.0036, 0.0042, YOLK, fine);
  }
  return plant.build();
}

/** The tall, nodding heads of grass gone to seed. */
function seedhead(fine: number, random: () => number) {
  const plant = new Plant();
  for (let s = 0; s < (fine > 1 ? 3 : 2); s++) {
    const a = s * 2.2 + random();
    const tall = 0.43 + 0.16 * random();
    const lean = 0.05 + 0.05 * random();
    const top = v3(Math.cos(a) * lean, tall, Math.sin(a) * lean);
    plant.stalk(v3(0, 0, 0), top, 0.0012, STRAW, [1, 2, 5][fine], 0.015);
    const grains = [3, 8, 22][fine];
    for (let i = 0; i < grains; i++) {
      const k = i / grains;
      const y = tall - 0.13 * (1 - k);
      const turn = i * 2.4;
      const out = lerp(0.017, 0.003, k);
      const root = v3(top.x * (y / tall), y, top.z * (y / tall));
      const long = [0.07, 0.028, 0.013][fine];
      plant.sheet(
        1,
        Math.max(1, fine),
        (u, v, p) => {
          const w = Math.sin(Math.min(1, v * 0.9 + 0.1) * Math.PI) * long * 0.2;
          const b = turn + ((u - 0.5) * w * 2) / Math.max(out, 0.004);
          const r = out * (0.4 + 0.7 * v);
          p.set(root.x + Math.cos(b) * r, root.y + long * v, root.z + Math.sin(b) * r);
        },
        (_, v, c) => {
          c.copy(STRAW).lerp(BLUSH, 0.25 * k);
          c.multiplyScalar(0.8 + 0.4 * v);
          return 0.6;
        },
      );
    }
  }
  return plant.build();
}

/** A dandelion gone to a clock: a ball of parasols. */
function clock(fine: number, random: () => number) {
  const plant = new Plant();
  const at = v3(0.01, 0.27, 0);
  plant.stalk(v3(0, 0, 0), at, 0.0022, PALE, 5, 0.01);
  button(plant, at, 0.0035, 0.003, STRAW, fine);
  const seeds = 70;
  const down = new THREE.Color(0.82, 0.84, 0.82);
  for (let i = 0; i < seeds; i++) {
    const y = 1 - (2 * (i + 0.5)) / seeds;
    const a = i * 2.39996;
    const flat = Math.sqrt(1 - y * y);
    const out = v3(Math.cos(a) * flat, y, Math.sin(a) * flat);
    const side = new THREE.Vector3().crossVectors(out, v3(0.3, 1, 0.2)).normalize();
    const up = new THREE.Vector3().crossVectors(side, out);
    const hub = at.clone().addScaledVector(out, 0.0195);
    // The stem of it, then six hairs in a star.
    for (let k = 0; k < 7; k++) {
      const turn = (k / 6) * Math.PI * 2 + random();
      const [from, to] = k === 6 ? [at.clone().addScaledVector(out, 0.003), hub] : [hub, hub.clone().addScaledVector(out, 0.0035)];
      if (k < 6) to.addScaledVector(side, Math.cos(turn) * 0.0078).addScaledVector(up, Math.sin(turn) * 0.0078);
      const across = new THREE.Vector3()
        .subVectors(to, from)
        .cross(out.clone().add(side.clone().multiplyScalar(0.2)))
        .normalize();
      const n = out.clone();
      const [p, q, r] = [from.clone().addScaledVector(across, 0.00022), from.clone().addScaledVector(across, -0.00022), to].map((point) => plant.point(point, n, down, 1));
      plant.index.push(p, q, r);
    }
  }
  return plant.build();
}

type Kind = {
  geometry: (fine: number, random: () => number) => THREE.InstancedBufferGeometry;
  /** Times as many of them along each side as a level says. */
  dense: number;
  /** It is only drawn at the nearest so many levels: all of them, unless given. */
  levels?: number;
  /** Where the noise picks its drifts, and how much of the meadow they take: 0 all of it, 1 none. */
  drift: readonly [x: number, z: number, scarce: number];
  /** How far wind and feet bend it, against a blade of grass, and how tall it is, in metres. */
  gives: number;
  tall: number;
  /** Shine on the inside of the petals. */
  gloss: number;
};
const LEVELS: readonly (Reach & { fine: number; side: number })[] = [
  { fine: 2, side: 16, tile: 6.4, near: [-2, -1], far: [2.2, 3.1] },
  { fine: 1, side: 48, tile: 19.2, near: [2.2, 3.1], far: [6.6, 9.4] },
  { fine: 0, side: 144, tile: 57.6, near: [6.6, 9.4], far: [19, 28] },
];
const KINDS: readonly Kind[] = [
  { geometry: clover, dense: 2, drift: [0.13, 0.61, 0.42], gives: 0.3, tall: 0.17, gloss: 0.05 },
  { geometry: daisy, dense: 1, drift: [0.71, 0.22, 0.45], gives: 0.42, tall: 0.235, gloss: 0.05 },
  { geometry: buttercup, dense: 1, drift: [0.37, 0.84, 0.5], gives: 0.45, tall: 0.3, gloss: 0.9 },
  { geometry: seedhead, dense: 1, drift: [0.05, 0.33, 0.4], gives: 0.62, tall: 0.55, gloss: 0.1 },
  { geometry: clock, dense: 1, levels: 1, drift: [0.55, 0.07, 0.6], gives: 0.4, tall: 0.29, gloss: 0 },
];

/** Plants in one row of the texture they are read from, and rows of it for each level. */
const ROW = 64;
const ROWS = [140, 40, 12] as const;

/** The tiling noise as the shaders read it, for the processor. */
function reader(texture: THREE.DataTexture) {
  const { data, width } = texture.image as { data: Uint8Array; width: number };
  return (u: number, v: number, channel: number) => {
    const [x, y] = [u * width - 0.5, v * width - 0.5];
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [fx, fy] = [x - i, y - j];
    const at = (p: number, q: number) => data[((q & (width - 1)) * width + (p & (width - 1))) * 4 + channel];
    return lerp(lerp(at(i, j), at(i + 1, j), fx), lerp(at(i, j + 1), at(i + 1, j + 1), fx), fy) / 255;
  };
}

const vertex = /* glsl */ `#define IN_VERTEX
#define TREAD
attribute vec4 tint;
uniform highp sampler2D plants;
uniform vec2 nearFade, farFade;
uniform float gives, tall, plenty;
uniform mat4 shadowMatrix;
varying vec3 vWorld, vNormal2, vColor;
varying vec4 vShade;
varying vec3 vMade;
${LIGHT_GLSL}
${BEND_GLSL}
void main() {
  vec4 spot = texelFetch(plants, ivec2(gl_InstanceID % ROW, gl_InstanceID / ROW), 0);
  vec2 root = spot.xy;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  if (max(abs(root.x), abs(root.y)) > PLOT * 0.49) return;
  vec4 land = groundAt(root);
  vec3 base = vec3(root.x, land.r, root.y);
  float d = distance(base, cameraPosition);
  float lot = spot.z;
  float grow = smoothstep(nearFade.x, nearFade.y, d + (lot - 0.5) * (nearFade.y - nearFade.x) * 0.8) * (1.0 - smoothstep(farFade.x, farFade.y, d * (0.86 + 0.28 * lot)));
  if (grow < 0.02) return;
  float held = step(fract(lot * 23.71), plenty) * smoothstep(0.75, 1.0, growthAt(root));
  if (held < 0.02) return;
  float size = grow * held * (0.72 + 0.62 * fract(lot * 13.7));
  float seed = fract(lot * 91.7), turn = spot.w;
  float gust = gustAt(root);
  vec3 lean = leanAt(root, seed, turn, gust, waveAt(root));
  float a = max(lean.z * gives, 0.02);
  float c = cos(turn), s = sin(turn);
  vec3 q = vec3(c * position.x - s * position.z, position.y, s * position.x + c * position.z) * size;
  vec3 n = vec3(c * normal.x - s * normal.z, normal.y, s * normal.x + c * normal.z);
  float reach = tall * size;
  float h = clamp(q.y / reach, 0.0, 1.0);
  float over = q.y - h * reach;
  vec3 up = normalize(vec3(land.g * 0.5, 1.0, land.b * 0.5));
  vec3 way = normalize(vec3(lean.x, 0.0, lean.y) - up * dot(vec3(lean.x, 0.0, lean.y), up));
  vec3 side = cross(up, way);
  float bow = a * h;
  vec3 along = way * sin(bow) + up * cos(bow);
  vec3 bent = way * cos(bow) - up * sin(bow);
  vec3 p = base + way * (1.0 - cos(bow)) * reach / a + up * sin(bow) * reach / a + along * over + bent * dot(vec3(q.x, 0.0, q.z), way) + side * dot(vec3(q.x, 0.0, q.z), side) - up * 0.008;
  n = normalize(along * n.y + bent * dot(vec3(n.x, 0.0, n.z), way) + side * dot(vec3(n.x, 0.0, n.z), side));
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vWorld = p; vNormal2 = n;
  // Deep in the grass it is as dark as the grass is.
  float deep = mix(0.34, 1.0, smoothstep(0.02, 0.2, q.y));
  vColor = tint.rgb * (0.86 + 0.28 * seed);
  vMade = vec3(tint.a, deep, cloudShade(root));
  vShade = shadowMatrix * vec4(p + n * 0.02, 1.0);
}`;
const fragment = /* glsl */ `
varying vec3 vWorld, vNormal2, vColor;
varying vec4 vShade;
varying vec3 vMade;
uniform float gloss;
${LIGHT_GLSL}
${SHADOW_GLSL}
void main() {
  vec3 dir = normalize(vWorld - cameraPosition);
  vec3 n = normalize(vNormal2);
  if (dot(n, dir) > 0.0) n = -n;
  float sun = vMade.z * sunAt(vShade);
  float key = max(dot(n, sunDir), 0.0), through = max(dot(-n, sunDir), 0.0);
  vec3 lit = vColor * (sunColor * (key * 0.62 + vMade.x * (0.16 + 0.5 * through)) * sun + fillColor * (0.42 + 0.3 * n.y));
  vec3 half1 = normalize(sunDir - dir);
  lit += sunColor * pow(max(dot(n, half1), 0.0), 60.0) * (0.10 + gloss) * sun;
  lit += vColor * gloss * 0.25 * sunColor * sun;
  gl_FragColor = vec4(throughAir(lit * vMade.y, vWorld), 1.0);
}`;

export async function buildMeadow(u: LightUniforms, height: (x: number, z: number) => number) {
  const group = new THREE.Group();
  const random = seeded(77);
  const plenty = { value: 1 };
  const noise = reader(u.noiseMap.value as THREE.DataTexture);
  for (const { geometry: shape, dense, levels = LEVELS.length, drift, gives, tall, gloss } of KINDS)
    for (const level of LEVELS.slice(0, levels)) {
      await breathe();
      const { near, far } = level;
      const side = (level.side / PLOTS) * (level.fine ? dense : 1);
      const geometry = shape(level.fine, seeded(5));
      const spots = spotTexture(side, random).image.data as Float32Array;
      const plots = Array.from({ length: MAX_PLOTS }, () => new THREE.Vector4());
      // A texture, because it goes to the card after `onBeforeRender`. Attributes go before, and would be a frame late.
      const most = ROW * ROWS[level.fine] * 4;
      const held = new Float32Array(most);
      const plants = new THREE.DataTexture(held, ROW, ROWS[level.fine], THREE.RGBAFormat, THREE.FloatType);
      plants.needsUpdate = true;
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.ShaderMaterial({
          vertexShader: vertex,
          fragmentShader: fragment,
          side: THREE.DoubleSide,
          defines: { MAX_FEET, ROW },
          uniforms: {
            ...u,
            plants: { value: plants },
            nearFade: { value: new THREE.Vector2(...near) },
            farFade: { value: new THREE.Vector2(...far) },
            gives: { value: gives },
            tall: { value: tall },
            gloss: { value: gloss },
            plenty,
          },
        }),
      );
      /** What grows on a plot, worked out the first time anybody looks at it. */
      const known = new Map<number, Float32Array>();
      const growing = ({ x, y, z, w }: THREE.Vector4) => {
        const key = Math.round(x / w + 4096) * 8192 + Math.round(y / w + 4096);
        const before = known.get(key);
        if (before) return before;
        const found: number[] = [];
        for (let k = 0; k < side * side; k++) {
          const at = (z * side * side + k) * 4;
          const [px, pz, lot] = [x + spots[at] * w, y + spots[at + 1] * w, spots[at + 2]];
          // Each kind keeps to its own drifts, thick in the middle and a few stragglers between.
          const where = noise(px * 0.043 + drift[0], pz * 0.043 + drift[1], 0) * 0.62 + noise(px * 0.19 + drift[1], pz * 0.19 + drift[0], 1) * 0.38;
          if ((lot * 57.31) % 1 < smoothstep(where, drift[2], drift[2] + 0.2) * 0.9 + 0.03) found.push(px, pz, lot, spots[at + 3]);
        }
        const all = new Float32Array(found);
        known.set(key, all);
        return all;
      };
      let drawn = '';
      mesh.frustumCulled = false;
      mesh.onBeforeRender = (_renderer, _scene, camera) => {
        const count = survey(level, camera, plots, height);
        let [n, now] = [0, ''];
        for (let i = 0; i < count; i++) now += `${plots[i].x},${plots[i].y};`;
        if (now === drawn) return;
        drawn = now;
        for (let i = 0; i < count; i++) {
          const more = growing(plots[i]);
          if (n + more.length > most) break;
          held.set(more, n);
          n += more.length;
        }
        plants.needsUpdate = true;
        geometry.instanceCount = n / 4;
      };
      group.add(mesh);
    }
  group.add(buildButterflies(u, plenty));
  return {
    group,
    /** Share of the flowers there are. */
    sow(share: number) {
      plenty.value = share;
      group.visible = share > 0;
    },
  };
}
