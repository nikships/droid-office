import * as THREE from 'three';

/** Columns of the strip it is folded from and rows round it, how many of those are its front and its sides, and where the four ends and the two begins. */
const ACROSS = 640;
const DOWN = 400;
const FRONT = 260;
const SIDE = 20;
const NUMERALS = { four: 300, two: 316 } as const;
const HALF = 0.235;
const THICK = 0.2;
const { lerp } = THREE.MathUtils;

/** The strip wrapped round a flat bar: broad front, thin sides. */
function bar(j: number, out: { x: number; y: number }) {
  if (j <= FRONT) [out.x, out.y] = [lerp(-HALF, HALF, j / FRONT), THICK];
  else if (j <= FRONT + SIDE) [out.x, out.y] = [HALF, lerp(THICK, -THICK, (j - FRONT) / SIDE)];
  else if (j <= DOWN - SIDE) [out.x, out.y] = [lerp(HALF, -HALF, (j - FRONT - SIDE) / (DOWN - FRONT - 2 * SIDE)), -THICK];
  else [out.x, out.y] = [-HALF, lerp(-THICK, THICK, (j - DOWN + SIDE) / SIDE)];
}

type Corner = readonly [x: number, y: number, z: number];
/** Folded numerals: one bar with a ridge, turned at mitred creases. */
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
/** The folded 42 as a plain solid, standing on y = 0 and about 3 m tall. */
export function fortyTwo() {
  const { four, two } = NUMERALS;
  const first = numeral(FOUR, four);
  const second = numeral(TWO, ACROSS - two);
  const section = { x: 0, y: 0 };
  const rows = [0, 130, 260, 280, 380, DOWN];
  const places: number[] = [];
  const at = (i: number, j: number) => {
    const p = new THREE.Vector3();
    bar(j, section);
    if (i <= four) first(i, section.x, p);
    else second(i - two, section.x, p);
    const ridge = j <= FRONT ? 0.13 * (1 - Math.abs(section.x) / HALF) : 0;
    const end = Math.min(i, Math.abs(four - i), Math.abs(i - two), ACROSS - i);
    if (end) p.z += section.y + ridge;
    p.x -= 2.02;
    p.y = Math.max(0.01, p.y + 0.02);
    return p;
  };
  for (const [from, to] of [
    [0, four],
    [two, ACROSS],
  ])
    for (let i = from; i < to; i += 4)
      for (let k = 1; k < rows.length; k++) {
        const [a, b, c, d] = [at(i, rows[k - 1]), at(i + 4, rows[k - 1]), at(i, rows[k]), at(i + 4, rows[k])];
        for (const p of [a, c, b, b, c, d]) places.push(p.x, p.y, p.z);
      }
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(places, 3));
  geometry.computeVertexNormals();
  return geometry;
}
