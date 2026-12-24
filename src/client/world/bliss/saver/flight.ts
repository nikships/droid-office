import * as THREE from 'three';

/** Where the camera is on a beat of the act, what it looks at, its lens, and how far it banks. */
export type Key = { beat: number; at: readonly [number, number, number]; to: readonly [number, number, number]; fov: number; roll?: number };
export type Flight = { at(beat: number, out: THREE.Vector3): THREE.Vector3; to(beat: number, out: THREE.Vector3): THREE.Vector3; fov(beat: number): number; roll(beat: number): number };

/** One smooth path through every key, exactly on its beat. */
export function flight(keys: readonly Key[]): Flight {
  const rows = keys.map(({ at, to, fov, roll = 0 }) => [...at, ...to, fov, roll]);
  const slope = (i: number, c: number) => {
    const a = Math.max(0, i - 1);
    const b = Math.min(keys.length - 1, i + 1);
    return (rows[b][c] - rows[a][c]) / (keys[b].beat - keys[a].beat);
  };
  const read = (beat: number, c: number) => {
    let i = 0;
    while (i < keys.length - 2 && beat >= keys[i + 1].beat) i++;
    const span = keys[i + 1].beat - keys[i].beat;
    const x = THREE.MathUtils.clamp((beat - keys[i].beat) / span, 0, 1);
    const xx = x * x;
    const xxx = xx * x;
    return (2 * xxx - 3 * xx + 1) * rows[i][c] + (xxx - 2 * xx + x) * span * slope(i, c) + (3 * xx - 2 * xxx) * rows[i + 1][c] + (xxx - xx) * span * slope(i + 1, c);
  };
  return {
    at: (beat, out) => out.set(read(beat, 0), read(beat, 1), read(beat, 2)),
    to: (beat, out) => out.set(read(beat, 3), read(beat, 4), read(beat, 5)),
    fov: (beat) => read(beat, 6),
    roll: (beat) => read(beat, 7),
  };
}

/** Time that leans into every beat: fastest on the kick, slowest just before the next, never backwards. */
export const surge = (beat: number, amount: number) => beat + (amount * Math.sin(2 * Math.PI * beat)) / (2 * Math.PI);
