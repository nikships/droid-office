import * as THREE from 'three';
import { footprint, type Owner } from '../../concert/owner';
import type { Tread } from '../hill';
import { MAX_FEET } from './light';

/** Moments behind the owner, in seconds, at which their wake is looked up. */
const BEHIND = [0, 0.14, 0.34, 0.62, 1, 1.5, 2.2, 3.1] as const;
/** Seconds the grass takes to come up again, and metres off it feet no longer touch it. */
const RISES = 1.15;
const CLEAR = 0.24;
/** Friends further off than this have the grass closed round them, and nobody sees it. */
const NEAR = 11;

const marks = BEHIND.map(footprint);
const treads: Tread[] = Array.from({ length: MAX_FEET }, () => ({ from: new THREE.Vector3(), to: new THREE.Vector3(), radius: 0, press: 0 }));
const list: Tread[] = [];

/** The grass round the owner's legs, the wake behind them, the ring a landing leaves, and their friends' feet. Read it before the next call. */
export function feet({ time }: { time: number }, owner: Owner, groundAt: (x: number, z: number) => number): readonly Tread[] {
  list.length = 0;
  const add = (from: THREE.Vector3, to: THREE.Vector3, radius: number, press: number) => {
    if (press < 0.03 || list.length >= MAX_FEET) return;
    const tread = treads[list.length];
    tread.from.copy(from);
    tread.to!.copy(to);
    tread.radius = radius;
    tread.press = press;
    list.push(tread);
  };
  const reach = CLEAR * owner.size;
  const onIt = ({ x, y, z }: THREE.Vector3) => Math.max(0, 1 - Math.max(0, y - groundAt(x, z)) / reach);
  marks[0].at.copy(owner.at);
  for (let i = 1; i < BEHIND.length; i++) {
    if (!owner.trail.seen(time - BEHIND[i], marks[i])) marks[i].at.copy(marks[i - 1].at);
    const [here, there] = [marks[i - 1].at, marks[i].at];
    const age = (BEHIND[i - 1] + BEHIND[i]) / 2;
    if (i > 1 && here.distanceToSquared(there) < 1e-4) continue;
    add(there, here, 0.3 * owner.size, Math.exp(-age / RISES) * Math.min(onIt(here), onIt(there)));
  }
  const landing = owner.deeds.last('land');
  // It springs up past where it was, and settles.
  if (landing && time - landing.time < 2.4) {
    const age = time - landing.time;
    const hard = Math.min(1, landing.strength / 14);
    add(landing.at, landing.at, (0.5 + 0.9 * hard) * owner.size, hard * Math.exp(-2.1 * age) * (0.75 + 0.35 * Math.cos(9 * age)) * onIt(landing.at));
  }
  for (const { at, present, size } of owner.friends) if (present > 0.3 && at.distanceTo(owner.at) < NEAR) add(at, at, 0.27 * size, 0.85 * onIt(at));
  return list;
}
