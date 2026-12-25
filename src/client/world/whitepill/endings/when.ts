import { sung, timeOfBar } from '../score';

const SAW = 'I saw fourteen';
const FREE = 'You were free';
const ROCKETS = 'Rockets land';
const LOVE = 'Of course I still';

/** What happens to the owner between the basket and the hatch, and when. */
export const B = {
  start: timeOfBar(90),
  /** The lights round them open, the near ones first. */
  saw: sung(SAW, 'saw'),
  /** The headliner hands them one. */
  given: sung(SAW, 'fourteen'),
  /** All of them let go, wheel, and are the leaves of a tree. */
  gather: sung(FREE, 'You') - 0.15,
  /** The headliner lets go of its basket and goes up to be one of them. */
  free: sung(FREE, 'free'),
  grown: sung(FREE, 'one') + 0.2,
  /** They go out, all but one. */
  out: sung(ROCKETS, 'Rockets'),
  ships: sung(ROCKETS, 'ships'),
  dark: sung(ROCKETS, 'after'),
  /** The basket stands on the deck, and falls open. */
  set: timeOfBar(96),
  /** Its light is on them long before the sound of it. */
  burn: sung(ROCKETS, 'me') - 0.1,
  press: sung(LOVE, 'Of'),
  legs: sung(LOVE, 'course') + 0.25,
  /** Steel on steel. The engine stops on the word. */
  down: sung(LOVE, 'still'),
  /** The door opens, and everything that went out comes back. */
  hatch: sung(LOVE, 'love') - 0.06,
  /** Nothing weighs anything any more. */
  hand: sung(LOVE, 'you') - 0.1,
  end: timeOfBar(99),
} as const;
