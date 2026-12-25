import { sung, timeOfBar } from '../score';

const SOCKS = 'Skynet woke';
const WAKE = 'Wake up, babe';
const INCOME = 'Universal';
const MOST = 'The most';
const PILLS = 'Red pill';
const WHITE = "I'm the white";
const LOVE = 'Smarter';

/** What happens on the way down the middle of the world, and when. */
export const F = {
  start: timeOfBar(99),
  woke: sung(SOCKS, 'woke', 3),
  folding: sung(SOCKS, 'folding', 3),
  socks: sung(SOCKS, 'socks', 3),
  /** The headliner turns over in the air. */
  wake: sung(WAKE, 'Wake', 3),
  /** The current tips over the edge. The word is the steepest of it. */
  tips: sung(WAKE, 'new', 3) - 0.25,
  dropped: sung(WAKE, 'dropped', 3),
  /** Level, over the wheat. */
  low: sung(INCOME, 'Universal', 3) + 0.4,
  high: sung(INCOME, 'high', 3),
  income: sung(INCOME, 'income', 3),
  /** Straight up again, beside a rocket. */
  climb: sung(INCOME, 'income', 3) + 0.65,
  most: sung(MOST, 'most', 3),
  likely: sung(MOST, 'likely', 3),
  /** Thirty thousand of them come up under everybody at once. */
  outcome: sung(MOST, 'outcome', 3),
  red: sung(PILLS, 'Red', 2),
  blue: sung(PILLS, 'blue', 2),
  im: sung(WHITE, "I'm", 2),
  white: sung(WHITE, 'white', 2),
  smarter: sung(LOVE, 'Smarter', 2),
  /** Its hands come up under them. */
  you: sung(LOVE, 'you,', 2),
  love: sung(LOVE, 'love', 2),
  still: sung(LOVE, 'still', 2),
  end: timeOfBar(111),
} as const;
