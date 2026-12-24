import * as THREE from 'three';
import type { Performance } from '../performer';
import { flown, type Lane } from './cascade';
import type { Flight } from './flight';
import type { Run } from './pipes';
import { BOW } from './bow';
import { TAKEOFF, TALL, type Street } from './street';
import { BORE } from './tunnel';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** The one pipe the camera follows. It turns on every beat from two beats before the act to the mouth of the bore. */
export const HERO_PIPE: Run = {
  points: [v(52, 92, 10), v(16, 92, 10), v(16, 74, 10), v(-4, 74, 10), v(-4, 74, -10), v(-4, 54, -10), v(-4, 54, -32), v(-4, 36, -32), v(-4, 36, -52)],
  radius: 1.9,
  color: '#dce8f6',
  from: -2,
};
/** Riding the open end of a pipe while it grows: on top along the level, on the near side going up or down. */
export function astride({ points, radius, from }: Run, beat: number, out: THREE.Vector3): THREE.Vector3 {
  const side = (i: number) => (Math.abs(points[i + 1].y - points[i].y) > 1 ? v(0, 0, 1) : v(0, 1, 0));
  const x = THREE.MathUtils.clamp(beat - from, 0, points.length - 1.001);
  const i = Math.floor(x);
  const run = 1 - (1 - (x - i)) ** 2.4;
  const seat = side(Math.max(0, i - 1))
    .lerp(side(i), THREE.MathUtils.smoothstep(x - i, 0, 0.3))
    .normalize();
  return out.lerpVectors(points[i], points[i + 1], run).addScaledVector(seat, radius + SADDLE);
}
/** It dives off the pipe before the pipe is done, to be in the mouth of the bore ahead of the camera. */
const LEAVES = 5.3;
const LAID = 6;
const MOUTH = 6.4;
const OUT = 8;
/** Its size on the pipe, twice as tall as the pipe is wide, and how high the seat is over it. */
export const RIDER = 4;
const SADDLE = 0.62;
/** Where it comes down for the last time, how tall it is by then, and on which beat it takes off for it. */
const BEYOND = BOW.center.clone().add(v(0, -26, 95));
const KNOT = BOW.center.clone().add(v(0, 21 * BOW.size, 0));
const GIANT = 23;
const LAST = BOW.tight - 2;

export type Turn = { at: THREE.Vector3; yaw: number; pitch: number; scale: number; act: Performance };

/** The headliner's way through the whole act: on the pipe, down the bore, along the avenue, off the edge. */
export function hero(route: Flight, lane: Lane, show: Street) {
  const at = v(0, 0, 0);
  const b = v(0, 0, 0);
  const onPipe = (beat: number, out: THREE.Vector3) => astride(HERO_PIPE, beat, out);
  const inBore = (beat: number, out: THREE.Vector3) => {
    route.at(Math.min(beat + THREE.MathUtils.lerp(0.5, 0.22, THREE.MathUtils.smoothstep(beat, MOUTH, 7.2)), OUT), out);
    out.y -= BORE * 0.93;
    return out;
  };
  const jump = flown(lane, LAST, v(0, 0, 0));
  const place = (beat: number, out: THREE.Vector3) => {
    if (beat < LEAVES) return onPipe(beat, out);
    if (beat < MOUTH) {
      const x = 1 - (1 - (beat - LEAVES) / (MOUTH - LEAVES)) ** 1.6;
      onPipe(LEAVES - 1e-3, out).lerp(inBore(MOUTH, b), x);
      out.y += 7 * x * (1 - x);
      return out;
    }
    if (beat < OUT) return inBore(beat, out);
    if (beat < TAKEOFF) return show.stand(beat, inBore(OUT, b), out);
    if (beat < LAST) return flown(lane, beat, out);
    if (beat > BOW.open) {
      // Off the knot as it opens, and through it ahead of the camera.
      const t = Math.min(1, (beat - BOW.open) / 1.5);
      out.lerpVectors(KNOT, BEYOND, t);
      out.y += 4 * t * (1 - t) * 46;
      return out;
    }
    const x = Math.min(1, (beat - LAST) / (BOW.tight - LAST));
    out.lerpVectors(jump, KNOT, x);
    out.y += 4 * x * (1 - x) * 78;
    return out;
  };
  const next = v(0, 0, 0);
  const step = v(0, 0, 0);
  return {
    place,
    /** Where a camera that rides along should think the headliner is: its way with the corners taken off. */
    smooth(beat: number, out: THREE.Vector3) {
      out.set(0, 0, 0);
      for (let i = -4; i <= 4; i++) out.add(onPipe(Math.min(beat + i * 0.2, LAID), step));
      return out.divideScalar(9);
    },
    turn(beat: number): Turn {
      place(beat, at);
      place(beat + 0.06, next).sub(at);
      const act: Performance =
        beat < LEAVES
          ? { move: 'ride', energy: 1 }
          : beat < MOUTH
            ? { move: 'ride', energy: 1 }
            : beat < OUT
              ? { move: 'ride', energy: 0.8 }
              : beat < BOW.tight
                ? { ...show.dance(beat), energy: 1 }
                : { move: beat < BOW.open ? 'jump' : 'float', was: 'jump', blend: THREE.MathUtils.clamp((beat - BOW.open) * 3, 0, 1), energy: 1 };
      return {
        at,
        yaw: beat < LEAVES ? 0.62 : beat < MOUTH ? THREE.MathUtils.lerp(0.62, Math.PI, (beat - LEAVES) / (MOUTH - LEAVES)) : beat >= BOW.tight ? Math.PI : beat >= OUT && beat < TAKEOFF ? show.facing(beat) : Math.atan2(next.x, next.z),
        pitch: 0,
        scale: THREE.MathUtils.lerp(
          beat < OUT ? THREE.MathUtils.lerp(RIDER, 2.5, THREE.MathUtils.smoothstep(beat, LEAVES - 0.5, MOUTH)) : THREE.MathUtils.lerp(2.5, TALL, THREE.MathUtils.smoothstep(beat, OUT, OUT + 0.85)),
          GIANT,
          THREE.MathUtils.smoothstep(beat, 16.5, BOW.tight - 0.2),
        ),
        act,
      };
    },
  };
}
