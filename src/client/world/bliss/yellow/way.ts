import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import { ramp, sung, timeOfBar, timeOfBeat } from '../score';

const { lerp, clamp, smootherstep } = THREE.MathUtils;

const NAME = sung('The first time', 'Yellowstone');
export const T = {
  in: timeOfBar(61),
  name: NAME,
  grows: NAME + 0.5,
  cant: sung("I can't touch", "can't"),
  touch: sung("I can't touch", 'touch'),
  turn: timeOfBar(67),
  you: sung("I can't touch", 'You'),
  can: sung("I can't touch", 'can.'),
  comes: timeOfBar(68.5),
  end: timeOfBar(69),
} as const;

/** The old monitor against `crt` in desk.glb, whose glass is 5.2 by 3.9 with its middle 3.15 up. */
export const SIZE = 0.24;
export const MONITOR = { wide: 5.2 * SIZE, y: 3.15 * SIZE, z: -1.42 } as const;
/** What the picture grows to, and how near it comes to the two of them. */
export const SPRING = { wide: 13, y: 2.1, z: -0.35 } as const;
export const DOOR = new THREE.Vector3(0.15, 0, 7.4);
/** Where the soles of the owner's feet would be if the floor let them, sitting on the second cushion. */
export const SEAT = new THREE.Vector3(0.4, -0.44, 0.72);
export const CUSHION = 0.09;

/** The picture's rectangle: how wide and high, and the middle of it. */
export type Frame = { wide: number; high: number; y: number; z: number };
/** How far the picture has grown out of its monitor, 0 to 1. */
export const grown = (time: number) => smootherstep(time, T.grows, T.cant - 0.1);
/** How far it has come over the two of them, 0 to 1. */
export const coming = (time: number, soft: boolean) => (soft ? 0 : clamp((time - T.comes) / (T.end - 0.2 - T.comes), 0, 1));
export function frame(time: number, eye: number, soft: boolean, out: Frame): Frame {
  const k = grown(time);
  out.wide = MONITOR.wide * (SPRING.wide / MONITOR.wide) ** k;
  out.high = out.wide * 0.75;
  out.y = lerp(MONITOR.y, SPRING.y, k);
  out.z = lerp(lerp(MONITOR.z, SPRING.z, k), eye + 1.5, coming(time, soft) ** 2);
  return out;
}

/** It comes in strips, one a beat, as it did over a telephone, and the last lands on its name. */
const STRIPS = 14;
const BEAT = timeOfBeat(1) - timeOfBeat(0);
export function arrived(time: number) {
  if (time >= T.name) return 1;
  const strip = clamp((time - T.name) / BEAT + STRIPS, 0, STRIPS);
  const whole = Math.floor(strip);
  return Math.floor(((whole + ramp(strip - whole, 0.1, 0.72)) / STRIPS) * 90) / 90;
}

/** It listens this far, and minds somebody who never comes at all. */
const EARSHOT = 5;
const ANYWAY = T.in + 3.4;
export const hears = (time: number, owner: Owner) => !owner.deeds.last('heard') && time > T.in + 0.5 && (time > ANYWAY || Math.hypot(owner.at.x, owner.at.z) < EARSHOT);
/** Two hops to one side, for somebody to sit down next to it. */
const HOPS = [0.75, 1.15] as const;
export const PATS = [1.75, 2.05] as const;
export function shuffled(since: number) {
  let [x, y] = [0.1, 0];
  for (const hop of HOPS) {
    const k = clamp((since - hop) / 0.26, 0, 1);
    x -= 0.21 * k * k * (3 - 2 * k);
    y += 0.035 * Math.sin(Math.PI * k);
  }
  return { x, y };
}

const DOWN = 0.95;
const UP = 0.5;
const LEAN = 0.52;
/** Near enough to the cushion to sit down on it without being asked, and after getting up, far enough to mean it. */
const NEAR = 0.95;
const AWAY = 1.7;
const CALLED = 3.2;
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
  if (click) return gap(owner) < CALLED;
  const rose = deeds.last('rise');
  return gap(owner) < NEAR && (!rose || owner.trail.steps.some((step) => step.time > rose.time && Math.hypot(step.at.x - SEAT.x, step.at.z - SEAT.z) > AWAY));
}

/** Whether their hand is in the picture, and since when it has been in or out. */
export function reaching(owner: Owner) {
  const [into, back] = [owner.deeds.last('reach'), owner.deeds.last('back')];
  return { into, back: back && into && back.id > into.id ? back : undefined };
}
/** 0 with the hand at their side, 1 with it in as far as it goes. */
export function reach(time: number, owner: Owner) {
  const { into, back } = reaching(owner);
  if (!into) return 0;
  return smootherstep(time, into.time, into.time + 0.6) * (back ? 1 - smootherstep(time, back.time, back.time + 0.5) : 1);
}

/** Where the cushion has their feet. Only for somebody who is on it. */
export function seated(time: number, owner: Owner, out: THREE.Vector3): THREE.Vector3 {
  const sat = owner.deeds.last('sit')!;
  const since = time - sat.time;
  out.lerpVectors(sat.at, SEAT, smootherstep(since, 0, DOWN * 0.8));
  out.y = lerp(sat.at.y, SEAT.y, smootherstep(since, 0.2, DOWN));
  const lean = reach(time, owner);
  out.z -= LEAN * lean;
  out.y -= 0.05 * lean;
  const rose = owner.deeds.last('rise');
  if (rose && rose.id > sat.id) {
    const k = smootherstep(time, rose.time, rose.time + UP);
    out.lerpVectors(rose.at, out.set(rose.at.x, 0, rose.at.z), k);
  }
  return out;
}
/** Down for long enough that a step means getting up again. */
export const settled = (time: number, owner: Owner) => sitting(time, owner) === 'down' && time > owner.deeds.last('sit')!.time + DOWN + 0.35;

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
