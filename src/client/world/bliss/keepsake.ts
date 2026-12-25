import type * as THREE from 'three';
import { RealBlade } from './office/blade';

/** The blade of grass that came up between the keys of the owner's laptop stays there for the rest of the session. Asking twice leaves one. */
export function leaveGrass(laptop: THREE.Object3D) {
  if (laptop.getObjectByName('bliss-grass')) return;
  const { group } = new RealBlade();
  group.name = 'bliss-grass';
  laptop.attach(group);
  group.updateMatrixWorld(true);
  group.traverse((node) => void (node.matrixAutoUpdate = false));
}
