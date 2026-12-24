import * as THREE from 'three';
import { ramp } from '../score';

export const { sin, cos, abs, min, max, exp, PI, floor, sqrt } = Math;

/** 0 to 1 over `length` seconds from `at`. */
export const after = (time: number, at: number, length: number) => max(0, min(1, (time - at) / length));
export const ease = (time: number, at: number, length: number) => ramp(time, at, at + length);
/** A struck spring: 1 at rest, ringing after `at`. */
export const ring = (time: number, at: number, rate = 9, decay = 4) => (time < at ? 0 : sin((time - at) * rate) * exp(-(time - at) * decay));

export type Key = { at: number; from: readonly [number, number, number]; to: readonly [number, number, number]; fov?: number; roll?: number; hold?: boolean };

/** A camera move through keys, smooth in position and speed. `hold` brings it to rest there. */
export function track(keys: readonly Key[]) {
  const rows = keys.map((k) => [...k.from, ...k.to, k.fov ?? 40, k.roll ?? 0]);
  const slope = rows.map((row, i) => {
    if (keys[i].hold || i === 0 || i === rows.length - 1) return row.map(() => 0);
    const before = keys[i].at - keys[i - 1].at;
    const next = keys[i + 1].at - keys[i].at;
    // Monotone tangents: the camera never overshoots a key and drifts back.
    return row.map((value, c) => {
      const a = (value - rows[i - 1][c]) / before;
      const b = (rows[i + 1][c] - value) / next;
      if (a * b <= 0) return 0;
      const w1 = 2 * next + before;
      const w2 = next + 2 * before;
      return (w1 + w2) / (w1 / a + w2 / b);
    });
  });
  const look = new THREE.Vector3();
  return (time: number, camera: THREE.PerspectiveCamera) => {
    let i = 0;
    while (i < keys.length - 2 && time >= keys[i + 1].at) i++;
    const span = keys[i + 1].at - keys[i].at;
    const u = max(0, min(1, (time - keys[i].at) / span));
    const [a, b] = [(1 + 2 * u) * (1 - u) ** 2, u * u * (3 - 2 * u)];
    const [c, d] = [u * (1 - u) ** 2 * span, u * u * (u - 1) * span];
    const v = rows[i].map((value, n) => value * a + rows[i + 1][n] * b + slope[i][n] * c + slope[i + 1][n] * d);
    camera.position.set(v[0], v[1], v[2]);
    camera.lookAt(look.set(v[3], v[4], v[5]));
    camera.rotateZ(v[7]);
    return v[6];
  };
}
