/** The one length of wire, in metres. Every drawing is made of all of it. */
export const LENGTH = 160;
export const POINTS = 12800;
export const STEP = LENGTH / (POINTS - 1);
/** Half the wire's thickness. A line along the floor has its centre this high. */
export const GAUGE = 0.036;

/** A shape the wire can take: which way it heads at every point along it, and where that leaves it. */
export type Drawing = {
  /** Heading in the plane of the picture, unwrapped, in radians. */
  heading: Float32Array;
  /** Lean out of the picture towards +z, in radians. */
  lean: Float32Array;
  places: Float32Array;
};

const TAU = Math.PI * 2;
const sums = new Float64Array(POINTS + 1);

/** `Math.hypot` guards against overflow and is several times slower, which shows over thousands of points a frame. */
export const long = (x: number, y: number, z = 0) => Math.sqrt(x * x + y * y + z * z);

/** A moving average, `reach` points to each side, twice over. */
export function soften(data: Float32Array | Float64Array, reach: number) {
  const count = data.length;
  const r = Math.min(Math.round(reach), (count - 1) >> 1);
  if (r < 1) return;
  const share = 1 / (2 * r + 1);
  for (let pass = 0; pass < 2; pass++) {
    let sum = 0;
    for (let i = 0; i < count; i++) sums[i + 1] = sum += data[i];
    for (let i = 0; i < r; i++) {
      const wide = 1 / (2 * i + 1);
      data[i] = sums[2 * i + 1] * wide;
      data[count - 1 - i] = (sum - sums[count - 1 - 2 * i]) * wide;
    }
    for (let i = r; i < count - r; i++) data[i] = (sums[i + r + 1] - sums[i - r]) * share;
  }
}

/** Lay the wire along a path of any spacing. `path` must be `LENGTH` long; `radius` is the tightest bend it can take. */
export function drawing(path: Float32Array, radius: number): Drawing {
  const count = path.length / 3;
  const run = new Float64Array(count);
  for (let i = 1; i < count; i++) run[i] = run[i - 1] + Math.hypot(path[i * 3] - path[i * 3 - 3], path[i * 3 + 1] - path[i * 3 - 2], path[i * 3 + 2] - path[i * 3 - 1]);
  const places = new Float32Array(POINTS * 3);
  const total = run[count - 1];
  for (let i = 0, j = 1; i < POINTS; i++) {
    const at = (i / (POINTS - 1)) * total;
    while (j < count - 1 && run[j] < at) j++;
    const k = run[j] > run[j - 1] ? (at - run[j - 1]) / (run[j] - run[j - 1]) : 0;
    for (let axis = 0; axis < 3; axis++) places[i * 3 + axis] = path[j * 3 - 3 + axis] + (path[j * 3 + axis] - path[j * 3 - 3 + axis]) * k;
  }
  const heading = new Float32Array(POINTS);
  const lean = new Float32Array(POINTS);
  let last = 0;
  for (let i = 0; i < POINTS - 1; i++) {
    const x = places[i * 3 + 3] - places[i * 3];
    const y = places[i * 3 + 4] - places[i * 3 + 1];
    const z = places[i * 3 + 5] - places[i * 3 + 2];
    const flat = Math.hypot(x, y);
    if (flat > 1e-3 * STEP) {
      const turn = Math.atan2(y, x) - last;
      last += turn - TAU * Math.round(turn / TAU);
    }
    heading[i] = last;
    lean[i] = Math.atan2(z, flat);
  }
  heading[POINTS - 1] = heading[POINTS - 2];
  lean[POINTS - 1] = lean[POINTS - 2];
  soften(heading, radius / STEP);
  soften(lean, radius / STEP);
  const drawn = { heading, lean, places: new Float32Array(POINTS * 3) };
  follow(heading, lean, places, drawn.places);
  return drawn;
}

/** How far off the wire is, at one point in every `COARSE`. It is only ever looked at over most of a metre. */
const COARSE = 4;
const drift = [0, 1, 2].map(() => new Float64Array(POINTS / COARSE + 1));
const heads = new Float32Array(POINTS);
const leans = new Float32Array(POINTS);
/** How far apart, in metres, the wire is pulled back towards where it ought to be. Shorter than this it bends as it likes. */
const PULL = 0.7;

/**
 * Walk the wire from its headings, then pull it bodily towards `goal` and walk it again.
 * Every step is exactly `STEP` long, so whatever the goal the wire keeps its length.
 */
function follow(heading: Float32Array, lean: Float32Array, goal: Float32Array, out: Float32Array, passes = 2) {
  for (let i = 0; i < POINTS - 1; i++) {
    const flat = Math.cos(lean[i]) * STEP;
    out[i * 3 + 3] = out[i * 3] + Math.cos(heading[i]) * flat;
    out[i * 3 + 4] = out[i * 3 + 1] + Math.sin(heading[i]) * flat;
    out[i * 3 + 5] = out[i * 3 + 2] + Math.sin(lean[i]) * STEP;
  }
  const [ax, ay, az] = drift;
  for (let pass = 0; pass < passes; pass++) {
    let [mx, my, mz] = [0, 0, 0];
    for (let axis = 0; axis < 3; axis++) {
      const d = drift[axis];
      for (let j = 0; j < d.length; j++) {
        const n = Math.min(j * COARSE, POINTS - 1) * 3 + axis;
        d[j] = goal[n] - out[n];
      }
      soften(d, PULL / STEP / COARSE / (pass + 1));
    }
    let px = out[0] + ax[0];
    let py = Math.max(GAUGE, out[1] + ay[0]);
    let pz = out[2] + az[0];
    out[0] = px;
    out[1] = py;
    out[2] = pz;
    for (let i = 1; i < POINTS; i++) {
      const n = i * 3;
      const j = (i / COARSE) | 0;
      const t = i / COARSE - j;
      const x = out[n] + ax[j] + (ax[j + 1] - ax[j]) * t;
      const y = Math.max(GAUGE, out[n + 1] + ay[j] + (ay[j + 1] - ay[j]) * t);
      const z = out[n + 2] + az[j] + (az[j + 1] - az[j]) * t;
      const k = STEP / (long(x - px, y - py, z - pz) || STEP);
      out[n] = out[n - 3] + (x - px) * k;
      out[n + 1] = out[n - 2] + (y - py) * k;
      out[n + 2] = out[n - 1] + (z - pz) * k;
      px = x;
      py = y;
      pz = z;
      mx += goal[n] - out[n];
      my += goal[n + 1] - out[n + 1];
      mz += goal[n + 2] - out[n + 2];
    }
    for (let n = 0; n < out.length; n += 3) {
      out[n] += mx / POINTS;
      out[n + 1] += my / POINTS;
      out[n + 2] += mz / POINTS;
    }
  }
}

/** The least turn that takes one drawing's heading to another's. It changes its mind about which way round only when it must. */
export function turnBetween(a: Drawing, b: Drawing): Float32Array {
  const turn = new Float32Array(POINTS);
  let round = -TAU * Math.round((b.heading[0] - a.heading[0]) / TAU);
  for (let i = 0; i < POINTS; i++) {
    const raw = b.heading[i] - a.heading[i];
    if (Math.abs(raw + round) > Math.PI * 1.4) round = -TAU * Math.round(raw / TAU);
    turn[i] = raw + round;
  }
  return turn;
}

export type Bend = {
  from: Drawing;
  to: Drawing;
  turn: Float32Array;
  /** 0 to 1 at a point `s` (0 to 1) along the wire. Past 1 it bends too far, which is what a spring does. */
  at(s: number): number;
  /** Metres the wire rises off the picture half way. */
  hop?: number;
  /** Metres it comes forward half way, so strands pass in front of each other. */
  forward?: number;
};
/** Extra heading at a point, for a pluck running along the wire. */
export type Pluck = (s: number) => number;

const goals = new Float32Array(POINTS * 3);

export function bend(out: Float32Array, { from, to, turn, at, hop = 0, forward = 0 }: Bend, pluck?: Pluck) {
  let busy = 0;
  let exact: Drawing | null = from;
  for (let i = 0; i < POINTS; i++) {
    const k = at(i / (POINTS - 1));
    if (k !== 0 && exact === from) exact = i === 0 && k === 1 ? to : null;
    else if (k !== 1 && exact === to) exact = null;
    const mid = Math.max(0, 4 * k * (1 - k));
    busy = Math.max(busy, mid);
    heads[i] = from.heading[i] + turn[i] * k;
    leans[i] = from.lean[i] + (to.lean[i] - from.lean[i]) * k;
    const n = i * 3;
    const [a, b] = [from.places, to.places];
    goals[n] = a[n] + (b[n] - a[n]) * k;
    goals[n + 1] = a[n + 1] + (b[n + 1] - a[n + 1]) * k + mid * hop;
    goals[n + 2] = a[n + 2] + (b[n + 2] - a[n + 2]) * k + mid * forward;
  }
  if (exact && !pluck) {
    out.set(exact.places);
    return;
  }
  // Where the two shapes disagree about which way round to go, the wire makes a loop, and a loop needs room.
  soften(heads, (busy * 0.09) / STEP);
  soften(leans, (busy * 0.09) / STEP);
  if (pluck) for (let i = 0; i < POINTS; i++) heads[i] += pluck(i / (POINTS - 1));
  follow(heads, leans, goals, out);
}

/** Across-the-wire directions that never twist, for wrapping a tube around it. Four numbers a point. */
export function wrap(places: Float32Array, across: Float32Array) {
  let nx = 0;
  let ny = 0;
  let nz = 1;
  for (let i = 0; i < POINTS; i++) {
    const a = Math.max(0, i - 1) * 3;
    const b = Math.min(POINTS - 1, i + 1) * 3;
    let tx = places[b] - places[a];
    let ty = places[b + 1] - places[a + 1];
    let tz = places[b + 2] - places[a + 2];
    const length = long(tx, ty, tz) || 1;
    tx /= length;
    ty /= length;
    tz /= length;
    const along = nx * tx + ny * ty + nz * tz;
    nx -= along * tx;
    ny -= along * ty;
    nz -= along * tz;
    let size = long(nx, ny, nz);
    if (size < 1e-3) {
      nx = ty;
      ny = -tx;
      nz = 0;
      size = Math.hypot(nx, ny) || 1;
    }
    nx /= size;
    ny /= size;
    nz /= size;
    across[i * 4] = nx;
    across[i * 4 + 1] = ny;
    across[i * 4 + 2] = nz;
  }
}

/** Drawn length, for checks. */
export function lengthOf(places: Float32Array): number {
  let sum = 0;
  for (let i = 1; i < POINTS; i++) sum += Math.hypot(places[i * 3] - places[i * 3 - 3], places[i * 3 + 1] - places[i * 3 - 2], places[i * 3 + 2] - places[i * 3 - 1]);
  return sum;
}
