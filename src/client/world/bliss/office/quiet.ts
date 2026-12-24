import * as THREE from 'three';
import type { OfficeSet } from '../../concert/office/set';

/**
 * Nothing floats over a quiet room: not the jukebox's notes, nor the names and words over the workers.
 * Call the result every frame, because workers come, go and speak while the show is on.
 */
export function quiet(set: OfficeSet): () => void {
  const notes: THREE.Object3D[] = [];
  set.scene.traverse((node) => {
    const it = node.userData.interact as { kind?: string } | undefined;
    if (it?.kind === 'jukebox') notes.push(...node.children.filter((child) => child instanceof THREE.Sprite));
  });
  return () => {
    for (const note of notes) set.lease.hide(note);
    // A worker sits in its desk's seat, with its words beside its body.
    for (const { seat } of set.desks) for (const worker of seat.children) for (const words of worker.children) if (words instanceof THREE.Sprite && words.visible) set.lease.hide(words);
  };
}
