import * as THREE from 'three';
import { Line } from '../../../concert/rides';
import type { Owner } from '../../../concert/owner';
import { beatAt, timeOfBeat } from '../../score';
import { clamp01, mix } from '../../stage/kit';
import { ease } from '../../monuments/motion';
import { ROAD } from '../ride/shape';
import { ON } from '../times';

const { abs, min, max, exp, hypot, sin, cos, ceil, PI } = Math;
const FALL = 18;
/** On the bed they are pulled down harder than anywhere else, so that the same beats throw them higher. */
export const BOUNCY = 1.36;
export const GRAVITY = FALL * BOUNCY;

/** The best bed in the world. `z` is its middle; its head is at the far end. */
export const BED = { x: 0, z: -213, half: 27, top: 2.8, patch: 3.6, inside: 25.4 };

/** Out of the top window of the school, round one bend and off the end over the foot of the bed. */
export const SLIDE = { wide: 3.2, deep: 0.85 };
export const slide = new Line(
  (
    [
      [0, 10.4, -161],
      [0, 10.3, -164.4],
      [0, 10.1, -166.6],
      [1.6, 8.9, -170],
      [3.4, 7.3, -174],
      [2.6, 5.9, -178],
      [0.6, 5.15, -181.6],
      [0, 5.2, -184.4],
    ] as const
  ).map((p) => new THREE.Vector3(...p)),
);
/** Where the back seat throws them. */
export const WINDOW = new THREE.Vector3(0, 10.2, -166.2);
const OFF = -184.6;
const on = new THREE.Vector3();
/** A trough with open ends: only its sides curl up. */
function chute(x: number, z: number, y: number): number {
  const along = slide.nearest(on.set(x, 0, z), true);
  if (along < 0.02 || along > slide.length - 0.02) return 0;
  slide.at(along, on);
  const out = hypot(x - on.x, z - on.z) / (SLIDE.wide / 2);
  return out > 1.02 || y < on.y - SLIDE.deep ? 0 : on.y + SLIDE.deep * out ** 3;
}
const IN = slide.nearest(WINDOW);
/** How far down the slide somebody is who left the window on time. */
export function slid(time: number): number {
  const k = clamp01((time - ON.slide) / (ON.off - ON.slide));
  return mix(IN, slide.length, k * (0.42 + 0.58 * k));
}

/** Seconds from landing on the mattress to being thrown off it again. */
export const CONTACT = 0.3;
/** How much further than anybody else somebody goes who holds jump. */
export const PUMP = 1.28;
/** Metres a second at which the last throw leaves the mattress. */
const LAST = 34;
const { throws } = ON;
/** How fast somebody has to leave at one moment to be back in time for another. */
const until = (from: number, to: number) => (GRAVITY * (to - from - CONTACT)) / 2;
/** The speed of each of the four throws. */
export const SPEEDS = throws.map((at, i) => (i < throws.length - 1 ? until(at, throws[i + 1]) : LAST));

/** When whoever lands at a moment is thrown again, and how fast: so that they come down with everybody else for the next throw. */
export function kickAfter(landed: number): { time: number; speed: number } {
  const ready = landed + CONTACT * 0.7;
  const n = throws.findIndex((at) => at >= ready);
  if (n < 0) return { time: timeOfBeat(ceil(beatAt(ready))), speed: LAST * 0.8 };
  const beat = timeOfBeat(ceil(beatAt(ready) - 0.02));
  // No time for one of their own in between.
  if (throws[n] - beat < 2.4 * CONTACT) return { time: throws[n], speed: SPEEDS[n] };
  return { time: beat, speed: until(beat, throws[n]) };
}

export type Sink = { time: number; x: number; z: number; speed: number; flop: boolean; kick: { time: number; speed: number } };
let known: { owner: Owner; count: number; id: number; sinks: Sink[] } | null = null;
/** The last few places where the owner has landed. */
export function sinks(owner: Owner): Sink[] {
  const { deeds } = owner;
  const last = deeds.last('sink');
  if (known?.owner === owner && known.count === deeds.log.length && known.id === (last?.id ?? 0)) return known.sinks;
  const found = deeds
    .all('sink')
    .slice(-3)
    .map(({ time, at, strength, what }) => {
      const kick = kickAfter(time);
      return { time, x: at.x, z: at.z, speed: strength, flop: what === 'flop', kick: what === 'pump' ? { ...kick, speed: kick.speed * PUMP } : kick };
    });
  known = { owner, count: deeds.log.length, id: last?.id ?? 0, sinks: found };
  return found;
}

/** How far down it takes somebody: as far as it can and still have them back up by the throw. */
const deepest = ({ time, speed, flop, kick }: Sink) => min(clamp01(speed / 15) * (flop ? 2.1 : 1.7) + 0.12, (kick.time - time) / (2 / max(1, speed) + 2 / kick.speed));
/** How deep the mattress is under somebody it has caught, metres. It gives at the speed they had, and comes back up to the speed it throws them at, so nobody feels a knock. */
export function depth(sink: Sink, now: number): number {
  const { time, speed, kick } = sink;
  const age = now - time;
  if (age <= 0) return 0;
  const most = deepest(sink);
  if (now < kick.time) {
    const down = (2 * most) / max(1, speed);
    const back = (2 * most) / kick.speed;
    const left = kick.time - now;
    if (left < back) return most * (1 - (1 - left / back) ** 2);
    return age < down ? most * (1 - (1 - age / down) ** 2) : most;
  }
  const after = now - kick.time;
  return -0.34 * most * exp(-5 * after) * sin(after * 19);
}
/** Whether the mattress still has them. */
export const caught = (owner: Owner, now: number): Sink | null => {
  const last = sinks(owner).at(-1);
  return last && now >= last.time && now < last.kick.time ? last : null;
};

/** The rest of the bed bounces on every other beat, until the big throws begin. */
const HOPS = [...Array.from({ length: 10 }, (_, i) => timeOfBeat(220 + i * 2)), ...throws];
export type Bounce = {
  /** Metres over the mattress. */
  high: number;
  /** 0 to 1 through the air, or 0 on the mattress. */
  air: number;
  /** How far the mattress is down under them, 0 to 1. */
  down: number;
  /** Which throw it was. */
  n: number;
};
/** Everybody else, who all land together. `late` seconds behind, and `spring` as high as the owner. */
export function bounceAt(time: number, late: number, spring: number, out: Bounce): Bounce {
  const t = time - late;
  let n = -1;
  while (n < HOPS.length - 1 && t >= HOPS[n + 1]) n++;
  out.n = n;
  out.high = out.air = out.down = 0;
  if (n < 0) return out;
  const since = t - HOPS[n];
  if (n === HOPS.length - 1) {
    // Nobody comes down from the last one before it is dark. They float.
    const speed = LAST * 0.75 * spring;
    const top = speed / GRAVITY;
    out.high = since < top ? speed * since - (GRAVITY / 2) * since * since : (speed * top) / 2 - 0.6 * (since - top) ** 2;
    out.air = min(1, since / 5);
    return out;
  }
  const flight = HOPS[n + 1] - HOPS[n] - CONTACT;
  if (since < flight) {
    out.high = spring * (GRAVITY / 2) * since * (flight - since);
    out.air = since / flight;
  } else out.down = sin(((since - flight) / CONTACT) * PI);
  return out;
}

/** What the whole mattress does this instant. */
export type Mattress = { down: number; sinks: Sink[]; time: number; at: THREE.Vector3 };
const all: Bounce = { high: 0, air: 0, down: 0, n: 0 };
export const mattress = (owner: Owner, time: number): Mattress => ({ down: 0.5 * bounceAt(time, 0, 1, all).down, sinks: sinks(owner), time, at: owner.at });

/** How a landing runs out over the bed. */
export const WAVE = { speed: 15, width: 1.7, high: 0.055 };
/** How wide a dent is, squared. Any narrower, and all somebody in it sees is quilt. */
export const DENT = 8;
/** The top of the bed under a point: puffed up in squares, down where somebody lands, and with a wave running out from it. */
export function quilt({ down, sinks: list, time, at }: Mattress, x: number, z: number): number {
  const { patch, top } = BED;
  const u = 2 * abs((((((x - BED.x) / patch) % 1) + 1.5) % 1) - 0.5);
  const v = 2 * abs((((((z - BED.z) / patch) % 1) + 1.5) % 1) - 0.5);
  const puff = (1 - u ** 4) * (1 - v ** 4);
  // Nobody lands right beside the owner, so nothing there dips but what they do themselves.
  const theirs = ease(hypot(x - at.x, z - at.z), 1.6, 2.6);
  let y = top + 0.2 * puff - down * theirs * exp(-2.2 * (u * u + v * v));
  for (const sink of list) {
    const away = hypot(x - sink.x, z - sink.z);
    if (away < 9) y -= depth(sink, time) * exp((-away * away) / DENT);
    const age = time - sink.time;
    if (age > 0 && age < 2.6) y += WAVE.high * min(16, sink.speed) * (sink.flop ? 1.6 : 1) * exp(-1.3 * age - ((away - WAVE.speed * age) / WAVE.width) ** 2) * ease(away, 2, 3);
  }
  return y;
}

/** Down the slide, and then the bed, and the land under them both. */
export function ground(bed: Mattress, x: number, z: number, y: number): number {
  if (z < OFF + 1.8 && abs(x - BED.x) < BED.half + 1 && z > BED.z - BED.half - 1) return max(quilt(bed, x, z), chute(x, z, y));
  return max(chute(x, z, y), z > -ROAD.length - 6 && abs(x) < 8 && y < 8 ? ROAD.floor : 0);
}

/** Nobody leaves the bed. */
export function keep(at: THREE.Vector3) {
  const { inside } = BED;
  at.x = min(inside, max(-inside, at.x - BED.x)) + BED.x;
  at.z = min(inside, max(-inside, at.z - BED.z)) + BED.z;
}

/** Through the air from the back seat to the window, whatever they do meanwhile. */
export function thrownOut(from: THREE.Vector3, time: number, out: THREE.Vector3): THREE.Vector3 {
  const whole = ON.slide - ON.eject;
  const t = min(whole, max(0, time - ON.eject));
  const up = (WINDOW.y - from.y) / whole + (FALL / 2) * whole;
  out.lerpVectors(from, WINDOW, t / whole);
  out.y = from.y + up * t - (FALL / 2) * t * t;
  return out;
}

/** Radians a head-over-heels has got to. */
export const tumble = (air: number, turns: number) => 2 * PI * turns * (0.5 - 0.5 * cos(PI * clamp01(air * 1.15)));
