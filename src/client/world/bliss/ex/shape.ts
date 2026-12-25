import * as THREE from 'three';
import { breathe } from '../../concert/turns';

/** The toy at rest, in its own frame: the tip at the origin, the spine down -y, the front facing +z. */
export const LENGTH = 1;
/** Where the tail leaves the head, along the spine. */
export const NECK = 0.44;
/** Vertebrae along the spine. Everything between the head and the end of the tail bends over them. */
export const LINKS = 30;
const TAIL = 0.066;
/** How far back the barbs reach. */
const BARBS = 0.6;
const BUMPER = { out: 0.026, deep: 0.036, sides: 14 } as const;

const { clamp, smoothstep, lerp } = THREE.MathUtils;

type P = readonly [x: number, y: number];
const HEAD: readonly P[] = [
  [0, 0.1],
  [0.232, 0.462],
  [0, 0.386],
  [-0.232, 0.462],
];
const ROUND = 0.06;

function polygon(points: readonly P[], x: number, y: number) {
  let nearest = Infinity;
  let sign = 1;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i];
    const [bx, by] = points[j];
    const [ex, ey] = [bx - ax, by - ay];
    const [wx, wy] = [x - ax, y - ay];
    const t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey), 0, 1);
    nearest = Math.min(nearest, (wx - ex * t) ** 2 + (wy - ey * t) ** 2);
    const above = y >= ay;
    const below = y < by;
    const left = ex * wy > ey * wx;
    if ((above && below && left) || (!above && !below && !left)) sign = -sign;
  }
  return sign * Math.sqrt(nearest);
}
/** Distance to the outline, negative inside. `y` runs from the tip to the end of the tail. */
function outline(x: number, y: number) {
  const head = polygon(HEAD, x, y) - ROUND;
  const along = clamp((y - 0.36) / (LENGTH - 0.36 - 0.086), 0, 1);
  // The tail thins in the middle and ends in a mitten.
  const thick = TAIL - 0.008 * Math.sin(Math.PI * along) + 0.018 * smoothstep(along, 0.72, 1);
  const tail = Math.hypot(x, y - lerp(0.36, LENGTH - 0.086, along)) - thick;
  const k = 0.055;
  const h = clamp(0.5 + (0.5 * (tail - head)) / k, 0, 1);
  return lerp(tail, head, h) - k * h * (1 - h);
}
function normalAt(x: number, y: number): P {
  const e = 1e-4;
  const dx = outline(x + e, y) - outline(x - e, y);
  const dy = outline(x, y + e) - outline(x, y - e);
  const length = Math.hypot(dx, dy) || 1;
  return [dx / length, dy / length];
}
function settle(x: number, y: number, depth = 0): P {
  for (let i = 0; i < 4; i++) {
    const [nx, ny] = normalAt(x, y);
    const d = outline(x, y) - depth;
    x -= nx * d;
    y -= ny * d;
  }
  return [x, y];
}

/** Air pressure under a skin that is pinned at the outline: a membrane, solved on a grid. */
async function inflate() {
  const cell = 0.008;
  const [w, h] = [96, 140];
  const [left, top] = [(-w / 2) * cell, -0.05];
  const inside = new Uint8Array(w * h);
  const lift = new Float32Array(w * h);
  const sample = (x: number, y: number) => {
    const [fx, fy] = [clamp((x - left) / cell, 0, w - 1.001), clamp((y - top) / cell, 0, h - 1.001)];
    const [i, j] = [Math.floor(fx), Math.floor(fy)];
    const at = j * w + i;
    return lerp(lerp(lift[at], lift[at + 1], fx - i), lerp(lift[at + w], lift[at + w + 1], fx - i), fy - j);
  };
  // Cells just outside mirror the ones just inside, which pins the skin on the outline itself and not on the grid's stairs.
  const mirrors: { at: number; x: number; y: number }[] = [];
  for (let j = 1; j < h - 1; j++)
    for (let i = 1; i < w - 1; i++) {
      const [x, y] = [left + i * cell, top + j * cell];
      const d = outline(x, y);
      if (d < 0) inside[j * w + i] = 1;
      else if (d < cell * 1.6) {
        const [nx, ny] = normalAt(x, y);
        mirrors.push({ at: j * w + i, x: x - nx * 2 * d, y: y - ny * 2 * d });
      }
    }
  for (let pass = 0; pass < 260; pass++) {
    if (pass % 32 === 0) await breathe();
    for (let j = 1; j < h - 1; j++)
      for (let i = 1; i < w - 1; i++) {
        const at = j * w + i;
        if (!inside[at]) continue;
        const even = (lift[at - 1] + lift[at + 1] + lift[at - w] + lift[at + w] + cell * cell) / 4;
        lift[at] += 1.8 * (even - lift[at]);
      }
    if (pass % 4 === 3) for (const m of mirrors) lift[m.at] = -sample(m.x, m.y);
  }
  return (x: number, y: number) => Math.sqrt(2 * Math.max(0, sample(x, y)));
}

/** The barbs reach past the neck but belong to the head, so they don't follow the tail when it swings. */
function skin(geometry: THREE.BufferGeometry) {
  const at = geometry.attributes.position;
  const index = new Uint16Array(at.count * 4);
  const weight = new Float32Array(at.count * 4);
  for (let i = 0; i < at.count; i++) {
    const y = -at.getY(i);
    const own = y > BARBS ? 1 : 1 - smoothstep(Math.abs(at.getX(i)), TAIL + 0.028, TAIL + 0.07);
    const s = clamp(y < NECK ? y : lerp(NECK, y, own), 0, LENGTH - 1e-4) * (LINKS - 1);
    const link = Math.floor(s);
    index.set([link, link + 1, 0, 0], i * 4);
    weight.set([1 - (s - link), s - link, 0, 0], i * 4);
  }
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
  return geometry;
}

function cushion(height: (x: number, y: number) => number) {
  const step = 0.0115;
  const rows = Math.ceil(1.1 / (step * 0.866));
  const columns = Math.ceil(0.8 / step);
  const seat = new Int32Array(rows * columns).fill(-1);
  const flat: P[] = [];
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      let x = -0.4 + (i + (j % 2) * 0.5) * step;
      let y = -0.04 + j * step * 0.866;
      const d = outline(x, y);
      if (d > step * 0.5) continue;
      // Two even rings along the edge, so the seam with the bumper is a clean line.
      if (d > -step * 0.5) [x, y] = settle(x, y);
      else if (d > -step * 1.4) [x, y] = settle(x, y, -step * 0.95);
      seat[j * columns + i] = flat.length;
      flat.push([x, y]);
    }
  const faces: number[] = [];
  const triangle = (a: number, b: number, c: number) => {
    if (a >= 0 && b >= 0 && c >= 0) faces.push(a, b, c);
  };
  for (let j = 0; j < rows - 1; j++)
    for (let i = 0; i < columns - 1; i++) {
      const [a, b, c, d] = [seat[j * columns + i], seat[j * columns + i + 1], seat[(j + 1) * columns + i], seat[(j + 1) * columns + i + 1]];
      if (j % 2) void (triangle(a, c, d), triangle(a, d, b));
      else void (triangle(a, c, b), triangle(b, c, d));
    }
  const position: number[] = [];
  for (const side of [1, -1]) for (const [x, y] of flat) position.push(x, -y, side * height(x, y));
  const n = flat.length;
  const index = [...faces];
  for (let i = 0; i < faces.length; i += 3) index.push(faces[i] + n, faces[i + 2] + n, faces[i + 1] + n);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return skin(geometry);
}

function bumper() {
  const path: P[] = [];
  const pace = 0.0095;
  let at = settle(0, 0.02);
  const start = at;
  do {
    path.push(at);
    const [nx, ny] = normalAt(...at);
    at = settle(at[0] - ny * pace, at[1] + nx * pace);
  } while (path.length < 12 || Math.hypot(at[0] - start[0], at[1] - start[1]) > pace * 0.75);
  const { out, deep, sides } = BUMPER;
  const position: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  for (const [x, y] of path) {
    const [nx, ny] = normalAt(x, y);
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      // A squared-off bead, like the rubber edge of a dodgem.
      const [o, z] = [Math.sign(c) * Math.abs(c) ** 0.7 * out + 0.004, Math.sign(s) * Math.abs(s) ** 0.7 * deep];
      position.push(x + nx * o, -(y + ny * o), z);
      normal.push(nx * c, -ny * c, s);
    }
  }
  for (let i = 0; i < path.length; i++)
    for (let k = 0; k < sides; k++) {
      const [a, b] = [i * sides + k, i * sides + ((k + 1) % sides)];
      const [c, d] = [((i + 1) % path.length) * sides + k, ((i + 1) % path.length) * sides + ((k + 1) % sides)];
      index.push(a, b, c, b, d, c);
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return skin(geometry);
}

/** The valve it was blown up through, between the shoulders at the back. */
function valve(height: (x: number, y: number) => number) {
  const profile = [
    [0, 0.004],
    [0.012, 0.004],
    [0.014, 0.018],
    [0.021, 0.02],
    [0.024, 0.016],
    [0.024, 0.006],
    [0.034, 0.003],
    [0.04, -0.012],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const geometry = new THREE.LatheGeometry(profile, 24).rotateX(-Math.PI / 2);
  geometry.translate(0, -0.34, 0.002 - height(0, 0.34));
  return skin(geometry);
}

export async function buildShape() {
  const height = await inflate();
  await breathe();
  const body = cushion(height);
  await breathe();
  return { cushion: body, bumper: bumper(), valve: valve(height) };
}
