/** What there is to know about a sound without making it. */
export type Kind = {
  /** Its loudest moment at full strength, in decibels against the song. */
  loud: number;
  /** The fewest seconds between two of them. */
  gap: number;
  /** How many of them are made, so that no two in a row are the same. */
  many: number;
  /** Seconds from its start to its hit. Whoever plays it on a moment starts it this much sooner. */
  lead?: number;
  /** It is a note, and climbs the scale when one follows another. */
  sings?: boolean;
  /** Owner's sizes away at which it is half as loud. Whatever is big carries far. */
  carries?: number;
  /** Something so big that the small sounds step back for it. */
  hero?: boolean;
};
const kinds = <K extends string>(all: Record<K, Kind>) => all;

/** What the owner's own body and hands do, in either show. */
export const EVERYDAY = kinds({
  step: { loud: -13, gap: 0.12, many: 5 },
  jump: { loud: -12, gap: 0.1, many: 4 },
  land: { loud: -6, gap: 0.08, many: 4 },
  bounce: { loud: -4, gap: 0.07, many: 4 },
  launch: { loud: -4, gap: 0.15, many: 3 },
  bump: { loud: -8, gap: 0.12, many: 3 },
  click: { loud: -11, gap: 0.03, many: 4 },
  press: { loud: -8, gap: 0.05, many: 3 },
  pop: { loud: -10, gap: 0.02, many: 4, carries: 14 },
  shatter: { loud: -4, gap: 0.05, many: 4, carries: 14 },
  chime: { loud: -10, gap: 0.045, many: 2, sings: true },
  whoosh: { loud: -11, gap: 0.08, many: 4 },
  splash: { loud: -7, gap: 0.07, many: 4 },
  rustle: { loud: -11, gap: 0.1, many: 5 },
  thud: { loud: -6, gap: 0.05, many: 4, carries: 12 },
  coin: { loud: -10, gap: 0.05, many: 2, sings: true },
  spark: { loud: -12, gap: 0.05, many: 4 },
  squeak: { loud: -12, gap: 0.08, many: 4 },
  clap: { loud: -4, gap: 0.1, many: 3 },
  drip: { loud: -11, gap: 0.04, many: 3, sings: true },
  strum: { loud: -8, gap: 0.05, many: 3, sings: true },
  key: { loud: -9, gap: 0.04, many: 5 },
  stone: { loud: -6, gap: 0.05, many: 4, carries: 14 },
  paper: { loud: -8, gap: 0.08, many: 4, carries: 14 },
  creak: { loud: -13, gap: 0.2, many: 3 },
  /** They jumped with the kick, and the song says so. */
  well: { loud: -11, gap: 0.2, many: 2, sings: true },
  /** The weight under a landing from high up. */
  heavy: { loud: -3, gap: 0.15, many: 3 },
});

/** The big moments of BLISS. */
export const BLISS = kinds({
  lifted: { loud: -4, gap: 1, many: 1, hero: true },
  bigkey: { loud: 0, gap: 0.1, many: 2, hero: true },
  undone: { loud: -3, gap: 1, many: 1, hero: true },
  button: { loud: 0, gap: 1, many: 1, hero: true },
  torn: { loud: -2, gap: 1, many: 1, hero: true },
  falls: { loud: -4, gap: 1, many: 1, hero: true },
  cushion: { loud: 0, gap: 1, many: 1, hero: true },
  slam: { loud: 0, gap: 0.3, many: 1, hero: true },
  stomp: { loud: 0, gap: 0.15, many: 3, hero: true, carries: 40 },
  pipe: { loud: -2, gap: 0.3, many: 1, hero: true },
  bow: { loud: -2, gap: 1, many: 1, hero: true, lead: 0.44 },
  stamp: { loud: 0, gap: 0.1, many: 3, hero: true },
  blastoff: { loud: 0, gap: 1, many: 1, hero: true },
  jackpot: { loud: -4, gap: 1, many: 1, hero: true },
  sail: { loud: -3, gap: 1, many: 1, hero: true, lead: 0.16 },
  plunge: { loud: -2, gap: 1, many: 1, hero: true },
  skimmed: { loud: -1, gap: 1, many: 1, hero: true },
  ping: { loud: -12, gap: 0.5, many: 1 },
  surfaces: { loud: 0, gap: 1, many: 1, hero: true },
  slap: { loud: 0, gap: 1, many: 1, hero: true },
  touched: { loud: -14, gap: 0.5, many: 1 },
  pass: { loud: -8, gap: 0.3, many: 5 },
  dazzle: { loud: -1, gap: 1, many: 1, hero: true, lead: 1.2 },
  rundown: { loud: -6, gap: 1, many: 1, hero: true },
  planted: { loud: 0, gap: 0.3, many: 1, hero: true, carries: 40 },
  goodnight: { loud: -16, gap: 1, many: 1 },
});

/** The big moments of WHITEPILL. */
export const WHITEPILL = kinds({
  dropped: { loud: 0, gap: 1, many: 1, hero: true },
  opened: { loud: -4, gap: 1, many: 1, hero: true },
  skipped: { loud: 0, gap: 0.2, many: 4, hero: true },
  kicked: { loud: -2, gap: 0.3, many: 1, hero: true, carries: 30 },
  agreed: { loud: -2, gap: 1, many: 1, hero: true },
  answered: { loud: -1, gap: 0.2, many: 3, hero: true },
  cleared: { loud: -8, gap: 1, many: 1 },
  course: { loud: -1, gap: 0.2, many: 4, hero: true },
  suspension: { loud: -2, gap: 1, many: 1, hero: true },
  cord: { loud: -3, gap: 0.15, many: 1, hero: true },
  lightspeed: { loud: -2, gap: 1, many: 1, hero: true, lead: 0.9 },
  cannon: { loud: -1, gap: 1, many: 1, hero: true },
  mown: { loud: -8, gap: 0.1, many: 3 },
  fortytwo: { loud: -1, gap: 1, many: 1, hero: true },
  clockedoff: { loud: -5, gap: 1, many: 1, hero: true },
  touchdown: { loud: -1, gap: 1, many: 1, hero: true },
  burst: { loud: 0, gap: 0.2, many: 2, hero: true },
  flipped: { loud: -14, gap: 0.3, many: 1 },
  greeted: { loud: -17, gap: 0.05, many: 1, sings: true },
});

export const KINDS = { ...EVERYDAY, ...BLISS, ...WHITEPILL };
export type Sound = keyof typeof KINDS;
export const leadOf = (kind: Sound) => (KINDS[kind] as Kind).lead ?? 0;
