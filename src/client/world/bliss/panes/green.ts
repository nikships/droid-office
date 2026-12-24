import type * as THREE from 'three';
import { footprint, type Trail } from '../../concert/owner';
import { MAX_SPROUTS } from '../hill/light';
import { waveReach } from '../hill';
import type { Sprout } from './ground';

/** Seconds between the places in the owner's path that the grass starts from. */
const EVERY = 0.2;
const step = footprint();

/**
 * The grass comes up from the one blade that was touched, and from wherever the owner has put their feet since. It
 * keeps to a patch round each until `bursts`, and then all of them run for the horizon together.
 */
export function greening(blade: THREE.Vector3, touched: number, bursts: number, trail: Trail, time: number): Sprout[] {
  if (time <= touched) return [];
  const runs = Math.max(0, time - bursts);
  const run = waveReach(runs) * (1 + runs * runs);
  const patch = (age: number, wide: number) => wide * (1 - Math.exp(-age * 2.4)) + run;
  const sprouts: Sprout[] = [{ at: blade.clone(), radius: patch(time - touched, 2.6) }];
  for (let i = 1; i < MAX_SPROUTS; i++) {
    const since = touched + i * EVERY;
    if (since >= time || !trail.seen(since, step)) break;
    sprouts.push({ at: step.at.clone(), radius: patch(time - since, 1.5) });
  }
  return sprouts;
}
