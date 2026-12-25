import * as THREE from 'three';
import { ramp } from '../score';
import { mix } from '../stage/kit';
import { PAIRS, PILLS, pillBobs, pillLean, pillsCome } from './forms';
import { F } from './when';

const COATS = { red: '#c80a08', blue: '#0a2ca8', pale: '#ecd9b8' } as const;
/** Seconds the two halves take to be gone once somebody has broken it. */
const GONE = 1.5;

/** The middle of one of the four pills, `them` being about where the owner is. */
export function pillAt(n: number, time: number, them: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const { side, way } = PAIRS[n];
  return out.set(way * side * PILLS.aside, pillBobs(side, time), way * pillsCome(time)).add(them);
}

/** What the flock closes in on: a gelatin capsule inside each of the pills, so that nobody sees through one. Broken, it comes apart. */
export function buildShells() {
  const points = [new THREE.Vector2(PILLS.radius, 0), new THREE.Vector2(PILLS.radius, PILLS.half)];
  for (let i = 1; i <= 10; i++) {
    const a = (i / 10) * (Math.PI / 2);
    points.push(new THREE.Vector2(Math.max(0, Math.cos(a) * PILLS.radius), PILLS.half + Math.sin(a) * PILLS.radius));
  }
  const half = new THREE.LatheGeometry(points, 40);
  const material = new THREE.MeshStandardMaterial({ roughness: 0.3, envMapIntensity: 0.9, side: THREE.DoubleSide });
  const mesh = new THREE.InstancedMesh(half, material, PAIRS.length * 2);
  mesh.frustumCulled = false;
  const color = new THREE.Color();
  for (const [n, { which }] of PAIRS.entries()) {
    mesh.setColorAt(n * 2, color.set(COATS[which]));
    mesh.setColorAt(n * 2 + 1, color.set(COATS.pale));
  }
  const seat = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const tumble = new THREE.Quaternion();
  const spot = new THREE.Vector3();
  const size = new THREE.Vector3();
  const Y = new THREE.Vector3(0, 1, 0);
  const X = new THREE.Vector3(1, 0, 0);
  return {
    mesh,
    update(time: number, them: THREE.Vector3, broke: readonly number[]) {
      const grown = ramp(time, F.red - 0.75, F.red + 0.15) * (1 - ramp(time, F.im - 0.15, F.im + 0.4));
      mesh.visible = grown > 0.001;
      if (!mesh.visible) return;
      for (const [n, { side, way }] of PAIRS.entries()) {
        pillAt(n, time, them, at);
        const lean = pillLean(side, time);
        axis.set(-Math.sin(lean) * way, Math.cos(lean), 0);
        const gone = 1 - Math.exp(-2.6 * broke[n]);
        for (const end of [0, 1]) {
          const out = end ? -1 : 1;
          turn.setFromUnitVectors(Y, spot.copy(axis).multiplyScalar(out));
          if (broke[n] > 0) turn.multiply(tumble.setFromAxisAngle(X, 2.4 * gone * (n % 2 ? 1 : -1)));
          const left = grown * (1 - ramp(broke[n], GONE * 0.35, GONE));
          mesh.setMatrixAt(n * 2 + end, seat.compose(spot.copy(at).addScaledVector(axis, out * 58 * gone), turn, size.setScalar(left > 0 ? mix(0.2, 0.985, left) : 0)));
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
