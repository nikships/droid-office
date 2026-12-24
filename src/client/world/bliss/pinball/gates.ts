import * as THREE from 'three';
import { sweep } from './forge';
import { FORK, LAUNCH, rolled } from './path';

/** The hoops over the road, by the beat the ball goes through them: between the hits, never on one. */
export const GATES = [8.62, 8.8, 9.25, 9.75, 12.25, 12.45, 12.65, 13.4, 13.6, 14.3, 14.46] as const;
/** Half as wide as a hoop is, and how high it stands. */
const [HALF, HIGH] = [4.3, 5.2] as const;

const heading = (beat: number, out: THREE.Vector3) =>
  out
    .copy(rolled(beat + 0.02, new THREE.Vector3()))
    .sub(rolled(beat - 0.02, new THREE.Vector3()))
    .setY(0)
    .normalize();

/** One hoop, round at the top, as a tube of light. */
function hoop(): THREE.BufferGeometry {
  const path: THREE.Vector3[] = [new THREE.Vector3(-HALF, 0, 0), new THREE.Vector3(-HALF, HIGH - HALF * 0.8, 0)];
  for (let i = 1; i < 28; i++) {
    const a = Math.PI * (1 - i / 28);
    path.push(new THREE.Vector3(Math.cos(a) * HALF, HIGH - HALF * 0.8 + Math.sin(a) * HALF * 0.8, 0));
  }
  path.push(new THREE.Vector3(HALF, HIGH - HALF * 0.8, 0), new THREE.Vector3(HALF, 0, 0));
  const points = new THREE.CatmullRomCurve3(path, false, 'centripetal');
  return new THREE.TubeGeometry(points, 72, 0.2, 10);
}

/** Every hoop in one geometry. `aGate` is the beat it is passed on, and which one it is. */
export function gates(): THREE.InstancedBufferGeometry {
  const one = hoop();
  const out = new THREE.InstancedBufferGeometry();
  out.index = one.index;
  out.setAttribute('position', one.attributes.position);
  out.setAttribute('normal', one.attributes.normal);
  const place: number[] = [];
  const when: number[] = [];
  const at = new THREE.Vector3();
  const way = new THREE.Vector3();
  GATES.forEach((beat, i) => {
    rolled(beat, at);
    heading(beat, way);
    place.push(at.x, at.z, way.x, way.z);
    when.push(beat, i);
  });
  out.setAttribute('aPlace', new THREE.InstancedBufferAttribute(new Float32Array(place), 4));
  out.setAttribute('aGate', new THREE.InstancedBufferAttribute(new Float32Array(when), 2));
  out.instanceCount = GATES.length;
  return out;
}

/** The chrome rails down both sides of the road, wherever it runs straight enough and nothing it hits is in the way. */
export function rails(): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const at = new THREE.Vector3();
  const way = new THREE.Vector3();
  const tube = Array.from({ length: 9 }, (_, i) => [0.13 * Math.cos((i / 8) * Math.PI * 2), 0.13 * Math.sin((i / 8) * Math.PI * 2)] as const);
  for (const [from, until] of [
    [LAUNCH + 0.52, 8.78],
    [FORK.until + 0.1, 12.72],
    [13.28, 13.72],
  ])
    for (const side of [-1, 1])
      for (const high of [0.7, 1.25]) {
        const path: THREE.Vector3[] = [];
        for (let i = 0; i <= 24; i++) {
          const beat = THREE.MathUtils.lerp(from, until, i / 24);
          rolled(beat, at);
          heading(beat, way);
          // Both ends turn down into the table.
          const end = Math.min(1, Math.min(i, 24 - i) / 2);
          path.push(new THREE.Vector3(at.x + way.z * side * 5, high * end, at.z - way.x * side * 5));
        }
        out.push(sweep(path, tube));
      }
  return out;
}
