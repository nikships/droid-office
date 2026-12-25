import { type Recipe, slab } from './everyday';
import type { BLISS } from './kinds';
import { BODIES } from './take';

/** The moments of BLISS that sound like nothing else in it, in the order they come. */
export const bliss: Record<keyof typeof BLISS, Recipe> = {
  /** Something under them wakes up, and takes them with it. */
  lifted({ take, note }) {
    const t = take(3.2);
    t.tone({ f: note(-10), to: note(-5), len: 2.6, over: 1.5, env: [0, 0, 0.5, 0.8, 1.5, 1, 2.6, 0], gain: 0.9 });
    for (const [k, step] of [0, 3, 5, 7].entries()) t.tone({ at: 0.18 * k, f: note(step), len: 2.4, env: [0, 0, 0.7, 0.2, 1.3, 0.16, 2.4, 0], vibrato: [4.6, 0.003], pan: k % 2 ? 0.5 : -0.5 });
    t.hiss({ len: 2.6, band: [120, 500], to: [260, 1300], env: [0, 0, 0.9, 0.7, 1.4, 1, 2.6, 0], gain: 0.4, wide: 1 });
    return t.room({ seconds: 2, wet: 0.16, dull: 0.5 });
  },
  /** A key as big as a van goes down, meets the desk, and comes back up. */
  bigkey({ take, which }) {
    const t = take(1.4);
    const f = 74 * (1 + 0.12 * which);
    t.hiss({ len: 0.012, band: [500, 3000], env: [0, 1, 0.01, 0], gain: 0.6 });
    t.strike({ f: f * 2, body: BODIES.plastic, ring: 3, gain: 1, hard: 0.5 });
    t.tone({ at: 0.03, f: f * 2.2, to: f * 0.62, len: 0.5, over: 0.11, gain: 1.4 });
    t.strike({ at: 0.03, f, body: BODIES.wood, ring: 3.4, gain: 0.9, hard: 0.35 });
    t.strike({ at: 0.34, f: f * 3.1, body: BODIES.plastic, ring: 2, gain: 0.35, hard: 0.6 });
    return t.push(1.6).room({ seconds: 0.8, wet: 0.09, dull: 0.7 });
  },
  /** The whole desktop, played backwards. */
  undone({ take, note }) {
    const t = take(1.5);
    for (const [k, step] of [10, 8, 7, 5, 3, 2, 0].entries()) t.strike({ at: 0.06 + 0.12 * k, f: note(step), body: BODIES.bar, ring: 0.6, gain: 0.5, loose: 0, pan: 0.6 - 0.2 * k });
    t.hiss({ len: 1.4, band: [300, 3400], to: [150, 700], env: [0, 1, 0.3, 0.6, 1.4, 0], gain: 0.5, wide: 1, pan: [0.6, -0.6] });
    return t.turned();
  },
  /** The button the whole place has been waiting for. */
  button({ take, note }) {
    const t = take(2.4);
    t.strike({ f: 150, body: BODIES.plastic, ring: 3, gain: 1, hard: 0.7 });
    t.tone({ f: 200, to: 38, len: 1.1, over: 0.22, gain: 1.6 });
    t.hiss({ len: 0.7, band: [40, 500], env: [0, 0, 0.004, 1, 0.12, 0.4, 0.68, 0], gain: 1, dark: true });
    for (const step of [-5, 0, 3]) t.strike({ at: 0.02, f: note(step), body: BODIES.bell, ring: 1.2, gain: 0.16, loose: 0 });
    return t.push(1.6).room({ seconds: 1.4, wet: 0.12, dull: 0.6 });
  },
  /** A page as wide as a street comes apart from one end to the other. */
  torn({ take }) {
    const t = take(1.8);
    t.hiss({ len: 0.9, band: [260, 1100], to: [420, 1900], env: [0, 0, 0.02, 1, 0.5, 0.6, 0.88, 0], gain: 0.6, wide: 0.6, pan: [-0.8, 0.8] });
    t.scatter(60, { over: 0.85, early: 0.9 }, (at, k) => t.hiss({ at, len: 0.02, band: [380, 1900], env: [0, 1, 0.018, 0], gain: t.between(0.3, 0.9), pan: -0.8 + 1.6 * k }));
    t.tone({ f: 140, to: 46, len: 0.6, over: 0.2, gain: 1 });
    return t.scatter(9, { at: 0.8, over: 0.8 }, (at, k) => t.hiss({ at, len: 0.12, band: [260, 1100], env: [0, 0, 0.04, 1, 0.11, 0], gain: 0.22 * (1 - k), pan: t.between(-0.9, 0.9), wide: 1 }));
  },
  /** The floor goes. The stomach first, then the air. */
  falls({ take }) {
    const t = take(3);
    t.tone({ f: 170, to: 42, len: 1.3, over: 1.1, env: [0, 0, 0.03, 1, 0.8, 0.5, 1.3, 0], gain: 1 });
    return t.hiss({ len: 2.9, band: [90, 500], to: [260, 1300], bend: 1.4, env: [0, 0, 0.25, 0.3, 1.6, 1, 2.9, 0], gain: 0.9, wide: 1 });
  },
  /** Caught by something the size of a house, with nothing in it but air. */
  cushion({ take }) {
    const t = take(2.2);
    t.tone({ f: 120, to: 36, len: 0.9, over: 0.35, gain: 1.4 });
    t.hiss({ len: 0.3, band: [60, 700], env: [0, 0, 0.012, 1, 0.28, 0], gain: 1.1, dark: true });
    t.hiss({ at: 0.06, len: 1.5, band: [300, 2600], to: [160, 700], env: [0, 0, 0.1, 1, 0.5, 0.5, 1.5, 0], gain: 0.55, wide: 1 });
    return t.tone({ at: 0.5, f: 62, to: 88, len: 0.7, env: [0, 0, 0.2, 0.6, 0.7, 0], gain: 0.6 }).push(1.4);
  },
  /** The last window of them all, shut for good. */
  slam({ take }) {
    const t = take(3);
    t.hiss({ len: 0.03, band: [200, 3600], env: [0, 1, 0.028, 0], gain: 1.2 });
    t.strike({ f: 88, body: BODIES.wood, ring: 5, gain: 1.4, hard: 0.6 });
    t.strike({ f: 176, body: BODIES.steel, ring: 0.8, gain: 0.3, hard: 0.4 });
    t.tone({ f: 170, to: 34, len: 1.3, over: 0.24, gain: 1.6 });
    t.strike({ at: 0.09, f: 640, body: BODIES.glass, ring: 0.2, gain: 0.14, pan: 0.5 });
    return t.push(1.7).room({ seconds: 2.6, wet: 0.2, dull: 0.6, size: 1.4, wait: 0.03 });
  },
  /** The headliner puts a foot down. */
  stomp({ take }) {
    const t = take(1.9);
    const f = t.between(33, 38);
    t.tone({ f: f * 4, to: f, len: 1.1, over: 0.16, gain: 1.7 });
    t.hiss({ len: 0.05, band: [90, 1300], env: [0, 1, 0.045, 0], gain: 0.8 });
    t.hiss({ len: 1.4, band: [40, 420], to: [30, 120], env: [0, 0, 0.006, 1, 0.2, 0.4, 1.4, 0], gain: 1.1, dark: true, wide: 0.9 });
    return t.scatter(10, { at: 0.08, over: 0.7, early: 1.3 }, (at, k) => t.strike({ at, f: t.between(340, 900), body: BODIES.stone, ring: 0.5, gain: 0.09 * (1 - k), pan: t.between(-0.9, 0.9) })).push(1.7);
  },
  /** A pipe wide enough to walk through is joined on. */
  pipe({ take, note }) {
    const t = take(2);
    t.strike({ f: note(-10), body: BODIES.steel, ring: 1.5, gain: 0.8, hard: 0.35, loose: 0.01 });
    t.tone({ f: 130, to: 52, len: 0.5, over: 0.1, gain: 1.2 });
    t.hiss({ len: 0.03, band: [300, 2600], env: [0, 1, 0.028, 0], gain: 0.6 });
    return t.push(1.3).room({ seconds: 1.5, wet: 0.24, dull: 0.35, size: 0.7 });
  },
  /** The bow pulls tight. */
  bow({ take, note }) {
    const t = take(1.8);
    let at = 0;
    while (at < 0.42) void (t.hiss({ at, len: 0.016, band: [300, 1500], env: [0, 0, 0.002, 1, 0.015, 0], gain: (0.2 + at) * t.between(0.5, 1) }), (at += (0.03 - 0.045 * at) * t.between(0.8, 1.2)));
    // Silk, all the way along it.
    t.hiss({ len: 0.46, band: [240, 900], to: [500, 2300], env: [0, 0, 0.42, 1, 0.45, 0], gain: 0.6, wide: 0.5 });
    slab(t, { at: 0.44, f: 62, gain: 0.9 });
    for (const [k, step] of [0, 3, 5].entries()) t.pluck({ at: 0.44 + 0.012 * k, f: note(step), len: 1.2, bright: 0.6, gain: 0.5, pan: 0.4 * (k - 1) });
    return t.room({ seconds: 1, wet: 0.12 });
  },
  /** Rubber, ink, and the desk under both. */
  stamp({ take }) {
    const t = take(0.9);
    slab(t, { f: 58, gain: 1.2 });
    t.strike({ f: 104, body: BODIES.wood, ring: 3.4, gain: 1, hard: 0.5, loose: 0.03 });
    // The rubber lets go of the ink.
    return t.hiss({ at: 0.15, len: 0.13, band: [300, 900], to: [600, 2200], env: [0, 0, 0.09, 1, 0.125, 0], gain: 0.35 }).push(1.5);
  },
  /** Everything they said yes to goes off under them. */
  blastoff({ take, note }) {
    const t = take(3.2);
    t.tone({ f: 190, to: 32, len: 1.4, over: 0.3, gain: 1.7 });
    t.hiss({ len: 3, band: [40, 1500], to: [90, 420], bend: 0.8, env: [0, 0, 0.008, 1, 0.5, 0.75, 1.6, 0.4, 3, 0], gain: 1.2, dark: true, wide: 1 });
    t.hiss({ len: 1.8, band: [240, 1200], to: [700, 4600], env: [0, 0, 0.05, 0.8, 0.7, 0.6, 1.8, 0], gain: 0.4, wide: 1 });
    return t.tone({ f: note(-5), to: note(5), len: 1.5, over: 1.4, env: [0, 0, 0.2, 0.3, 1.5, 0], wave: 'triangle', gain: 0.4 }).push(1.6);
  },
  /** Every coin in the machine. */
  jackpot({ take, note }) {
    const t = take(3);
    for (const [k, step] of [2, 3, 5, 7].entries()) t.strike({ at: 0.07 * k, f: note(step), body: BODIES.bar, ring: 1, gain: 0.4, loose: 0, pan: 0.3 * (k % 2 ? 1 : -1) });
    // Out of the hopper, into the tray, and over the edge of it.
    t.scatter(90, { at: 0.12, over: 2.3, early: 1.2 }, (at, k) => {
      t.strike({ at, f: t.between(3700, 5400), body: BODIES.coin, ring: t.between(0.05, 0.22), hard: 1, loose: 0.03, gain: t.between(0.08, 0.3) * (1 - 0.75 * k), pan: t.between(-0.9, 0.9) });
      t.hiss({ at, len: 0.014, band: [240, 1000], env: [0, 1, 0.012, 0], gain: t.between(0.1, 0.4) * (1 - 0.75 * k), pan: t.between(-0.5, 0.5) });
    });
    return t.room({ seconds: 1, wet: 0.08 });
  },
  /** The blanket fills, and the bed goes with it. */
  sail({ take, note }) {
    const t = take(2.8);
    t.hiss({ len: 0.5, band: [90, 900], env: [0, 0, 0.16, 1, 0.24, 0.7, 0.5, 0], gain: 1.1, wide: 0.7 });
    t.tone({ at: 0.16, f: 110, to: 48, len: 0.6, over: 0.2, gain: 1.1 });
    t.hiss({ at: 0.2, len: 2.5, band: [150, 700], to: [240, 1100], env: [0, 0, 0.3, 1, 0.9, 0.35, 2.5, 0], gain: 0.32, wide: 1 });
    for (const step of [0, 5, 7]) t.tone({ at: 0.3, f: note(step), len: 2.2, env: [0, 0, 0.5, 0.05, 2.2, 0], vibrato: [5, 0.003] });
    return t;
  },
  /** Over the top of the hill. */
  plunge({ take, note }) {
    const t = take(2.6);
    t.tone({ f: note(0), to: note(-10), len: 1.2, over: 1, env: [0, 0, 0.02, 1, 0.9, 0.5, 1.2, 0], gain: 1 });
    t.hiss({ len: 2.5, band: [140, 700], to: [500, 3600], env: [0, 0, 0.3, 0.6, 1.1, 1, 2.5, 0], gain: 0.9, wide: 1 });
    return t.scatter(22, { over: 1.4, early: 0.8 }, (at) => t.strike({ at, f: 300, body: BODIES.steel, ring: 0.06, gain: 0.14, hard: 0.7 }));
  },
  /** Along the top of the sea at full speed, with a wall of spray either side. */
  skimmed({ take }) {
    const t = take(2.4);
    t.hiss({ len: 0.08, band: [200, 2000], env: [0, 1, 0.075, 0], gain: 1.1 });
    t.tone({ f: 150, to: 44, len: 0.6, over: 0.14, gain: 1.2 });
    for (const side of [-1, 1]) t.hiss({ at: 0.02, len: 2.2, band: [220, 1500], to: [160, 700], env: [0, 0, 0.08, 1, 0.6, 0.6, 2.2, 0], gain: 0.5, wide: 0.6, pan: [0.4 * side, side] });
    return t
      .scatter(24, { at: 0.5, over: 1.7 }, (at, k) => {
        const f = t.between(420, 1100);
        t.tone({ at, f, to: f * 1.6, len: 0.05, gain: 0.16 * (1 - k), pan: t.between(-1, 1) });
      })
      .push(1.2);
  },
  /** A finger on a drop that hangs in the air, and what the drops round it say to that. */
  ping({ take, note }) {
    const t = take(2.4);
    for (const [at, step, gain, pan] of [
      [0, 5, 1, 0],
      [0.13, 8, 0.4, -0.6],
      [0.24, 7, 0.28, 0.7],
      [0.42, 10, 0.14, -0.3],
    ] as const) {
      const f = note(step);
      t.tone({ at, f: f * 0.7, to: f, len: 0.5, over: 0.03, gain, pan });
      t.strike({ at, f, body: BODIES.glass, ring: 0.7, hard: 0.3, loose: 0, gain: 0.35 * gain, pan });
    }
    return t.room({ seconds: 1.8, wet: 0.18, dull: 0.4 });
  },
  /** Somebody as tall as the towers stands up out of the canal. */
  surfaces({ take }) {
    const t = take(3.4);
    t.tone({ f: 44, to: 66, len: 2.4, env: [0, 0, 0.05, 1, 0.5, 0.4, 2.4, 0], vibrato: [7, 0.03], gain: 1.3 });
    t.hiss({ len: 3.3, band: [60, 900], to: [140, 1200], env: [0, 0, 0.03, 1, 0.4, 0.4, 3.3, 0], gain: 1, wide: 1 });
    return t.scatter(40, { at: 0.5, over: 2.6 }, (at, k) => t.hiss({ at, len: 0.05, band: [400, 1700], env: [0, 0, 0.01, 1, 0.045, 0], gain: 0.2 * (1 - k), pan: t.between(-1, 1) })).push(1.4);
  },
  /** A hand as big as a square, flat on the bridge beside them. */
  slap({ take }) {
    const t = take(3);
    slab(t, { f: 46, gain: 1.5 });
    t.strike({ f: 74, body: BODIES.stone, ring: 6, gain: 0.8, hard: 0.5, loose: 0.05 });
    // The whole street jumps, and everything on it comes down again.
    t.hiss({ at: 0.03, len: 2.4, band: [50, 900], to: [40, 260], bend: 0.6, env: [0, 0, 0.03, 1, 0.4, 0.45, 2.4, 0], gain: 1.1, dark: true, wide: 1 });
    t.scatter(30, { at: 0.2, over: 1.3, early: 1.3 }, (at, k) => t.strike({ at, f: t.between(260, 950), body: k < 0.5 ? BODIES.stone : BODIES.wood, ring: 0.6, gain: 0.2 * (1 - 0.8 * k), pan: t.between(-1, 1), hard: 0.8, loose: 0.1 }));
    return t.push(1.6).room({ seconds: 1.8, wet: 0.14, dull: 0.6, size: 1.3 });
  },
  /** A finger through the skin of the spring, in the quietest place of the show. */
  touched({ take, note }) {
    const t = take(3.4);
    for (const [k, step] of [5, 8, 10].entries()) t.strike({ at: 0.14 * k, f: note(step), body: BODIES.glass, ring: 2, hard: 0.15, loose: 0, gain: 0.5 - 0.12 * k, pan: 0.4 * (k - 1) });
    t.tone({ f: note(3), to: note(5), len: 0.16, gain: 0.4 });
    return t.hiss({ len: 0.4, band: [300, 1800], env: [0, 0, 0.05, 1, 0.4, 0], gain: 0.14, wide: 1 }).room({ seconds: 2.4, wet: 0.22, dull: 0.5 });
  },
  /** One more pass over the picture, sharper than the last. */
  pass({ take, note, which }) {
    const t = take(1.6);
    t.tone({ f: note(which), len: 1.3, env: [0, 0, 0.03, 0.5, 1.3, 0], gain: 0.6 });
    t.strike({ f: note(5 + which), body: BODIES.bar, ring: 0.8, gain: 0.4, loose: 0 });
    return t.hiss({ len: 0.6, band: [300, 1400], to: [1200, 7000], env: [0, 0, 0.2, 0.8, 0.6, 0], gain: 0.3, wide: 1, pan: [-0.8, 0.8] });
  },
  /** The light gets here. */
  dazzle({ take, note }) {
    const t = take(3.6);
    t.hiss({ len: 1.5, band: [200, 900], to: [900, 9000], env: [0, 0, 1.2, 1, 1.5, 0], gain: 0.5, wide: 1 });
    t.tone({ at: 1.2, f: 130, to: 39, len: 1, over: 0.3, gain: 1.3 });
    for (const [k, step] of [-5, 0, 3, 5, 8, 10].entries()) t.strike({ at: 1.2, f: note(step), body: BODIES.bell, ring: 1.7, hard: 0.5, loose: 0, gain: 0.3, pan: k % 2 ? 0.6 : -0.6 });
    return t.room({ seconds: 2.4, wet: 0.2, dull: 0.4 });
  },
  /** The fans run down, and there is a hill. */
  rundown({ take, note }) {
    const t = take(2.4);
    // The motor and its first overtones, going down together.
    for (const [ratio, gain] of [
      [1, 0.5],
      [2, 0.3],
      [3.02, 0.18],
    ] as const)
      t.tone({ f: note(-5) * ratio, to: 30 * ratio, len: 2.2, over: 2.1, wave: 'triangle', env: [0, 0, 0.12, 0.8, 1.2, 0.5, 2.2, 0], gain });
    t.hiss({ len: 2.2, band: [200, 1300], to: [70, 260], env: [0, 0, 0.12, 1, 2.2, 0], gain: 0.7, wide: 0.8 });
    // Every blade of the fan, further and further apart.
    for (let at = 0.05; at < 2.2; at += 0.022 + 0.05 * at ** 1.8) t.hiss({ at, len: 0.05, band: [220, 1150 - 340 * at], env: [0, 0, 0.018, 1, 0.048, 0], gain: 0.4 * Math.min(1, at * 6) * (1 - at / 2.4), pan: 0.2 });
    return t;
  },
  /** The headliner's shoe comes down on grass, and the hill gives a little. */
  planted({ take }) {
    const t = take(2.2);
    t.tone({ f: 120, to: 34, len: 1.2, over: 0.2, gain: 1.6 });
    t.hiss({ len: 0.5, band: [50, 500], env: [0, 0, 0.008, 1, 0.5, 0], gain: 1.1, dark: true });
    t.hiss({ at: 0.03, len: 1.2, band: [600, 4200], to: [400, 1800], env: [0, 0, 0.1, 0.8, 0.4, 0.4, 1.2, 0], gain: 0.32, wide: 1 });
    return t.push(1.6);
  },
  /** The machine says goodnight, and so does the show. */
  goodnight({ take, note }) {
    const t = take(4.5);
    for (const [k, step] of [8, 5, 3, 0].entries()) t.strike({ at: 0.03 * k, f: note(step), body: BODIES.bar, ring: 2.4, hard: 0.2, loose: 0, gain: 0.5, pan: 0.3 * (k % 2 ? 1 : -1) });
    return t.tone({ at: 0.1, f: note(-5), len: 3, env: [0, 0, 0.4, 0.3, 3, 0] }).room({ seconds: 3, wet: 0.24, dull: 0.6 });
  },
};
