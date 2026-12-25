import * as THREE from 'three';
import type { Deed, Owner } from '../../concert/owner';
import { inHand, STAR } from '../city/star';
import { ramp, sung, timeOfBar, timeOfBeat } from '../score';

const { lerp, clamp, smoothstep, smootherstep } = THREE.MathUtils;

const NAME = sung('The first time', 'Yellowstone');
const BEAT = timeOfBeat(1) - timeOfBeat(0);
/** It comes in strips, one a beat, as it did over a telephone, and the last lands on its name. */
const STRIPS = 14;
export const T = {
  in: timeOfBar(61),
  /** The star they came in with goes into the glass, and that is what starts it. The first two strips come with it. */
  lit: NAME - (STRIPS - 2) * BEAT,
  name: NAME,
  grows: NAME + 0.5,
  cant: sung("I can't touch", "can't"),
  touch: sung("I can't touch", 'touch'),
  turn: timeOfBar(67),
  you: sung("I can't touch", 'You'),
  can: sung("I can't touch", 'can.'),
  comes: timeOfBar(68.6),
  end: timeOfBar(69),
} as const;

/** The old monitor against `crt` in desk.glb, whose glass is 5.2 by 3.9 with its middle 3.15 up. */
export const SIZE = 0.24;
export const MONITOR = { wide: 5.2 * SIZE, y: 3.15 * SIZE, z: -1.42 } as const;
/** What the picture grows to, and how near it comes to the two of them. */
export const SPRING = { wide: 13, y: 2.1, z: -0.35 } as const;
export const DOOR = new THREE.Vector3(0.15, 0, 3.2);
/** Where the soles of the owner's feet would be if the floor let them, sitting on the second cushion. A little behind its shoulder, so its face and the picture are in one look. */
export const SEAT = new THREE.Vector3(0.12, -0.44, 0.85);
export const CUSHION = 0.09;

/** The picture's rectangle: how wide and high, and the middle of it. */
export type Frame = { wide: number; high: number; y: number; z: number };
/** How far the picture has grown out of its monitor, 0 to 1. */
export const grown = (time: number) => smootherstep(time, T.grows, T.cant - 0.1);
/** How far it has come over the two of them, 0 to 1. */
export const coming = (time: number, soft: boolean) => (soft ? 0 : clamp((time - T.comes) / (T.end - 0.1 - T.comes), 0, 1));
export function frame(time: number, eye: number, soft: boolean, out: Frame): Frame {
  const k = grown(time);
  out.wide = MONITOR.wide * (SPRING.wide / MONITOR.wide) ** k;
  out.high = out.wide * 0.75;
  out.y = lerp(MONITOR.y, SPRING.y, k);
  out.z = lerp(lerp(MONITOR.z, SPRING.z, k), eye + 1.5, coming(time, soft) ** 2);
  return out;
}

export function arrived(time: number) {
  if (time >= T.name) return 1;
  if (time < T.lit) return 0;
  const strip = clamp((time - T.name) / BEAT + STRIPS, 0, STRIPS);
  const whole = Math.floor(strip);
  return Math.floor(((whole + ramp(strip - whole, 0.1, 0.72)) / STRIPS) * 90) / 90;
}

const [from, above, by, glass] = Array.from({ length: 4 }, () => new THREE.Vector3());
/** The star they came in with: in their hand, and then past the one on the cushion and into the glass. */
export function flies(time: number, owner: Owner, out: THREE.Vector3): THREE.Vector3 {
  if (time <= STAR.leaves) return inHand(owner, time, out);
  const gone = Math.min(1, (time - STAR.leaves) / (T.lit - STAR.leaves));
  const k = gone * (0.35 + 0.65 * gone);
  inHand(owner, STAR.leaves, from);
  above.set(from.x + 0.25, 1.75, Math.min(from.z - 0.9, 1.6));
  by.set(0.95, 1.2, -0.45);
  glass.set(0.06, MONITOR.y + 0.08, MONITOR.z + 0.02);
  return out
    .set(0, 0, 0)
    .addScaledVector(from, (1 - k) ** 3)
    .addScaledVector(above, 3 * k * (1 - k) ** 2)
    .addScaledVector(by, 3 * k * k * (1 - k))
    .addScaledVector(glass, k ** 3);
}

/** What the light of each strip looks like by the time it is on the floor: pines, pale ground, and then in to the blue and out again. */
const TINTS = ['#2f9c8c', '#b9a7c9', '#ff7a2a', '#ff9d2a', '#ffc93a', '#5fe0b0', '#2fb4ff', '#1f6dff', '#36d0e8', '#ffd23c', '#ff9a26', '#ff6a1e', '#ff8a3c', '#ffd9a0'].map((tint) => new THREE.Color(tint));
/** How far the walls are, and then some: by its name there is light on all of them. */
const ROOM = 11.5;
/**
 * Every strip sends its light out over the boards in a wave, and behind the wave some of it stays. `x` is where the crest is in metres from the
 * glass, `y` how bright it is, `z` how far the light that stays has got, and `w` how strong that is.
 */
export function thrown(time: number, out: THREE.Vector4, tint: THREE.Color): THREE.Vector4 {
  if (time < T.lit) return out.set(0, 0, 0, 0);
  const beats = (time - T.name) / BEAT + STRIPS;
  const strip = Math.min(STRIPS, Math.floor(beats + 1e-6));
  const since = beats - strip;
  const reach = (n: number) => ROOM * (Math.max(0, n - 1) / (STRIPS - 1)) ** 0.45;
  const run = 1 - (1 - clamp(since / 0.95, 0, 1)) ** 1.6;
  tint.copy(TINTS[Math.min(strip, STRIPS - 1)]);
  return out.set(
    0.3 + 11 * run,
    (0.55 + 0.45 * (strip / STRIPS)) * Math.exp(-since * 1.7) * (strip === 2 || strip === STRIPS ? 1.7 : 1),
    lerp(reach(strip - 1), reach(strip), 1 - (1 - clamp(since / 0.7, 0, 1)) ** 3),
    0.4 + (0.6 * Math.min(STRIPS, beats)) / STRIPS,
  );
}

/** The four walls and the ceiling. */
export const SHELL = { left: -3.4, right: 4.9, back: 6.4, front: -4.3, top: 4.4 } as const;
/** Where a click goes into the light: on whatever they are looking at. */
export function stirs({ eye, ahead }: Owner, out: THREE.Vector3): THREE.Vector3 {
  const until = (from: number, way: number, low: number, high: number) => (Math.abs(way) < 1e-4 ? Infinity : ((way > 0 ? high : low) - from) / way);
  const far = Math.min(until(eye.x, ahead.x, SHELL.left, SHELL.right), until(eye.y, ahead.y, 0, SHELL.top), until(eye.z, ahead.z, SHELL.front, SHELL.back));
  return out.copy(eye).addScaledVector(ahead, Math.max(0, far));
}

/** It hears somebody come in, once they can see that it does. */
export const hears = (time: number, owner: Owner) => !owner.deeds.last('heard') && time > T.in + 1.1;
/** Two hops to one side, for somebody to sit down next to it. */
const HOPS = [0.75, 1.15] as const;
export const PATS = [1.75, 2.05] as const;
export function shuffled(since: number) {
  let [x, y] = [0.06, 0];
  for (const hop of HOPS) {
    const k = clamp((since - hop) / 0.26, 0, 1);
    x -= 0.24 * k * k * (3 - 2 * k);
    y += 0.035 * Math.sin(Math.PI * k);
  }
  return { x, y };
}

const UP = 0.5;
const LEAN = 0.66;
/** And away from its head, which is next to theirs. */
const ASIDE = 0.2;
/** The boards bring whoever is this near to the cushion, and after a while whoever is in the room at all. */
const NEAR = 2.2;
const AWAY = 6;
const patience = (time: number) => lerp(NEAR, AWAY, ramp(time, T.in + 2.8, T.in + 4));
/** After getting up they have to come back to it, from far enough off to mean it. */
const BACK = 0.95;
const GONE = 1.7;
const LEAVING = 0.8;
const gap = ({ at }: Owner) => Math.hypot(at.x - SEAT.x, at.z - SEAT.z);

/** Whether they are sitting, or on their way down, or on their way back up. */
export function sitting(time: number, owner: Owner): 'no' | 'down' | 'up' {
  const sat = owner.deeds.last('sit');
  const rose = owner.deeds.last('rise');
  if (!sat) return 'no';
  if (!rose || rose.id < sat.id) return 'down';
  return time < rose.time + UP ? 'up' : 'no';
}
/** Whether they sit down now. A click asks for it from further off. */
export function sits(time: number, owner: Owner, click = false) {
  const { deeds } = owner;
  const heard = deeds.last('heard');
  if (!heard || time < heard.time + HOPS[1] || time > T.comes || sitting(time, owner) !== 'no') return false;
  const near = gap(owner);
  if (click) return near < AWAY;
  const rose = deeds.last('rise');
  if (rose) return near < BACK && owner.trail.steps.some((step) => step.time > rose.time && Math.hypot(step.at.x - SEAT.x, step.at.z - SEAT.z) > GONE);
  const leaves = (owner.velocity.x * (owner.at.x - SEAT.x) + owner.velocity.z * (owner.at.z - SEAT.z)) / Math.max(0.01, near) > LEAVING;
  return near < patience(time) && !leaves;
}
/** Seconds from there to the cushion at a slow walk, and to being down on it. */
const takes = ({ at }: Deed) => clamp(Math.hypot(at.x - SEAT.x, at.z - SEAT.z) * 0.5, 0.76, 2.6);
const DOWN = 0.45;
export const landed = (sat: Deed) => sat.time + takes(sat) + DOWN;

/** Whether their hand is in the picture, and since when it has been in or out. */
export function reaching(owner: Owner) {
  const [into, back] = [owner.deeds.last('reach'), owner.deeds.last('back')];
  return { into, back: back && into && back.id > into.id ? back : undefined };
}
/** 0 with the hand at their side, 1 with it in as far as it goes. */
export function reach(time: number, owner: Owner) {
  // Each time from wherever the last one had got to: somebody who clicks twice changes their mind half way.
  let much = 0;
  const turns = owner.deeds.log.filter(({ kind }) => kind === 'reach' || kind === 'back');
  for (const [i, { kind, time: from }] of turns.entries()) {
    const until = Math.min(time, turns[i + 1]?.time ?? Infinity);
    much = kind === 'reach' ? lerp(much, 1, smootherstep(until, from, from + 0.5)) : lerp(much, 0, smootherstep(until, from, from + 0.6));
  }
  return much;
}
/** It goes in by itself, to be through the glass on "can", for somebody who hasn't tried, and comes out before the picture comes for them. */
export const invited = (time: number, owner: Owner) => time > T.can - 0.3 && time < T.can + 0.5 && settled(time, owner) && !reaching(owner).into;
export function comesOut(time: number, owner: Owner) {
  const { into, back } = reaching(owner);
  return !!into && !back && time > Math.max(T.can + 0.5, into.time + 0.55);
}
/** 1 just out of the water, and dry again in a few seconds. */
export function wet(time: number, owner: Owner) {
  const { back } = reaching(owner);
  return back ? Math.exp(-(time - back.time) / 1.6) : 0;
}
const HELD = 0.46;
/** Out of the water it comes up in front of them, and they get to look at it too. */
export function held(owner: Owner, out: THREE.Vector3): THREE.Vector3 {
  const { eye, ahead } = owner;
  const c = Math.hypot(ahead.x, ahead.z) || 1;
  return out
    .copy(eye)
    .addScaledVector(ahead, HELD)
    .add({ x: (-0.09 * ahead.z) / c, y: -0.09, z: (0.09 * ahead.x) / c });
}

/** Where the cushion has their feet. Only for somebody who is on it. */
export function seated(time: number, owner: Owner, out: THREE.Vector3): THREE.Vector3 {
  const sat = owner.deeds.last('sit')!;
  const [since, walk] = [time - sat.time, takes(sat)];
  out.lerpVectors(sat.at, SEAT, smoothstep(since, 0, walk));
  out.y = lerp(sat.at.y, SEAT.y, smootherstep(since, walk - 0.35, walk + DOWN));
  const lean = reach(time, owner);
  out.z -= LEAN * lean;
  out.x += ASIDE * lean;
  out.y -= 0.05 * lean;
  const rose = owner.deeds.last('rise');
  if (rose && rose.id > sat.id) {
    const k = smootherstep(time, rose.time, rose.time + UP);
    out.lerpVectors(rose.at, out.set(rose.at.x, 0, rose.at.z), k);
  }
  return out;
}
/** The same without the lean, for as much of them as stays on the cushion. */
export function perched(time: number, owner: Owner, out: THREE.Vector3): THREE.Vector3 {
  seated(time, owner, out);
  const rose = owner.deeds.last('rise');
  const up = rose && rose.id > owner.deeds.last('sit')!.id;
  const lean = up ? reach(rose.time, owner) * (1 - smootherstep(time, rose.time, rose.time + UP)) : reach(time, owner);
  return out.add({ x: -ASIDE * lean, y: 0.05 * lean, z: LEAN * lean });
}
/** Down for long enough that a step means getting up again. */
export const settled = (time: number, owner: Owner) => sitting(time, owner) === 'down' && time > landed(owner.deeds.last('sit')!) + 0.2;

const ARM = 0.62;
/** Where a hand held out from the eyes the way they look meets the picture, if it is near enough to reach. */
export function meets(owner: Owner, z: number, lean: number, out: THREE.Vector3): boolean {
  const { eye, ahead } = owner;
  const deep = eye.z - lean - z;
  if (deep > ARM || deep < 0) return false;
  const wide = Math.sqrt(ARM * ARM - deep * deep);
  const t = deep / Math.max(0.35, -ahead.z);
  out.set(ahead.x * t + 0.1, ahead.y * t - 0.12, 0).clampLength(0, wide);
  out.set(eye.x + out.x, Math.max(0.12, eye.y + out.y), z);
  return true;
}
/** How much further they could lean in, on the cushion. */
export const slack = (time: number, owner: Owner) => (settled(time, owner) ? LEAN * (1 - reach(time, owner)) : 0);

/** Where the owner's friends sit: behind whoever is on the cushion, and beside and behind whoever has just come in. */
export const FLOOR = [
  [-1.35, 3.05],
  [1.5, 3.1],
  [-2.45, 3.75],
  [2.5, 3.9],
] as const;
