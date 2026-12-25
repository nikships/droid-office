import * as THREE from 'three';
import { toon } from '../../toon';

/** Its radius, and half its straight part. */
export const LAST = { radius: 0.045, half: 0.065 } as const;
/** The last white pill, as it is left on the jukebox. */
export function whitePill(): THREE.Group {
  const pill = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(LAST.radius, LAST.half * 2, 10, 28), toon('#fff8ea', { finish: 'paint', emissive: '#b3aa9c' }));
  const band = new THREE.Mesh(new THREE.TorusGeometry(LAST.radius + 0.0006, 0.0014, 6, 32).rotateX(Math.PI / 2), toon('#c9b48f', { emissive: '#5c4f3a' }));
  return pill.add(body, band);
}

/** Lays a pill on top of something, at its front edge where it can be seen from below, in that thing's own metres. */
export function layOn(on: THREE.Object3D, pill: THREE.Object3D) {
  const under = new THREE.Box3();
  const part = new THREE.Box3();
  on.updateWorldMatrix(true, true);
  on.traverse((node) => {
    if (node instanceof THREE.Mesh && node.parent?.name !== NAME) under.union(part.setFromObject(node));
  });
  // Lying down, and turned so that its long side shows from the front and from the corner.
  pill.rotation.set(Math.PI / 2, 0, 1.1);
  under.applyMatrix4(on.matrixWorld.clone().invert());
  pill.position.set((under.min.x + under.max.x) / 2, under.max.y + LAST.radius, THREE.MathUtils.lerp(under.min.z, under.max.z, 0.8));
}

export const NAME = 'white-pill';
/** Leave one white pill there for the rest of the session. Asking twice leaves one. */
export function leavePill(on: THREE.Object3D) {
  if (on.getObjectByName(NAME)) return;
  const pill = whitePill();
  pill.name = NAME;
  layOn(on, pill);
  on.add(pill);
  pill.updateMatrixWorld(true);
  // The office freezes its furniture; this never moves either.
  pill.traverse((node) => void (node.matrixAutoUpdate = false));
}
