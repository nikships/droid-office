import * as THREE from 'three';
import { ramp, sung, timeOfBar } from '../score';

const ASK = "It looks like you're trying to be happy";
const HELP = 'Would you like help';
/** The moments the whole place moves on. */
export const T = {
  trophy: sung(ASK, 'looks'),
  house: sung(ASK, "you're"),
  chart: sung(ASK, 'trying') + 0.08,
  /** The seat comes up under them, and draws them back. */
  scoop: sung(ASK, 'to') - 0.06,
  drop: sung(ASK, 'be'),
  happy: sung(ASK, 'happy'),
  water: timeOfBar(51.25),
  silence: timeOfBar(52),
  /** The wire lets go of the seat. */
  help: sung(HELP, 'help', 1),
  /** And whatever was holding everybody up lets go of them. */
  falls: timeOfBar(52.75),
  end: timeOfBar(53),
} as const;

/** Level of the canal, and of the cloud that has filled the park. */
export const WATER = -0.14;
export const DECK = 32;
/** Where they stand when the wire comes down to them. */
export const START = { x: 0, z: -62 } as const;
/** What the ropes hang from. */
export const ANCHOR = { y: 215, z: -132 } as const;
/** Metres a full set of pumps adds to the top of the ride. */
export const PUMPED = 24;

type Spot = readonly [z: number, y: number];
/** Off the lip of the cloud, down past the mouth of the avenue, along the water and up between the towers. */
const PATH: readonly Spot[] = [
  [-52, 38.6],
  [-58, 38.2],
  [-65, 36.7],
  [-73, 31],
  [-81.5, 19],
  [-93, 6.6],
  [-110, 0.7],
  [-121, 0.12],
  [-134, 0.9],
  [-150, 6.6],
  [-164, 17.5],
  [-174, 31],
  [-181, 46],
  [-185.5, 62],
  [-188, 76],
  [-189.5, 90],
  [-190.4, 104],
  [-191, 124],
];
/** For anybody who asked for less motion: shorter, shallower and never near the water. */
const GENTLE: readonly Spot[] = [
  [-52, 38.4],
  [-58, 38],
  [-65, 37.2],
  [-74, 34],
  [-85, 28.6],
  [-98, 24.6],
  [-112, 23.6],
  [-126, 25.2],
  [-139, 29.6],
  [-150, 36],
  [-159, 43.6],
  [-166, 52],
];

const curveOf = (spots: readonly Spot[]) => {
  const curve = new THREE.CatmullRomCurve3(
    spots.map(([z, y]) => new THREE.Vector3(0, y, z)),
    false,
    'centripetal',
  );
  curve.arcLengthDivisions = 1200;
  return curve;
};
const nearest = (curve: THREE.CatmullRomCurve3, z: number) => {
  let [low, high] = [0, 1];
  for (let i = 0; i < 30; i++) {
    const middle = (low + high) / 2;
    if (curve.getPointAt(middle).z > z) low = middle;
    else high = middle;
  }
  return low * curve.getLength();
};

/** Metres a second along the path: quick off the lip, flat out over the water, and all of it spent by the time it is quiet. */
const speeds = (soft: boolean) =>
  soft
    ? (time: number) => 41 * ramp(time, T.drop, T.drop + 1) * (1 - 0.35 * ramp(time, T.water + 0.4, T.silence)) * Math.exp(-2.1 * Math.max(0, time - T.silence))
    : (time: number) => 79 * ramp(time, T.drop - 0.05, T.drop + 0.92) * (1 - 0.2 * ramp(time, T.water + 0.25, T.silence)) * Math.exp(-2.5 * Math.max(0, time - T.silence));

const EVERY = 1 / 240;
const FROM = T.drop - 0.1;
/** Seconds from the top of one side to the top of the other. */
export const PASS = T.end - T.drop;

export type Arc = {
  /** Metres along, `time` being the song's. */
  gone(time: number): number;
  /** Where the seat's rider has their feet. */
  at(time: number, out: THREE.Vector3): THREE.Vector3;
  /** Unit vector the seat travels along. */
  along(time: number, out: THREE.Vector3): THREE.Vector3;
};

/** The ride everybody is on, from the first draw back to the quiet at the top, as a function of the song's time alone. */
export function buildArc(soft: boolean): Arc {
  const curve = curveOf(soft ? GENTLE : PATH);
  const long = curve.getLength();
  const speed = speeds(soft);
  const steps = Math.ceil((T.end - FROM) / EVERY) + 1;
  const run = new Float32Array(steps + 1);
  for (let i = 1; i <= steps; i++) run[i] = run[i - 1] + speed(FROM + (i - 0.5) * EVERY) * EVERY;
  const [rest, back] = [nearest(curve, START.z), nearest(curve, soft ? -57 : -53)];
  const gone = (time: number) => {
    if (time <= FROM) return rest + (back - rest) * ramp(time, T.scoop, T.drop);
    const i = Math.min(steps - 1, (time - FROM) / EVERY);
    const low = Math.floor(i);
    const drawn = rest + (back - rest) * ramp(time, T.scoop, T.drop);
    return Math.min(long, drawn + run[low] + (run[low + 1] - run[low]) * (i - low));
  };
  return {
    gone,
    at: (time, out) => curve.getPointAt(gone(time) / long, out),
    along: (time, out) => curve.getTangentAt(gone(time) / long, out),
  };
}
