import { atOnce } from '../turns';

export type Shape = 'ring' | 'field' | 'float' | 'tube' | 'lawn';

/** Repeatable noise: the same show every night. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** Half the angle a field audience spreads around +z. */
const SPREAD = 1.12;

// Friends stand together: low, uneven density waves leave gaps and knots.
const knots = (x: number, z: number) => 0.5 + 0.25 * Math.sin(x * 0.61 + 1.3 * Math.sin(z * 0.37)) + 0.25 * Math.sin(z * 0.53 - 1.7 * Math.sin(x * 0.29 + 2));

/** Four numbers a droid: x, y, z from the centre and the yaw that faces it. Sorted from the front row back. */
export const seat = (shape: Shape, count: number, clear: number, escort = 0): Float32Array => atOnce(seatInTurns(shape, count, clear, escort));
export function* seatInTurns(shape: Shape, count: number, clear: number, escort = 0): Generator<void, Float32Array> {
  const random = seeded(shape === 'ring' ? 7 : shape === 'field' ? 19 : shape === 'tube' ? 61 : 43);
  const out = new Float32Array(count * 4);
  // A tube one unit long about z, thickest near its wall, for a camera to fly down.
  if (shape === 'tube') {
    for (let i = 0; i < count; i++) {
      if (i < escort) {
        // Six to a knot of friends, the first two in each other's arms. They sit on the line itself; the lane moves them just clear of it.
        const near = Math.floor(i / 6);
        const turn = near * GOLDEN + (i % 6 < 2 ? 0 : (i % 6) * 1.15);
        const away = 0.6 + 5 * ((i % 6 < 2 ? near * 0.618 : i * 0.618) % 1);
        const along = ((near + (i % 6 < 2 ? 0.5 : (i % 6) / 6)) / Math.ceil(escort / 6)) % 1;
        out.set([Math.sin(turn) * away, Math.cos(turn) * away, along - 0.5, near * 2.1 + (i % 6 === 1 ? Math.PI : 0)], i * 4);
        continue;
      }
      const turn = i * GOLDEN + random() * 0.6;
      const away = clear + 34 * random() ** 1.4;
      out.set([Math.sin(turn) * away, Math.cos(turn) * away, (i + random()) / count - 0.5, random() * Math.PI * 2], i * 4);
    }
    return out;
  }
  if (shape === 'float') {
    const shells = Array.from({ length: count }, (_, i) => {
      const reach = clear + 34 * ((i + random()) / count) ** 0.62;
      const y = (1 - (2 * ((i * 0.754877666) % 1) + 0.12 * (random() - 0.5))) * 0.86;
      const turn = i * GOLDEN + random() * 0.5;
      const flat = Math.sqrt(Math.max(0, 1 - y * y));
      return [Math.sin(turn) * flat * reach, y * reach * 0.72, Math.cos(turn) * flat * reach];
    });
    shells.forEach(([x, y, z], i) => void out.set([x, y, z, Math.atan2(-x, -z)], i * 4));
    return out;
  }
  if (shape === 'lawn') return lawn(count, clear);
  const arc = shape === 'ring' ? Math.PI : SPREAD;
  const spots: { x: number; z: number }[] = [];
  let r = clear;
  for (let i = 0; spots.length < count; i++) {
    if (i % 512 === 0) yield;
    const depth = r - clear;
    const gap = 0.66 + 0.007 * depth;
    r += (gap * gap) / (2 * arc * r);
    const turn = (((i * GOLDEN) / (Math.PI * 2)) % 1) * 2 - 1;
    const angle = turn * arc + ((random() - 0.5) * gap) / r;
    // The edge of a field audience frays instead of ending on a ruled line.
    if (shape === 'field' && Math.abs(turn) > 0.86 && random() < (Math.abs(turn) - 0.86) * 6) continue;
    const away = r + (random() - 0.5) * gap * 1.5;
    const x = Math.sin(angle) * away;
    const z = Math.cos(angle) * away;
    if (away < clear || random() > 0.5 + 1.1 * knots(x, z) - Math.min(0.32, depth * 0.008)) continue;
    spots.push({ x, z });
  }
  yield* settle(spots, clear);
  spots.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
  spots.forEach(({ x, z }, i) => void out.set([x, 0, z, Math.atan2(-x, -z) + (random() - 0.5) * 0.7], i * 4));
  return out;
}

/** Nudge apart droids that would stand inside each other. */
function* settle(spots: { x: number; z: number }[], clear: number) {
  const apart = 0.56;
  for (let pass = 0; pass < 4; pass++) {
    yield;
    const cells = new Map<number, number[]>();
    const key = (x: number, z: number) => (Math.floor(x / apart) + 4096) * 8192 + Math.floor(z / apart) + 4096;
    spots.forEach((s, i) => {
      const k = key(s.x, s.z);
      const cell = cells.get(k);
      if (cell) cell.push(i);
      else cells.set(k, [i]);
    });
    spots.forEach((s, i) => {
      for (let dx = -1; dx <= 1; dx++)
        for (let dz = -1; dz <= 1; dz++)
          for (const j of cells.get(key(s.x + dx * apart, s.z + dz * apart)) ?? []) {
            if (j <= i) continue;
            const o = spots[j];
            const d = Math.hypot(o.x - s.x, o.z - s.z) || 1e-3;
            if (d >= apart) continue;
            const push = (apart - d) / 2 / d;
            const px = (o.x - s.x) * push;
            const pz = (o.z - s.z) * push;
            void ((s.x -= px), (s.z -= pz), (o.x += px), (o.z += pz));
          }
      const away = Math.hypot(s.x, s.z);
      if (away < clear) void ((s.x *= clear / away), (s.z *= clear / away));
    });
  }
}

export type Knot = { from: number; to: number };

/**
 * The audience past the near rows, thinning out to `reach` metres: seats as `seat` gives them, and the
 * knots they stand in, nearest first, so a whole knot can be culled or drawn at once.
 */
export function* sea(shape: 'ring' | 'field', count: number, near: Float32Array, clear: number, reach: number, first: number, barred?: (x: number, z: number) => boolean): Generator<void, { seats: Float32Array; knots: Knot[] }> {
  const random = seeded(83);
  const edge = Math.hypot(near[near.length - 4], near[near.length - 2]);
  const wide = 13;
  const cells: { r: number; turn: number; arc: number; people: number }[] = [];
  let total = 0;
  // A field audience has bare flanks beside the stage; the sea starts close in there.
  const inner = shape === 'ring' ? edge : Math.min(edge, clear * 2.3);
  for (let r = inner; r < reach; r += wide) {
    const around = Math.max(6, Math.round((2 * Math.PI * r) / wide));
    for (let i = 0; i < around; i++) {
      const arc = (2 * Math.PI) / around;
      const turn = (i + 0.5) * arc - Math.PI;
      const front = shape === 'field' && Math.abs(turn) < SPREAD;
      if (front && r + wide * 0.4 < edge) continue;
      const deep = r - inner;
      const people = (shape === 'ring' ? 1.1 * Math.exp(-deep / 46) + 0.075 : Math.abs(turn) < 1.1 ? 1.3 * Math.exp(-deep / 62) + 0.08 : 0.72 * Math.exp(-deep / 46) + 0.07) * arc * r * wide * (0.75 + 0.5 * random());
      cells.push({ r, turn, arc, people });
      total += people;
    }
  }
  const seats = new Float32Array(count * 4);
  const groups: Knot[] = [];
  let at = 0;
  let owed = 0;
  for (const { r, turn, arc, people } of cells) {
    yield;
    owed += (people / total) * count;
    const from = at;
    for (let tries = 0; at < Math.min(count, Math.floor(owed)) && tries < 4000; tries++) {
      const away = r + random() * wide;
      const angle = turn + (random() - 0.5) * arc;
      const x = Math.sin(angle) * away;
      const z = Math.cos(angle) * away;
      if (random() > 0.25 + 1.2 * knots(x * 0.45, z * 0.45)) continue;
      if (barred?.(x, z)) continue;
      seats.set([x, 0, z, Math.atan2(-x, -z) + (random() - 0.5) * 0.8], at++ * 4);
    }
    // A patch that is mostly barred holds fewer; they don't crowd into the next one instead.
    owed = Math.min(owed, at + 1);
    if (at > from) groups.push({ from: from + first, to: at + first });
  }
  return { seats: seats.subarray(0, at * 4), knots: groups };
}

/** Little groups lying on the grass: heads together in a ring, side by side in a row, in pairs and alone. */
function lawn(count: number, clear: number): Float32Array {
  const random = seeded(29);
  const out = new Float32Array(count * 4);
  const cell = 4;
  const groups = new Map<number, { x: number; z: number; r: number }[]>();
  const key = (x: number, z: number) => (Math.floor(x / cell) + 4096) * 8192 + Math.floor(z / cell) + 4096;
  const spots: [number, number, number][] = [];
  for (let i = 0; spots.length < count; i++) {
    const away = clear + 1.6 + 0.74 * Math.sqrt(i) + random() * 1.2;
    const turn = i * GOLDEN;
    const x = Math.sin(turn) * away;
    const z = Math.cos(turn) * away;
    if (random() > 0.35 + 0.9 * knots(x * 0.42, z * 0.42)) continue;
    const pick = random();
    const size = pick < 0.34 ? 3 + Math.floor(random() * 4) : pick < 0.62 ? 2 + Math.floor(random() * 3) : pick < 0.85 ? 2 : 1;
    const ring = pick < 0.34;
    const r = ring ? 1.72 : Math.max(0.78, size * 0.42);
    let room = true;
    for (let dx = -1; dx <= 1 && room; dx++) for (let dz = -1; dz <= 1 && room; dz++) for (const o of groups.get(key(x + dx * cell, z + dz * cell)) ?? []) if (Math.hypot(o.x - x, o.z - z) < o.r + r + 0.12) room = false;
    if (!room || away - r < clear) continue;
    const k = key(x, z);
    groups.set(k, [...(groups.get(k) ?? []), { x, z, r }]);
    const facing = Math.atan2(-x, -z) + (random() - 0.5) * 2.2;
    for (let n = 0; n < size; n++) {
      if (ring) {
        const spoke = facing + ((n + (random() - 0.5) * 0.3) / size) * Math.PI * 2;
        const out1 = 0.98 + random() * 0.16;
        spots.push([x + Math.sin(spoke) * out1, z + Math.cos(spoke) * out1, spoke]);
      } else {
        const side = (n - (size - 1) / 2) * (size === 2 ? 0.74 : 0.82);
        const up = (random() - 0.5) * 0.3;
        // Two who lie side by side sometimes lie head to toe.
        spots.push([x + Math.cos(facing) * side + Math.sin(facing) * up, z - Math.sin(facing) * side + Math.cos(facing) * up, facing + (random() - 0.5) * 0.22 + (size === 2 && n === 1 && pick > 0.8 ? Math.PI : 0)]);
      }
    }
  }
  spots.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
  for (let i = 0; i < count; i++) out.set([spots[i][0], 0, spots[i][1], spots[i][2]], i * 4);
  return out;
}
