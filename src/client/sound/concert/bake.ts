import type { ConcertId } from '../../ui/concert';
import type { Footing } from '../../world/concert/venue';
import { bliss } from './bliss';
import { everyday, foot, FOOTED, FOOTINGS, landing, type Recipe } from './everyday';
import { BLISS, EVERYDAY, KINDS, type Kind, type Sound, WHITEPILL } from './kinds';
import { noteOf, OCTAVE } from './scale';
import { dice, level, Take } from './take';
import { whitepill } from './whitepill';

/** How loud a full part of either song is next to these takes, with both volumes where they are out of the box. */
export const SONG = -24.5;

export type Part = { kind: Sound; footing?: Footing; which: number };

/** Everything there is to make for a show. */
export function parts(show: ConcertId): Part[] {
  const out: Part[] = [];
  for (const [name, { many }] of Object.entries({ ...EVERYDAY, ...(show === 'bliss' ? BLISS : WHITEPILL) })) {
    const kind = name as Sound;
    for (const footing of FOOTED.has(kind) ? FOOTINGS : [undefined]) for (let which = 0; which < many; which++) out.push({ kind, footing, which });
  }
  return out;
}

const RECIPES: Omit<Record<Sound, Recipe>, 'step' | 'land'> = { ...everyday, ...bliss, ...whitepill };
const recipe = ({ kind, footing = 'floor' }: Part): Recipe => (kind === 'step' ? foot(footing) : kind === 'land' ? landing(footing) : RECIPES[kind]);
const seed = (text: string) => [...text].reduce((sum, letter) => (Math.imul(sum, 31) + letter.charCodeAt(0)) >>> 0, 7);

export function make(part: Part, show: ConcertId, rate: number): Take {
  const { kind, footing, which } = part;
  const { loud, sings }: Kind = KINDS[kind];
  const random = dice(seed(`${kind}.${footing ?? ''}.${which}`));
  const note = noteOf(show);
  const made = recipe(part)({
    take: (seconds) => new Take(rate, seconds, random),
    // The second of a note is an octave up, so that a long climb is never played much faster than it was made.
    note: (step) => note(step + (sings ? which * OCTAVE : 0)),
    which,
  });
  return level(made, SONG + loud);
}
