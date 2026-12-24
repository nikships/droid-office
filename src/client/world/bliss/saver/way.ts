import * as THREE from 'three';
import { timeOfBeat } from '../score';

/** Seconds to a beat. */
export const BEAT = timeOfBeat(1) - timeOfBeat(0);

/** The beats of the act on which one wonder becomes the next. */
export const TURNS = {
  /** The pipe under the owner's feet has thrown them. */
  thrown: 1,
  /** The flume has them. */
  swallowed: 3.4,
  /** It spits them out over the street. */
  out: 8,
  lands: 10,
  /** Off the edge of the world. */
  edge: 16,
  /** Down on the stairs, and from here a step to a beat. */
  stairs: 19,
  /** The ribbon has them. */
  caught: 23,
  /** Once round, and the bow snaps shut. */
  loop: 25.2,
  tight: 28,
  undone: 30,
  /** Through the knot. */
  through: 32,
} as const;

type Key = readonly [beat: number, x: number, y: number, z: number];

/** How wide the ribbon swings round the way to the bow. */
const SWING = 9;
const KEYS: readonly Key[] = [
  [0, 0, 0, 0],
  [0.5, 0, 3, 0],
  [1, 0, 12, 0],
  [2.2, 0, 29, -12],
  [3.4, 3, 46, -38],
  [4.4, 15, 53, -66],
  [5.4, 29, 46, -93],
  [6.4, 12, 38, -119],
  [7.2, -2, 33, -141],
  [8, 0, 27, -166],
  [9, 0, 18, -187],
  [10, 0, 2.4, -208],
  [11, 0, 2.4, -229],
  [13, 0, 2.4, -270],
  [16, 0, 2.4, -330],
  [17.5, 0, 9, -357],
  [19, 0, -0.5, -382],
  [20, 0, 2.4, -399],
  [21, 0, 5.3, -416],
  [22, 0, 8.2, -433],
  [23, 0, 11.1, -450],
  [24, 0, 20, -467],
  [25.2, 0, 26, -492],
  [25.9, SWING, 26 + SWING, -505],
  [26.6, 0, 26 + 2 * SWING, -519],
  [27.3, -SWING, 26 + SWING, -533],
  [28, 0, 26, -547],
  [29, 0, 27.5, -567],
  [30, 0, 29, -590],
  [31, 0, 30, -618],
  [32, 0, 31, -648],
  [33, 0, 31, -678],
];
/** Reduced motion covers less ground in the same bars, on the same beats. */
const GENTLE = { along: 0.6, across: 0.55, up: 0.75 } as const;

/** The way through all four wonders. It is what carries somebody who does nothing at all; everybody else swings about it. */
export type Way = {
  soft: boolean;
  /** Metres along the ride for each metre of the full one. */
  scale: number;
  at(beat: number, out: THREE.Vector3): THREE.Vector3;
  /** Metres a second. */
  speed(beat: number, out: THREE.Vector3): THREE.Vector3;
  /** The beat on which it passes a place along -z. */
  when(z: number): number;
};

export function buildWay(soft: boolean): Way {
  const keys = soft ? KEYS.map(([beat, x, y, z]): Key => [beat, x * GENTLE.across, beat < 8.5 ? y * GENTLE.up : beat > 25.2 && beat < 28 ? 26 + (y - 26) * GENTLE.across : y, z * GENTLE.along]) : KEYS;
  const slope = (i: number, c: 1 | 2 | 3) => {
    const a = keys[Math.max(0, i - 1)];
    const b = keys[Math.min(keys.length - 1, i + 1)];
    return (b[c] - a[c]) / (b[0] - a[0]);
  };
  const slopes = keys.map((_, i) => [0, slope(i, 1), slope(i, 2), slope(i, 3)]);
  // It starts from rest.
  slopes[0] = [0, 0, 0, 0];
  const find = (beat: number) => {
    let i = 0;
    while (i < keys.length - 2 && beat >= keys[i + 1][0]) i++;
    return i;
  };
  const read = (beat: number, c: 1 | 2 | 3) => {
    const i = find(beat);
    const span = keys[i + 1][0] - keys[i][0];
    const x = THREE.MathUtils.clamp((beat - keys[i][0]) / span, 0, 1);
    const xx = x * x;
    const xxx = xx * x;
    return (2 * xxx - 3 * xx + 1) * keys[i][c] + (xxx - 2 * xx + x) * span * slopes[i][c] + (3 * xx - 2 * xxx) * keys[i + 1][c] + (xxx - xx) * span * slopes[i + 1][c];
  };
  const run = (beat: number, c: 1 | 2 | 3) => {
    if (beat <= 0 || beat >= keys[keys.length - 1][0]) return 0;
    const i = find(beat);
    const span = keys[i + 1][0] - keys[i][0];
    const x = (beat - keys[i][0]) / span;
    const xx = x * x;
    return ((6 * xx - 6 * x) * (keys[i][c] - keys[i + 1][c])) / span + (3 * xx - 4 * x + 1) * slopes[i][c] + (3 * xx - 2 * x) * slopes[i + 1][c];
  };
  return {
    soft,
    scale: soft ? GENTLE.along : 1,
    at: (beat, out) => out.set(read(beat, 1), read(beat, 2), read(beat, 3)),
    speed: (beat, out) => out.set(run(beat, 1), run(beat, 2), run(beat, 3)).divideScalar(BEAT),
    when(z) {
      let low = 0;
      let high = keys[keys.length - 1][0];
      for (let i = 0; i < 30; i++) {
        const middle = (low + high) / 2;
        if (read(middle, 3) > z) low = middle;
        else high = middle;
      }
      return (low + high) / 2;
    },
  };
}
