import type { Place } from './growing';
import { DESK, FLOORED } from './rooms';

/** Where the ending goes, from the innermost outwards: the office four times over with the colony in between, and then nothing but the Earth. */
export const PLACES: readonly Place[] = [
  { room: FLOORED, stand: DESK },
  { room: FLOORED, stand: DESK },
  { room: FLOORED, stand: DESK },
  { room: FLOORED, stand: DESK },
  { room: FLOORED, stand: DESK },
  { room: FLOORED, stand: DESK },
];
