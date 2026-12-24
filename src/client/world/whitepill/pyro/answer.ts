import type * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import { inFlight } from '../../concert/thrown';
import type { Venue } from '../../concert/venue';
import { beatAt, timeOfBeat, type Cue } from '../score';

/** One of the owner's pills, for the rig to answer. */
export type Answer = {
  id: number;
  /** Where it burst, and on which beat. */
  at: THREE.Vector3;
  beat: number;
  /** Where its shell opens a beat later. */
  spot: THREE.Vector3;
};

const FAR = 62;

/** The owner plays the rig: where they throw is where it fires. */
export function answers({ deeds, size }: Owner, cue: Cue, venue: Venue): Answer[] {
  return inFlight(deeds, cue, venue, size, beatAt, timeOfBeat).map(({ id, from, velocity, gravity, floor, at: thrown, burst }) => {
    const t = burst - thrown;
    const at = from.clone().addScaledVector(velocity, t);
    at.y = Math.max(at.y - 0.5 * gravity * t * t, floor + 0.1);
    at.multiplyScalar(size);
    const spot = velocity.clone().normalize();
    // Over the heads of whoever is out there, however flat it was thrown.
    spot.y = Math.max(spot.y, 0) + 0.62;
    spot.normalize().multiplyScalar(FAR).add(at);
    return { id, at, beat: Math.round(beatAt(burst)), spot };
  });
}
