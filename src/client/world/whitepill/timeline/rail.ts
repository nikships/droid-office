import * as THREE from 'three';
import type { Deed } from '../../concert/owner';
import { sung, timeOfBar } from '../score';

/** The one good branch, as a line to stand on. Everything about the ride is worked out from the time alone. */

/** Metres a second along it: feeling the way in the dark, once it has caught light, and off the end. */
const DARK = 6;
export const FAST = 44;
export const OFF = 17;
/** And for whoever asked for less motion, all the way. */
const CALM = 13;

export const T = {
  start: timeOfBar(66.5),
  /** The kick comes back, and with it the light. */
  light: timeOfBar(67),
  mine: sung('Darkest timeline', 'mine'),
  baby: sung("Don't worry", 'baby'),
  /** The last note, and the end of the line. */
  off: sung("Don't worry", 'aligned'),
  end: timeOfBar(69),
};
const PICKUP = 0.6;
const CLIMB = 0.42;
/** Metres along it where they come in. */
const IN = 5;

const { min, max, abs, exp, sin, PI } = Math;
/** How far a speed that eases in from `a` over `d` seconds has got, as seconds at full speed. */
const eased = (t: number, a: number, d: number) => {
  const u = min(1, max(0, (t - a) / d));
  return d * (u ** 3 - u ** 4 / 2) + max(0, t - a - d);
};

/** Metres along the rail at a time in the song. */
export function metres(time: number, soft: boolean): number {
  const t = max(time, T.start - 2);
  if (soft) return IN + DARK * (t - T.start) + (CALM - DARK) * eased(t, T.light, 1);
  return IN + DARK * (t - T.start) + (FAST - DARK) * eased(t, T.light, PICKUP) - (FAST - OFF) * eased(t, T.off - CLIMB, CLIMB);
}
export const LENGTH = metres(T.off, false);

// Out along the bough, up through the crown, over the top, down through the middle of it and up off the end.
const SHAPE = [
  [0, 0, 9],
  [0, 0, -2],
  [0, 0.4, -14],
  [5, 3, -30],
  [12, 10, -45],
  [8, 19, -62],
  [-5, 25, -76],
  [-19, 25, -88],
  [-26, 17, -101],
  [-21, 8, -115],
  [-7, 4, -127],
  [7, 6, -137],
  [15, 13, -144],
  [18, 25, -148],
] as const;
const rough = new THREE.CatmullRomCurve3(
  SHAPE.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
  false,
  'centripetal',
);
rough.arcLengthDivisions = 600;
const STEP = 0.25;
const COUNT = Math.ceil(LENGTH / STEP) + 1;
const points = (() => {
  const scale = LENGTH / rough.getLength();
  const out = new Float32Array(COUNT * 3);
  for (let i = 0; i < COUNT; i++)
    rough
      .getPointAt(min(1, (i * STEP) / LENGTH))
      .multiplyScalar(scale)
      .toArray(out, i * 3);
  return out;
})();

export function railAt(s: number, out: THREE.Vector3): THREE.Vector3 {
  const f = min(COUNT - 1.001, max(0, s / STEP));
  const i = Math.floor(f) * 3;
  const k = f - Math.floor(f);
  return out.set(points[i] + (points[i + 3] - points[i]) * k, points[i + 1] + (points[i + 4] - points[i + 1]) * k, points[i + 2] + (points[i + 5] - points[i + 2]) * k);
}

export type Frame = { at: THREE.Vector3; ahead: THREE.Vector3; side: THREE.Vector3; up: THREE.Vector3 };
export const frame = (): Frame => ({ at: new THREE.Vector3(), ahead: new THREE.Vector3(), side: new THREE.Vector3(), up: new THREE.Vector3() });
const UP = new THREE.Vector3(0, 1, 0);
const back = new THREE.Vector3();
/** The rail at `s` metres: where it is, where it goes, and what is to the right of it and above it. */
export function frameAt(s: number, out: Frame): Frame {
  const inside = min(LENGTH - 1, max(1, s));
  railAt(inside + 1, out.ahead)
    .sub(railAt(inside - 1, back))
    .normalize();
  railAt(s, out.at);
  out.side.crossVectors(out.ahead, UP).normalize();
  out.up.crossVectors(out.side, out.ahead);
  return out;
}

/** Where the good branch has snapped: metres along it to the middle of each gap, one to a word. */
export const GAPS = [T.mine, sung("Don't worry", 'worry'), T.baby].map((time) => metres(time, false));
export const GAP = 5;
/** Nobody is ever dropped: over a gap they sink a little and the far end catches their boots. */
export function dip(s: number): number {
  let low = 0;
  for (const gap of GAPS) {
    const u = (s - gap) / GAP;
    if (abs(u) < 1) low = -0.6 * (1 - u * u) ** 2;
  }
  return low;
}

export const HOP = 0.62;
export const HIGH = 1.8;
/** Metres off the rail, for a hop that began at `since`. */
export function hopping(time: number, since: number | undefined, soft: boolean): number {
  const u = since === undefined ? 1 : (time - since) / HOP;
  return u <= 0 || u >= 1 ? 0 : (soft ? 0.7 : HIGH) * 4 * u * (1 - u);
}
/** Feet above or below the line, hop and gap together. */
export function height(s: number, hop: number): number {
  const k = min(1, hop / 1.3);
  return hop + dip(s) * (1 - k * k * (3 - 2 * k));
}

/** Which way they lean, -1 to 1, from every change of mind so far. */
export function leaning(turns: readonly Deed[], time: number): number {
  let lean = 0;
  let to = 0;
  let last = 0;
  const settle = (until: number) => (lean = to + (lean - to) * exp(-6.5 * max(0, until - last)));
  for (const turn of turns) {
    if (turn.time > time) break;
    settle(turn.time);
    to = turn.strength;
    last = turn.time;
  }
  return settle(time);
}
/** How far a full lean takes their feet round the rail, and their head out over the drop. */
export const OUT = 1.05;
export const outward = (lean: number) => sin((lean * PI) / 2) * OUT;

const riders = Array.from({ length: Math.floor(LENGTH / 2) + 1 }, (_, i) => {
  const at = railAt(i * 2, new THREE.Vector3());
  return at.setY(at.y + 1.1);
});
/** The nearest metre of the ride to a point, and how far a body on it stays from there. */
export function nearest(point: THREE.Vector3): { s: number; away: number } {
  let best = Infinity;
  let s = 0;
  for (const [i, rider] of riders.entries()) {
    const d = rider.distanceToSquared(point);
    if (d < best) [best, s] = [d, i * 2];
  }
  return { s, away: Math.sqrt(best) };
}

/** How much of the line is alight: metres along it to the back edge of the light and to the front. */
export function lit(time: number, soft: boolean): readonly [from: number, to: number] {
  const from = metres(T.light, soft) + 4;
  const t = max(0, time - T.light);
  return t ? [from - 45 * t, min(from + 75 * t, metres(time, soft) + 34)] : [from, from];
}
