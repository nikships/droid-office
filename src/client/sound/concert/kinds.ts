/** What there is to know about a sound without making it. */
export type Kind = {
  /** Its loudest moment at full strength, in decibels against a full part of the song. */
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
  /** It is in their own ears, and nothing muffles it. */
  inner?: boolean;
};
const kinds = <K extends string>(all: Record<K, Kind>) => all;

/** What the owner's own body and hands do, in either show. These go down with the song where it holds back. */
export const EVERYDAY = kinds({
  step: { loud: -11, gap: 0.12, many: 5 },
  jump: { loud: -10, gap: 0.1, many: 4 },
  land: { loud: -4, gap: 0.08, many: 4 },
  bounce: { loud: -2, gap: 0.07, many: 4 },
  launch: { loud: -3, gap: 0.15, many: 3 },
  bump: { loud: -7, gap: 0.12, many: 3 },
  click: { loud: -11, gap: 0.03, many: 4 },
  press: { loud: -8, gap: 0.05, many: 3 },
  pop: { loud: -10, gap: 0.02, many: 4, carries: 14 },
  shatter: { loud: -4, gap: 0.05, many: 4, carries: 14 },
  chime: { loud: -10, gap: 0.045, many: 2, sings: true },
  whoosh: { loud: -11, gap: 0.08, many: 4 },
  splash: { loud: -7, gap: 0.07, many: 4 },
  rustle: { loud: -11, gap: 0.1, many: 5 },
  thud: { loud: -7, gap: 0.05, many: 4, carries: 12 },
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

/** The big moments of BLISS. Each comes at one place in the song and is as loud as that place can bear. */
export const BLISS = kinds({
  lifted: { loud: -4, gap: 1, many: 1, hero: true },
  bigkey: { loud: 4, gap: 0.1, many: 2, hero: true },
  undone: { loud: 0, gap: 1, many: 1, hero: true },
  button: { loud: 3, gap: 1, many: 1, hero: true },
  torn: { loud: 1, gap: 1, many: 1, hero: true },
  falls: { loud: 0, gap: 1, many: 1, hero: true },
  cushion: { loud: 3, gap: 1, many: 1, hero: true },
  slam: { loud: 2, gap: 0.3, many: 1, hero: true },
  stomp: { loud: 4, gap: 0.15, many: 3, hero: true, carries: 40 },
  pipe: { loud: 4, gap: 0.3, many: 1, hero: true },
  bow: { loud: 2, gap: 1, many: 1, hero: true, lead: 0.44 },
  stamp: { loud: -1, gap: 0.1, many: 3, hero: true },
  blastoff: { loud: 5, gap: 1, many: 1, hero: true },
  jackpot: { loud: -1, gap: 1, many: 1, hero: true },
  sail: { loud: 3, gap: 1, many: 1, hero: true, lead: 0.16 },
  plunge: { loud: 0, gap: 1, many: 1, hero: true },
  skimmed: { loud: -2, gap: 1, many: 1, hero: true },
  ping: { loud: -11, gap: 0.5, many: 1 },
  surfaces: { loud: 5, gap: 1, many: 1, hero: true },
  slap: { loud: 4, gap: 1, many: 1, hero: true },
  touched: { loud: -5, gap: 0.5, many: 1 },
  pass: { loud: -1, gap: 0.3, many: 5 },
  dazzle: { loud: 3, gap: 1, many: 1, hero: true, lead: 1.2 },
  rundown: { loud: 0, gap: 1, many: 1, hero: true },
  planted: { loud: 7, gap: 0.3, many: 1, hero: true, carries: 40 },
  goodnight: { loud: -14, gap: 1, many: 1 },
});

/** The big moments of WHITEPILL, as loud as their place in the song can bear. */
export const WHITEPILL = kinds({
  dropped: { loud: 2, gap: 1, many: 1, hero: true },
  opened: { loud: 1, gap: 1, many: 1, hero: true },
  skipped: { loud: 3, gap: 0.2, many: 4, hero: true },
  kicked: { loud: 1, gap: 0.3, many: 1, hero: true, carries: 30 },
  agreed: { loud: -2, gap: 1, many: 1, hero: true },
  answered: { loud: 2, gap: 0.2, many: 3, hero: true },
  cleared: { loud: -5, gap: 1, many: 1 },
  course: { loud: 2, gap: 0.2, many: 4, hero: true },
  suspension: { loud: 2, gap: 1, many: 1, hero: true },
  cord: { loud: 1, gap: 0.15, many: 1, hero: true },
  lightspeed: { loud: 2, gap: 1, many: 1, hero: true, lead: 0.9 },
  cannon: { loud: 4, gap: 1, many: 1, hero: true },
  mown: { loud: -5, gap: 0.1, many: 3 },
  fortytwo: { loud: 4, gap: 1, many: 1, hero: true },
  clockedoff: { loud: 1, gap: 1, many: 1, hero: true },
  touchdown: { loud: 3, gap: 1, many: 1, hero: true },
  burst: { loud: 4, gap: 0.2, many: 2, hero: true },
  ringing: { loud: -11, gap: 3, many: 1, inner: true },
  flipped: { loud: -9, gap: 0.3, many: 1 },
  greeted: { loud: -13, gap: 0.05, many: 1, sings: true },
});

export const KINDS = { ...EVERYDAY, ...BLISS, ...WHITEPILL };
export type Sound = keyof typeof KINDS;
export const leadOf = (kind: Sound) => (KINDS[kind] as Kind).lead ?? 0;
