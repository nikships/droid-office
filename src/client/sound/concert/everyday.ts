import type { Footing } from '../../world/concert/venue';
import type { EVERYDAY } from './kinds';
import { BODIES, type Take } from './take';

/** What a sound is made with: an empty take, the scale of the song, and which of its kind this one is. */
export type Bench = { take(seconds: number): Take; note(step: number): number; which: number };
export type Recipe = (bench: Bench) => Take;

export const FOOTINGS = ['floor', 'metal', 'glass', 'sand', 'grass', 'water', 'soft'] as const satisfies readonly Footing[];
/** These sound of what is under them, and are made once for each. */
export const FOOTED: ReadonlySet<string> = new Set(['step', 'land']);

/** What the ground adds to a foot, `hard` 0 for a step to 1 for a landing. */
const GROUND: Record<Footing, (take: Take, hard: number) => void> = {
  floor(take, hard) {
    take.strike({ f: take.between(130, 170), body: BODIES.wood, gain: 0.25 + 0.5 * hard, hard: 0.5, loose: 0.08 });
    take.hiss({ len: 0.045, band: [90, 700], env: [0, 1, 0.012, 0.5, 0.043, 0], gain: 1.1, dark: true });
    take.hiss({ len: 0.03, band: [320, 2400], env: [0, 0, 0.002, 1, 0.026, 0], gain: 0.8 });
  },
  metal(take, hard) {
    take.strike({ f: take.between(260, 320), body: BODIES.steel, gain: 0.4 + 0.3 * hard, ring: 0.3 + 0.35 * hard, hard: 0.75, loose: 0.06 });
    take.strike({ at: 0.004, f: take.between(610, 790), body: BODIES.steel, gain: 0.2, ring: 0.16 + 0.2 * hard, hard: 0.8, loose: 0.08 });
    take.hiss({ len: 0.03, band: [500, 3400], env: [0, 1, 0.006, 0.4, 0.028, 0], gain: 0.7 });
  },
  glass(take, hard) {
    take.strike({ f: take.between(880, 1150), body: BODIES.glass, gain: 0.22, ring: 0.09 + 0.1 * hard, hard: 0.7, loose: 0.02 });
    take.strike({ f: take.between(210, 260), body: BODIES.porcelain, gain: 0.5, ring: 0.25, hard: 0.4 });
  },
  sand(take, hard) {
    take.scatter(12 + Math.round(16 * hard), { at: 0.004, over: 0.1 + 0.14 * hard, early: 1.5 }, (at, k) => {
      const f = take.between(1100, 3800);
      take.hiss({ at, len: 0.022, band: [f * 0.6, f * 1.7], env: [0, 0, 0.003, 1, 0.02, 0], gain: take.between(0.3, 0.9) * (1 - 0.6 * k), wide: 0.9 });
    });
    take.hiss({ len: 0.16, band: [120, 900], env: [0, 0, 0.012, 1, 0.15, 0], gain: 0.7 });
  },
  grass(take, hard) {
    take.hiss({ len: 0.17 + 0.16 * hard, band: [700, 5200], to: [500, 2600], env: [0, 0, 0.03, 0.55, 0.07, 0.3, 0.16 + 0.16 * hard, 0], gain: 0.55, wide: 0.9 });
    take.scatter(7 + Math.round(9 * hard), { over: 0.13 + 0.16 * hard }, (at) => {
      take.hiss({ at, len: 0.012, band: [2200, 7000], env: [0, 1, 0.011, 0], gain: take.between(0.2, 0.7), wide: 1 });
    });
  },
  water(take, hard) {
    take.hiss({ len: 0.24 + 0.2 * hard, band: [260, 2800], to: [180, 900], env: [0, 0, 0.012, 1, 0.07, 0.35, 0.23 + 0.2 * hard, 0], gain: 0.9, wide: 0.8 });
    take.scatter(3 + Math.round(5 * hard), { at: 0.03, over: 0.2 }, (at) => {
      const f = take.between(260, 620);
      take.tone({ at, f, to: f * take.between(1.4, 2), len: 0.05, gain: 0.32, pan: take.between(-0.5, 0.5) });
    });
  },
  soft(take, hard) {
    take.hiss({ len: 0.16 + 0.14 * hard, band: [70, 520], env: [0, 0, 0.02, 1, 0.14 + 0.14 * hard, 0], gain: 1.1 });
  },
};
/** Nothing knocks on sand, cloth or a lawn. */
const DULL: ReadonlySet<Footing> = new Set(['sand', 'grass', 'soft', 'water']);

export const foot = (footing: Footing): Recipe => {
  const dull = DULL.has(footing);
  return ({ take }) => {
    const t = take(0.4);
    const f = t.between(78, 96);
    t.tone({ f: f * 1.15, to: f * 0.9, len: 0.075, over: 0.015, gain: dull ? 0.5 : 0.3 });
    if (!dull) t.hiss({ len: 0.012, band: [250, 1500], env: [0, 1, 0.011, 0], gain: 0.5 });
    GROUND[footing](t, 0);
    // The ball of the foot, after the heel.
    const toe = t.between(0.052, 0.075);
    return t.hiss({ at: toe, len: 0.03, band: dull ? [200, 900] : [300, 1900], env: [0, 0, 0.004, 1, 0.028, 0], gain: 0.28 });
  };
};
export const landing = (footing: Footing): Recipe => {
  const dull = DULL.has(footing);
  return ({ take }) => {
    const t = take(0.9);
    t.tone({ f: 92, to: 54, len: 0.3, over: 0.04, gain: 1.1 });
    t.hiss({ len: 0.2, band: [50, 420], env: [0, 0, 0.004, 1, 0.19, 0], gain: 1, dark: true });
    GROUND[footing](t, 1);
    // One foot after the other, and then what they have on.
    const second = t.between(0.02, 0.045);
    t.tone({ at: second, f: 84, to: 60, len: 0.16, over: 0.03, gain: 0.5 });
    if (!dull) t.hiss({ at: second, len: 0.014, band: [300, 2000], env: [0, 1, 0.013, 0], gain: 0.5 });
    return t.hiss({ at: 0.05, len: 0.24, band: [500, 2200], to: [350, 900], env: [0, 0, 0.05, 1, 0.23, 0], gain: 0.16, wide: 0.8 }).push(1.3);
  };
};

/** Something heavy meets something hard. Nothing big touches all at once, and that is what makes it big: `f` is what is left ringing. */
export const slab = (t: Take, { at = 0, f, gain = 1 }: { at?: number; f: number; gain?: number }) => {
  for (const [late, loud] of [
    [0, 1],
    [t.between(0.006, 0.013), 0.55],
    [t.between(0.02, 0.034), 0.35],
  ] as const)
    t.hiss({ at: at + late, len: 0.05, band: [170, 1500], to: [140, 700], env: [0, 1, 0.012, 0.4, 0.048, 0], gain: loud * gain });
  t.hiss({ at, len: 0.32, band: [45, 420], env: [0, 0, 0.003, 1, 0.06, 0.45, 0.31, 0], gain: 1.4 * gain, dark: true, wide: 0.4 });
  t.tone({ at, f: f * 1.45, to: f, len: 0.34, over: 0.03, gain });
  return t.strike({ at, f: f * 2.3, body: BODIES.stone, ring: 2.4, gain: 0.6 * gain, hard: 0.5, loose: 0.07 });
};

/** Drops of one sound: rubble, glitter, spray. */
const shower = (t: Take, n: number, over: number, early: number, each: (at: number, k: number) => void) => t.scatter(n, { over, early }, each);

export const everyday: Record<Exclude<keyof typeof EVERYDAY, 'step' | 'land'>, Recipe> = {
  jump({ take }) {
    const t = take(0.4);
    t.hiss({ len: 0.05, band: [260, 1900], env: [0, 0, 0.006, 1, 0.045, 0], gain: 0.7 });
    t.tone({ f: 95, to: 165, len: 0.11, gain: 0.5 });
    return t.hiss({ at: 0.02, len: 0.26, band: [240, 900], to: [500, 2400], env: [0, 0, 0.08, 1, 0.25, 0], gain: 0.42, wide: 0.9 });
  },
  bounce({ take }) {
    const t = take(0.7);
    const f = t.between(70, 86);
    // Down into the cloth, every spring round the edge pulled long, and flung back up out of it.
    t.hiss({ len: 0.2, band: [60, 620], env: [0, 0, 0.004, 1, 0.05, 0.5, 0.19, 0], gain: 1.3, dark: true });
    t.strike({ f, body: BODIES.skin, gain: 1, hard: 0.3, loose: 0.03 });
    t.tone({ at: 0.05, f: f * 1.5, to: f * 2.2, len: 0.42, over: 0.25, env: [0, 0, 0.03, 0.6, 0.42, 0], vibrato: [21, 0.07], gain: 0.4, wave: 'triangle' });
    shower(t, 9, 0.22, 1, (at, k) => t.strike({ at: at + 0.03, f: t.between(380, 820), body: BODIES.steel, ring: 0.2, hard: 0.6, loose: 0.05, gain: 0.13 * (1 - 0.5 * k), pan: t.between(-0.9, 0.9) }));
    return t.hiss({ at: 0.08, len: 0.32, band: [180, 700], to: [420, 1700], env: [0, 0, 0.12, 1, 0.31, 0], gain: 0.55, wide: 0.8 }).push(1.2);
  },
  launch({ take }) {
    const t = take(1);
    t.tone({ f: 105, to: 50, len: 0.42, over: 0.07, gain: 1 });
    t.hiss({ len: 0.3, band: [50, 460], env: [0, 0, 0.004, 1, 0.07, 0.5, 0.29, 0], gain: 1.2, dark: true });
    t.hiss({ len: 0.05, band: [120, 1600], env: [0, 0, 0.002, 1, 0.048, 0], gain: 0.9 });
    t.hiss({ len: 0.95, band: [130, 700], to: [420, 2700], bend: 0.7, env: [0, 0, 0.05, 0.9, 0.24, 1, 0.92, 0], gain: 0.85, wide: 1 });
    return t.push(1.4);
  },
  bump({ take }) {
    const t = take(0.35);
    t.tone({ f: 130, to: 88, len: 0.13, over: 0.02, gain: 0.8 });
    t.strike({ f: 135, body: BODIES.wood, gain: 0.7, hard: 0.15, ring: 1.3 });
    return t.hiss({ len: 0.14, band: [180, 1300], env: [0, 0, 0.004, 1, 0.03, 0.4, 0.13, 0], gain: 1 });
  },
  click({ take }) {
    const t = take(0.16);
    const f = t.between(1250, 1500);
    t.strike({ f, body: BODIES.plastic, ring: 0.28, hard: 0.95, gain: 0.7 });
    t.hiss({ len: 0.004, band: [1800, 7000], env: [0, 1, 0.004, 0], gain: 0.6 });
    // And back.
    return t.strike({ at: t.between(0.062, 0.08), f: f * 1.32, body: BODIES.plastic, ring: 0.2, hard: 0.95, gain: 0.32 });
  },
  press({ take }) {
    const t = take(0.4);
    t.strike({ f: 175, body: BODIES.plastic, ring: 1.5, hard: 0.6, gain: 1.1 });
    t.tone({ f: 120, to: 86, len: 0.12, over: 0.02, gain: 0.6 });
    for (const at of [0, 0.009]) t.hiss({ at, len: 0.04, band: [260, 2400], env: [0, 1, 0.012, 0.3, 0.038, 0], gain: 0.8 });
    // The spring under it.
    shower(t, 7, 0.1, 1, (at) => t.strike({ at: at + 0.02, f: t.between(620, 960), body: BODIES.steel, ring: 0.12, hard: 0.8, loose: 0.05, gain: 0.1 }));
    t.strike({ at: 0.13, f: 260, body: BODIES.plastic, ring: 1.1, hard: 0.7, gain: 0.45 });
    return t.hiss({ at: 0.13, len: 0.02, band: [700, 3000], env: [0, 1, 0.018, 0], gain: 0.5 });
  },
  pop({ take, note, which }) {
    const t = take(0.4);
    const f = note(which % 5);
    t.tone({ f, to: f * 2.5, len: 0.055, gain: 1 });
    t.hiss({ len: 0.012, band: [500, 2400], env: [0, 1, 0.011, 0], gain: 0.4 });
    // What was in it, let out: a breath, and the note it burst on.
    t.hiss({ at: 0.012, len: 0.16, band: [300, 1300], to: [200, 700], env: [0, 0, 0.008, 1, 0.15, 0], gain: 0.28, wide: 1 });
    return t.strike({ at: 0.03, f: f * 2, body: BODIES.bar, ring: 0.25, gain: 0.2, hard: 0.4 });
  },
  shatter({ take }) {
    const t = take(1.3);
    // The crack, the pane, and all of it on the ground: high enough to leave the words alone.
    t.hiss({ len: 0.03, band: [300, 9000], env: [0, 1, 0.008, 0.5, 0.028, 0], gain: 1.2, wide: 0.8 });
    t.hiss({ len: 0.12, band: [140, 700], env: [0, 1, 0.11, 0], gain: 0.8 });
    t.hiss({ len: 0.6, band: [4200, 12000], env: [0, 0, 0.004, 0.9, 0.09, 0.3, 0.58, 0], gain: 0.6, wide: 1 });
    shower(t, 46, 0.95, 2, (at, k) => {
      const f = t.between(2100, 3400) * (1 + 1.2 * k * t.random());
      t.strike({ at, f, body: BODIES.glass, ring: t.between(0.03, 0.14), hard: 1, loose: 0.05, gain: 0.5 * t.random() ** 2 * (1 - 0.75 * k), pan: t.between(-0.95, 0.95) });
    });
    return t.strike({ at: t.between(0.85, 1), f: t.between(3800, 4600), body: BODIES.glass, ring: 0.16, gain: 0.07, pan: 0.6 });
  },
  chime({ take, note }) {
    const t = take(1.5);
    const f = note(5);
    t.strike({ f, body: BODIES.bar, ring: 1.2, hard: 0.45, loose: 0, gain: 0.8 });
    t.tone({ f: f * 2.003, len: 0.7, gain: 0.14, pan: 0.4 });
    t.tone({ f: f * 0.5, len: 0.5, gain: 0.2 });
    return t.hiss({ len: 0.012, band: [900, 3600], env: [0, 1, 0.01, 0], gain: 0.12 }).room({ seconds: 0.9, wet: 0.1, dull: 0.5 });
  },
  whoosh({ take }) {
    const t = take(0.62);
    const [top, side] = [t.between(620, 900), t.random() < 0.5 ? 1 : -1];
    t.hiss({ len: 0.24, band: [120, 420], to: [240, top], env: [0, 0, 0.18, 0.9, 0.24, 1], gain: 0.8, wide: 0.7, pan: [-0.35 * side, 0] });
    return t.hiss({ at: 0.24, len: 0.34, band: [240, top], to: [110, 330], bend: 0.7, env: [0, 1, 0.1, 0.55, 0.33, 0], gain: 0.8, wide: 0.7, pan: [0, 0.4 * side] });
  },
  splash({ take }) {
    const t = take(1);
    t.tone({ f: 210, to: 74, len: 0.2, over: 0.08, gain: 0.7 });
    t.hiss({ len: 0.75, band: [320, 5200], to: [220, 1200], env: [0, 0, 0.014, 1, 0.12, 0.42, 0.34, 0.16, 0.72, 0], gain: 0.9, wide: 1 });
    shower(t, 14, 0.75, 1.3, (at, k) => {
      const f = t.between(300, 1050);
      t.tone({ at: at + 0.05, f, to: f * t.between(1.3, 2.1), len: t.between(0.03, 0.07), gain: 0.32 * (1 - 0.6 * k), pan: t.between(-0.9, 0.9) });
    });
    return t;
  },
  rustle({ take }) {
    const t = take(0.55);
    const long = t.between(0.28, 0.42);
    t.hiss({ len: long, band: [900, 4200], env: [0, 0, 0.06, 0.6, long * 0.6, 0.35, long, 0], gain: 0.35, wide: 1 });
    return shower(t, 18, long, 1, (at) => {
      const f = t.between(1200, 5200);
      t.hiss({ at, len: t.between(0.008, 0.035), band: [f * 0.6, f * 1.6], env: [0, 0, 0.003, 1, 0.03, 0], gain: t.between(0.25, 0.9), pan: t.between(-0.6, 0.6), wide: 0.5 });
    });
  },
  thud({ take }) {
    const t = take(0.8);
    slab(t, { f: t.between(56, 72) });
    // Whatever was lying about.
    return shower(t, 9, 0.34, 1.3, (at, k) => t.hiss({ at: at + 0.04, len: 0.014, band: [420, 2000], env: [0, 1, 0.012, 0], gain: 0.28 * (1 - k), pan: t.between(-0.7, 0.7) })).push(1.4);
  },
  coin({ take, note }) {
    const t = take(1);
    const [low, high] = [note(5), note(8)];
    t.strike({ f: low, body: BODIES.bar, ring: 0.2, gain: 0.6, hard: 0.8, loose: 0 });
    t.strike({ at: 0.07, f: high, body: BODIES.bar, ring: 0.62, gain: 0.8, hard: 0.8, loose: 0 });
    // The edge of it, which is what says money.
    for (const at of [0, 0.07]) t.strike({ at, f: 4300, body: BODIES.coin, ring: 0.2 + 3 * at, gain: 0.22, hard: 1, loose: 0.02 });
    return t.hiss({ at: 0.07, len: 0.006, band: [2000, 8000], env: [0, 1, 0.005, 0], gain: 0.2 });
  },
  spark({ take }) {
    const t = take(0.5);
    shower(t, 16, 0.3, 1.6, (at, k) => {
      const f = t.between(1700, 5600);
      t.hiss({ at, len: 0.012, band: [f * 0.7, f * 1.8], env: [0, 1, t.between(0.003, 0.011), 0], gain: t.between(0.4, 1) * (1 - 0.5 * k), pan: t.between(-0.6, 0.6) });
    });
    return t.tone({ f: 100, len: 0.22, wave: 'saw', env: [0, 0, 0.005, 1, 0.1, 0.4, 0.21, 0], vibrato: [43, 0.2], gain: 0.22 });
  },
  squeak({ take }) {
    const t = take(0.35);
    const f = t.between(560, 720);
    t.tone({ f, to: f * 1.6, len: 0.085, over: 0.06, env: [0, 0, 0.008, 1, 0.08, 0.2], gain: 0.7, wave: 'triangle', bent: [2, 1.2, 0.3] });
    return t.tone({ at: 0.085, f: f * 1.7, to: f * 0.9, len: 0.12, env: [0, 0.2, 0.02, 1, 0.115, 0], gain: 0.7, wave: 'triangle', bent: [2, 1.6, 0.3] }).hiss({ len: 0.2, band: [900, 3000], env: [0, 0, 0.03, 1, 0.19, 0], gain: 0.05 });
  },
  clap({ take }) {
    const t = take(0.6);
    // Two gloves that meet a little crooked.
    for (const [at, gain] of [
      [0, 1],
      [t.between(0.006, 0.011), 0.6],
    ] as const)
      t.hiss({ at, len: 0.07, band: [380, 3400], to: [300, 1400], env: [0, 0, 0.001, 1, 0.014, 0.35, 0.068, 0], gain });
    t.tone({ f: 260, to: 120, len: 0.09, over: 0.03, gain: 0.9 });
    return t.room({ seconds: 0.35, wet: 0.16, dull: 0.5, size: 0.6 });
  },
  drip({ take, note }) {
    const t = take(0.6);
    const f = note(5);
    t.tone({ f: f * 0.62, to: f, len: 0.4, over: 0.035, gain: 0.9 });
    t.tone({ at: 0.004, f: f * 1.9, to: f * 2.4, len: 0.05, gain: 0.25 });
    return t.room({ seconds: 0.7, wet: 0.14, dull: 0.35 });
  },
  strum({ take, note }) {
    const t = take(1.7);
    const f = note(0);
    t.pluck({ f, len: 1.6, bright: 0.55, gain: 0.8, pan: -0.15 });
    t.pluck({ at: 0.004, f: f * 2.002, len: 1, bright: 0.7, gain: 0.35, pan: 0.3 });
    return t.strike({ f: f * 0.5, body: BODIES.bar, ring: 0.3, gain: 0.3, hard: 0.2 }).hiss({ len: 0.008, band: [1200, 5000], env: [0, 1, 0.007, 0], gain: 0.2 });
  },
  key({ take }) {
    const t = take(0.36);
    // As big as a paving stone, and hollow.
    const f = t.between(128, 156);
    t.strike({ f, body: BODIES.plastic, ring: 1.7, gain: 1.1, hard: 0.55, loose: 0.03 });
    t.tone({ f: f * 1.7, to: f * 0.8, len: 0.09, over: 0.03, gain: 0.6 });
    t.hiss({ len: 0.012, band: [700, 3200], env: [0, 1, 0.01, 0], gain: 0.35 });
    return t.strike({ at: t.between(0.1, 0.125), f: f * 1.6, body: BODIES.plastic, ring: 0.8, gain: 0.3, hard: 0.7 });
  },
  stone({ take }) {
    const t = take(0.9);
    const f = t.between(62, 78);
    slab(t, { f });
    t.strike({ at: 0.007, f: f * 5.3, body: BODIES.stone, ring: 1.6, gain: 0.5, hard: 0.8, loose: 0.08 });
    // It grinds into its place, and crumbs come off it.
    shower(t, 34, 0.3, 1.4, (at, k) => t.hiss({ at: at + 0.02, len: 0.011, band: [360, 2300], env: [0, 1, 0.01, 0], gain: t.between(0.15, 0.55) * (1 - k), pan: t.between(-0.4, 0.4) }));
    return shower(t, 8, 0.5, 1.5, (at, k) => t.strike({ at: at + 0.09, f: t.between(500, 1300), body: BODIES.stone, ring: 0.4, gain: 0.14 * (1 - 0.8 * k), pan: t.between(-0.8, 0.8), hard: 0.9, loose: 0.1 })).push(1.3);
  },
  paper({ take }) {
    const t = take(0.8);
    // A sheet as big as a sail: the air under it, the flap, and the snap as it is flat.
    t.hiss({ len: 0.34, band: [110, 700], to: [200, 2200], env: [0, 0, 0.12, 0.8, 0.26, 1, 0.33, 0], gain: 0.8, wide: 0.8 });
    shower(t, 11, 0.3, 0.8, (at) => t.hiss({ at, len: 0.03, band: [500, 3400], env: [0, 0, 0.004, 1, 0.028, 0], gain: t.between(0.2, 0.55), pan: t.between(-0.6, 0.6) }));
    t.hiss({ at: 0.31, len: 0.05, band: [250, 4600], env: [0, 1, 0.045, 0], gain: 1 });
    return t.tone({ at: 0.31, f: 180, to: 80, len: 0.12, over: 0.05, gain: 0.6 }).hiss({ at: 0.34, len: 0.3, band: [700, 3000], env: [0, 0.5, 0.29, 0], gain: 0.16, wide: 1 });
  },
  creak({ take }) {
    const t = take(0.9);
    // Rope over wood: it sticks and lets go, quicker and quicker.
    let at = 0.02;
    while (at < 0.75) {
      const loud = Math.sin((Math.PI * at) / 0.78);
      t.strike({ at, f: 290 + 130 * loud, body: BODIES.wood, ring: 0.5, gain: 0.5 * loud * t.between(0.6, 1), hard: 0.6, loose: 0.02 });
      at += (0.021 - 0.011 * loud) * t.between(0.85, 1.15);
    }
    return t;
  },
  well({ take, note }) {
    const t = take(1);
    t.strike({ f: note(5), body: BODIES.bar, ring: 0.4, gain: 0.6, hard: 0.5, loose: 0, pan: -0.3 });
    t.strike({ at: 0.055, f: note(7), body: BODIES.bar, ring: 0.6, gain: 0.7, hard: 0.5, loose: 0, pan: 0.3 });
    return t.tone({ at: 0.055, f: note(10), len: 0.3, gain: 0.08 }).room({ seconds: 0.8, wet: 0.12 });
  },
  heavy({ take }) {
    const t = take(1.2);
    t.tone({ f: 150, to: 41, len: 0.7, over: 0.2, gain: 1.4 });
    t.hiss({ len: 1.1, band: [45, 900], to: [35, 160], bend: 0.5, env: [0, 0, 0.004, 1, 0.1, 0.5, 1.05, 0], gain: 1.2, dark: true, wide: 0.9 });
    return t.push(1.8);
  },
};
