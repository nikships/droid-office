import * as THREE from 'three';
import { GRAVITY } from '../../../player';
import { footprint, type Owner } from '../../concert/owner';
import type { Solid } from '../../concert/venue';
import { beatAt, sung, timeOfBar, timeOfBeat } from '../score';
import { KERB, lawnAt, towers } from './plan';

const START = 53;
/** When a beat counted from there falls. */
export const beatOf = (local: number) => timeOfBeat((START - 1) * 4 + local);
/** Beats since the place began. */
export const local = (time: number) => beatAt(time) - (START - 1) * 4;
/** The moments the whole place moves on. */
export const T = {
  start: timeOfBar(START),
  /** The first awning, and the first floor of windows. */
  windows: sung('Close all', 'windows', 2),
  go: sung('Go touch', 'Go', 1),
  /** The giant's hand comes down flat on the street in front of them, throws them into itself, and lifts on the word. */
  hand: beatOf(9.2),
  slap: beatOf(10.25),
  lifts: sung('Go touch', 'grass', 1),
  tops: beatOf(15.4),
  close: sung('Close all', 'Close', 3),
  last: sung('Close all', 'windows', 3),
  /** It lets them go, and they are down in the grass. */
  flies: beatOf(19.6),
  lands: beatOf(25.4),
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
/** Nobody falls faster than this, in metres a second. Whoever would have to is a hair late. */
const FASTEST = 88;

export type Falling = { height: number; speed: number; seconds: number; run?: boolean; jump?: boolean };
const weighs = ({ run, jump }: Falling) => (run ? DIVES : jump ? SPREADS : 1);
/** Metres somebody falls in so many seconds with so much of the office's gravity. */
function dropped(falling: Falling, pull: number): number {
  const { speed, seconds } = falling;
  const weight = weighs(falling);
  const gain = GRAVITY * pull * weight;
  const limit = Math.max(speed, SETTLES * Math.sqrt(pull) * weight);
  const until = Math.min(seconds, (limit - speed) / gain);
  return speed * until + (gain / 2) * until * until + limit * (seconds - until);
}
/** The gravity that has them on an awning on the word, wherever they let go and whatever they do on the way down. */
export function pullFor(falling: Falling): number {
  const { height, seconds } = falling;
  const left = { ...falling, seconds: Math.max(0.03, seconds) };
  let [low, high]: number[] = [PULLS[0], Math.min(PULLS[1], (FASTEST / (SETTLES * weighs(falling))) ** 2)];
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
const ROWS = [...new Set(STALLS.map(({ z }) => z))];
/** Over the last of the fall the air carries them in over a stall, a little every frame, wherever they were steering for. */
export function carried(at: THREE.Vector3) {
  const near = Math.min(1, Math.max(0, (46 - at.y) / 30));
  if (near <= 0 || at.y < AWNING.top) return;
  const [wide, deep] = [14, AWNING.half[1] - 0.6];
  const row = ROWS.reduce((best, z) => (Math.abs(z - at.z) < Math.abs(best - at.z) ? z : best));
  at.x += (Math.max(-wide, Math.min(wide, at.x)) - at.x) * 0.09 * near;
  at.z += (Math.max(row - deep, Math.min(row + deep, at.z)) - at.z) * 0.09 * near;
}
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

/**
 * The headliner's open right hand at its full height: half its width and length in metres, how far its floor is over the point the performer calls
 * `hands.right`, how far in front of that the middle of the floor is, and how high the rim stands round it. Measured from the `kneel` pose.
 */
export const PALM = { half: [5.6, 8.4], floor: 2.4, ahead: 1.8, rim: 1.3 } as const;
/** How high `hands.right` is with the back of the hand on the ground. */
const LOW = 2.1;
/** The middle of the palm at the top, level with the headliner's face, and the grass they come down in. */
export const TOP = new THREE.Vector3(0, 104, -160);
export const SET = { x: 0, z: -50 } as const;
/** How far to either side the hand comes for them, and how far in front of them it comes down: near enough to be all there is to see. */
const REACHES = 11;
const AHEAD = 15;
/** Where it comes from: that far back, and that high up. */
const RAISED = { back: 14, up: 15 } as const;
/** Seconds it is behind them until it does. */
const BEHIND = 0.2;
const print = footprint();
const { clamp, lerp } = THREE.MathUtils;
export type Lay = { x: number; z: number };
/** The hand follows them until it comes down, so nobody can run away from it. */
export function layFor({ trail }: Owner, time: number): Lay {
  const seen = trail.seen(Math.min(time, T.slap) - BEHIND, print);
  return { x: clamp(seen?.at.x ?? 0, -REACHES, REACHES), z: clamp((seen?.at.z ?? -189) - AHEAD, MARKET.to - 12, -KERB - 16) };
}
/** From 0 to 1 at one speed, with a fifth of the way at each end to get going and to stop in. */
const glide = (x: number, ends = 0.2) => {
  const k = clamp(x, 0, 1);
  const top = 1 / (1 - ends);
  if (k < ends) return (top * k * k) / (2 * ends);
  if (k > 1 - ends) return 1 - (top * (1 - k) ** 2) / (2 * ends);
  return top * (k - ends / 2);
};
/** How far up it has lifted them, from 0 to 1. */
export const lifted = (time: number) => glide((time - T.lifts) / (T.tops - T.lifts), 0.22);
/** The middle of the palm, level with `hands.right`. */
export function palmAt(time: number, lay: Lay, out: THREE.Vector3): THREE.Vector3 {
  const up = lifted(time);
  const falls = Math.max(0, Math.min(1, (time - T.hand) / (T.slap - T.hand)));
  const high = RAISED.up * (1 - falls ** 3);
  return out.set(lerp(lay.x, TOP.x, up), lerp(STREET + LOW + high, TOP.y, up), lerp(lay.z - RAISED.back * (1 - falls) ** 2, TOP.z, up));
}
export const riding = (time: number) => time > T.lifts && time < T.flies;
export const gliding = (time: number) => time >= T.flies && time < T.lands;
const down = new THREE.QuadraticBezierCurve3();
/** Down from the palm like a seed: out over the gate, low over the trees, and on to the grass. */
export function glideAt(time: number, from: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  down.v0.copy(from);
  down.v1.set(lerp(from.x, SET.x, 0.6), 17, -120);
  down.v2.set(SET.x, lawnAt(SET.x, SET.z), SET.z);
  down.updateArcLengths();
  return down.getPointAt(glide((time - T.flies) / (T.lands - T.flies), 0.22), out);
}
const outOf = (x: number, z: number) => Math.hypot(x / PALM.half[0], z / PALM.half[1]);
/** Height of the floor it makes. */
export const palmFloor = (palm: THREE.Vector3, time: number, x: number, z: number) => (riding(time) && outOf(x - palm.x, z - palm.z) < 1.1 ? palm.y + PALM.floor : -Infinity);
/** How high the slap throws them on the way into its hand: over its fingertips, and less for anybody who asked for less. */
const THROWN = 5.5;
/** On the way from where they stood into the palm, from the slap until it lifts. */
export function thrownAt(time: number, from: THREE.Vector3, palm: THREE.Vector3, soft: boolean, out: THREE.Vector3): THREE.Vector3 {
  const k = clamp((time - T.slap) / (T.lifts - T.slap), 0, 1);
  out.copy(palm).setY(palm.y + PALM.floor);
  out.lerpVectors(from, out, k);
  out.y += 4 * (soft ? THROWN * 0.55 : THROWN) * k * (1 - k);
  return out;
}
/** Seconds a jump on the palm takes, and how high it goes. */
const HOP = { long: 0.7, high: 1.3 } as const;
export const hopped = (since: number) => (since < 0 || since > HOP.long ? 0 : 4 * HOP.high * (since / HOP.long) * (1 - since / HOP.long));
/** Where the floor of the palm is under somebody that far from its middle. */
const bedAt = (x: number, z: number) => PALM.floor + PALM.rim * Math.min(1, outOf(x, z)) ** 4;
/** Where they are on the palm a moment later: they walk about on it as on any floor, and the fingers are the fence. */
export function aboard(was: THREE.Vector3, now: THREE.Vector3, at: THREE.Vector3, step: THREE.Vector3, hop: number, out: THREE.Vector3): THREE.Vector3 {
  const [x, z] = [at.x - was.x + step.x, at.z - was.z + step.z];
  const over = Math.max(1, outOf(x, z) / 0.72);
  return out.set(now.x + x / over, now.y + bedAt(x / over, z / over) + hop, now.z + z / over);
}
/** Nobody leaves the avenue by a side street: that is where everybody else is coming from. */
export const AVENUE = 24.5;
/** And nobody gets past the last awning on the north end of the market, on the way down or after. */
export const KNEES = MARKET.to + 4.6;
