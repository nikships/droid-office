import type { Owner } from '../../concert/owner';
import { ramp } from '../score';
import { DOUBLINGS, FOLD, STOP, WHOLE } from './course';

/** What each window has in it, from the inside out: the world as it is, and then as it was before each doubling, down to its one colour. */
export const LAYERS = [WHOLE, 6, 5, 4, 3, 2, 1, 0] as const;
/** The moment of the song each of them is a picture of. */
export const moments = LAYERS.map((level) => (level === WHOLE ? STOP : level ? DOUBLINGS[level - 1] + 1.2 : 0));
/** How many times larger the next window out is. */
export const RATIO = 2.1;

/** The glass goes dark: the last window falls to a line, the line to a dot, and the dot goes out. */
const SHUTS = FOLD.end - 1.62;
export const DARK = { shuts: SHUTS, line: SHUTS + 0.2, dot: SHUTS + 0.52, out: SHUTS + 0.74 } as const;

/** One shove for every word, each before the last has run out. */
const { close, all, your, windows } = FOLD;
const WORDS = [
  { at: close, far: 1.25 },
  { at: all, far: 1.35 },
  { at: your, far: 1.15 },
  { at: windows, far: 1.35 },
  { at: windows + 0.42, far: 1.05 },
] as const;
const LASTS = 0.95;
/** How far a shove of the owner's own sends them, and how long before they have drifted back to the song. */
const shoved = (age: number) => (age > 0 ? 0.62 * (1 - Math.exp(-13 * age)) * Math.exp(-2.4 * age) : 0);

/** How many times further off everything is than when it stopped, as a power of e. */
export function awayAt(time: number, { deeds }: Pick<Owner, 'deeds'>) {
  let far = 0;
  for (const word of WORDS) far += word.far * (1 - (1 - ramped((time - word.at) / LASTS)) ** 2.4);
  for (const { kind, time: at } of deeds.log) if (kind === 'shut') far += shoved(time - at);
  return far;
}
const ramped = (x: number) => Math.min(1, Math.max(0, x));
/** How much of the light that was in the world still falls on whoever is left outside it. */
export const lightAt = (time: number, away: number) => (time < close ? 1 : Math.exp(-0.9 * away) * (1 - ramp(time, DARK.line, DARK.out)));
