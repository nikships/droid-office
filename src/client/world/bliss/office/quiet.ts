import * as THREE from 'three';
import type { OfficeSet } from '../../concert/office/set';

/**
 * Nothing floats over a quiet room: not the jukebox's notes, nor the names and words over the workers.
 * Call the result every frame, because workers come, go and speak while the show is on. `back` lets it all return, from 0 to 1.
 */
export function quiet(set: OfficeSet): (back?: number) => void {
  const notes: THREE.Object3D[] = [];
  set.scene.traverse((node) => {
    const it = node.userData.interact as { kind?: string } | undefined;
    if (it?.kind === 'jukebox') notes.push(...node.children.filter((child) => child instanceof THREE.Sprite));
  });
  const dim = (words: THREE.Object3D, back: number) => {
    if (back <= 0) set.lease.hide(words);
    else if (back < 1 && words instanceof THREE.Sprite) set.lease.set(words.material, 'opacity', words.material.opacity * back);
  };
  return (back = 0) => {
    for (const note of notes) dim(note, back);
    // A worker sits in its desk's seat, with its words beside its body.
    for (const { seat } of set.desks) for (const worker of seat.children) for (const words of worker.children) if (words instanceof THREE.Sprite && words.visible) dim(words, back);
  };
}
