import * as THREE from 'three';
import { GRAVITY } from '../../../player';
import { footprint, type Owner } from '../../concert/owner';
import type { Solid } from '../../concert/venue';
import { beatAt, ramp, sung, timeOfBar, timeOfBeat } from '../score';
import { KERB, lawnAt, towers } from './plan';

const START = 53;
const beat = (local: number) => timeOfBeat((START - 1) * 4 + local);
/** Beats since the place began. */
export const local = (time: number) => beatAt(time) - (START - 1) * 4;
/** The moments the whole place moves on. */
export const T = {
  start: timeOfBar(START),
  /** The first awning, and the first floor of windows. */
  windows: sung('Close all', 'windows', 2),
  go: sung('Go touch', 'Go', 1),
  grass: sung('Go touch', 'grass', 1),
  /** The hand comes down on the market, lies there, takes them up and puts them down in the grass. */
  hand: beat(9),
  lies: beat(10.5),
  lifts: beat(11),
  /** Its first step throws everybody who is still in the street over the gate. */
  stamps: beat(12),
  sets: beat(16),
  close: sung('Close all', 'Close', 3),
  last: sung('Close all', 'windows', 3),
  bliss: sung('Bliss is', 'Bliss', 1),
  real: sung('Bliss is', 'real', 1),
  end: timeOfBar(61),
} as const;

/** The street is level with the paving round the park, and the canal lies half a metre under it. */
export const STREET = -0.14;
export const WATER = STREET - 0.5;
export const CANAL = { mouth: -(KERB + 13), half: 15 } as const;
/** A market square built out over the canal, right under where the swing lets go of them. */
export const MARKET = { from: -136, to: -224 } as const;

/** What a falling body settles at, `TERMINAL` in the body, and what Shift and Space make of its weight. */
const SETTLES = 38;
const DIVES = 1.35;
const SPREADS = 0.55;
const PULLS = [0.2, 9] as const;

export type Falling = { height: number; speed: number; seconds: number; run?: boolean; jump?: boolean };
/** Metres somebody falls in so many seconds with so much of the office's gravity. */
function dropped({ speed, seconds, run, jump }: Falling, pull: number): number {
  const weight = run ? DIVES : jump ? SPREADS : 1;
  const gain = GRAVITY * pull * weight;
  const limit = Math.max(speed, SETTLES * Math.sqrt(pull) * weight);
  const until = Math.min(seconds, (limit - speed) / gain);
  return speed * until + (gain / 2) * until * until + limit * (seconds - until);
}
/** The gravity that has them on an awning on the word, wherever they let go and whatever they do on the way down. */
export function pullFor(falling: Falling): number {
  const { height, seconds } = falling;
  const left = { ...falling, seconds: Math.max(0.03, seconds) };
  let [low, high]: number[] = [...PULLS];
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2;
    if (dropped(left, middle) < height - AWNING.top) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

export const AWNING = { top: 4.4, thick: 0.3, half: [2.8, 2.7] } as const;
export type Awning = { x: number; z: number };
/**
 * Stalls five abreast, so close that nobody coming down slips between two of them, with alleys to run through. One row is under where the swing
 * lets go, and one under where it does for anybody who asked for less motion. */
export const STALLS: readonly Awning[] = Array.from({ length: 9 }, (_, row) => MARKET.from - 5.5 - row * 9.5).flatMap((z) => [-12, -6, 0, 6, 12].map((x) => ({ x, z })));
export type Car = { x: number; z: number; yaw: number };
/** Parked along both quays, clear of the lamps. */
export const CARS: readonly Car[] = Array.from({ length: 12 }, (_, i) => ({ x: (i % 2 ? 1 : -1) * 21.4, z: -112 - Math.floor(i / 2) * 26 - (i % 2) * 9, yaw: 0 }));
export const CAR = { half: [0.95, 2.1], roof: 1.45 } as const;

/** Share of a landing each gives back. The first comes in at sixty metres a second and would go over the roofs. */
export const GIVES = { first: 0.19, awning: 0.86, car: 0.7, street: 0.17 } as const;

const overWater = (x: number, z: number) => Math.abs(x) < CANAL.half && z < CANAL.mouth && (z > MARKET.from || z < MARKET.to);
export const inPark = (x: number, z: number) => Math.hypot(x, z) < KERB;
export function groundAt(x: number, z: number): number {
  if (inPark(x, z)) return lawnAt(x, z);
  return overWater(x, z) ? WATER - 0.35 : STREET;
}
export const wading = (x: number, z: number) => !inPark(x, z) && overWater(x, z);

/** Everything in the street that can be landed on or run into; `bare` once the stalls are folded away. `landed` is whether they have come down once. */
export function solids(): { all: Solid[]; bare: Solid[]; soft(landed: boolean): void } {
  const awnings = STALLS.map(({ x, z }): Solid => ({ x, z, half: AWNING.half, top: AWNING.top, bottom: AWNING.top - AWNING.thick, bounce: GIVES.first, footing: 'soft' }));
  const cars = CARS.map(({ x, z, yaw }): Solid => ({ x, z, yaw, half: CAR.half, top: CAR.roof, bounce: GIVES.first, footing: 'metal' }));
  const walls = towers()
    .filter(({ tiers: [{ x, z }] }) => Math.hypot(x, z) < 340 && Math.abs(x) < 75 && z < 0)
    .flatMap(({ tiers }) => tiers.map(({ x, z, w, d, from, to }): Solid => ({ x, z, half: [w / 2, d / 2], bottom: from || undefined, top: to })));
  return {
    all: [...awnings, ...cars, ...walls],
    bare: [...cars, ...walls],
    soft(landed) {
      for (const awning of awnings) awning.bounce = landed ? GIVES.awning : GIVES.first;
      for (const car of cars) car.bounce = landed ? GIVES.car : GIVES.first;
    },
  };
}

/** The palm: half its width and length in metres, how thick it is, and how far from the middle its flat part goes. */
export const PALM = { half: [6.5, 8.5], thick: 1.7, flat: 0.62 } as const;
/** Where the grass is that they are put down in. */
export const SET = { x: 0, z: -68 } as const;
const HIGH = 26;
const REACHES = 12;
const print = footprint();
const { clamp, lerp } = THREE.MathUtils;
export type Lay = { x: number; z: number };
/** The hand is laid where they are a beat before it comes, and no further than an arm reaches. */
export function layFor({ trail }: Owner): Lay {
  const seen = trail.seen(T.hand - 0.46, print);
  return { x: clamp(seen?.at.x ?? 0, -REACHES, REACHES), z: clamp(seen?.at.z ?? -189, MARKET.to + 9, MARKET.from - 9) };
}
/** From 0 to 1 at one speed, with a fifth of the way at each end to get going and to stop in. */
const glide = (x: number) => {
  const k = clamp(x, 0, 1);
  const ends = 0.2;
  const top = 1 / (1 - ends);
  if (k < ends) return (top * k * k) / (2 * ends);
  if (k > 1 - ends) return 1 - (top * (1 - k) ** 2) / (2 * ends);
  return top * (k - ends / 2);
};
/** The middle of the underside of the palm. */
export function palmAt(time: number, lay: Lay, soft: boolean, out: THREE.Vector3): THREE.Vector3 {
  const b = local(time);
  const over = glide((b - local(T.lifts)) / (local(T.sets) - local(T.lifts)));
  const up = (soft ? 0.5 : 1) * HIGH * ramp(b, 11, 13.8) * (1 - ramp(b, 13.8, 16));
  const [x, z] = [lerp(lay.x, SET.x, over), lerp(lay.z - 34 * (1 - ramp(b, 9, 10.5)), SET.z, over)];
  return out.set(x, lerp(STREET, lawnAt(SET.x, SET.z), ramp(b, 14, 16)) + 14 * (1 - ramp(b, 8.4, 9.2)) + up, z);
}
export const riding = (time: number) => time > T.lifts && time < T.sets;
/** Height of the floor it makes. Lying down it is a slope all round, that slides in under whoever is there. */
export function palmFloor(palm: THREE.Vector3, time: number, x: number, z: number): number {
  const b = local(time);
  if (b < 8.4 || b > 17.6) return -Infinity;
  const away = Math.hypot((x - palm.x) / PALM.half[0], (z - palm.z) / PALM.half[1]);
  if (away > 1) return -Infinity;
  // Put down, it sinks away into the grass from under them.
  const thick = PALM.thick * (1 - ramp(b, 16.2, 17.6));
  return palm.y + thick * (1 - (riding(time) ? 0 : ramp(away, PALM.flat, 1)));
}
/** How far off somebody can stand and still be picked up. */
const PICKED = 21;
export const picked = (palm: THREE.Vector3, { x, z }: THREE.Vector3) => Math.hypot(x - palm.x, z - palm.z) < PICKED;
/** Seconds a jump on the palm takes, and how high it goes. */
const HOP = { long: 0.7, high: 1.3 } as const;
export const hopped = (since: number) => (since < 0 || since > HOP.long ? 0 : 4 * HOP.high * (since / HOP.long) * (1 - since / HOP.long));
/** Where they are on the palm a moment later: they walk about on it as on any floor, and the fingers are the fence. */
export function aboard(was: THREE.Vector3, now: THREE.Vector3, at: THREE.Vector3, step: THREE.Vector3, hop: number, out: THREE.Vector3): THREE.Vector3 {
  const [x, z] = [at.x - was.x + step.x, at.z - was.z + step.z];
  const out1 = Math.max(1, Math.hypot(x / PALM.half[0], z / PALM.half[1]) / 0.78);
  return out.set(now.x + x / out1, now.y + PALM.thick + hop, now.z + z / out1);
}
/** Nobody leaves the avenue by a side street: that is where everybody else is coming from. */
export const AVENUE = 24.5;
/** And nobody runs off the north end of the market, where the headliner kneels in the canal. */
export const KNEES = MARKET.to + 2.5;
/** Where somebody thrown out of the street comes down, and how high they go on the way. */
export const thrownTo = ({ x }: THREE.Vector3, out: THREE.Vector3) => out.set(x * 0.4, lawnAt(x * 0.4, SET.z + 6), SET.z + 6);
export const OVER = 17;
