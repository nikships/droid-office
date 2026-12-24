import { sung, timeOfBar, timeOfBeat } from '../score';

const GO = 'Let go';
const ROCKET = 'Then a rocket';
const ARROW = "Now he's";
const UNDO = 'I hit Control';
/** The moments of the desk, in the order they are sung. */
export const T = {
  lands: timeOfBar(5),
  wakes: sung(GO, 'Let'),
  bucks: sung(GO, 'mouse'),
  rides: sung(GO, "I'll"),
  /** The lamp goes out and it is three in the morning. */
  dark: timeOfBar(9),
  leaps: timeOfBeat(33),
  roof: sung('Cursor was', 'ex'),
  looks: sung(ROCKET, 'Then'),
  /** The rocket. */
  touch: timeOfBeat(41),
  boards: sung(ROCKET, 'took'),
  lifts: sung(ROCKET, 'him') + 0.16,
  heart: timeOfBar(12),
  loose: timeOfBeat(45.5),
  alright: sung(ROCKET, 'alright'),
  /** The arrow comes back for them, draws a box and takes it to the bin. */
  back: sung(ARROW, 'Now'),
  draws: sung(ARROW, 'an'),
  drawn: sung(ARROW, 'he') - 0.06,
  drags: sung(ARROW, 'he'),
  drops: timeOfBar(14),
  binned: timeOfBeat(53.5),
  control: sung(UNDO, 'Control'),
  z: sung(UNDO, 'Z'),
  undo: sung(UNDO, 'Z') + 0.05,
  home: timeOfBar(16),
  out: timeOfBar(17),
} as const;
