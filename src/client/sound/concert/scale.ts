import type { ConcertId } from '../../ui/concert';

/** Where each show's scale starts, in hertz. BLISS was recorded a few cents flat. */
const ROOTS: Record<ConcertId, number> = { bliss: 310.41, whitepill: 349.23 };
const SCALE = [0, 2, 4, 7, 9];
export const OCTAVE = SCALE.length;

/** How many times as high as the first note of the scale. */
export const up = (step: number) => 2 ** (Math.floor(step / OCTAVE) + SCALE[((step % OCTAVE) + OCTAVE) % OCTAVE] / 12);
export const noteOf = (show: ConcertId) => (step: number) => ROOTS[show] * up(step);
