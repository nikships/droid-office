import * as THREE from 'three';
import { TURNS, type Way } from './way';

/** The beats on which the bow is begun, pulled tight and undone. */
export const TIED = { gather: 25.4, tight: TURNS.tight, open: TURNS.undone } as const;
/** The bow, facing whoever comes down the way. Its shape was drawn for a size of 1. */
export type Bow = { center: THREE.Vector3; size: number };
export const bowOf = (way: Way): Bow => ({ center: way.at(TURNS.through, new THREE.Vector3()).add(new THREE.Vector3(0, 1.4, 0)), size: 0.56 * way.scale });

/** How far the loops have sprung open: pulled tight on the kick, then ringing. */
export function sprung(beat: number): number {
  const x = Math.max(0, beat - TIED.tight);
  return THREE.MathUtils.smoothstep(beat, TIED.tight - 0.35, TIED.tight) + 0.2 * Math.exp(-2 * x) * Math.sin(7 * x) * Math.min(1, x * 8);
}
/** How far the finished bow has been drawn aside. */
export const drawn = (beat: number) => THREE.MathUtils.clamp((beat - TIED.open) / 2.1, 0, 1) ** 1.8;
/** How far each half goes, at a size of 1. */
export const ASIDE = 258;
/** Its loops come forward by this much at their far ends, so that whoever flies in is in its arms. */
export const BEND = 205;
/** Half its width, at a size of 1. */
export const REACH = 158;
/** The upper edge of a loop, for anybody who wants to stand on it. `p` is 0 at the knot and 0.5 at the far end. */
export function perch({ center, size }: Bow, side: 1 | -1, p: number, beat: number, out: THREE.Vector3): THREE.Vector3 {
  const around = 2 * Math.PI * p;
  const reach = Math.sin(Math.PI * p) ** 0.72;
  const puff = sprung(beat);
  const wide = 31 * THREE.MathUtils.lerp(0.2, 1, reach ** 1.35);
  const across = new THREE.Vector3(-side * 0.18, 0.84, 0.5 * Math.cos(around * 0.5)).normalize();
  out.set(side * REACH * reach * THREE.MathUtils.lerp(0.55, 1, puff), (44 * Math.sin(around) * (0.35 + 0.65 * reach) + 24 * reach) * THREE.MathUtils.lerp(1.5, 1, puff), 6 - 30 * Math.sin(around)).addScaledVector(across, wide);
  out.z += BEND * (out.x / REACH) ** 2;
  out.multiplyScalar(size).add(center);
  out.x += side * drawn(beat) * ASIDE * size;
  return out;
}
