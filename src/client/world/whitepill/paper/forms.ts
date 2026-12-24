import * as THREE from 'three';
import { ALPHA_CARBONS, HELICES, STRANDS } from './ubiquitin';

/** The sheet's own grid, in quads. Its creases fall every FACET quads, so both divide by it. */
export const ACROSS = 640;
export const DOWN = 400;
export const FACET = 16;

/** Where one point of the sheet goes. `i` and `j` count grid lines. Returns the hinge it hangs from, or nothing for the first. */
export type Form = (i: number, j: number, out: THREE.Vector3) => number | undefined;
export const FORMS = ['chain', 'protein', 'laundry', 'rotor', 'shut', 'book', 'fortyTwo', 'week', 'clouds'] as const;
export type FormName = (typeof FORMS)[number];

const { smoothstep, lerp, clamp } = THREE.MathUtils;
const TAU = Math.PI * 2;

/** The sheet's short side wrapped round a flat bar: broad front, thin sides. Corners sit on grid lines. */
const FRONT = 260;
const SIDE = 20;
function bar(j: number, half: number, thick: number, out: { x: number; y: number }) {
  if (j <= FRONT) [out.x, out.y] = [lerp(-half, half, j / FRONT), thick];
  else if (j <= FRONT + SIDE) [out.x, out.y] = [half, lerp(thick, -thick, (j - FRONT) / SIDE)];
  else if (j <= DOWN - SIDE) [out.x, out.y] = [lerp(half, -half, (j - FRONT - SIDE) / (DOWN - FRONT - 2 * SIDE)), -thick];
  else [out.x, out.y] = [-half, lerp(-thick, thick, (j - DOWN + SIDE) / SIDE)];
}
const section = { x: 0, y: 0 };

// The ribbon that structural biologists draw: a curve through the alpha carbons whose
// width follows the turn of the chain, broad in helices and strands, thin in loops.
function backbone() {
  const scale = 0.108;
  const atoms = ALPHA_CARBONS.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const inside = (ranges: typeof HELICES, r: number) => ranges.some(([from, to]) => r >= from && r <= to);
  const eased = atoms.map((p, k) => {
    if (!inside(STRANDS, k + 1) || k === 0 || k === atoms.length - 1) return p.clone();
    return p
      .clone()
      .multiplyScalar(2)
      .add(atoms[k - 1])
      .add(atoms[k + 1])
      .multiplyScalar(0.25);
  });
  const centre = eased.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(eased.length);
  // Seen the way textbooks print it: the long helix lying across the front of the beta sheet.
  const middle = (from: number, to: number) =>
    atoms
      .slice(from - 1, to)
      .reduce((sum, p) => sum.add(p), new THREE.Vector3())
      .divideScalar(to - from + 1);
  const strand = atoms[6].clone().sub(atoms[0]).normalize();
  const toHelix = middle(...HELICES[0])
    .sub(middle(...STRANDS[0]))
    .normalize();
  const third = strand.clone().cross(toHelix).normalize();
  const facing = toHelix.clone().multiplyScalar(0.72).addScaledVector(third, 0.62).addScaledVector(strand, 0.3).normalize();
  const upright = strand.clone().multiplyScalar(0.8).addScaledVector(third, -0.6);
  const rightward = upright.clone().cross(facing).normalize();
  const view = new THREE.Matrix4().makeBasis(rightward, facing.clone().cross(rightward), facing).transpose();
  for (const p of eased) p.sub(centre).applyMatrix4(view).multiplyScalar(scale);
  const curve = new THREE.CatmullRomCurve3(eased, false, 'centripetal');
  const sides: THREE.Vector3[] = [];
  for (let k = 0; k < eased.length; k++) {
    const a = eased[Math.max(0, k - 1)];
    const b = eased[Math.min(eased.length - 1, k + 1)];
    const along = b.clone().sub(a);
    const bend = a.clone().add(b).addScaledVector(eased[k], -2);
    const side = along.cross(bend).normalize();
    if (k && side.dot(sides[k - 1]) < 0) side.negate();
    sides.push(side);
  }
  const even = sides.map((s, k) =>
    s
      .clone()
      .multiplyScalar(2)
      .add(sides[Math.max(0, k - 1)])
      .add(sides[Math.min(sides.length - 1, k + 1)])
      .normalize(),
  );
  const half = (r: number) => {
    let width = 0.34;
    for (const [from, to] of HELICES) width = Math.max(width, lerp(0.34, 1.75, smoothstep(r, from - 0.7, from + 0.5) * (1 - smoothstep(r, to - 0.5, to + 0.7))));
    for (const [from, to] of STRANDS) {
      if (r < from - 0.5 || r > to + 0.5) continue;
      const head = to - 1.4;
      width = Math.max(width, r < head ? lerp(0.34, 1.35, smoothstep(r, from - 0.5, from + 0.2)) : lerp(2.3, 0.34, clamp((r - head) / 1.6, 0, 1)));
    }
    return width * scale;
  };
  const points: THREE.Vector3[] = [];
  const across: THREE.Vector3[] = [];
  const faces: THREE.Vector3[] = [];
  const halves: number[] = [];
  for (let i = 0; i <= ACROSS; i++) {
    const t = i / ACROSS;
    const k = t * (eased.length - 1);
    const n = Math.min(eased.length - 2, Math.floor(k));
    const tangent = curve.getTangent(t);
    const side = even[n]
      .clone()
      .lerp(even[n + 1], k - n)
      .addScaledVector(tangent, 0);
    side.addScaledVector(tangent, -side.dot(tangent)).normalize();
    points.push(curve.getPoint(t));
    across.push(side);
    faces.push(side.clone().cross(tangent).normalize());
    halves.push(half(k + 1));
  }
  return { points, across, faces, halves };
}

function protein(): Form {
  const { points, across, faces, halves } = backbone();
  const low = Math.min(...points.map((p) => p.y));
  return (i, j, out) => {
    bar(j, halves[i], 0.017, section);
    out.copy(points[i]).addScaledVector(across[i], section.x).addScaledVector(faces[i], section.y);
    out.y += 0.24 - low;
    return undefined;
  };
}

/** The same ribbon before it folds: a long, loosely pleated chain. */
const chain: Form = (i, j, out) => {
  const u = i / ACROSS;
  const pleat = Math.abs(((u * 38) % 2) - 1);
  bar(j, 0.34, 0.012, section);
  out.set((u - 0.5) * 7.4, 1.35 + Math.sin(u * 7) * 0.35 + section.x * 0.9, Math.cos(u * 9) * 0.3 + (pleat - 0.5) * 0.26 + section.y);
  return undefined;
};

const inFlap = (x: number, z: number, corners: readonly (readonly [number, number])[]) => {
  let inside = Infinity;
  for (let k = 0; k < corners.length; k++) {
    const [ax, az] = corners[k];
    const [bx, bz] = corners[(k + 1) % corners.length];
    inside = Math.min(inside, -((bx - ax) * (z - az) - (bz - az) * (x - ax)) / Math.hypot(bx - ax, bz - az));
  }
  return inside;
};
const step = (d: number, soft = 0.012) => smoothstep(d, -soft, soft);
/** Shirt, tucked thread, sock, tucked thread, sock: the grid columns each runs between. */
export const LAUNDRY = { shirt: 352, first: 372, turn: 500, second: 512 } as const;
const COLLAR = [
  [0.015, -0.74],
  [0.27, -0.4],
  [0.5, -0.86],
  [0.27, -1.2],
] as const;
function shirtRelief(x: number, z: number): number {
  const side = Math.abs(x);
  let y = 0.02 * Math.sin(z * 2.3 + x * 1.1) * (1 - side);
  y += 0.02 * step(0.075 - side) * step(z + 0.72);
  for (let k = 0; k < 5; k++) {
    const d = Math.hypot(x, z + 0.52 - k * 0.36);
    y += 0.022 * step(0.046 - d, 0.008) - 0.012 * step(0.02 - d, 0.008);
  }
  y += 0.016 * step(Math.min(0.2 - Math.abs(x - 0.5), z + 0.3, 0.2 - z - Math.abs(x - 0.5) * 0.45));
  y += 0.012 * step(Math.min(0.2 - Math.abs(x - 0.5), z + 0.3, -0.22 - z));
  const neck = 1 - Math.hypot(x / 0.27, (z + 1.12) / 0.27);
  y -= 0.17 * step(neck, 0.06);
  y += 0.075 * step(inFlap(side, z, COLLAR), 0.01);
  return y;
}
function sock(t: number, out: { x: number; z: number; nx: number; nz: number; half: number }) {
  const leg = 1.15;
  const bend = 0.36;
  const angle = 1.35;
  const turn = bend * angle;
  const foot = 0.62;
  const s = t * (leg + turn + foot);
  const a = clamp((s - leg) / bend, 0, angle);
  const straight = Math.max(0, s - leg - turn);
  out.z = -0.95 + Math.min(s, leg) + bend * Math.sin(a) + straight * Math.cos(angle);
  out.x = bend * (1 - Math.cos(a)) + straight * Math.sin(angle);
  out.nx = Math.cos(a);
  out.nz = -Math.sin(a);
  const toe = clamp((s - (leg + turn + foot - 0.25)) / 0.25, 0, 1);
  out.half = (0.25 + 0.035 * Math.sin((clamp((s - leg * 0.8) / 0.9, 0, 1) * TAU) / 2)) * Math.sqrt(Math.max(0.0004, 1 - toe * toe));
}
const foot = { x: 0, z: 0, nx: 0, nz: 0, half: 0 };
const laundry: Form = (i, j, out) => {
  const { shirt, first, turn, second } = LAUNDRY;
  if (i <= shirt) {
    const t = i / shirt;
    const z = lerp(-1.2, 1.12, t);
    const shoulder = 0.98 - 0.3 * smoothstep(-z, 0.92, 1.24);
    const lip = Math.min(1, Math.min(t, 1 - t) * 40);
    bar(j, shoulder, 0.15 * Math.sqrt(lip), section);
    out.set(section.x - 0.85, section.y + 0.17, z);
    if (j <= FRONT) out.y += shirtRelief(section.x, z) * lip;
    else if (j <= FRONT + SIDE || j >= DOWN - SIDE) out.x += Math.sign(section.x) * 0.018 * Math.cos(section.y * 62);
    return undefined;
  }
  const isFirst = i >= first && i <= turn;
  if (!isFirst && i < second) {
    const k = i < first ? (i - shirt) / (first - shirt) : (i - turn) / (second - turn);
    bar(j, 0.006, 0.004, section);
    if (i < first) out.set(lerp(-0.85, 1.05, k) + section.x, 0.02 + section.y, lerp(1.1, -0.95, k));
    else out.set(lerp(1.75, 1.45, k) + section.x, 0.03 + section.y, lerp(0.7, -0.95, k));
    return undefined;
  }
  const t = isFirst ? (i - first) / (turn - first) : (i - second) / (ACROSS - second);
  sock(t, foot);
  bar(j, foot.half, 1, section);
  const across = section.x / Math.max(0.001, foot.half);
  const rib = t < 0.17 ? 0.01 * Math.cos(across * 34) : 0;
  const cuff = t < 0.17 ? 0.016 : 0;
  const pillow = (0.075 + cuff + rib) * Math.sqrt(Math.max(0, 1 - across ** 6)) * Math.min(1, foot.half * 9);
  out.set((isFirst ? 0.88 : 1.52) + foot.x + foot.nx * section.x, 0.1 + section.y * pillow + (isFirst ? 0 : 0.09 * smoothstep(t, 0.55, 0.8)), foot.z + foot.nz * section.x + (isFirst ? 0 : 0.1));
  if (section.y < 0) out.y = Math.max(0.012, out.y);
  return undefined;
};

/** Grid columns that close into the wheel, then the hidden thread, then fourteen panels of tape. */
export const ROTOR = { wheel: 468, tape: 472, panels: 14, rim: 1.32, contacts: 0.83, exits: 0.52 } as const;
const WHEEL: readonly (readonly [j: number, r: number, z: number])[] = [
  [0, 0.17, -0.3],
  [20, 0.17, 0.4],
  [40, 0.33, 0.4],
  [52, 0.36, 0.22],
  [190, 1.02, 0.22],
  [200, 1.05, 0.33],
  [262, 1.27, 0.17],
  [274, 1.32, 0.1],
  [306, 1.32, -0.22],
  [318, 1.2, -0.3],
  [400, 0.17, -0.3],
];
const rotor: Form = (i, j, out) => {
  const { wheel, tape, panels } = ROTOR;
  if (i <= wheel) {
    let k = 1;
    while (WHEEL[k][0] < j) k++;
    const [ja, ra, za] = WHEEL[k - 1];
    const [jb, rb, zb] = WHEEL[k];
    const t = (j - ja) / (jb - ja);
    let r = lerp(ra, rb, t);
    let z = lerp(za, zb, t);
    const letter = (i / wheel) * 26;
    const from = letter - Math.floor(letter) - 0.5;
    const facet = Math.cos(Math.PI / 26) / Math.cos((from * TAU) / 26);
    if (r > 1.04) r *= facet;
    if (j >= 268 && j <= 312) r -= 0.075 * smoothstep(Math.abs(from), 0.26, 0.5);
    const angle = Math.PI / 2 - (letter / 26) * TAU;
    if (j > 52 && j < 190) {
      const pin = Math.hypot((from * TAU * r) / 26, r - ROTOR.contacts);
      z += 0.075 * Math.sqrt(Math.max(0, 1 - (pin / 0.058) ** 2)) + 0.016 * step(0.078 - pin, 0.008);
      z += 0.02 * step(0.034 - Math.hypot((from * TAU * r) / 26, r - ROTOR.exits), 0.006);
    }
    out.set(Math.cos(angle) * r, ROTOR.rim + 0.02 + Math.sin(angle) * r, z);
    return 1;
  }
  if (i < tape) {
    out.set(lerp(0, 0.2, (i - wheel) / (tape - wheel)), 0.02 + (j / DOWN) * 0.01, -0.35);
    return i - wheel < 2 ? 1 : 0;
  }
  const at = ((i - tape) / (ACROSS - tape)) * panels;
  const fold = Math.abs((at % 2) - 1);
  bar(j, 0.4, 0.012, section);
  out.set(0.98 + at * 0.292, 0.42 - section.x, 0.95 + fold * 0.12 + section.y);
  return undefined;
};

/** Grid rows of the open book: page behind, back wall of the pop-up, front wall, page in front, page edges. */
export const BOOK = { rise: 96, top: 176, fall: 304, front: 376 } as const;
const BOOK_WIDE = 1.92;
const book =
  (open: number): Form =>
  (i, j, out) => {
    const { rise, top, fall, front } = BOOK;
    const x = (i / ACROSS) * 2 - 1;
    const side = Math.abs(x);
    const edge = smoothstep(side, 0.975, 1);
    const page = (0.2 + 0.17 * Math.exp(-(((side - 0.16) / 0.2) ** 2)) - 0.2 * Math.exp(-((side / 0.035) ** 2))) * (1 - edge) + 0.02;
    const reach = Math.min(side, 0.985) * BOOK_WIDE;
    let z: number;
    let y = page;
    let lean = 0;
    if (j <= rise) z = lerp(-1.32, -0.24, j / rise);
    else if (j <= top) [z, lean] = [-0.24, (j - rise) / (top - rise)];
    else if (j <= fall) [z, lean] = [-0.24 + 0.2 * Math.min(1, (j - top) / 8), 1 - Math.max(0, j - top - 8) / (fall - top - 8)];
    else z = lerp(-0.04, 1.3, Math.min(1, (j - fall) / (front - fall)));
    if (j > front) y = page * (1 - (j - front) / (DOWN - front)) + 0.004;
    if (j < 6) y *= j / 6;
    const tall = lean * 1.42;
    const angle = (1 - open) * 1.05;
    const s = Math.sign(x);
    out.set(s * (reach * Math.cos(angle) - y * Math.sin(angle) * 0.6), y * Math.cos(angle) + reach * Math.sin(angle), z);
    if (lean > 0) {
      const up = lerp(page, 0.23, smoothstep(lean, 0, 0.05)) + tall * open;
      out.y = lerp(out.y + tall * 0.03, up, open);
      out.z += (1 - open) * tall * 0.4;
    }
    return undefined;
  };

type Corner = readonly [x: number, y: number, z: number];
/** Folded numerals: one bar with a ridge, turned at mitred creases, and a thread hidden behind to the next numeral. */
const FOUR: readonly Corner[] = [
  [1.74, 0.92, 0.08],
  [0.05, 0.92, 0],
  [0.92, 2.95, 0],
  [1.18, 2.95, -0.02],
  [1.18, 0, -0.1],
];
const TWO: readonly Corner[] = [
  [3.95, 0.22, 0.05],
  [2.42, 0.22, 0],
  [2.42, 0.42, 0],
  [3.42, 1.55, 0],
  [3.66, 2.02, 0],
  [3.56, 2.48, 0],
  [3.18, 2.73, 0],
  [2.78, 2.66, 0],
  [2.45, 2.32, 0.03],
];
function numeral(corners: readonly Corner[], columns: number) {
  const lengths = corners.slice(1).map((c, k) => Math.hypot(c[0] - corners[k][0], c[1] - corners[k][1]));
  const total = lengths.reduce((a, b) => a + b, 0);
  const stops = [0];
  let run = 0;
  for (const length of lengths) stops.push(Math.round(((run += length) / total) * columns));
  const turns = corners.map((c, k) => {
    const a = corners[Math.max(0, k - 1)];
    const b = corners[Math.min(corners.length - 1, k + 1)];
    const into = new THREE.Vector2(c[0] - a[0], c[1] - a[1]).normalize();
    const away = new THREE.Vector2(b[0] - c[0], b[1] - c[1]).normalize();
    if (k === 0) into.copy(away);
    if (k === corners.length - 1) away.copy(into);
    const normal = into.add(away).normalize();
    return { x: -normal.y, y: normal.x, stretch: Math.min(2.1, 1 / Math.max(0.2, normal.dot(away))) };
  });
  return (i: number, across: number, out: THREE.Vector3) => {
    let k = 1;
    while (k < stops.length - 1 && stops[k] < i) k++;
    const t = (i - stops[k - 1]) / (stops[k] - stops[k - 1]);
    const [a, b] = [turns[k - 1], turns[k]];
    const [p, q] = [corners[k - 1], corners[k]];
    out.set(lerp(p[0] + a.x * a.stretch * across, q[0] + b.x * b.stretch * across, t), lerp(p[1] + a.y * a.stretch * across, q[1] + b.y * b.stretch * across, t), lerp(p[2], q[2], t));
  };
}
export const NUMERALS = { four: 300, two: 316 } as const;
function fortyTwo(): Form {
  const { four, two } = NUMERALS;
  const first = numeral(FOUR, four);
  const second = numeral(TWO, ACROSS - two);
  return (i, j, out) => {
    const thread = i > four && i < two;
    bar(j, thread ? 0.004 : 0.235, thread ? 0.004 : 0.2, section);
    if (thread) out.set(lerp(1.18, 3.9, (i - four) / (two - four)) + section.x, 0.02, -0.28 + section.y);
    else {
      if (i <= four) first(i, section.x, out);
      else second(i - two, section.x, out);
      const ridge = j <= FRONT ? 0.13 * (1 - Math.abs(section.x) / 0.235) : 0;
      const end = Math.min(i, Math.abs(four - i), Math.abs(i - two), ACROSS - i);
      out.z += (section.y + ridge) * (end === 0 ? 0 : 1);
    }
    out.x -= 2.02;
    out.y = Math.max(0.01, out.y + 0.02);
    return undefined;
  };
}

/** Seven square cells side by side. Each hangs from its own hinge, whose axis is the cell's left edge. */
export const WEEK = { cell: 91, wide: 0.86, tall: 1.1 } as const;
const week: Form = (i, j, out) => {
  const day = Math.min(6, Math.floor(i / WEEK.cell));
  const x = Math.min(1, (i - day * WEEK.cell) / WEEK.cell);
  bar(j, WEEK.tall / 2, 0.008, section);
  out.set(x * WEEK.wide, WEEK.tall / 2 - section.x, section.y);
  return day;
};

// Cumulus from stacked spheres: each octave swells along the last one's surface,
// so the tops billow outward instead of only rising.
const jitter = (x: number, y: number, k: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453;
  return s - Math.floor(s);
};
function puff(x: number, z: number, cell: number, seed: number): number {
  const cx = Math.floor(x / cell);
  const cz = Math.floor(z / cell);
  let best = 0;
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++) {
      const px = (cx + a + 0.15 + 0.7 * jitter(cx + a, cz + b, seed)) * cell;
      const pz = (cz + b + 0.15 + 0.7 * jitter(cx + a, cz + b, seed + 1)) * cell;
      const r = cell * (0.62 + 0.38 * jitter(cx + a, cz + b, seed + 2));
      const d = ((x - px) ** 2 + (z - pz) ** 2) / (r * r);
      if (d < 1) best = Math.max(best, r * Math.sqrt(1 - d));
    }
  return best;
}
/** Where the cloud sea lies, and where the camera that sees it floats. */
export const CLOUDS = { height: -40, eye: new THREE.Vector3(0, 3.4, 9) } as const;
const clouds: Form = (i, j, out) => {
  const angle = lerp(-1.02, 1.02, i / ACROSS);
  const far = 12 * Math.exp((1 - j / DOWN) * 5.5);
  const x = Math.sin(angle) * far;
  const z = CLOUDS.eye.z - Math.cos(angle) * far;
  const broad = Math.sin(x * 0.021 + 1.3) * Math.cos(z * 0.017 + 0.4) + 0.6 * Math.sin(x * 0.047 - z * 0.031);
  const tower = 0.55 + 0.45 * smoothstep(broad, -0.7, 1.1);
  let h = puff(x, z, 46, 1) * 0.42 * tower;
  h += puff(x + h * 0.3, z, 19, 5) * 0.42 * tower;
  if (far < 700) h += puff(x, z + h * 0.3, 7.5, 9) * 0.36;
  if (far < 220) h += puff(x + h * 0.2, z, 2.9, 13) * 0.3;
  if (far < 70) h += puff(x, z, 1.15, 17) * 0.24;
  out.set(x, CLOUDS.height + h - (far * far) / 60000, z);
  return undefined;
};

export function makeForms(): Record<FormName, Form> {
  return { chain, protein: protein(), laundry, rotor, shut: book(0), book: book(1), fortyTwo: fortyTwo(), week, clouds };
}
