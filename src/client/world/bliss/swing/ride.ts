import type * as THREE from 'three';
import type { Deeds } from '../../concert/owner';
import { ramp } from '../score';
import { type Arc, PUMPED, T } from './arc';

/** Letting go: how fast it throws them off the seat, and what brings them back to it. */
const LEAP = { up: 8, gravity: 12.5 } as const;
/** Seconds between letting go of the ropes and having them again. */
export const AIRTIME = (2 * LEAP.up) / LEAP.gravity;
/** Metres to the side somebody can lean the swing, how quickly it answers, and how soon it stops arguing. */
const LEAN = { far: 3.2, rate: 3.1, calm: 1.7 } as const;
/** Seconds of pumping that make a full swing of it. */
const WORK = 1.5;

/** How long a lever was held between two moments, times how hard. Each deed is the lever's new place. */
function held(deeds: Deeds, kind: string, from: number, to: number): number {
  const moves = deeds.all(kind);
  let sum = 0;
  moves.forEach(({ time, strength }, i) => {
    const start = Math.max(from, time);
    const end = Math.min(to, moves[i + 1]?.time ?? Infinity);
    if (end > start) sum += strength * (end - start);
  });
  return sum;
}

/** 0 for somebody who only sat there, 1 for somebody who leant back on the way back and forward all the way up. */
export function pumped(deeds: Deeds, time: number): number {
  const back = -Math.min(0, held(deeds, 'pump', T.scoop, Math.min(time, T.drop)));
  const on = Math.max(0, held(deeds, 'pump', T.drop, Math.min(time, T.silence)));
  return Math.min(1, (back + on) / WORK);
}

/** Metres above the ordinary ride. */
export const lift = (deeds: Deeds, time: number, soft: boolean) => (soft ? 0.4 : 1) * PUMPED * pumped(deeds, time) * ramp(time, T.water + 0.25, T.silence + 0.6);

/** Metres to the side: the ropes swing after every shift of weight, a little too far, and settle. */
export function sway(deeds: Deeds, time: number, soft: boolean): number {
  let sum = 0;
  let was = 0;
  for (const { time: at, strength } of deeds.all('lean')) {
    const age = time - at;
    if (age <= 0) break;
    sum += (strength - was) * (1 - Math.exp(-LEAN.calm * age) * (Math.cos(LEAN.rate * age) + (LEAN.calm / LEAN.rate) * Math.sin(LEAN.rate * age)));
    was = strength;
  }
  return sum * LEAN.far * (soft ? 0.5 : 1);
}

/** Metres between somebody who let go and the seat that is on its way to catch them, or 0. */
export function leapt(deeds: Deeds, time: number, soft: boolean): number {
  const age = time - (deeds.last('leap')?.time ?? -Infinity);
  return age > 0 && age < AIRTIME ? (soft ? 0.4 : 1) * (LEAP.up * age - (LEAP.gravity / 2) * age * age) : 0;
}

/** Where the seat is: on everybody's arc, wherever the owner's weight has taken it, and picked up from where they stood. */
export function seatAt(arc: Arc, deeds: Deeds, time: number, soft: boolean, out: THREE.Vector3): THREE.Vector3 {
  arc.at(time, out);
  out.x += sway(deeds, time, soft);
  out.y += lift(deeds, time, soft);
  const sat = deeds.log.find(({ kind }) => kind === 'seat');
  if (sat && sat.time < T.drop) out.lerp(sat.at, 1 - ramp(time, sat.time, T.drop));
  return out;
}
