import * as THREE from 'three';
import { instanced, linear, material, solid, type Atmosphere } from './gloss';

export type Joint = 'elbow' | 'ball';
/** A pipe that lays one straight per beat and turns a corner on the beat. `points` are its corners, at right angles to each other. */
export type Run = { points: readonly THREE.Vector3[]; radius: number; color: string /** Beat on which the first straight starts. */; from: number; joint?: Joint };
export type Pipework = { group: THREE.Group /** `beat` may be fractional or Infinity for finished pipes. */; update(beat: number, kick: number): void };

/** Centre-line radius of an elbow, in pipe radii. */
const BEND = 1.75;
const AROUND = 18;

const LAY = /* glsl */ `
uniform float uBeat, uKick;
float laid(float born, float len) { float x = clamp(uBeat - born, 0.0, 1.0); return len * (1.0 - pow(1.0 - x, 2.4)); }
vec3 across(vec3 d) { return abs(d.y) > 0.5 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0); }`;
const PIPE_FRAGMENT = /* glsl */ `
varying vec3 vN, vP, vColor; varying vec2 vWarm;
void main() {
  if (vWarm.y < 0.5) discard;
  vec3 toEye = cameraPosition - vP;
  vec3 c = candy(vColor, normalize(vN), normalize(toEye), 0.0);
  c += vColor * vWarm.x;
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`;

function tube(rings: number): THREE.BufferGeometry {
  const at: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= rings; i++)
    for (let k = 0; k < AROUND; k++) {
      const a = (k / AROUND) * Math.PI * 2;
      at.push(i / rings, Math.cos(a), Math.sin(a));
      if (i === rings) continue;
      const next = (k + 1) % AROUND;
      index.push(i * AROUND + k, i * AROUND + next, (i + 1) * AROUND + k, i * AROUND + next, (i + 1) * AROUND + next, (i + 1) * AROUND + k);
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.setIndex(index);
  return geometry;
}

/** Turned about +x: `profile` is [along, radius], and sharp corners stay sharp. */
export function turned(profile: readonly (readonly [number, number])[], around = 18): THREE.BufferGeometry {
  const at: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < profile.length - 1; i++) {
    const [x0, r0] = profile[i];
    const [x1, r1] = profile[i + 1];
    const l = Math.hypot(x1 - x0, r1 - r0) || 1;
    const nx = -(r1 - r0) / l;
    const nr = (x1 - x0) / l;
    for (let k = 0; k <= around; k++) {
      const a = (k / around) * Math.PI * 2;
      const start = at.length / 3;
      at.push(x0, r0 * Math.cos(a), r0 * Math.sin(a), x1, r1 * Math.cos(a), r1 * Math.sin(a));
      normal.push(nx, nr * Math.cos(a), nr * Math.sin(a), nx, nr * Math.cos(a), nr * Math.sin(a));
      if (k < around) index.push(start, start + 2, start + 1, start + 2, start + 3, start + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return geometry;
}

const COLLAR: [number, number][] = [
  [-0.3, 1],
  [-0.3, 1.24],
  [-0.24, 1.32],
  [0.24, 1.32],
  [0.3, 1.24],
  [0.3, 1],
];
const NOSE: [number, number][] = [
  [-0.5, 1],
  [-0.5, 1.2],
  [-0.42, 1.28],
  [0.3, 1.28],
  [0.4, 1.18],
  [0.4, 0.86],
  [0.1, 0.8],
  [0.1, 0],
];

function wheel(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [new THREE.TorusGeometry(1.15, 0.16, 8, 28)];
  for (let i = 0; i < 5; i++) parts.push(new THREE.CapsuleGeometry(0.1, 0.9, 3, 6).translate(0, 0.56, 0).rotateZ((i / 5) * Math.PI * 2));
  parts.push(new THREE.CylinderGeometry(0.26, 0.32, 0.36, 12).rotateX(Math.PI / 2));
  parts.push(new THREE.CylinderGeometry(0.13, 0.13, 1.3, 10).rotateX(Math.PI / 2).translate(0, 0, -0.65));
  const at: number[] = [];
  const normal: number[] = [];
  for (const part of parts) {
    const flat = part.index ? part.toNonIndexed() : part;
    // Turned so that the stem runs along +x, as every fitting here does.
    flat.rotateY(Math.PI / 2);
    at.push(...flat.attributes.position.array);
    normal.push(...flat.attributes.normal.array);
    part.dispose();
    if (flat !== part) flat.dispose();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  return geometry;
}

/** Glossy candy pipes with chrome collars, ball joints and valve wheels, growing on the beat. The caller adds `group` and disposes it with `release`. */
export function pipework(runs: readonly Run[], air: Atmosphere): Pipework {
  const clock = { uBeat: { value: 0 }, uKick: { value: 0 } };
  const straight: number[][] = [[], [], [], []];
  const elbow: number[][] = [[], [], [], [], []];
  const ball: number[][] = [[], [], []];
  const collar: number[][] = [[], [], [], []];
  const valve: number[][] = [[], [], [], []];
  const dir = new THREE.Vector3();
  const turn = new THREE.Vector3();
  const seat = new THREE.Vector3();
  runs.forEach(({ points, radius, color, from, joint = 'elbow' }, r) => {
    const rgb = linear(color);
    const bend = BEND * radius;
    ball[0].push(...points[0].toArray());
    ball[1].push(from + 0.1, radius * 1.3, radius, 0);
    ball[2].push(...rgb);
    for (let i = 0; i < points.length - 1; i++) {
      const length = dir.subVectors(points[i + 1], points[i]).length();
      dir.divideScalar(length);
      const last = i === points.length - 2;
      const born = from + i;
      const near = i ? bend : 0;
      const far = last ? 0 : bend;
      const put = (list: number[][], ...rows: number[][]) => rows.forEach((row, k) => list[k].push(...row));
      put(straight, points[i].toArray(), [...dir.toArray(), length], [born, radius, near, far], rgb);
      if (last) continue;
      turn.subVectors(points[i + 2], points[i + 1]);
      const onward = turn.length();
      turn.divideScalar(onward);
      if (joint === 'ball') put(ball, points[i + 1].toArray(), [born + 1, radius * 1.62, radius, 0], rgb);
      else put(elbow, points[i + 1].toArray(), [...dir.toArray(), length], [...turn.toArray(), onward], [born, radius, bend, 0], rgb);
      const reach = joint === 'ball' ? radius * 1.75 : bend + radius * 0.2;
      put(
        collar,
        seat
          .copy(points[i + 1])
          .addScaledVector(dir, -reach)
          .toArray(),
        [...dir.toArray(), born + 0.86],
        [radius, 0, 0, 0],
        [0.86, 0.9, 0.96],
      );
      put(
        collar,
        seat
          .copy(points[i + 1])
          .addScaledVector(turn, reach)
          .toArray(),
        [...turn.toArray(), born + 1.12],
        [radius, 0, 0, 0],
        [0.86, 0.9, 0.96],
      );
      if ((i * 7 + r * 5) % 9 === 0 && length > bend * 4) {
        const up = Math.abs(dir.y) > 0.5 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
        put(
          valve,
          seat
            .copy(points[i])
            .addScaledVector(dir, length * 0.5)
            .addScaledVector(up, radius * 1.9)
            .toArray(),
          [...up.toArray(), born + 0.6],
          [radius, 1, r, 0],
          linear(r % 2 ? '#fff04a' : '#fbfdff'),
        );
      }
    }
  });
  const group = new THREE.Group();
  const queues: { geometry: THREE.InstancedBufferGeometry; births: number[] }[] = [];
  /** Instances in the order they are laid, so that nothing is drawn before its time. */
  const lay = (geometry: THREE.BufferGeometry, lists: readonly (readonly [name: string, rows: number[], size: number])[], birth: (i: number) => number) => {
    const count = lists[0][1].length / lists[0][2];
    const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => birth(a) - birth(b));
    const attributes = Object.fromEntries(lists.map(([name, rows, size]) => [name, [new Float32Array(order.flatMap((i) => rows.slice(i * size, (i + 1) * size))), size] as const]));
    const out = instanced(geometry, count, attributes);
    queues.push({ geometry: out, births: order.map(birth) });
    return out;
  };

  group.add(
    solid(
      lay(
        tube(1),
        [
          ['aAt', straight[0], 3],
          ['aDir', straight[1], 4],
          ['aLay', straight[2], 4],
          ['aColor', straight[3], 3],
        ],
        (i) => straight[2][i * 4],
      ),
      material(
        air,
        clock,
        /* glsl */ `attribute vec3 aAt, aColor; attribute vec4 aDir, aLay;
varying vec3 vN, vP, vColor; varying vec2 vWarm;
${LAY}
void main() {
  float grown = laid(aLay.x, aDir.w);
  float run = clamp(grown, aLay.z, aDir.w - aLay.w) - aLay.z;
  vec3 b = across(aDir.xyz), c = cross(aDir.xyz, b);
  vN = b * position.y + c * position.z;
  float along = aLay.z + position.x * run;
  vP = aAt + aDir.xyz * along + vN * aLay.y;
  vColor = aColor;
  float fresh = exp(-1.7 * max(0.0, uBeat - aLay.x - along / aDir.w * 0.5));
  vWarm = vec2(fresh * 0.45, step(0.001, run));
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
        PIPE_FRAGMENT,
      ),
    ),
  );
  if (elbow[0].length)
    group.add(
      solid(
        lay(
          tube(5),
          [
            ['aAt', elbow[0], 3],
            ['aDir', elbow[1], 4],
            ['aTurn', elbow[2], 4],
            ['aLay', elbow[3], 4],
            ['aColor', elbow[4], 3],
          ],
          (i) => elbow[3][i * 4],
        ),
        material(
          air,
          clock,
          /* glsl */ `attribute vec3 aAt, aColor; attribute vec4 aDir, aTurn, aLay;
varying vec3 vN, vP, vColor; varying vec2 vWarm;
${LAY}
void main() {
  float R = aLay.z;
  float shown = 0.5 * clamp((laid(aLay.x, aDir.w) - aDir.w + R) / R, 0.0, 1.0) + 0.5 * clamp(laid(aLay.x + 1.0, aTurn.w) / R, 0.0, 1.0);
  float a = min(position.x, shown) * 1.5707963;
  vec3 out1 = aDir.xyz * sin(a) - aTurn.xyz * cos(a);
  vN = out1 * position.y - cross(aDir.xyz, aTurn.xyz) * position.z;
  float swell = 1.0 + 0.1 * exp(-5.0 * max(0.0, uBeat - aLay.x - 1.0)) * step(1.0, uBeat - aLay.x);
  vP = aAt - aDir.xyz * R + aTurn.xyz * R + out1 * R + vN * aLay.y * swell;
  vColor = aColor;
  vWarm = vec2(exp(-1.7 * max(0.0, uBeat - aLay.x - 1.0)) * 0.45, step(0.001, shown));
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
          PIPE_FRAGMENT,
        ),
      ),
    );
  if (ball[0].length)
    group.add(
      solid(
        lay(
          new THREE.IcosahedronGeometry(1, 3),
          [
            ['aAt', ball[0], 3],
            ['aLay', ball[1], 4],
            ['aColor', ball[2], 3],
          ],
          (i) => ball[1][i * 4] - 0.12,
        ),
        material(
          air,
          clock,
          /* glsl */ `attribute vec3 aAt, aColor; attribute vec4 aLay;
varying vec3 vN, vP, vColor; varying vec2 vWarm;
${LAY}
void main() {
  float x = uBeat - aLay.x + 0.12;
  float size = x <= 0.0 ? 0.0 : 1.0 + 0.35 * exp(-7.0 * x) * cos(14.0 * x);
  vN = position;
  vP = aAt + position * aLay.y * size;
  vColor = aColor;
  vWarm = vec2(exp(-1.7 * max(0.0, x)) * 0.9, step(0.001, size));
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
          PIPE_FRAGMENT,
        ),
      ),
    );

  const fittingVertex = /* glsl */ `attribute vec3 aAt, aColor; attribute vec4 aDir, aLay;
varying vec3 vN, vP, vColor; varying vec2 vWarm;
${LAY}
void main() {
  float x = uBeat - aDir.w;
  float size = x <= 0.0 ? 0.0 : 1.0 + 0.5 * exp(-8.0 * x) * cos(12.0 * x);
  vec3 b = across(aDir.xyz), c = cross(aDir.xyz, b);
  float spin = aLay.y * (floor(uBeat) + 1.0 - pow(1.0 - fract(min(uBeat, 1e4)), 3.0)) * 0.7854 * (mod(aLay.z, 2.0) * 2.0 - 1.0);
  float cs = cos(spin), sn = sin(spin);
  vec3 p = vec3(position.x, cs * position.y - sn * position.z, sn * position.y + cs * position.z);
  vec3 n = vec3(normal.x, cs * normal.y - sn * normal.z, sn * normal.y + cs * normal.z);
  vN = aDir.xyz * n.x + b * n.y + c * n.z;
  vP = aAt + (aDir.xyz * p.x + b * p.y + c * p.z) * aLay.x * size;
  vColor = aColor;
  vWarm = vec2(aLay.y, step(0.001, size));
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`;
  const fittingFragment = /* glsl */ `
varying vec3 vN, vP, vColor; varying vec2 vWarm;
void main() {
  if (vWarm.y < 0.5) discard;
  vec3 toEye = cameraPosition - vP;
  gl_FragColor = vec4(distant(candy(vColor, normalize(vN), normalize(toEye), 1.0 - vWarm.x), toEye), 1.0);
}`;
  const fitting = material(air, clock, fittingVertex, fittingFragment);
  for (const [list, shape] of [
    [collar, turned(COLLAR)],
    [valve, wheel()],
  ] as const)
    if (list[0].length)
      group.add(
        solid(
          lay(
            shape,
            [
              ['aAt', list[0], 3],
              ['aDir', list[1], 4],
              ['aLay', list[2], 4],
              ['aColor', list[3], 3],
            ],
            (i) => list[1][i * 4 + 3],
          ),
          fitting,
        ),
      );

  // One nose per pipe, moved to whichever straight is being laid.
  const tips = instanced(turned(NOSE), runs.length, {
    aAt: [new Float32Array(runs.length * 3), 3],
    aDir: [new Float32Array(runs.length * 4), 4],
    aLay: [new Float32Array(runs.length * 4), 4],
    aColor: [new Float32Array(runs.flatMap(({ color }) => linear(color))), 3],
  });
  group.add(
    solid(
      tips,
      material(
        air,
        clock,
        /* glsl */ `attribute vec3 aAt, aColor; attribute vec4 aDir, aLay;
varying vec3 vN, vP, vColor; varying vec3 vMouth;
${LAY}
void main() {
  float x = uBeat - aLay.x;
  bool on = x > 0.0 && (x <= 1.0 || aLay.z > 0.5);
  vec3 b = across(aDir.xyz), c = cross(aDir.xyz, b);
  vN = aDir.xyz * normal.x + b * normal.y + c * normal.z;
  vP = aAt + aDir.xyz * (laid(aLay.x, aDir.w) + position.x * aLay.y) + (b * position.y + c * position.z) * aLay.y;
  vColor = aColor;
  vMouth = vec3(position.x, length(position.yz), aLay.z > 0.5 ? exp(-1.2 * max(0.0, x - 1.0)) : 1.0);
  gl_Position = on ? projectionMatrix * viewMatrix * vec4(vP, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`,
        /* glsl */ `varying vec3 vN, vP, vColor; varying vec3 vMouth;
uniform float uKick;
void main() {
  vec3 toEye = cameraPosition - vP;
  bool bore = vMouth.x < 0.35 && vMouth.y < 0.86;
  vec3 c = bore ? mix(vColor, vec3(1.0), 0.55) * (0.5 + (1.6 + 1.6 * uKick) * vMouth.z) : candy(vec3(0.86, 0.9, 0.96), normalize(vN), normalize(toEye), 1.0);
  gl_FragColor = vec4(distant(c, toEye), 1.0);
}`,
      ),
    ),
  );

  return {
    group,
    update(beat, kick) {
      clock.uBeat.value = Math.min(beat, 1e5);
      clock.uKick.value = kick;
      for (const { geometry, births } of queues) {
        let low = 0;
        let high = births.length;
        while (low < high) {
          const middle = (low + high) >> 1;
          if (births[middle] <= beat) low = middle + 1;
          else high = middle;
        }
        geometry.instanceCount = low;
      }
      const { aAt, aDir, aLay } = tips.attributes;
      runs.forEach(({ points, radius, from }, r) => {
        const i = THREE.MathUtils.clamp(Math.floor(beat - from), 0, points.length - 2);
        const length = dir.subVectors(points[i + 1], points[i]).length();
        dir.divideScalar(length);
        aAt.setXYZ(r, points[i].x, points[i].y, points[i].z);
        aDir.setXYZW(r, dir.x, dir.y, dir.z, length);
        aLay.setXYZW(r, from + i, radius, i === points.length - 2 ? 1 : 0, r);
      });
      for (const attribute of [aAt, aDir, aLay]) attribute.needsUpdate = true;
    },
  };
}

/** Pipes that wander a lattice for `beats` beats without crossing each other or `clear`. */
export function lattice(options: {
  random: () => number;
  cell: number;
  min: readonly [number, number, number];
  max: readonly [number, number, number];
  count: number;
  radius: readonly number[];
  colors: readonly string[];
  /** First and last beat of the act on which something is being laid. */
  from: number;
  until: number;
  clear(at: THREE.Vector3): boolean;
}): Run[] {
  const { random, cell, min, max, count, radius, colors, from, until, clear } = options;
  const size = max.map((m, i) => Math.floor((m - min[i]) / cell));
  const taken = new Set<number>();
  const id = (x: number, y: number, z: number) => x + size[0] * (y + size[1] * z);
  const at = new THREE.Vector3();
  const place = (c: readonly number[]) => at.set(min[0] + (c[0] + 0.5) * cell, min[1] + (c[1] + 0.5) * cell, min[2] + (c[2] + 0.5) * cell);
  const free = (c: readonly number[]) => c.every((v, i) => v >= 0 && v < size[i]) && !taken.has(id(c[0], c[1], c[2])) && clear(place(c));
  const runs: Run[] = [];
  for (let n = 0; n < count; n++) {
    let here = [0, 0, 0];
    let tries = 0;
    do here = size.map((s) => Math.floor(random() * s));
    while (!free(here) && ++tries < 60);
    if (tries >= 60) continue;
    taken.add(id(here[0], here[1], here[2]));
    const points = [place(here).clone()];
    let axis = -1;
    const start = Math.floor(from + (until - from) * 0.55 * random() ** 1.5);
    while (points.length <= until - start) {
      const options: { axis: number; cells: number[][] }[] = [];
      for (let a = 0; a < 3; a++) {
        if (a === axis) continue;
        for (const sign of [-1, 1]) {
          const cells: number[][] = [];
          const want = 2 + Math.floor(random() * 4);
          for (let step = 1; step <= want; step++) {
            const next = here.map((v, i) => (i === a ? v + sign * step : v));
            if (!free(next)) break;
            cells.push(next);
          }
          if (cells.length >= 1) options.push({ axis: a, cells });
        }
      }
      if (!options.length) break;
      options.sort((a, b) => b.cells.length - a.cells.length);
      const pick = options[Math.floor(random() ** 1.8 * options.length)];
      for (const c of pick.cells) taken.add(id(c[0], c[1], c[2]));
      here = pick.cells[pick.cells.length - 1];
      axis = pick.axis;
      points.push(place(here).clone());
    }
    if (points.length < 4) continue;
    runs.push({ points, radius: radius[n % radius.length], color: colors[n % colors.length], from: start, joint: n % 4 === 3 ? 'ball' : 'elbow' });
  }
  return runs;
}
