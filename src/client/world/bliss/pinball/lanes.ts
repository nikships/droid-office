import * as THREE from 'three';
import { BALL, FORK, rolled, type Branch } from './path';

const RINGS = 260;
/** From the middle of a track to its rail. */
const HALF = 1.5;
const PROFILE: readonly (readonly [side: number, up: number])[] = [
  [-HALF, 0.42],
  [-HALF + 0.14, 0.5],
  [-HALF + 0.28, 0.4],
  [-HALF + 0.36, 0.08],
  [-0.5, 0],
  [0.5, 0],
  [HALF - 0.36, 0.08],
  [HALF - 0.28, 0.4],
  [HALF - 0.14, 0.5],
  [HALF, 0.42],
  [HALF - 0.1, -0.16],
  [-HALF + 0.1, -0.16],
  [-HALF, 0.42],
];

/** A track laid exactly under the ball. `aAlong` is the beat it is passed on, and how far across it is from -1 to 1. */
export function lane(branch: Branch, from: number = FORK.from + 0.02, until: number = FORK.until - 0.02, half = HALF): THREE.BufferGeometry {
  const at: number[] = [];
  const along: number[] = [];
  const index: number[] = [];
  const here = new THREE.Vector3();
  const next = new THREE.Vector3();
  const up = new THREE.Vector3();
  const side = new THREE.Vector3();
  const n = PROFILE.length;
  for (let i = 0; i <= RINGS; i++) {
    const beat = THREE.MathUtils.lerp(from, until, i / RINGS);
    rolled(Math.min(until, beat + 0.004), next, branch);
    rolled(beat - 0.004, here, branch);
    const dir = next.clone().sub(here).normalize();
    rolled(beat, here, branch, up);
    side.crossVectors(dir, up).normalize();
    up.crossVectors(side, dir).normalize();
    here.addScaledVector(up, -BALL);
    // Where it runs flat it would lie in the table itself, and the two would flicker.
    here.y = Math.max(here.y, 0.04);
    PROFILE.forEach(([x, y], k) => {
      at.push(
        ...here
          .clone()
          .addScaledVector(side, (x * half) / HALF)
          .addScaledVector(up, y)
          .toArray(),
      );
      along.push(beat, x / HALF);
      if (i < RINGS && k < n - 1) {
        const v = i * n + k;
        index.push(v, v + n, v + 1, v + 1, v + n, v + n + 1);
      }
    });
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  out.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 2));
  out.setIndex(index);
  out.computeVertexNormals();
  return out;
}

/** The big jump has a track up to its highest point, and nothing at all after that. */
export const CREST = 0.53;
/** Where it needs holding up, and how high it is there. */
export function props(): THREE.Vector3[] {
  return [0.32, CREST - 0.03].map((x) => {
    const p = rolled(THREE.MathUtils.lerp(FORK.from, FORK.until, x), new THREE.Vector3(), 'leap');
    return p.setY(p.y - BALL - 0.1);
  });
}
