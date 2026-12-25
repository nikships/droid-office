import * as THREE from 'three';
import { footprint, wrap, type Owner } from '../../concert/owner';
import { ramp } from '../score';
import { STAGE, START, T } from './way';

/** Where somebody is, and how far round from the hill they look, as far as the headliner has caught up with either. */
export type Heeded = {
  x: number;
  z: number;
  /** Radians round them from the way to the stage behind the crest, 0 for whoever has that in front of them. */
  turn: number;
  /** Radians it still has to go. */
  lag: number;
};

/** Between its blows it comes round to where they look, and once more with the hill. While a hand comes down it stays where it aimed. */
const ROUNDS = [
  [T.stomps[0] + 0.1, T.stomps[1] - 0.35],
  [T.stomps[1] + 0.3, T.stomps[2] - 0.35],
  [T.down, T.plant - 0.28],
] as const;
/** From then on nothing moves any more. */
export const SETTLED = ROUNDS[2][1];
/** Radians they can look past it before it minds, while it is where it belongs and once it has come round after them. */
const SLACK = [0.26, 0.06] as const;
/** The share of the rest it makes up in a second, and radians a second at most. */
const EAGER = 4.5;
const FASTEST = 3.4;
const STEP = 1 / 20;

const step = footprint();
/** The yaw from somewhere to the stage. */
export const homeward = (x: number, z: number) => Math.atan2(x - STAGE.x, z - STAGE.z);

/** Follows them from the first stomp to a moment. It only ever depends on the way they came. */
export function heeded(owner: Owner | undefined, time: number, out: Heeded): Heeded {
  const { trail } = owner ?? {};
  const first = trail?.seen(Math.min(time, ROUNDS[0][0]), step);
  Object.assign(out, { x: first?.at.x ?? START.x, z: first?.at.z ?? START.z, turn: 0, lag: 0 });
  if (!trail || !first) return out;
  for (const [from, to] of ROUNDS) {
    for (let now = from; now < Math.min(time, to); now += STEP) {
      const dt = Math.min(STEP, Math.min(time, to) - now);
      const eager = ramp(now, from - STEP, from + 0.25) * (1 - ramp(now, to - 0.2, to));
      const { at, yaw } = trail.seen(now + dt, step)!;
      const near = 1 - Math.exp(-EAGER * eager * dt);
      out.x += (at.x - out.x) * near;
      out.z += (at.z - out.z) * near;
      const off = wrap(yaw - homeward(out.x, out.z) - out.turn);
      const past = Math.max(0, Math.abs(off) - THREE.MathUtils.lerp(...SLACK, ramp(Math.abs(out.turn), 0, 0.6)));
      out.turn += Math.sign(off) * Math.min(past * near, FASTEST * eager * dt);
      out.lag = Math.max(0, past - past * near);
    }
  }
  return out;
}

/** Level, the way from them to where it is. */
export const bearing = ({ x, z, turn }: Heeded, out: THREE.Vector3) => {
  const yaw = homeward(x, z) + turn;
  return out.set(-Math.sin(yaw), 0, -Math.cos(yaw));
};
