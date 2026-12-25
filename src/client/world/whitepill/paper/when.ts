import { beatAt, sung, timeOfBar, timeOfBeat } from '../score';

const first = beatAt(timeOfBar(83));
/** A moment of the breakdown, in beats from its first kick. */
const beat = (n: number) => timeOfBeat(first + n);

/** What the sheet does to the owner, and when. */
export const W = {
  start: beat(0),
  /** The crest that has come up under them snaps flat, and they are thrown. */
  flick: beat(2),
  laundry: sung('Proteins folded', 'laundry'),
  /** They come down on the rotor. */
  rotor: sung('Old Enigma', 'Enigma'),
  codes: sung('Old Enigma', 'codes'),
  decoded: sung('Old Enigma', 'decoded'),
  book: beat(8),
  kid: sung('Every kid', 'kid'),
  /** The page that was stood up in front of them begins to fall on them, and lands. */
  tips: sung('Every kid', 'patient'),
  slam: beat(11),
  number: beat(12),
  computer: sung('Forty-two', 'computer'),
  week: beat(15.55),
  /** Thrown from Monday to Tuesday, from Tuesday to Saturday, and from there to Sunday. */
  hops: [beat(17), beat(18), beat(19)],
  ever: sung('Ever after', 'Ever'),
  after: sung('Ever after', 'after'),
  /** The flame is lit, and the ground lets go of them. */
  work: sung('Ever after', 'work'),
  is: sung('Ever after', 'is'),
  over: sung('Ever after', 'over'),
  end: timeOfBar(90),
} as const;
/** Every half beat from the first pillar to the last, on which the one under the owner goes up. */
export const CLICKS = [12.5, 13, 13.5, 14].map(beat);
/** The rotor goes round by one letter on each of these. */
export const TICKS = Array.from({ length: 9 }, (_, i) => beat(4.5 + i / 2));
/** Seconds that a tick of the rotor takes. */
export const TICK = 0.15;
