import { sung, timeOfBar } from '../score';

const [RACE, ZERO, KILL, WEEK] = ['Half of you fear', 'Zero, says', 'By twenty-thirty I could', 'By twenty-thirty, fifteen'];
const [POPE, FATHER, CUP, YEARS] = ["The Pope's", 'Father, you had', 'You watched', 'Eighty-seven years'];

/** Every word something in the street lands on. The turn after it keeps its own in `clockout/times`. */
export const ON = {
  start: timeOfBar(16.5),
  end: sung(RACE, 'end'),
  race: sung(RACE, 'race'),
  zero: sung(ZERO, 'Zero'),
  jacket: sung(ZERO, 'jacket'),
  straight: sung(ZERO, 'straight'),
  face: sung(ZERO, 'face'),
  /** The stair lands a year a beat from here. */
  stair: timeOfBar(20.25),
  kill: sung(KILL, 'kill'),
  all: sung(KILL, 'all'),
  week: sung(WEEK, 'By'),
  fifteen: sung(WEEK, 'fifteen'),
  weeks: sung(WEEK, 'weeks'),
  pope: sung(POPE, "Pope's"),
  afraid: sung(POPE, 'afraid'),
  fear: sung(POPE, 'paradise'),
  father: sung(FATHER, 'Father'),
  had: sung(FATHER, 'had'),
  open: sung(FATHER, 'paradise'),
  you: sung(CUP, 'You'),
  world: sung(CUP, 'World'),
  cup: sung(CUP, 'Cup'),
  sister: sung(CUP, 'sister'),
  math: sung(CUP, 'math'),
  eighty: sung(YEARS, 'Eighty'),
  years: sung(YEARS, 'years'),
  last: sung(YEARS, 'last'),
  /** The end of the last domino's fall. */
  fallen: timeOfBar(32.5),
} as const;
