import { ramp } from '../score';
import { type Bend, bend, type Drawing, type Pluck, turnBetween } from './bend';

/** One change of mind: what the wire turns into and when. It lands on `land` and rings for a moment after. */
export type Change = {
  to: Drawing;
  start: number;
  land: number;
  /** Where along the wire, 0 to 1, the bend begins. It runs outwards from there. */
  from?: number;
  /** How much later the far end bends than the near one. */
  spread?: number;
  hop?: number;
  forward?: number;
  /** How far past the shape it springs. */
  spring?: number;
};

const RING = 10;
/** Sets off gently, arrives moving, and settles. Exactly 0 before 0 and exactly 1 once `still` is 1. */
function sprung(x: number, spring: number, still: number) {
  if (x <= 0) return 0;
  const speed = spring * RING;
  if (x < 1) return x * x * (3 - 2 * x) + speed * (x * x * x - x * x);
  return 1 + spring * Math.exp(-3.2 * (x - 1)) * Math.sin(RING * (x - 1)) * (1 - ramp(x, 1.8, 2.6)) * (1 - still);
}

/** Something struck the wire: a shiver runs both ways from there and dies away. `from` is how far along the wire, 0 to 1, the middle unless given. */
export type Knock = { at: number; force: number; from?: number };
export const shiver = (knocks: readonly Knock[], time: number, soft: boolean): { pluck: Pluck | undefined; glint: readonly [place: number, strength: number, from: number] } => {
  const live = knocks.filter(({ at }) => time >= at && time < at + 1.4).map(({ at, force, from = 0.5 }) => ({ age: time - at, force: force * (soft ? 0.25 : 1), from }));
  const last = live[live.length - 1];
  return {
    pluck:
      live.length === 0
        ? undefined
        : (s) => {
            let sum = 0;
            for (const { age, force, from } of live) {
              const front = Math.abs(s - from) - age * 0.16;
              if (front > 0.12 || front < -0.12) continue;
              sum += force * Math.exp(-5.5 * age) * Math.exp(-((front / 0.035) ** 2)) * Math.sin(front * 210 + age * 34) * Math.min(1, age * 30);
            }
            return sum;
          },
    glint: last ? [last.age * 0.22, Math.exp(-3 * last.age), last.from] : [0, 0, 0.5],
  };
};

/** The wire's train of thought. The returned function poses it for any instant, in any order. */
export function train(first: Drawing, changes: readonly Change[]) {
  const steps = changes.map((change, i) => {
    const from = i ? changes[i - 1].to : first;
    return { ...change, was: from, turn: turnBetween(from, change.to), next: changes[i + 1]?.start ?? 1e6 };
  });
  return (out: Float32Array, time: number, soft: boolean, pluck?: Pluck) => {
    let i = 0;
    while (i < steps.length - 1 && time >= steps[i + 1].start) i++;
    const { to, was, turn, start, land, next, from = 0.5, spread = 0.6, hop = 0, forward = 0, spring = 0.06 } = steps[i];
    const x = (time - start) / (land - start);
    const still = ramp(time, next - 0.12, next);
    const far = Math.max(from, 1 - from);
    const at = (s: number) => sprung(x * (1 + spread) - (spread * Math.abs(s - from)) / far, soft ? 0 : spring, still);
    const how: Bend = { from: was, to, turn, at, hop, forward };
    bend(out, how, pluck);
  };
}
