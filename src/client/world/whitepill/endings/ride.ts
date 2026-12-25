import type * as THREE from 'three';
import { risen } from '../paper/balloons';
import { W } from '../paper/when';
import { envelope, ramp } from '../score';
import { mix } from '../stage/kit';
import { DECK } from './ship';
import { B } from './when';

type Knot = readonly [time: number, x: number, z: number, high: number, vx: number, vz: number, climb: number];
/**
 * The way of the basket, with the middle of the deck as 0, 0 and the owner looking down -z. It never sinks faster than
 * feet can follow, so whoever is in it walks about in it.
 */
const WAY: readonly Knot[] = [
  [B.start, 6, 104, 54, 0, 0, 14.23],
  [175, 9, 97, 87, 0.8, -4, 4.5],
  [177.7, 8, 78, 89, -1.4, -9.5, -5],
  [178.7, 6, 68, 79.4, -2, -11, -14],
  [181.2, 1.5, 38.5, 29.4, -1.4, -11, -19],
  [182.1, 0.5, 29.8, 13.4, -0.8, -7, -14.5],
  [B.set, 0, 25.2, DECK.height + 0.1, 0, -2.4, -4],
];
/** Metres that the floor of the basket is over the paper town when the owner crosses. */
const CLIMBED = 0.14 + risen(B.start - W.work - 0.15);
export const BASE = WAY[0][3] - CLIMBED;
/** Where the middle of the basket is when they cross. */
export const START = { x: WAY[0][1], z: WAY[0][2] } as const;

const hermite = (k: number, long: number, a: number, va: number, b: number, vb: number) => {
  const [k2, k3] = [k * k, k * k * k];
  return (2 * k3 - 3 * k2 + 1) * a + (k3 - 2 * k2 + k) * long * va + (-2 * k3 + 3 * k2) * b + (k3 - k2) * long * vb;
};

/** How far the ship has gone up and down, and leans, at a moment. */
export type Swell = { y: number; pitch: number; roll: number };
export function swell(time: number, out: Swell): Swell {
  const since = time - B.down;
  const pressed = ramp(time, B.press - 0.4, B.legs + 0.4) * (1 - ramp(since, 0, 0.16));
  const rung = since > 0 ? Math.exp(-1.5 * since) : 0;
  out.y = 0.2 * Math.sin(0.62 * time) + 0.09 * Math.sin(1.07 * time + 1) - 0.5 * pressed - rung * (0.5 * Math.cos(3.6 * since) + 0.42 * Math.sin(3.6 * since));
  out.pitch = 0.009 * Math.sin(0.55 * time + 0.6) + 0.004 * rung * Math.sin(5.2 * since);
  out.roll = 0.013 * Math.sin(0.47 * time) + 0.006 * rung * Math.sin(4.1 * since);
  return out;
}
const lean: Swell = { y: 0, pitch: 0, roll: 0 };
/** Height of the deck over a point of the sea. What is drawn, stood on and shaded is all this. */
export function deckAt(x: number, z: number, time: number): number {
  const { y, pitch, roll } = swell(time, lean);
  const [sp, cp, sr, cr] = [Math.sin(pitch), Math.cos(pitch), Math.sin(roll), Math.cos(roll)];
  const { height } = DECK;
  return y + cr * cp * height + (sr * (x + sr * height) - cr * sp * (z - cr * sp * height)) / (cr * cp);
}

/** The bottom of the owner's basket. Before they cross it is where the paper town has it. */
export function basketAt(time: number, out: THREE.Vector3): THREE.Vector3 {
  const [first] = WAY;
  if (time <= B.start) return out.set(first[1], BASE + 0.14 + risen(time - W.work - 0.15), first[2]);
  if (time >= B.set) {
    const [, x, z] = WAY.at(-1)!;
    return out.set(x, deckAt(x, z, time) + 0.1, z);
  }
  let i = 0;
  while (time > WAY[i + 1][0]) i++;
  const [a, b] = [WAY[i], WAY[i + 1]];
  const long = b[0] - a[0];
  const k = (time - a[0]) / long;
  out.set(hermite(k, long, a[1], a[4], b[1], b[4]), hermite(k, long, a[3], a[6], b[3], b[6]), hermite(k, long, a[2], a[5], b[2], b[5]));
  out.y += (deckAt(out.x, out.z, time) - DECK.height) * ramp(time, B.set - 1.4, B.set);
  return out;
}

/** Before it comes down to stay, seconds of falling and then of braking harder and harder. */
export type Flight = { height: number; x: number; z: number; burn: number };
/** Feet over the deck, metres from the middle of it, and how hard the engine works. Nobody sees it for long before `ships`. */
export function boosterAt(time: number, out: Flight): Flight {
  const s = Math.max(0, B.down - time);
  out.height = 1.7 * s + 20 * s * s + 4 * s ** 3;
  out.x = 6 * s * s;
  out.z = -27 * s * s;
  out.burn = envelope(time, B.burn - 0.25, B.burn + 0.1, B.down, B.down + 0.07) * mix(1, 0.72, ramp(time, B.legs, B.down));
  return out;
}

/** 0 to 1, how hard the exhaust beats on the deck. */
export const pressure = (time: number) => ramp(time, B.press - 0.25, B.legs + 0.5) ** 1.5 * (1 - ramp(time, B.down, B.down + 0.35));
