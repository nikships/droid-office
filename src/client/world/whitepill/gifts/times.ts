import { sung, timeOfBar, timeOfBeat } from '../score';

const [CASTLE, ROYAL, DRIVE, SAFER] = ['Want a castle', "Everyone's royal", 'I drive you home', 'Twenty times safer'];
const [TEACH, WEEKS, CARE, JOB] = ['I teach your kid', 'Six weeks', 'Better care', 'Being a computer'];

/** Every word and every kick that something arrives on. */
export const ON = {
  start: timeOfBar(53),
  castle: sung(CASTLE, 'castle?'),
  /** A course of the castle goes in under everybody's feet on each of these. */
  courses: [209, 210, 211, 212, 213, 214].map(timeOfBeat),
  royal: sung(ROYAL, 'royal'),
  crown: timeOfBeat(213),
  nobody: sung(ROYAL, 'nobody'),
  vassal: sung(ROYAL, 'vassal'),
  /** The car comes over the wall, and has them in the back of it. */
  drive: sung(DRIVE, 'I'),
  aboard: timeOfBeat(217),
  sunlight: sung(DRIVE, 'sunlight'),
  hands: sung(DRIVE, 'hands'),
  wheel: sung(DRIVE, 'wheel'),
  /** Off the end of the ramp, and down again. */
  leap: timeOfBeat(224),
  lands: timeOfBeat(226),
  have: sung(SAFER, 'have'),
  deal: sung(SAFER, 'deal'),
  teach: sung(TEACH, 'teach'),
  kid: sung(TEACH, 'kid'),
  parked: timeOfBeat(232),
  never: sung(TEACH, 'never'),
  /** The back seat is a spring. */
  eject: timeOfBeat(233),
  cool: sung(TEACH, 'cool'),
  /** Out of the top window onto the slide, and off its end in time to come down for the first throw. */
  slide: timeOfBeat(235.36),
  off: timeOfBeat(238.35),
  six: sung(WEEKS, 'six'),
  two: sung(WEEKS, 'two'),
  school: sung(WEEKS, 'school'),
  better: sung(CARE, 'better'),
  care: sung(CARE, 'care'),
  richest: sung(CARE, 'richest'),
  alive: sung(CARE, 'alive'),
  /** The mattress throws everybody on these, for longer each time. The last throw has no landing. */
  throws: [240, 243, 247, 252].map(timeOfBeat),
  being: sung(JOB, 'being'),
  computer: sung(JOB, 'computer'),
  nine: sung(JOB, 'nine'),
  /** Down off the last throw, through the lampshade and onto the night table. */
  table: timeOfBeat(257),
  punch: timeOfBeat(258),
  wink: timeOfBeat(259.5),
  cord: timeOfBeat(261),
  end: timeOfBar(66.5),
} as const;

/** The car is on its way over the wall from here, and whatever stands where it will drive gets out of its way. */
export const CALLED = ON.drive - 0.55;

/** The clock and its droid are on their way across the night table while the owner is still in the air. */
export const CLOCK = ON.being - 0.25;

export const BEAT = timeOfBeat(233) - timeOfBeat(232);
