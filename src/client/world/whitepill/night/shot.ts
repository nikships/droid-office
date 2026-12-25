import { ramp, sung, timeOfBar } from '../score';

/** When everything in the second chorus happens, and how high the owner is while it does. */
export const T = {
  start: timeOfBar(69),
  skynet: sung('Skynet woke', 'Skynet', 2),
  up: sung('Skynet woke', 'up', 2),
  folding: sung('Skynet woke', 'folding', 2),
  socks: sung('Skynet woke', 'socks', 2),
  wake: sung('Wake up, babe', 'Wake', 2),
  ending: sung('Wake up, babe', 'ending', 2),
  dropped: sung('Wake up, babe', 'dropped', 2),
  universal: sung('Universal', 'Universal', 2),
  high: sung('Universal', 'high', 2),
  income: sung('Universal', 'income', 2),
  most: sung('The most', 'most', 2),
  outcome: sung('The most', 'outcome', 2),
  /** Everything that glows goes to ground under their feet. */
  charge: sung('The most', 'outcome', 2) + 0.6,
  kick: timeOfBar(77),
  im: sung("I'm the white", "I'm", 1),
  white: sung("I'm the white", 'white', 1),
  pill: sung("I'm the white", 'pill', 1),
  /** They hang from the top of the shot until this, and then they fall. */
  drop: sung('Smarter', 'Smarter', 1) - 0.05,
  love: sung('Smarter', 'love', 1),
  still: sung('Smarter', 'still', 1),
  /** The hands go up with them. */
  lift: timeOfBar(81) + 0.1,
  held: timeOfBar(83) - 0.35,
  end: timeOfBar(83),
};
/** The name is written the way they look now, as late as it can be before it is lit. */
export const TURNED = T.white - 0.3;
/** When each letter of the name is lit, a word as it is sung, and then the pill round it. */
export const LETTERS = [...Array.from({ length: 9 }, (_, i) => (i < 5 ? T.white + 0.05 * i : T.pill + 0.05 * (i - 5))), T.pill + 0.24];
/** Seconds from the bang to the top. */
export const FLIGHT = T.im + 0.19 - T.kick;

/** Metres a second they leave the ground at, and metres above it that they stop. */
const SPEED = 82;
const TOP = 172;
const CALM = 104;
export const topOf = (soft: boolean) => (soft ? CALM : TOP);

/** Metres above where they stood: at full speed for as long as it takes, then braked evenly to a stop. */
export function height(time: number, soft: boolean): number {
  const t = Math.max(0, time - T.kick);
  if (soft) return CALM * ramp(t, 0, FLIGHT);
  const brake = 2 * (FLIGHT - TOP / SPEED);
  const left = Math.max(0, FLIGHT - t);
  return left > brake ? SPEED * t : TOP - (SPEED * left * left) / brake / 2;
}
