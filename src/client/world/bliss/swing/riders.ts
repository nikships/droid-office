import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import { seeded } from '../../whitepill/stage/kit';
import type { Pose, Troupe } from '../../whitepill/monuments/troupe';
import { type Cue, ramp } from '../score';
import { ANCHOR, type Arc, T } from './arc';
import { type Hung, SEAT } from './ropes';

/** Metres to either side of the owner, and how far ahead of them. Between the ropes nobody ever meets. */
const LANES = [6.4, 9.4, 12.8] as const;
const ROWS = [-49, -34, -21, -9, 3, 14] as const;
export const RIDERS = LANES.length * ROWS.length * 2;
/** Seconds they take to swing back to where the owner is waiting. */
const BACK = 2.9;
const SIZE = 1.18;
const { lerp } = THREE.MathUtils;

export type Seat = { x: number; z: number; late: number; high: number; dice: number; turns: number };
/** Everybody else who has worked out what to do. They are at the top of the far side when the owner comes in, and back for them on the word. */
export function riders(): Seat[] {
  const random = seeded(52);
  return ROWS.flatMap((z) =>
    [-1, 1].flatMap((side) => LANES.map((x) => ({ x: side * (x + (random() - 0.5) * 0.7), z: z + (random() - 0.5) * 7, late: random() * 0.16, high: (random() - 0.42) * 13, dice: random(), turns: (random() - 0.5) * 2 }))),
  );
}

const ahead = new THREE.Vector3();
/** Where one of them has their feet, and whether they are on the way out or back. */
export function riding(arc: Arc, { x, z, late, high, dice }: Seat, time: number, lifted: number, out: THREE.Vector3): number {
  let at = time - late;
  let way = 1;
  if (at < T.drop) {
    // The way back is the way out, slower and backwards.
    const k = 0.5 + 0.5 * Math.cos((Math.PI * (T.drop - at)) / BACK);
    way = Math.sin((Math.PI * (T.drop - at)) / BACK) > 0 ? -1 : 1;
    at = lerp(T.silence - 0.25, T.drop, k);
  }
  arc.at(at, out);
  const up = ramp(time, T.water + 0.3, T.silence + 0.6);
  out.x = x;
  out.z += z;
  // They pump as hard as they are pumped at, each as well as they can.
  out.y += lifted * (0.55 + 0.5 * dice) + high * up + 0.25 * Math.sin(time * 1.7 + x) * up;
  return way;
}

const still: Pose = { lift: -0.436 };

export function buildRiders(troupe: Troupe, arc: Arc, colors: readonly string[], soft: boolean) {
  const seats = riders();
  const at = new THREE.Vector3();
  const next = new THREE.Vector3();
  const hung: Hung = { at: new THREE.Vector3(), top: new THREE.Vector3(), size: SIZE, slack: 0, loose: 0 };
  return {
    seats,
    /** Poses everybody and hands each one's ropes to `hang`. `glad` is when the owner last called out, or -Infinity, and `lifted` how far their pumping takes them. */
    update(cue: Cue, owner: Owner, glad: number, lifted: number, hang: (i: number, hung: Hung) => void) {
      const { time } = cue;
      const falling = Math.max(0, time - T.falls);
      const weightless = ramp(time, T.silence - 0.15, T.silence + 0.7);
      seats.forEach((seat, i) => {
        const way = riding(arc, seat, time, lifted, at);
        riding(arc, seat, time + 0.02, lifted, next);
        const speed = ahead.subVectors(next, at).length() / 0.02;
        at.y -= 21 * falling * falling;
        // They keep off the owner's ropes when the owner comes swinging over.
        const near = at.x - owner.at.x;
        const off = Math.sign(near || seat.x) * Math.max(0, 5.2 - Math.abs(near)) * Math.exp(-(((at.z - owner.at.z) / 14) ** 2));
        at.x += off;
        hung.top.set(seat.x * 1.15, ANCHOR.y, ANCHOR.z + seat.z * 0.8);
        const lean = -Math.atan2(hung.top.z - at.z, hung.top.y - at.y);
        const { dice } = seat;
        const float = weightless * (soft ? 0.3 : 1);
        const mood = time * (0.9 + dice) + dice * 40;
        const waved = ramp(time - glad, 0.05 + dice * 0.3, 0.25 + dice * 0.3) * (1 - ramp(time - glad, 1.1, 1.5));
        // Legs out on the way up, and tucked in on the way back.
        const kick = way > 0 ? ramp(speed, 8, 55) : -0.4 * ramp(speed, 8, 40);
        const open = Math.max(float * (0.5 + 0.5 * Math.sin(mood)), waved);
        const free = dice > 0.45 ? 1 : 0;
        const thigh = -1.45 - 0.2 * kick + 0.35 * float * Math.sin(mood * 1.2);
        const shin = 1.35 - 1.25 * Math.max(0, kick) + 0.35 * Math.max(0, -kick) - 0.6 * float * (0.5 + 0.5 * Math.sin(mood * 0.9 + 2));
        const pose: Pose = {
          ...still,
          body: [-0.12 - 0.34 * Math.max(0, kick) + 0.2 * Math.max(0, -kick), 0.2 * float * Math.sin(mood * 0.6), 0],
          neck: [-0.05 + 0.2 * Math.max(0, kick) - 0.25 * float, THREE.MathUtils.clamp(-Math.sign(at.x - owner.at.x) * (0.9 * weightless + 0.5 * (1 - ramp(time, T.drop, T.drop + 0.4))), -1.1, 1.1), 0],
          thighL: [thigh, 0, 0],
          thighR: [thigh + 0.12 * float, 0, 0],
          shinL: [shin, 0, 0],
          shinR: [shin - 0.3 * float * dice, 0, 0],
          armL: [lerp(-2.05, -2.7, open * free), 0, lerp(-0.42, -0.75, open * free)],
          armR: [lerp(-2.05, -2.7, open * (1 - free)), 0, lerp(0.42, 0.75, open * (1 - free))],
          forearmL: [lerp(-0.55, -0.15, open * free), 0, 0],
          forearmR: [lerp(-0.55, -0.15, open * (1 - free)), 0, 0],
          eyes: weightless > 0.5 || Math.sin(time * 0.9 + dice * 30) < 0.985 ? 1 : 0.1,
        };
        // At the top the seat falls away from under them and they come off it, turning over slowly.
        const drift = float * (0.12 + 0.35 * dice);
        troupe.set(i, { x: at.x, y: at.y + drift, z: at.z, turn: Math.PI + 0.7 * seat.turns * float, tilt: lean + 0.35 * seat.turns * float, roll: 0.3 * seat.turns * float, size: SIZE, color: colors[i % colors.length] }, pose);
        hung.at.set(at.x, at.y + 0.3 * SIZE, at.z - (SEAT.ahead - 0.1) * 0.5);
        hung.slack = weightless;
        hung.loose = 0;
        hang(i, hung);
      });
      troupe.commit();
    },
  };
}
