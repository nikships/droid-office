import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import { inFlight, whereabouts } from '../../concert/thrown';
import { beatAt, type Cue } from '../score';

/** One of the owner's pills, for the rig to answer. */
export type Answer = {
  id: number;
  /** Where it burst, and on which beat. */
  at: THREE.Vector3;
  beat: number;
  /** Where its shell opens a beat later. */
  spot: THREE.Vector3;
};

const FAR = 72;

/** The owner plays the rig: where they throw is where it fires. */
export function answers({ deeds }: Owner, cue: Cue): Answer[] {
  return inFlight(deeds, cue).map((thrown) => {
    const { id, velocity, burst, size } = thrown;
    const at = whereabouts(thrown, burst - thrown.at, new THREE.Vector3()).multiplyScalar(size);
    const spot = velocity.clone().normalize();
    // Over the heads of whoever is out there, however flat it was thrown.
    spot.y = Math.max(spot.y, 0) + 0.4;
    spot.normalize().multiplyScalar(FAR).add(at);
    return { id, at, beat: Math.round(beatAt(burst)), spot };
  });
}
