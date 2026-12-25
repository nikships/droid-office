import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';
import { bevelled } from '../saver/meters';
import { holed, instanced, material, solid, type Atmosphere } from '../saver/gloss';
import { at, forge, lathe, TICK } from './forge';
import { DOOR, LAUNCH, opened } from './path';
import { breathe } from '../../concert/turns';

/** A round reading room, in metres, with the desk in the middle. */
export const ROOM = { radius: 9, floor: 4.6, floors: 5, bays: 16, eye: 3 } as const;
/** The doorway they fly in by, across the desk from the reader: how far from the middle of the room, and half its width and height. */
export const ENTRY = { away: 7.4, half: 4.8, high: 6 } as const;
const TOP = ROOM.floor * ROOM.floors;
const ROWS = 6;
/** The beat on which the page is stamped, and the one on which all the others are. */
export const STAMPED = { page: 4.08, all: 5.6 } as const;
const CLIMB = 0.42;
/** The desk the headliner sits at: height of the top, and where its middle is. */
export const TOPS = { y: 0.57, z: 0.66 } as const;

/** Which of the windows under the dome has the sun in it, straight down on to the desk. */
const LIT = 10;
const LIT_AT = ((LIT + 0.5) * Math.PI * 2) / ROOM.bays;
const SUN = new THREE.Vector3(Math.sin(LIT_AT) * ROOM.radius, TOP + 1.7, Math.cos(LIT_AT) * ROOM.radius).sub(new THREE.Vector3(0, 0.6, 0.35)).normalize();
/** A brass lamp on every pillar of every floor. */
const LAMP = { out: ROOM.radius - 0.6, up: 2.75 } as const;
const vec = (v: THREE.Vector3) =>
  `vec3(${v
    .toArray()
    .map((x) => x.toFixed(5))
    .join(', ')})`;

const INDOORS = /* glsl */ `
uniform float uBeat, uDay, uLamp, uPage, uOpen;
/** The way out, behind the desk, slides open to both sides. Seen from out of doors there is no wall on the way in. */
bool gone(vec3 p) {
  if (p.z > ${ENTRY.away.toFixed(2)} && dot(cameraPosition.xz, cameraPosition.xz) > ${(ROOM.radius ** 2).toFixed(1)}) return true;
  return p.z < 0.0 && length(p.xz) > 7.5 && abs(p.x) < ${DOOR.half.toFixed(2)} * uOpen && p.y < ${DOOR.high.toFixed(2)};
}
/** Lit from inside, so that it is plainly the way to go. */
vec3 jamb(vec3 p) { return vec3(0.5, 1.6, 0.3) * uOpen * step(p.z, 0.0) * exp(-6.0 * abs(abs(p.x) - ${DOOR.half.toFixed(2)} * uOpen)) * step(p.y, ${(DOOR.high + 0.2).toFixed(2)}); }
const vec3 SUN = ${vec(SUN)};
/** 1 where the sun reaches through one of the windows under the dome. */
float sunlit(vec3 p) {
  float a = dot(SUN.xz, SUN.xz), b = dot(p.xz, SUN.xz), c = dot(p.xz, p.xz) - ${(ROOM.radius ** 2).toFixed(1)};
  float t = (-b + sqrt(max(b * b - a * c, 0.0))) / a;
  vec2 q = p.xz + SUN.xz * t;
  float h = p.y + SUN.y * t - ${(TOP + 0.4).toFixed(2)};
  float u = abs(fract(atan(q.x, q.y) / 6.28318531 * ${ROOM.bays}.0) - 0.5);
  float soft = 0.02 + 0.0016 * t;
  float arch = 2.5 + 0.9 * sqrt(max(1.0 - u * u / 0.09, 0.0));
  return smoothstep(0.3 + soft, 0.3 - soft, u) * smoothstep(-0.1, 0.1, h) * smoothstep(arch + 0.1, arch - 0.1, h);
}
/** The pools of light round the lamps on the pillars. */
float lamps(vec3 p) {
  float fold = (fract(atan(p.x, p.z) / 6.28318531 * ${ROOM.bays}.0 + 0.5) - 0.5) * ${((Math.PI * 2) / ROOM.bays).toFixed(5)};
  float r = length(p.xz);
  vec3 off = vec3(r * sin(fold), mod(p.y, ${ROOM.floor.toFixed(1)}) - ${LAMP.up.toFixed(2)}, r * cos(fold) - ${LAMP.out.toFixed(2)});
  return step(p.y, ${TOP.toFixed(1)}) / (0.2 + 2.6 * dot(off, off));
}
/** How far up the wave of stamps has reached. */
float approved(float y) { return smoothstep(-1.5, 3.5, (uBeat - ${STAMPED.all.toFixed(2)}) * ${(ROOM.floor / CLIMB).toFixed(2)} - y); }
vec3 indoors(vec3 base, vec3 n, vec3 p, vec3 v, float metal) {
  float high = clamp(p.y / ${TOP.toFixed(1)}, 0.0, 1.0);
  vec3 fill = mix(vec3(0.2, 0.25, 0.38), vec3(0.46, 0.55, 0.72), n.y * 0.5 + 0.5) * mix(0.78, 0.42, high) * mix(0.5, 1.0, uDay);
  // The room is warm where the sun has been bouncing about, cool in the shade.
  fill *= mix(vec3(1.0), vec3(1.3, 1.05, 0.72), uDay * 0.7);
  // Light off the sunny patch of floor.
  fill += vec3(0.34, 0.3, 0.22) * uDay * max(0.25 - 0.75 * n.y, 0.0) * exp(-p.y / 7.0);
  float faces = uDay * max(dot(n, SUN), 0.0);
  vec3 sun = faces > 0.0 ? vec3(3.6, 2.8, 1.65) * mix(0.72, 1.0, smoothstep(0.0, 5.0, p.y)) * faces * sunlit(p + n * 0.03) : vec3(0.0);
  vec3 toLamp = vec3(-0.44, 0.92, 0.66) - p;
  float d = dot(toLamp, toLamp);
  vec3 lamp = vec3(1.0, 0.86, 0.55) * 0.32 * uLamp * (0.25 + 0.75 * max(dot(n, normalize(toLamp)), 0.0)) / (0.25 + 3.2 * d);
  lamp += mix(vec3(1.0, 0.62, 0.24), vec3(0.62, 1.0, 0.3), approved(p.y)) * 0.85 * lamps(p);
  vec3 page = vec3(0.3, 1.0, 0.16) * uPage / (0.3 + 2.0 * dot(p - vec3(0.0, 0.7, 0.62), p - vec3(0.0, 0.7, 0.62)));
  float yes = approved(p.y);
  vec3 green = vec3(0.06, 0.2, 0.05) * yes;
  // The shock runs across the floor from the desk, then up the shelves with the stamps.
  float since = uBeat - ${STAMPED.page.toFixed(2)};
  float across = abs(length(p.xz - vec2(0.0, 0.6)) - since * 7.0);
  green += vec3(0.12, 0.85, 0.08) * step(0.0, since) * exp(-across * 1.6 - since * 1.1) * exp(-p.y * 0.5) * 1.2;
  float front = (uBeat - ${STAMPED.all.toFixed(2)}) * ${(ROOM.floor / CLIMB).toFixed(2)};
  green += vec3(0.3, 1.7, 0.16) * step(0.0, front) * exp(-abs(p.y - front) * 0.62);
  vec3 daylit = base * (fill + sun + lamp);
  // Rolled off below white, so that print and pattern survive the sun.
  float top = max(max(daylit.r, daylit.g), max(daylit.b, 1e-4));
  daylit *= top > 0.5 ? (0.5 + 0.4 * (1.0 - exp((0.5 - top) / 0.55))) / top : 1.0;
  vec3 body = daylit + base * (page + green);
  vec3 r = reflect(-v, n);
  float f = pow(1.0 - max(dot(n, v), 0.0), 5.0);
  vec3 seen = mix(vec3(0.1, 0.13, 0.22), mix(vec3(0.62, 0.76, 1.0), vec3(1.0, 0.94, 0.8), 0.4) * (0.3 + 1.2 * smoothstep(0.55, 0.95, r.y)), smoothstep(-0.2, 0.7, r.y)) * mix(0.35, 1.0, uDay);
  seen += vec3(0.2, 0.9, 0.12) * yes * 0.4 * smoothstep(0.7, 0.0, abs(r.y));
  return mix(body + seen * (0.03 + 0.6 * f), seen * mix(base, vec3(1.0), f) * 1.5 + base * (lamp + sun) * 0.25, metal);
}`;

const HOLE = /* glsl */ `#ifdef HOLED
  if (gone(vP)) discard;
#endif
`;

export async function library(air: Atmosphere) {
  const random = seeded(37);
  const uniforms = { uBeat: { value: 0 }, uDay: { value: 1 }, uLamp: { value: 1 }, uPage: { value: 0 }, uOpen: { value: 0 }, uSunk: { value: 0 }, uStamp: { value: new THREE.Vector3() }, uKick: { value: 0 } };
  const sinking = (from: THREE.ShaderMaterial) => {
    const out = from.clone();
    out.uniforms = from.uniforms;
    out.vertexShader = from.vertexShader.replace('void main() {', 'uniform float uSunk; void main() {').replace('vec4(position, 1.0)', 'vec4(position - vec3(0.0, uSunk, 0.0), 1.0)');
    return out;
  };
  const group = new THREE.Group();
  const whole = new THREE.Group();
  const doored = new THREE.Group();
  group.add(whole, doored);
  /** Part of the wall, which both doorways go through. */
  const wall = (geometry: THREE.BufferGeometry, paint: THREE.ShaderMaterial) => {
    whole.add(solid(geometry, paint));
    doored.add(solid(geometry, holed(paint)));
  };
  const { radius: R, floor: H, floors, bays } = ROOM;
  const bay = (Math.PI * 2) / bays;

  // Every book is placed once. What it does when it is stamped is worked out from where it stands.
  const books: number[] = [];
  const kinds: number[] = [];
  const half = (bay * R) / 2 - 0.24;
  const shelf = (H - 0.62) / ROWS;
  for (let floor = 0; floor < floors; floor++)
    for (let b = 0; b < bays; b++)
      for (let row = 0; row < ROWS; row++) {
        let x = -half;
        const run = random();
        while (x < half - 0.07) {
          const wide = Math.min(half - x, 0.075 + 0.075 * random());
          const tall = shelf * (0.68 + 0.2 * random());
          const u = x + wide / 2;
          books.push((b + 0.5) * bay + u / R, floor * H + 0.3 + row * shelf, wide * 0.94, tall);
          kinds.push(u, 0.3 + (row + 0.5) * shelf - H / 2 + 0.05, floor, Math.floor(run * 5) + random());
          x += wide;
        }
      }
  const cover = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0.5);
  wall(
    instanced(cover, books.length / 4, { aBook: [new Float32Array(books), 4], aKind: [new Float32Array(kinds), 4] }),
    material(
      air,
      uniforms,
      /* glsl */ `attribute vec4 aBook, aKind; uniform float uBeat;
varying vec3 vN, vP, vAt; varying vec2 vBay; varying vec3 vKind;
void main() {
  // Both ways round from the bay behind the desk, and up.
  float way = abs(fract(aBook.x / 6.28318531) - 0.5) * 2.0;
  float since = uBeat - (${STAMPED.all.toFixed(2)} + ${CLIMB.toFixed(2)} * aKind.z + 0.3 * (1.0 - way) + 0.02 * aKind.y + 0.05 * fract(aKind.w * 7.3));
  float punch = since < 0.0 ? 0.0 : exp(-2.4 * since) * sin(min(since * 9.0, 3.14159));
  float yes = smoothstep(0.0, 0.05, since);
  vec3 out_ = vec3(sin(aBook.x), 0.0, cos(aBook.x)), along = vec3(cos(aBook.x), 0.0, -sin(aBook.x));
  // Until then a few of them pull themselves out and slide back in, as if somebody were looking for something.
  float restless = step(0.93, fract(aKind.w * 13.7 + aBook.y * 3.1));
  float asks = pow(max(sin(uBeat * 0.785398 + aKind.w * 91.0), 0.0), 3.0) * (1.0 - smoothstep(-0.6, 0.0, since));
  float deep = 0.02 + 0.05 * fract(aKind.w * 3.7) - 0.75 * punch - 0.34 * restless * asks;
  vP = out_ * (${R.toFixed(1)} + deep + position.z * 0.28) + along * position.x * aBook.z + vec3(0.0, aBook.y + position.y * aBook.w, 0.0);
  vN = out_ * normal.z + along * normal.x + vec3(0.0, normal.y, 0.0);
  vAt = vec3(position.x + 0.5, position.y, position.z);
  vBay = vec2(-(aKind.x + position.x * aBook.z), aKind.y + (position.y - 0.5) * aBook.w);
  vKind = vec3(aKind.w, yes, exp(-3.0 * max(since, 0.0)) * yes);
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
      /* glsl */ `varying vec3 vN, vP, vAt; varying vec2 vBay; varying vec3 vKind;
${INDOORS}${TICK}
vec3 cloth(float k) {
  float s = floor(k);
  vec3 a = s < 1.0 ? vec3(0.03, 0.13, 0.5) : s < 2.0 ? vec3(0.55, 0.5, 0.38) : s < 3.0 ? vec3(0.05, 0.3, 0.36) : s < 4.0 ? vec3(0.1, 0.09, 0.34) : vec3(0.02, 0.2, 0.12);
  return a * (0.45 + 0.6 * fract(k * 5.31));
}
void main() {
${HOLE}  vec3 v = normalize(cameraPosition - vP);
  vec3 n = normalize(vN);
  vec3 base = cloth(vKind.x);
  float spine = step(0.5, -dot(n, normalize(vec3(vP.x, 0.0, vP.z))));
  // A title and a few lines of code, too small to read from here.
  float line = fract(vAt.y * 11.0);
  float word = step(fract(sin(floor(vAt.y * 11.0) * 41.3 + vKind.x * 97.0) * 4371.5) * 0.7, 0.42);
  float print = spine * word * step(0.34, line) * step(line, 0.66) * step(0.24, vAt.x) * step(vAt.x, 0.76) * step(0.12, vAt.y) * step(vAt.y, 0.86);
  // Print finer than a pixel fades to the grey it would average out to.
  float grain = fwidth(vAt.y);
  float near = smoothstep(0.6, 0.2, grain * 11.0);
  vec2 bands = clamp((0.022 - abs(vAt.yy - vec2(0.1, 0.9))) / max(grain, 1e-4) + 0.5, 0.0, 1.0) * min(1.0, 0.044 / max(grain, 1e-4));
  // Gilt: the title, and a pair of bands round every spine.
  float gilt = max(print * near, spine * (bands.x + bands.y));
  base = mix(base, vec3(0.86, 0.66, 0.2) * (0.8 + 0.5 * max(dot(n, normalize(v + SUN)), 0.0)), gilt * 0.85);
  base = mix(vec3(0.75, 0.73, 0.66), base, max(spine, step(abs(n.y), 0.5)));
  float inside = smoothstep(0.03, -0.03, tick(vBay / 2.75) * 2.75);
  vec3 stamped = mix(vec3(0.03, 0.27, 0.03) * (0.75 + 0.5 * fract(vKind.x * 5.31)), vec3(0.86, 1.0, 0.8), inside);
  base = mix(base, stamped, vKind.y);
  float shade = 0.45 + 0.55 * smoothstep(1.0, 0.3, vAt.z) ;
  vec3 c = indoors(base, n, vP, v, 0.0) * shade;
  c += vKind.y * spine * (inside * vec3(0.55, 1.0, 0.42) * 0.85 + vec3(0.03, 0.22, 0.02) * 0.2);
  c += vec3(0.35, 1.0, 0.22) * vKind.z * spine * (0.35 + 0.9 * inside) + jamb(vP);
  gl_FragColor = vec4(c, 1.0);
}`,
    ),
  );

  await breathe();
  const build = forge();
  const PAINT = '#0d3350';
  const TRIM = '#1a4a6e';
  const STONE = '#e6dcc6';
  const BRASS = '#d9bd6a';
  for (let floor = 0; floor < floors; floor++) {
    const y = floor * H;
    for (let row = 0; row <= ROWS; row++)
      build.add(
        lathe(
          [
            [R + 0.4, 0],
            [R - 0.05, 0],
            [R - 0.07, -0.015],
            [R - 0.07, -0.04],
            [R + 0.4, -0.05],
          ],
          128,
        ),
        at(0, y + 0.3 + row * shelf, 0),
        PAINT,
      );
    for (let b = 0; b < bays; b++) {
      const a = b * bay;
      build.add(bevelled(0.36, H - 0.1, 0.3, 0.03), at(Math.sin(a) * (R - 0.02), y + H / 2, Math.cos(a) * (R - 0.02), [0, a, 0]), TRIM);
      build.add(bevelled(0.46, 0.16, 0.4, 0.03), at(Math.sin(a) * (R - 0.04), y + H - 0.12, Math.cos(a) * (R - 0.04), [0, a, 0]), BRASS, 1);
    }
    await breathe();
    if (!floor) continue;
    build.add(
      lathe(
        [
          [R + 0.4, -0.02],
          [R - 1.02, -0.02],
          [R - 1.08, -0.05],
          [R - 1.08, -0.16],
          [R - 1.0, -0.22],
          [R - 0.9, -0.3],
          [R - 0.3, -0.34],
          [R + 0.4, -0.34],
        ],
        128,
      ),
      at(0, y, 0),
      STONE,
    );
    const rail = [
      [R - 1.05, 0.98],
      [R - 1.08, 1.02],
      [R - 1.05, 1.06],
      [R - 0.98, 1.06],
      [R - 0.95, 1.02],
      [R - 0.98, 0.98],
      [R - 1.05, 0.98],
    ] as const;
    build.add(lathe(rail, 128), at(0, y, 0), BRASS, 1);
    // A brass lip along the edge of every floor.
    build.add(
      lathe(
        [
          [R - 1.07, -0.04],
          [R - 1.11, -0.07],
          [R - 1.11, -0.14],
          [R - 1.07, -0.17],
        ],
        128,
      ),
      at(0, y, 0),
      BRASS,
      1,
    );
    for (let i = 0; i < 144; i++) {
      const a = (i / 144) * Math.PI * 2;
      build.add(new THREE.CylinderGeometry(0.014, 0.014, 1, 5, 1, true), at(Math.sin(a) * (R - 1.015), y + 0.49, Math.cos(a) * (R - 1.015)), BRASS, 1);
    }
  }
  // The back of the shelves, the drum the windows are in, and the dome.
  build.add(new THREE.CylinderGeometry(R + 0.36, R + 0.36, TOP, 96, 1, true), at(0, TOP / 2, 0), '#0a2b48');

  await breathe();
  const globes = new Float32Array(bays * floors * 3);
  const arm = new THREE.CylinderGeometry(0.018, 0.026, 0.46, 8).rotateX(Math.PI / 2);
  const collar = lathe(
    [
      [0.02, 0.1],
      [0.05, 0.085],
      [0.085, 0.05],
      [0.08, 0.035],
    ],
    16,
  );
  for (let i = 0; i < bays * floors; i++) {
    const a = (i % bays) * bay;
    const y = Math.floor(i / bays) * H + LAMP.up;
    globes.set([Math.sin(a) * LAMP.out, y, Math.cos(a) * LAMP.out], i * 3);
    build.add(arm, at(Math.sin(a) * (R - 0.38), y + 0.12, Math.cos(a) * (R - 0.38), [0, a, 0]), BRASS, 1);
    build.add(collar, at(Math.sin(a) * LAMP.out, y + 0.035, Math.cos(a) * LAMP.out), BRASS, 1);
  }
  wall(
    instanced(new THREE.SphereGeometry(0.14, 20, 14), bays * floors, { aAt: [globes, 3] }),
    material(
      air,
      uniforms,
      'attribute vec3 aAt; varying vec3 vN, vP; void main() { vN = normal; vP = position + aAt; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0); }',
      /* glsl */ `varying vec3 vN, vP;
${INDOORS}
void main() {
${HOLE}  float core = max(dot(normalize(cameraPosition - vP), normalize(vN)), 0.0);
  gl_FragColor = vec4(mix(vec3(1.0, 0.72, 0.34), vec3(0.6, 1.0, 0.34), approved(vP.y)) * (0.8 + 1.1 * core * core), 1.0);
}`,
    ),
  );

  const desk = forge();
  const WOOD = '#e9eff6';
  desk.add(bevelled(1.5, 0.05, 0.72, 0.02), at(0, TOPS.y - 0.025, TOPS.z), WOOD);
  desk.add(bevelled(1.36, 0.1, 0.6, 0.015), at(0, TOPS.y - 0.1, TOPS.z), '#1d5fd0');
  const leg = lathe(
    [
      [0.018, 0],
      [0.026, 0.02],
      [0.018, 0.06],
      [0.03, 0.3],
      [0.034, 0.44],
      [0.024, 0.46],
      [0.034, 0.48],
    ],
    14,
  );
  for (const x of [-0.64, 0.64]) for (const z of [-0.27, 0.27]) desk.add(leg, at(x, 0, TOPS.z + z), WOOD);
  desk.add(bevelled(0.46, 0.05, 0.42, 0.024), at(0, 0.335, -0.02), '#1d5fd0');
  desk.add(bevelled(0.44, 0.4, 0.04, 0.02), at(0, 0.62, -0.25, [-0.12, 0, 0]), '#1d5fd0');
  for (const x of [-0.18, 0.18]) for (const z of [-0.18, 0.15]) desk.add(new THREE.CylinderGeometry(0.014, 0.018, 0.32, 8), at(x, 0.16, z), '#c9d6e6', 1);
  // What is left to read.
  for (const [i, tint] of ['#143d96', '#cdd8e6', '#1a7f86', '#7ea6d8'].entries())
    desk.add(bevelled(0.3, 0.055, 0.22, 0.012), at(0.57 + 0.012 * Math.sin(i * 3), TOPS.y + 0.0285 + i * 0.057, TOPS.z - 0.02, [0, 0.12 * Math.sin(i * 5), 0]), tint);
  // A reading lamp in lime glass on a silver stem.
  desk.add(
    lathe(
      [
        [0.0, 0.0],
        [0.085, 0.0],
        [0.085, 0.012],
        [0.03, 0.03],
        [0.011, 0.05],
        [0.011, 0.33],
        [0.0, 0.34],
      ],
      24,
    ),
    at(-0.52, TOPS.y, TOPS.z - 0.12),
    '#d5dfec',
    1,
  );
  // The paperweight's cradle.
  desk.add(
    lathe(
      [
        [0.06, 0],
        [0.062, 0.018],
        [0.05, 0.028],
        [0.044, 0.012],
      ],
      28,
    ),
    at(0.24, TOPS.y, TOPS.z + 0.02),
    '#d5dfec',
    1,
  );
  const paint = material(
    air,
    uniforms,
    /* glsl */ `attribute vec4 aPaint; varying vec3 vN, vP; varying vec4 vPaint;
void main() { vN = normal; vP = position; vPaint = aPaint; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
    /* glsl */ `varying vec3 vN, vP; varying vec4 vPaint;
${INDOORS}
void main() {
  vec3 v = normalize(cameraPosition - vP);
  vec3 n = normalize(vN);
  n = dot(n, v) < 0.0 ? -n : n;
${HOLE}  gl_FragColor = vec4(indoors(vPaint.rgb, n, vP, v, vPaint.a) + jamb(vP), 1.0);
}`,
    { side: THREE.DoubleSide },
  );
  // The desk goes down through the floor, out of the way of what is coming.
  const furniture = solid(desk.done(), sinking(paint));
  wall(build.done(), paint);
  group.add(furniture);

  const vault = lathe(
    [
      [R + 0.36, TOP - 0.1],
      [R + 0.1, TOP],
      [R, TOP + 0.05],
      [R, TOP + 3.9],
      [R - 0.3, TOP + 4.6],
      [R - 1.2, TOP + 5.6],
      [R - 2.8, TOP + 6.5],
      [R - 4.6, TOP + 7.0],
      [ROOM.eye + 0.15, TOP + 7.2],
      [ROOM.eye, TOP + 7.25],
      [ROOM.eye, TOP + 7.7],
    ],
    128,
  );
  group.add(
    solid(
      vault,
      material(
        air,
        uniforms,
        'varying vec3 vN, vP; void main() { vN = normal; vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
        /* glsl */ `varying vec3 vN, vP;
${INDOORS}
void main() {
  vec3 v = normalize(cameraPosition - vP);
  vec3 n = normalize(vN);
  n = dot(n, v) < 0.0 ? -n : n;
  float h = vP.y - ${(TOP + 0.4).toFixed(2)};
  float turn = atan(vP.x, vP.z) / 6.28318531 * ${bays}.0;
  float u = abs(fract(turn) - 0.5);
  float arch = 2.5 + 0.9 * sqrt(max(1.0 - u * u / 0.09, 0.0));
  float pane = smoothstep(0.31, 0.3, u) * step(0.0, h) * smoothstep(arch + 0.02, arch - 0.02, h);
  float bars = max(smoothstep(0.012, 0.006, abs(u - 0.0)), smoothstep(0.05, 0.03, abs(fract(h / 0.85) - 0.5) * 0.85));
  float rib = smoothstep(0.46, 0.475, u) + (h > 4.0 ? smoothstep(0.06, 0.03, abs(fract(length(vP.xz) / 1.4) - 0.5)) : 0.0);
  vec3 c = indoors(mix(vec3(0.56, 0.66, 0.8), vec3(0.9, 0.93, 0.98), clamp(rib, 0.0, 1.0)), n, vP, v, 0.0);
  vec3 sky = mix(heaven(normalize(vP * vec3(1.0, 0.0, 1.0) + vec3(0.0, 4.0, 0.0))) * 0.7, vec3(1.5, 1.42, 1.25), uDay * (0.45 + 0.55 * max(dot(normalize(vP.xz), normalize(SUN.xz)), 0.0)));
  gl_FragColor = vec4(mix(c, sky, pane * (1.0 - bars)), 1.0);
}`,
        { side: THREE.DoubleSide },
      ),
    ),
    solid(
      new THREE.CircleGeometry(R + 0.4, 96).rotateX(-Math.PI / 2),
      material(
        air,
        uniforms,
        'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
        /* glsl */ `varying vec3 vP;
${INDOORS}
void main() {
  vec3 v = normalize(cameraPosition - vP);
  float r = length(vP.xz);
  float a = atan(vP.x, vP.z) / 6.28318531;
  float w = fwidth(r) + 0.004;
  float ring = max(max(smoothstep(0.05 + w, 0.05, abs(r - 2.2)), smoothstep(0.03 + w, 0.03, abs(r - 2.42))), smoothstep(0.06 + w, 0.06, abs(r - 7.2)));
  float star = r > 2.42 && r < 7.2 ? step(fract(a * 16.0 + 0.5), 0.5) : 0.0;
  float ray = abs(fract(a * 16.0) - 0.5) * 2.0;
  float spear = r > 2.42 && r < 7.2 ? smoothstep(0.02, -0.02, ray - (1.0 - (r - 2.42) / 4.78)) : 0.0;
  vec3 base = mix(vec3(0.74, 0.68, 0.56), vec3(0.6, 0.55, 0.46), star * 0.4);
  base = mix(base, vec3(0.03, 0.12, 0.34), max(ring, spear * 0.9));
  // The desk and whoever sits at it keep the sun off the floor.
  float blob = 1.0 - 0.55 * smoothstep(7.4, 6.9, uBeat) * smoothstep(0.35, -0.25, length(max(abs(vP.xz - vec2(0.0, 0.5)) - vec2(0.62, 0.42), 0.0)));
  vec3 c = indoors(base, vec3(0.0, 1.0, 0.0), vP, v, 0.0) * blob;
  vec3 down = reflect(-v, vec3(0.0, 1.0, 0.0));
  float f = 0.05 + 0.95 * pow(1.0 - max(v.y, 0.0), 5.0);
  c += f * mix(vec3(0.05, 0.09, 0.18), vec3(0.04, 0.4, 0.05), approved(3.0)) * smoothstep(0.9, 0.2, down.y);
  gl_FragColor = vec4(c, 1.0);
}`,
      ),
    ),
  );

  // The page being read, with lines of code, and the stamp that lands on it.
  const leaf = new THREE.PlaneGeometry(1, 1, 24, 1).rotateX(-Math.PI / 2);
  const bend = leaf.attributes.position;
  for (let i = 0; i < bend.count; i++) {
    const x = Math.abs(bend.getX(i)) * 2;
    bend.setXYZ(i, bend.getX(i) * 0.52, 0.012 + 0.034 * Math.sqrt(Math.max(0, x)) * (1 - 0.72 * x), bend.getZ(i) * 0.34);
  }
  leaf.computeVertexNormals();
  leaf.translate(0, TOPS.y, TOPS.z - 0.06);
  const lit = {
    page: solid(
      leaf,
      material(
        air,
        uniforms,
        'varying vec3 vN, vP; varying vec2 vAt; void main() { vN = normal; vP = position; vAt = uv; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
        /* glsl */ `varying vec3 vN, vP; varying vec2 vAt;
${INDOORS}${TICK}
float roll(float x) { return fract(sin(x * 91.7) * 4371.3); }
void main() {
  vec3 v = normalize(cameraPosition - vP);
  // Turned to face the reader.
  vec2 q = vec2(1.0 - vAt.x, 1.0 - vAt.y);
  float side = step(0.5, q.x);
  float x = fract(q.x * 2.0);
  float row = floor(q.y * 22.0);
  float seed = row + side * 40.0;
  float indent = 0.1 + 0.08 * floor(roll(seed) * 4.0);
  float ends = indent + 0.12 + (0.78 - indent) * roll(seed + 7.0);
  float word = step(0.12, fract(x * 9.0 + roll(seed + 3.0)));
  float line = fract(q.y * 22.0);
  float ink = step(indent, x) * step(x, ends) * word * step(0.3, line) * step(line, 0.62) * step(1.0, row) * step(row, 20.0);
  vec3 tint = roll(seed + 11.0) > 0.6 ? vec3(0.05, 0.25, 0.8) : vec3(0.1, 0.13, 0.22);
  vec3 base = mix(vec3(0.93, 0.94, 0.92), tint, ink * 0.85);
  base *= 1.0 - 0.5 * exp(-abs(q.x - 0.5) * 60.0);
  float d = tick((vP.xz - vec2(-0.13, ${(TOPS.z - 0.06).toFixed(2)})) * vec2(-1.0, 1.0) / 0.2) * 0.2;
  float box = abs(max(abs(vP.x + 0.13), abs(vP.z - ${(TOPS.z - 0.06).toFixed(2)})) - 0.105) - 0.006;
  float mark = smoothstep(0.002, -0.002, min(d, box)) * step(${STAMPED.page.toFixed(2)}, uBeat);
  vec3 c = indoors(mix(base, vec3(0.04, 0.5, 0.05), mark), normalize(vN), vP, v, 0.0);
  c += mark * vec3(0.12, 1.0, 0.08) * (0.15 + 0.9 * exp(-1.6 * (uBeat - ${STAMPED.page.toFixed(2)})));
  gl_FragColor = vec4(c, 1.0);
}`,
        { side: THREE.DoubleSide },
      ),
    ),
    shade: solid(
      lathe(
        [
          [0.02, 0.09],
          [0.05, 0.088],
          [0.1, 0.06],
          [0.135, 0.0],
          [0.13, -0.002],
        ],
        32,
      ).translate(-0.52, TOPS.y + 0.32, TOPS.z - 0.12),
      material(
        air,
        uniforms,
        'varying vec3 vN, vP; void main() { vN = normal; vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
        /* glsl */ `varying vec3 vN, vP; uniform float uLamp;
void main() {
  vec3 v = normalize(cameraPosition - vP);
  vec3 n = normalize(vN); float outer = step(0.0, dot(n, v)); n = outer > 0.5 ? n : -n;
  vec3 c = mix(vec3(1.6, 1.4, 0.9), vec3(0.32, 0.72, 0.08) * (0.5 + 0.6 * max(dot(n, v), 0.0)), outer) * uLamp;
  gl_FragColor = vec4(c + studio(reflect(-v, n)) * 0.12, 1.0);
}`,
        { side: THREE.DoubleSide },
      ),
    ),
  };
  for (const mesh of [lit.page, lit.shade]) mesh.material = sinking(mesh.material as THREE.ShaderMaterial);
  group.add(lit.page, lit.shade);

  const seal = forge();
  seal.add(bevelled(0.21, 0.04, 0.21, 0.012), at(0, 0.02, 0), '#d5dfec', 1);
  seal.add(
    lathe(
      [
        [0.07, 0.04],
        [0.04, 0.06],
        [0.024, 0.09],
        [0.024, 0.15],
        [0.044, 0.18],
        [0.05, 0.21],
        [0.036, 0.24],
        [0, 0.25],
      ],
      24,
    ),
    at(0, 0, 0),
    '#3c9f38',
  );
  const stamp = solid(
    seal.done(),
    material(
      air,
      uniforms,
      /* glsl */ `attribute vec4 aPaint; uniform vec3 uStamp; varying vec3 vN, vP; varying vec4 vPaint;
void main() { vN = normal; vP = position + uStamp; vPaint = aPaint; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0); }`,
      /* glsl */ `varying vec3 vN, vP; varying vec4 vPaint;
${INDOORS}
void main() { vec3 v = normalize(cameraPosition - vP); gl_FragColor = vec4(indoors(vPaint.rgb, normalize(vN), vP, v, vPaint.a), 1.0); }`,
    ),
  );
  group.add(stamp);

  // Dust in the sun: a soft tube of light from every window it reaches, down to the floor. Only the far side of each is
  // drawn, so it still shows from inside, and it is brightest where the look through it is longest.
  const shafts: number[] = [];
  const outward: number[] = [];
  const which: number[] = [];
  const index: number[] = [];
  const AROUND = 28;
  const wide = 0.3 * bay * R;
  for (let b = 0; b < bays; b++) {
    const a = (b + 0.5) * bay;
    const [sin, cos] = [Math.sin(a), Math.cos(a)];
    if (sin * SUN.x + cos * SUN.z < 0.25 * Math.hypot(SUN.x, SUN.z)) continue;
    const base = shafts.length / 3;
    for (let i = 0; i <= AROUND; i++) {
      const t = (i / AROUND) * Math.PI * 2;
      const [u, h] = [Math.cos(t) * wide, TOP + 2 + Math.sin(t) * 1.55];
      const n = new THREE.Vector3((Math.cos(t) / wide) * cos, Math.sin(t) / 1.55, (-Math.cos(t) / wide) * sin);
      n.addScaledVector(SUN, -n.dot(SUN) / SUN.lengthSq()).normalize();
      for (const y of [h, 0]) {
        const down = (h - y) / SUN.y;
        shafts.push(R * sin + u * cos - SUN.x * down, y, R * cos - u * sin - SUN.z * down);
        which.push(b);
        outward.push(n.x, n.y, n.z);
      }
      if (i < AROUND) index.push(base + i * 2, base + i * 2 + 1, base + i * 2 + 2, base + i * 2 + 2, base + i * 2 + 1, base + i * 2 + 3);
    }
  }
  const beams = new THREE.BufferGeometry();
  beams.setAttribute('position', new THREE.Float32BufferAttribute(shafts, 3));
  beams.setAttribute('normal', new THREE.Float32BufferAttribute(outward, 3));
  beams.setAttribute('aBay', new THREE.Float32BufferAttribute(which, 1));
  beams.setIndex(index);
  const dust = solid(
    beams,
    material(
      air,
      uniforms,
      'attribute float aBay; varying vec3 vP, vN; varying float vBay; void main() { vP = position; vN = normal; vBay = aBay; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      /* glsl */ `varying vec3 vP, vN; varying float vBay; uniform float uBeat, uDay;
void main() {
  vec3 v = normalize(vP - cameraPosition);
  float facing = dot(normalize(vN), v);
  if (facing < 0.0) discard;
  // The dust hangs in slow curtains.
  float curtain = 0.72 + 0.28 * sin(vP.x * 1.7 + vBay + uBeat * 0.2) * sin(vP.z * 1.3 - uBeat * 0.16);
  float low = mix(0.5, 1.0, smoothstep(0.0, 9.0, vP.y));
  gl_FragColor = vec4(vec3(1.0, 0.8, 0.46) * facing * facing * curtain * low * (vBay == ${LIT}.0 ? 0.62 : 0.3) * uDay, 1.0);
}`,
      { side: THREE.DoubleSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false },
    ),
  );
  dust.renderOrder = 20;
  group.add(dust);

  const specks = 1500;
  const motes = instanced(new THREE.PlaneGeometry(1, 1), specks, {
    aAt: [new Float32Array(Array.from({ length: specks }, () => [(random() - 0.5) * 13, random() * 15, (random() - 0.5) * 13, random()]).flat()), 4],
  });
  const floating = solid(
    motes,
    material(
      air,
      uniforms,
      /* glsl */ `attribute vec4 aAt; varying vec3 vP; varying vec2 vAt; varying float vSize; uniform float uBeat;
void main() {
  vP = aAt.xyz + 0.35 * vec3(sin(uBeat * 0.23 + aAt.w * 40.0), sin(uBeat * 0.19 + aAt.w * 70.0), cos(uBeat * 0.21 + aAt.w * 90.0));
  vAt = position.xy * 2.0;
  vec4 p = viewMatrix * vec4(vP, 1.0);
  p.xy += position.xy * (0.012 + 0.022 * aAt.w * aAt.w);
  vSize = smoothstep(0.6, 1.6, -p.z);
  gl_Position = projectionMatrix * p;
}`,
      /* glsl */ `varying vec3 vP; varying vec2 vAt; varying float vSize;
${INDOORS}
void main() { gl_FragColor = vec4(vec3(1.0, 0.94, 0.8) * smoothstep(1.0, 0.2, length(vAt)) * (0.04 + 1.1 * sunlit(vP)) * uDay * vSize, 1.0); }`,
      { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false },
    ),
  );
  floating.renderOrder = 21;
  group.add(floating);

  return {
    group,
    /** Where the stamp stands, for the hand that holds it. */
    update(beat: number, kick: number, held: THREE.Vector3) {
      uniforms.uBeat.value = beat;
      uniforms.uKick.value = kick;
      uniforms.uDay.value = 1 - 0.88 * THREE.MathUtils.smoothstep(beat, STAMPED.all, 7.6);
      uniforms.uPage.value = beat < STAMPED.page ? 0 : 0.1 + 0.75 * Math.exp(-2.4 * (beat - STAMPED.page));
      uniforms.uOpen.value = opened(beat);
      // The way in is only looked through from outside, on the way in.
      doored.visible = beat < 1 || uniforms.uOpen.value > 0;
      whole.visible = !doored.visible;
      const sunk = 1.6 * THREE.MathUtils.smoothstep(beat, 6.9, 7.5);
      uniforms.uSunk.value = sunk;
      uniforms.uStamp.value.copy(held).y -= sunk;
      group.visible = beat < LAUNCH + 1.3;
    },
  };
}
