import { type Recipe, slab } from './everyday';
import type { WHITEPILL } from './kinds';
import { BODIES } from './take';

/** The moments of WHITEPILL that sound like nothing else in it, in the order they come. */
export const whitepill: Record<keyof typeof WHITEPILL, Recipe> = {
  /** A card the size of a wall falls flat, and blows the dust out from under it. */
  dropped({ take }) {
    const t = take(2.2);
    t.hiss({ len: 0.05, band: [160, 2600], env: [0, 1, 0.045, 0], gain: 1 });
    t.tone({ f: 150, to: 37, len: 1, over: 0.18, gain: 1.5 });
    t.strike({ f: 92, body: BODIES.wood, ring: 4, gain: 1, hard: 0.4 });
    t.hiss({ at: 0.03, len: 1.4, band: [220, 1900], to: [140, 500], env: [0, 0, 0.07, 0.8, 0.4, 0.4, 1.4, 0], gain: 0.5, wide: 1 });
    return t.push(1.5).room({ seconds: 1.2, wet: 0.12, dull: 0.6 });
  },
  /** Four walls let go of each other, and there is a sky. */
  opened({ take, note }) {
    const t = take(3.4);
    t.strike({ f: 110, body: BODIES.steel, ring: 1.4, gain: 0.5, hard: 0.3 });
    t.hiss({ len: 3.2, band: [90, 420], to: [420, 3400], bend: 0.7, env: [0, 0, 0.4, 0.8, 1.2, 1, 3.2, 0], gain: 0.8, wide: 1 });
    for (const [k, step] of [-5, 0, 3, 5].entries()) t.tone({ at: 0.12 * k, f: note(step), len: 2.8, env: [0, 0, 0.6, 0.2, 2.8, 0], vibrato: [4.8, 0.003], pan: k % 2 ? 0.5 : -0.5 });
    return t;
  },
  /** The bow meets the lake and leaves it again. */
  skipped({ take, which }) {
    const t = take(1.9);
    const f = 128 - 9 * which;
    t.hiss({ len: 0.06, band: [200, 3600], env: [0, 1, 0.055, 0], gain: 1 });
    t.tone({ f: f * 1.3, to: f * 0.32, len: 0.7, over: 0.14, gain: 1.4 });
    t.strike({ f, body: BODIES.skin, ring: 1.2, gain: 0.7, hard: 0.3 });
    t.hiss({ at: 0.02, len: 1.7, band: [300, 3600], to: [220, 1100], env: [0, 0, 0.09, 0.9, 0.5, 0.4, 1.7, 0], gain: 0.6, wide: 1 });
    return t.push(1.4);
  },
  /** A ball as big as a house, hit properly. */
  kicked({ take }) {
    const t = take(1.6);
    t.strike({ f: 70, body: BODIES.skin, ring: 2, gain: 1.4, hard: 0.35 });
    t.tone({ f: 210, to: 46, len: 0.6, over: 0.1, gain: 1.4 });
    t.hiss({ len: 0.04, band: [300, 2600], env: [0, 1, 0.035, 0], gain: 0.8 });
    return t.hiss({ at: 0.05, len: 1.3, band: [200, 1200], to: [140, 500], env: [0, 0, 0.12, 0.7, 1.3, 0], gain: 0.4, wide: 1, pan: [0, 0.4] }).push(1.5);
  },
  /** They are absolutely right, and the street hears about it. */
  agreed({ take, note }) {
    const t = take(2.8);
    t.tone({ f: 200, to: 32, len: 1.3, over: 0.26, gain: 1.7 });
    t.hiss({ len: 2.2, band: [60, 1200], to: [50, 260], bend: 0.6, env: [0, 0, 0.006, 1, 0.3, 0.5, 2.2, 0], gain: 1, wide: 1 });
    for (const step of [-5, 0, 3, 5]) t.strike({ f: note(step), body: BODIES.bell, ring: 1.3, hard: 0.4, loose: 0, gain: 0.18 });
    return t.push(1.6).room({ seconds: 1.4, wet: 0.1, dull: 0.6 });
  },
  /** An answer the size of a door is stamped, and stays stamped. */
  answered({ take }) {
    const t = take(1.1);
    t.tone({ f: 180, to: 50, len: 0.45, over: 0.08, gain: 1.4 });
    t.strike({ f: 132, body: BODIES.stone, ring: 3, gain: 0.9, hard: 0.5 });
    return t
      .hiss({ len: 0.07, band: [240, 2200], env: [0, 1, 0.065, 0], gain: 0.6 })
      .push(1.5)
      .room({ seconds: 0.7, wet: 0.1, dull: 0.6 });
  },
  /** What is round them turns to glass, from one side to the other. */
  cleared({ take, note }) {
    const t = take(3.4);
    for (let k = 0; k < 9; k++) t.strike({ at: 0.09 * k, f: note(k + 1), body: BODIES.glass, ring: 1.5, hard: 0.15, loose: 0, gain: 0.32, pan: -0.8 + 0.2 * k });
    return t.tone({ f: note(0), len: 2.8, env: [0, 0, 0.8, 0.16, 2.8, 0], vibrato: [4, 0.002] }).room({ seconds: 2.6, wet: 0.24, dull: 0.4 });
  },
  /** A whole row of the castle arrives at once. */
  course({ take, which }) {
    const t = take(1.6);
    for (let k = 0; k < 5; k++) t.strike({ at: 0.016 * k * t.between(0.6, 1.3), f: (92 + 8 * which) * t.between(0.94, 1.06), body: BODIES.stone, ring: 3, gain: 0.6, hard: 0.5, pan: 0.4 * (k - 2) });
    t.tone({ f: 150, to: 44, len: 0.7, over: 0.12, gain: 1.4 });
    return t.hiss({ len: 0.5, band: [120, 1500], to: [90, 400], env: [0, 0, 0.004, 1, 0.1, 0.4, 0.5, 0], gain: 0.7, wide: 0.9 }).push(1.4);
  },
  /** Two tonnes of car, off a roof, on all four wheels. */
  suspension({ take }) {
    const t = take(1.8);
    // The front wheels, the back ones, and everything loose in it.
    slab(t, { f: 54, gain: 1.2 });
    slab(t, { at: 0.055, f: 48, gain: 1.1 });
    for (const [f, pan] of [
      [138, -0.4],
      [214, 0.4],
      [331, 0.1],
    ] as const)
      t.strike({ at: 0.02, f, body: BODIES.steel, ring: 0.45, gain: 0.32, hard: 0.6, loose: 0.05, pan });
    t.scatter(16, { at: 0.06, over: 0.5, early: 1.5 }, (at, k) => t.strike({ at, f: t.between(420, 1100), body: BODIES.steel, ring: 0.1, gain: 0.16 * (1 - k), hard: 0.8, loose: 0.08, pan: t.between(-0.7, 0.7) }));
    // It sinks on its springs, comes up, and sinks again.
    for (const [at, gain] of [
      [0.16, 0.5],
      [0.46, 0.3],
      [0.78, 0.16],
    ] as const)
      t.hiss({ at, len: 0.26, band: [130, 520], env: [0, 0, 0.12, 1, 0.25, 0], gain, wide: 0.5 }).strike({ at: at + 0.06, f: 520, body: BODIES.wood, ring: 0.8, gain: 0.5 * gain, hard: 0.6 });
    return t.push(1.5);
  },
  /** The cord of a lamp as tall as a tower: pulled, caught, and the light is out. */
  cord({ take }) {
    const t = take(1.2);
    t.strike({ f: 420, body: BODIES.steel, ring: 0.22, gain: 0.7, hard: 0.8 });
    t.strike({ at: 0.012, f: 150, body: BODIES.plastic, ring: 2.6, gain: 1, hard: 0.6 });
    return t.tone({ at: 0.012, f: 118, to: 48, len: 0.5, over: 0.2, gain: 0.9 }).room({ seconds: 1, wet: 0.16, dull: 0.5 });
  },
  /** The rails run out, and so does the dark. */
  lightspeed({ take, note }) {
    const t = take(3);
    t.tone({ f: note(-10), to: note(5), len: 0.9, over: 0.9, env: [0, 0, 0.85, 1, 0.9, 0], wave: 'triangle', gain: 0.26 });
    t.hiss({ len: 0.9, band: [120, 600], to: [900, 8000], env: [0, 0, 0.86, 1, 0.9, 0], gain: 0.4, wide: 1 });
    t.tone({ at: 0.9, f: 180, to: 34, len: 1.2, over: 0.24, gain: 1.6 });
    t.hiss({ at: 0.9, len: 2, band: [300, 6000], to: [160, 900], env: [0, 1, 0.3, 0.5, 2, 0], gain: 0.6, wide: 1 });
    return t.push(1.4);
  },
  /** Shot out of a cannon, and heard from inside it. */
  cannon({ take }) {
    const t = take(3);
    t.hiss({ len: 0.03, band: [200, 5000], env: [0, 1, 0.028, 0], gain: 1.4 });
    t.tone({ f: 210, to: 30, len: 1.4, over: 0.2, gain: 1.8 });
    t.strike({ f: 104, body: BODIES.steel, ring: 1.3, gain: 0.5, hard: 0.35 });
    t.hiss({ at: 0.02, len: 2.7, band: [60, 1400], to: [260, 2200], env: [0, 0, 0.03, 1, 0.5, 0.5, 2.7, 0], gain: 0.9, wide: 1 });
    return t.push(1.8);
  },
  /** One more letter cut into the field. */
  mown({ take }) {
    const t = take(0.8);
    t.hiss({ len: 0.6, band: [500, 1700], to: [900, 3000], env: [0, 0, 0.08, 1, 0.3, 0.6, 0.6, 0], gain: 0.4, wide: 0.9, pan: [-0.5, 0.5] });
    t.scatter(44, { at: 0.03, over: 0.5 }, (at, k) => t.hiss({ at, len: 0.02, band: [700, 5200], env: [0, 0, 0.003, 1, 0.018, 0], gain: t.between(0.2, 0.7) * (1 - 0.5 * k), pan: -0.5 + k, wide: 0.4 }));
    return t.tone({ f: 82, len: 0.55, wave: 'triangle', env: [0, 0, 0.06, 0.5, 0.55, 0], vibrato: [28, 0.05], gain: 0.5 });
  },
  /** The number they waited seven and a half million years for lands on the table. */
  fortytwo({ take, note }) {
    const t = take(3);
    t.tone({ f: 180, to: 31, len: 1.5, over: 0.24, gain: 1.8 });
    t.strike({ f: 78, body: BODIES.stone, ring: 6, gain: 1.2, hard: 0.6 });
    t.hiss({ len: 0.07, band: [140, 2800], env: [0, 1, 0.065, 0], gain: 1 });
    for (const step of [-5, -2, 0]) t.strike({ at: 0.01, f: note(step), body: BODIES.bell, ring: 1.6, gain: 0.16, loose: 0, hard: 0.4 });
    return t.push(1.7).room({ seconds: 2.4, wet: 0.18, dull: 0.6, size: 1.4, wait: 0.03 });
  },
  /** Work is over: everything that hummed all day stops. */
  clockedoff({ take, note }) {
    const t = take(3);
    slab(t, { f: 60, gain: 0.7 });
    t.strike({ f: 190, body: BODIES.steel, ring: 0.5, gain: 0.3, hard: 0.6, loose: 0.03 });
    // Lights, fans, copiers.
    t.hiss({ len: 1.9, band: [160, 1100], to: [60, 200], env: [0, 0, 0.02, 1, 1.9, 0], gain: 0.6, wide: 0.9 });
    for (let at = 0.03; at < 1.7; at += 0.02 + 0.06 * at ** 1.7) t.hiss({ at, len: 0.03, band: [150, 900 - 300 * at], env: [0, 0, 0.004, 1, 0.028, 0], gain: 0.55 * (1 - at / 1.8), pan: -0.3 });
    for (const [k, step] of [0, 3, 5, 8].entries()) t.strike({ at: 0.1 * k, f: note(step), body: BODIES.bar, ring: 1.8, hard: 0.3, loose: 0, gain: 0.36, pan: 0.3 * (k % 2 ? 1 : -1) });
    return t.room({ seconds: 1.8, wet: 0.12 });
  },
  /** Seventy metres of booster stands on its own legs again. */
  touchdown({ take }) {
    const t = take(3.6);
    t.tone({ f: 120, to: 29, len: 1.6, over: 0.3, gain: 1.7 });
    t.strike({ f: 64, body: BODIES.steel, ring: 2.2, gain: 0.7, hard: 0.3 });
    t.hiss({ len: 3.4, band: [36, 900], to: [30, 140], bend: 0.6, env: [0, 0, 0.01, 1, 0.5, 0.6, 1.3, 0.2, 3.4, 0], gain: 1.3, dark: true, wide: 1 });
    t.strike({ at: 0.24, f: 210, body: BODIES.steel, ring: 0.7, gain: 0.16, hard: 0.5, pan: -0.5 });
    return t.push(1.6).room({ seconds: 2, wet: 0.1, dull: 0.7 });
  },
  /** Through the wall of a pill, at full speed. */
  burst({ take, note }) {
    const t = take(2.4);
    t.hiss({ len: 0.03, band: [500, 7000], env: [0, 1, 0.028, 0], gain: 1.2, wide: 0.9 });
    t.tone({ f: 190, to: 40, len: 0.8, over: 0.14, gain: 1.4 });
    t.strike({ f: 190, body: BODIES.porcelain, ring: 1, gain: 0.8, hard: 0.7 });
    t.hiss({ len: 1.9, band: [240, 2600], to: [160, 700], env: [0, 0, 0.05, 0.9, 1.9, 0], gain: 0.5, wide: 1 });
    return t.scatter(18, { over: 1.1, early: 1.7 }, (at, k) => t.strike({ at, f: note(5 + Math.floor(t.random() * 8)), body: BODIES.glass, ring: 0.3, hard: 0.8, gain: 0.2 * (1 - 0.7 * k), pan: t.between(-1, 1) })).push(1.2);
  },
  /** Four leaves of a clock fall over in an empty room. */
  flipped({ take }) {
    const t = take(1.6);
    for (const [at, gain] of [
      [0, 1],
      [0.035, 0.5],
      [0.08, 0.7],
      [0.1, 0.35],
    ] as const)
      t.strike({ at, f: t.between(330, 390), body: BODIES.plastic, ring: 1.2, gain, hard: 0.6 });
    return t.hiss({ len: 0.09, band: [500, 2400], env: [0, 0, 0.02, 1, 0.085, 0], gain: 0.2 }).room({ seconds: 1.4, wet: 0.2, dull: 0.5 });
  },
  /** What twenty thousand voices leave in the ears of somebody who is suddenly alone in a room. High above the words. */
  ringing({ take, note }) {
    const t = take(5);
    for (const [side, off] of [
      [-1, 1],
      [1, 1.0016],
    ] as const)
      t.tone({ f: note(20) * off, len: 4.8, env: [0, 0, 0.25, 1, 1.2, 0.7, 4.8, 0], pan: 0.7 * side });
    return t.hiss({ len: 4, band: [60, 260], env: [0, 0, 0.2, 1, 4, 0], gain: 0.5, dark: true, wide: 1 });
  },
  /** One screen says hello. */
  greeted({ take, note }) {
    const t = take(2);
    t.tone({ f: note(5), len: 1.3, env: [0, 0, 0.03, 0.5, 1.3, 0] });
    t.tone({ at: 0.09, f: note(7), len: 1.3, env: [0, 0, 0.03, 0.4, 1.3, 0], pan: 0.3 });
    return t.room({ seconds: 1.8, wet: 0.2, dull: 0.5 });
  },
};
