import type { Mood } from '../ex';

const TAU = Math.PI * 2;
/** One instant of acting. Angles are radians and lengths are fractions of the body. */
export type Pose = {
  /** The tip, off the origin: along x, y and z. */
  x: number;
  y: number;
  z: number;
  /** The whole body about the point it stands on: toward its own right, nodding forward, turned on the spot. */
  lean: number;
  nod: number;
  turn: number;
  /** Bend spread over the head: sideways and forward. */
  arch: number;
  bow: number;
  /** Bend where the head meets the tail, sideways. */
  neck: number;
  /** Bend spread over the tail: sideways, forward, and the extra curl of the last third. */
  sway: number;
  kick: number;
  curl: number;
  hook: number;
  /** A wave that travels down the tail, and where it is. */
  wave: number;
  phase: number;
  twist: number;
  /** Length along the spine; the body gets thinner as it gets longer. */
  stretch: number;
  /** Length of the tail alone. */
  reach: number;
  /** Air inside: 1 is firm. */
  puff: number;
};
export const REST: Pose = { x: 0, y: 0, z: 0, lean: 0, nod: 0, turn: 0, arch: 0, bow: 0, neck: 0, sway: 0, kick: 0, curl: 0, hook: 0, wave: 0, phase: 0, twist: 0, stretch: 1, reach: 1, puff: 1 };

const mod = (x: number, n: number) => ((x % n) + n) % n;
const ease = (k: number) => {
  const c = Math.max(0, Math.min(1, k));
  return c * c * (3 - 2 * c);
};
/** Leaves on the beat, passes its mark and settles on it: 0 to 1 over about a beat. */
const spring = (f: number, stiff = 9, loose = 4.4) => (f <= 0 ? 0 : 1 - Math.exp(-loose * f) * Math.cos(stiff * f));
/** 1 on the beat, gone by the next. */
const hit = (f: number, rate = 5) => Math.exp(-rate * mod(f, 1));
/** Steps through the values, one every `every` beats, springing into each. */
function step(beat: number, every: number, values: readonly number[]) {
  const i = Math.floor(beat / every);
  const from = values[mod(i - 1, values.length)];
  const to = values[mod(i, values.length)];
  return from + (to - from) * spring(beat - i * every, 7, 3.6);
}

type Acting = (beat: number, e: number) => Pose;
export const MOODS: Record<Mood, Acting> = {
  // Weightless and curious: it looks at one thing, then at another.
  hover: (b, e) => ({
    ...REST,
    y: 0.028 * e * Math.sin((TAU * b) / 4),
    lean: 0.05 * Math.sin((TAU * b) / 8) + 0.09 * e * step(b, 4, [0, 1, -0.6, 0.3]),
    nod: 0.05 + 0.05 * Math.sin((TAU * b) / 4 + 1),
    turn: 0.26 * e * step(b + 0.5, 4, [0, 0.9, -1, 0.35]),
    arch: 0.05 * Math.sin((TAU * b) / 4 + 0.6),
    sway: 0.3 * e * Math.sin((TAU * b) / 4 - 0.7),
    kick: 0.16 * Math.sin((TAU * b) / 8),
    curl: 0.4 + 0.24 * Math.sin((TAU * b) / 4 - 1.7),
    wave: 0.24 * e,
    phase: b / 2,
    stretch: 1 + 0.018 * Math.sin((TAU * b) / 4 + 0.4),
  }),
  // Melting toward its own right, with a tail that has started to draw a heart.
  swoon: (b, e) => ({
    ...REST,
    x: 0.05 + 0.02 * Math.sin((TAU * b) / 4),
    y: -0.045 + 0.016 * Math.sin((TAU * b) / 2),
    lean: 0.34 + 0.1 * e * Math.sin((TAU * b) / 4),
    nod: 0.12 + 0.03 * Math.sin((TAU * b) / 2),
    turn: 0.24 + 0.07 * Math.sin((TAU * b) / 4 + 1),
    arch: 0.36 + 0.06 * e * Math.sin((TAU * b) / 4 - 0.4),
    bow: 0.08,
    neck: -0.3,
    sway: -0.72 + 0.16 * e * Math.sin((TAU * b) / 4 - 1),
    curl: -1.12 + 0.3 * e * Math.sin((TAU * b) / 4 - 1.6),
    hook: 0.3,
    wave: 0.1 * e,
    phase: b / 2,
    twist: 0.1 * Math.sin((TAU * b) / 4),
    stretch: 0.985 + 0.025 * Math.sin((TAU * b) / 2),
    puff: 1.05,
  }),
  // All its weight on the tip, heaving. The tail is the other end of a tug of war.
  grab: (b, e) => {
    const heave = hit(b, 4);
    const strain = Math.sin(TAU * b * 6) * 0.012 * e;
    return {
      ...REST,
      lean: -0.2 - 0.12 * e * heave,
      nod: -0.16 - 0.1 * e * heave,
      turn: 0.12,
      arch: -0.2 - 0.12 * e * heave + strain,
      bow: -0.12,
      sway: 0.55 + 0.4 * e * heave,
      kick: -0.35,
      curl: 0.5 + 0.55 * e * heave,
      wave: 0.12 * e,
      phase: b * 2,
      stretch: 1.06 + 0.05 * e * heave,
      reach: 1.05,
      puff: 0.97,
    };
  },
  // The air has gone out of it. Every other bar it sighs, and a little more goes.
  sulk: (b, e) => {
    const breath = mod(b, 8) / 8;
    const sigh = ease(breath / 0.3) * (1 - ease((breath - 0.32) / 0.3));
    return {
      ...REST,
      x: -0.16,
      y: -0.36 + 0.09 * sigh,
      z: 0.12 - 0.04 * sigh,
      lean: 1.48 - 0.32 * sigh + 0.02 * Math.sin((TAU * b) / 8),
      nod: 0.1,
      turn: 0.16,
      arch: -0.22,
      bow: 0.3 - 0.1 * sigh,
      neck: -1.76 + 0.36 * sigh,
      sway: 0.12 + 0.05 * e * Math.sin((TAU * b) / 8 - 1),
      kick: -0.2,
      curl: 0.7 - 0.2 * sigh,
      hook: -0.2,
      stretch: 0.95 + 0.05 * sigh,
      puff: 0.72 + 0.22 * sigh,
    };
  },
  // Two bars of steps: rock, rock, wind up, spin.
  dance: (b, e) => {
    const f = mod(b, 1);
    const side = step(b, 1, [1, -1]);
    const down = hit(f, 6);
    const up = Math.sin(Math.PI * f) ** 2;
    const bar = mod(b, 8);
    const whirl = bar < 6 ? 0 : TAU * ease((bar - 6) / 1.7);
    const wind = -0.5 * ease((bar - 5) / 0.8) * (1 - ease((bar - 5.95) / 0.35));
    return {
      ...REST,
      x: 0.09 * e * side,
      y: e * (0.13 * up - 0.05 * down),
      lean: 0.27 * e * side,
      nod: 0.05 + 0.14 * e * down,
      turn: 0.3 * e * side + (whirl + wind) * Math.min(1, e * 1.6),
      arch: 0.24 * e * side,
      neck: -0.42 * e * side,
      sway: -0.6 * e * side,
      kick: 0.2 * e * up,
      curl: -1.25 * e * side,
      hook: 0.2,
      wave: 0.3 * e,
      phase: b,
      twist: 0.2 * e * side,
      stretch: 1 + e * (0.13 * up - 0.17 * down),
      reach: 1 + 0.1 * e * up,
      puff: 1 + 0.04 * down,
    };
  },
  // Bolt upright with its tail tucked up like an arm, looking at a watch it hasn't got.
  wait: (b, e) => {
    const f = mod(b, 1);
    const tap = f < 0.62 ? ease(f / 0.5) : 1 - ease((f - 0.62) / 0.38) ** 2;
    return {
      ...REST,
      lean: -0.4 + 0.04 * step(b, 4, [0, 1, 0, -1]),
      nod: -0.05 + 0.02 * hit(f),
      turn: 0.4 * step(b + 1, 4, [0, 1, 0.1, -0.9]),
      arch: 0.03,
      neck: 0.95,
      sway: 0.75,
      kick: 0.12,
      curl: 0.8 + 0.5 * e * tap,
      hook: 0.25 * e * tap,
      stretch: 1.03 + 0.012 * Math.sin((TAU * b) / 4),
    };
  },
};

export function between(a: Pose, b: Pose, k: number): Pose {
  if (k <= 0) return a;
  if (k >= 1) return b;
  const out = { ...a };
  for (const key of Object.keys(out) as (keyof Pose)[]) out[key] = a[key] + (b[key] - a[key]) * k;
  return out;
}
