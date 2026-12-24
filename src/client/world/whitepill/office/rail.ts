import * as THREE from 'three';
import { lens } from '../act';

/** time, camera x y z, target x y z, vertical field of view */
export type Key = readonly [time: number, x: number, y: number, z: number, tx: number, ty: number, tz: number, fov: number];

const at = new THREE.Vector3();
const to = new THREE.Vector3();
const eye = new THREE.Matrix4();
const up = new THREE.Vector3(0, 1, 0);
const spin = new THREE.Quaternion();

/** A camera move through keys, passing each without stopping. With `held`, it stands at the last key instead. */
export function ride(keys: readonly Key[], time: number, camera: THREE.PerspectiveCamera, held = false) {
  let i = 0;
  while (i < keys.length - 2 && time >= keys[i + 1][0]) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const span = b[0] - a[0];
  const k = held ? Number(time >= b[0]) : THREE.MathUtils.clamp((time - a[0]) / span, 0, 1);
  const slope = (n: number, c: number) => {
    const before = keys[n - 1];
    const after = keys[n + 1];
    // A value that holds between two keys must not swing past them.
    if (!before || !after || before[c] === keys[n][c] || after[c] === keys[n][c]) return 0;
    return (after[c] - before[c]) / (after[0] - before[0]);
  };
  const value = (c: number) => {
    const k2 = k * k;
    const k3 = k2 * k;
    return (2 * k3 - 3 * k2 + 1) * a[c] + (k3 - 2 * k2 + k) * span * slope(i, c) + (3 * k2 - 2 * k3) * b[c] + (k3 - k2) * span * slope(i + 1, c);
  };
  camera.position.set(value(1), value(2), value(3));
  at.copy(camera.position);
  camera.quaternion.setFromRotationMatrix(eye.lookAt(at, to.set(value(4), value(5), value(6)), up));
  lens(camera, value(7));
}

/** Leave from wherever `from` stands and arrive on the current pose. */
export function leave(camera: THREE.PerspectiveCamera, from: THREE.PerspectiveCamera, k: number) {
  if (k >= 1) return;
  camera.position.lerpVectors(from.position, at.copy(camera.position), k);
  camera.quaternion.copy(spin.copy(from.quaternion).slerp(camera.quaternion, k));
  camera.fov = THREE.MathUtils.lerp(from.fov, camera.fov, k);
}

/** Decaying knock, a pure function of the seconds since it. */
export function knock(camera: THREE.PerspectiveCamera, since: number, strength: number) {
  if (since < 0 || since > 1.2) return;
  const k = strength * Math.exp(-6 * since);
  camera.position.y += Math.sin(since * 61) * 0.07 * k;
  camera.position.z += Math.sin(since * 47 + 1) * 0.05 * k;
  camera.rotateZ(Math.sin(since * 53 + 2) * 0.022 * k);
  camera.rotateX(Math.sin(since * 44) * 0.018 * k);
}
