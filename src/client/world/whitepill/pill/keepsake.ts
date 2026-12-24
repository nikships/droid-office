import * as THREE from 'three';
import { toon } from '../../toon';

/** Leave one white pill on top of something, at its front edge where it can be seen from below, for the rest of the session. Asking twice leaves one. */
export function leavePill(on: THREE.Object3D) {
  if (on.getObjectByName('white-pill')) return;
  const under = new THREE.Box3();
  const part = new THREE.Box3();
  on.updateWorldMatrix(true, true);
  on.traverse((node) => {
    if (node instanceof THREE.Mesh) under.union(part.setFromObject(node));
  });
  const radius = 0.045;
  const pill = new THREE.Group();
  pill.name = 'white-pill';
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(radius, 0.13, 10, 28), toon('#fff8ea', { finish: 'paint', emissive: '#b3aa9c' }));
  const band = new THREE.Mesh(new THREE.TorusGeometry(radius + 0.0006, 0.0014, 6, 32).rotateX(Math.PI / 2), toon('#c9b48f', { emissive: '#5c4f3a' }));
  pill.add(body, band);
  // Lying down, a little off square, the way someone puts a thing down.
  pill.rotation.set(Math.PI / 2, 0, 1.35);
  under.applyMatrix4(on.matrixWorld.clone().invert());
  pill.position.set((under.min.x + under.max.x) / 2, under.max.y + radius, THREE.MathUtils.lerp(under.min.z, under.max.z, 0.8));
  on.add(pill);
  pill.updateMatrixWorld(true);
  // The office freezes its furniture; this never moves either.
  pill.traverse((node) => void (node.matrixAutoUpdate = false));
}
