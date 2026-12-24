import * as THREE from 'three';
import { footprint, lately, wrap, type Owner } from '../../concert/owner';

/** Where the owner has been over the last moment, evened out so that a stride does not shake whoever keeps beside them. */
export function stroller() {
  const print = footprint();
  const middle = new THREE.Vector3();
  const drift = new THREE.Vector3();
  return {
    middle,
    /** Puts `middle` where they are, and returns the way they go. */
    at(time: number, { at, trail }: Owner, over = 0.5) {
      middle.set(0, 0, 0);
      drift.set(0, 0, 0);
      const now = trail.seen(time, print)?.way ?? 0;
      let way = 0;
      lately(time, over, (then, weight, change) => {
        const step = trail.seen(then, print);
        middle.addScaledVector(step?.at ?? at, weight);
        drift.addScaledVector(step?.at ?? at, change);
        way += weight * wrap((step?.way ?? 0) - now);
      });
      middle.addScaledVector(drift, over / 2);
      return now + way;
    },
  };
}
