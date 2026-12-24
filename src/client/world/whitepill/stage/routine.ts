import type { Move } from '../performer';
import { clamp01 } from './kit';

/** The headliner's moves in an act, each starting when it says. */
export type Routine = readonly (readonly [from: number, move: Move, energy: number])[];

export function perform(routine: Routine, time: number, fade = 0.45) {
  let i = 0;
  while (i < routine.length - 1 && time >= routine[i + 1][0]) i++;
  const [from, move, energy] = routine[i];
  return { move, was: routine[Math.max(0, i - 1)][1], blend: clamp01((time - from) / fade), energy };
}
