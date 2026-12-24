import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import type { Solid } from '../../concert/venue';
import { beatAt, envelope, ramp } from '../score';
import { flatAt } from './ground';
import type { Gait } from './mouse';
import { BOARD, PEN, ROOF } from './place';
import type { Tale } from './tale';
import { T } from './times';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const { clamp, lerp } = THREE.MathUtils;
/** From its bed, straight across the letters, round the end of the keyboard and home along the front of the desk to a pad of notes it can jump off. */
const ROAD = new THREE.CatmullRomCurve3(
  [v(PEN.heel, 0, PEN.z), v(9.4, 0, 4.1), v(3, 0, 4.0), v(-5, 0, 3.4), v(-12, 0, 3.6), v(-15.8, 0, 6), v(-12.6, 0, 9.3), v(-3, 0, 9.7), v(7, 0, 9.2), v(14.4, 0, 6), v(16.2, 0, 0.6), v(13.6, 0, -4.4)],
  false,
  'centripetal',
);
ROAD.arcLengthDivisions = 400;
const LONG = ROAD.getLength();
/** Where it comes down: across the back of the monitor, so that there is room to sit in front of it. */
const PARKED = { at: v(ROOF.x + 3.4, ROOF.y, ROOF.z - 1.75), yaw: -Math.PI / 2 } as const;
const SPRING = 0.42;
/** How long and wide it is to whoever walks into it, lying still. */
const HULK = { ahead: 0.15 + 0.9, long: 3.55, wide: 1.95, tall: 2.3 } as const;
export const ASLEEP: Solid = { x: PEN.heel - HULK.ahead * BOARD.scale, z: PEN.z, half: [HULK.long, HULK.wide], top: HULK.tall };
export const LANDED: Solid = { x: PARKED.at.x - HULK.ahead * BOARD.scale, z: PARKED.at.z, half: [HULK.long, HULK.wide], top: ROOF.y + HULK.tall };
/** Whether somebody is in the middle of it, and has to be let out before it can be solid to them. */
export const amid = ({ x, z, half, top }: Solid, at: THREE.Vector3) => Math.abs(at.x - x) < half![0] + 0.3 && Math.abs(at.z - z) < half![1] + 0.3 && at.y < top - 0.35 && at.y > top - HULK.tall - 0.5;
/** Where it throws whoever rode it: on the front of the monitor, beside the headliner, with the whole desk below. */
const THROWN_TO = v(ROOF.x + 1.3, ROOF.y, ROOF.z + 1.6);
export function bucked(from: THREE.Vector3, out: THREE.Vector3) {
  const up = 4.6;
  const air = (up + Math.sqrt(up * up + 36 * Math.max(0, from.y - THROWN_TO.y))) / 18;
  return out.set((THROWN_TO.x - from.x) / air, up, (THROWN_TO.z - from.z) / air);
}

const [at, ahead] = [v(0, 0, 0), v(0, 0, 0)];
/** Metres along the road: it takes off hard and keeps a gallop. */
const gone = (time: number) => {
  const k = clamp((time - T.rides) / (T.leaps - T.rides), 0, 1);
  return LONG * (k < SPRING ? (k * k) / (2 * SPRING) : k - SPRING / 2) * (1 / (1 - SPRING / 2));
};
/** How high it stands on whatever is under it. A key is a cobble to it. */
const under = (x: number, z: number) => Math.max(0, flatAt(clamp(x, -25, 25), clamp(z, -11, 11)));

/** Seconds it is awake for, and what it does in them, from the first word to the top of the monitor. */
export function gait(time: number, soft: boolean): Gait & { flying: number } {
  if (time < T.rides) {
    const wake = ramp(time, T.wakes - 0.06, T.wakes + 0.08);
    const lunge = envelope(time, T.wakes + 0.1, T.wakes + 0.25, T.wakes + 0.45, T.bucks - 0.05);
    const buck = envelope(time, T.bucks - 0.1, T.bucks + 0.14, T.bucks + 0.34, T.rides);
    const quiet = soft ? 0.35 : 1;
    return {
      at: v(PEN.heel + 0.9 * lunge + 1.4 * buck, 0, PEN.z + 0.03 * Math.sin(time * 70) * wake * quiet),
      yaw: -Math.PI / 2 + 0.14 * lunge * quiet,
      rear: (0.12 * lunge + 0.62 * buck) * quiet,
      roll: 0.1 * Math.sin(time * 9) * buck * quiet,
      fury: 0.02 + wake * (0.45 + 0.25 * lunge + 0.5 * buck),
      flare: Math.max(0.35 * lunge, buck),
      wheel: time * 14 * wake,
      warmth: 1 - ramp(time, T.wakes, T.bucks),
      flying: 0,
    };
  }
  if (time < T.leaps) {
    const u = clamp(gone(time) / LONG, 0, 1);
    ROAD.getPointAt(u, at);
    ROAD.getTangentAt(clamp(u, 0.002, 0.998), ahead);
    const yaw = Math.atan2(ahead.x, ahead.z);
    const stride = beatAt(time) * 2;
    const f = stride - Math.floor(stride);
    const bound = soft ? 0.12 : 0.55;
    const [nose, heel] = [under(at.x + ahead.x * 3, at.z + ahead.z * 3), under(at.x - ahead.x * 3, at.z - ahead.z * 3)];
    const lean = ROAD.getTangentAt(Math.min(0.998, u + 0.03)).cross(ahead).y;
    return {
      at: v(at.x, (nose + heel) / 2 + bound * 4 * f * (1 - f), at.z),
      yaw,
      rear: Math.atan2(nose - heel, 6) + (soft ? 0.04 : 0.13) * Math.cos(Math.PI * 2 * f),
      roll: clamp(lean * (soft ? 0.3 : 1.1), -0.4, 0.4),
      fury: 0.9,
      flare: 0.2 + 0.4 * f,
      wheel: -time * 30,
      flying: 0,
    };
  }
  const start = ROAD.getPointAt(1, at);
  ROAD.getTangentAt(0.998, ahead);
  const k = clamp((time - T.leaps) / (T.roof - T.leaps), 0, 1);
  const landed = time - T.roof;
  const [from, to] = [Math.atan2(ahead.x, ahead.z), PARKED.yaw];
  const settle = landed > 0 ? Math.exp(-7 * landed) * Math.cos(15 * landed) : 0;
  // It clears the edge of the monitor by a good metre before it comes down on it.
  const y = lerp(start.y, PARKED.at.y, k) + 4 * k * (1 - k) * 4.6;
  return {
    at: v(lerp(start.x, PARKED.at.x, k), y, lerp(start.z, PARKED.at.z, ramp(k, 0, 1))),
    yaw: from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * ramp(k, 0, 0.8),
    rear: k < 1 ? (0.75 * (1 - k) ** 1.5 - 0.3 * k ** 3 * (1 - k) * 4) * ramp(k, 0, 0.3) : (soft ? 0.03 : 0.1) * settle,
    roll: 0,
    fury: lerp(0.95, 0.16, ramp(time, T.roof, T.roof + 0.8)),
    flare: k < 1 ? 0.8 * (1 - k) : 0,
    wheel: -time * 30 * (1 - k),
    flying: k < 1 ? 1 : 0,
  };
}

const turn = new THREE.Euler();
const HEEL = v(0, 0, -0.9);
const [heel, spot] = [v(0, 0, 0), v(0, 0, 0)];
/** A point of the mouse in the metres of the desk, `x`, `y` and `z` being the mouse's own. */
export function onMouse({ at: where, yaw, rear = 0, roll = 0 }: Gait, x: number, y: number, z: number, out: THREE.Vector3) {
  turn.set(-rear, yaw, roll, 'YXZ');
  heel.copy(HEEL).applyEuler(turn);
  return out.set(x, y, z).applyEuler(turn).sub(heel).addScaledVector(HEEL, 0).multiplyScalar(BOARD.scale).add(where);
}
/** The owner rides behind the headliner. Feet are below the back of it, because they are sitting. */
export const pillion = (time: number, soft: boolean, out: THREE.Vector3) => {
  onMouse(gait(time, soft), 0, 0.62, -0.62, out);
  out.y -= 0.62;
  return out;
};

/** Seconds the mouse can be ridden for. */
export const RIDEABLE = [T.bucks + 0.1, T.roof + 0.4] as const;
const CATCH = { hard: 0.4, soft: 0.6 } as const;
/** Whether they are on it at a moment, and since when. */
export function rider(owner: Owner, tale: Tale) {
  const { t } = tale;
  if (t < RIDEABLE[0] || t > RIDEABLE[1]) return null;
  const deed = owner.deeds.log.findLast(({ kind, time }) => (kind === 'mount' || kind === 'dismount') && time <= t);
  return deed?.kind === 'mount' ? deed : null;
}
/** Hauled in along the cord first, then in the saddle. */
export function ridden(from: THREE.Vector3, since: number, time: number, soft: boolean, out: THREE.Vector3) {
  pillion(time, soft, out);
  const k = clamp((time - since) / (soft ? CATCH.soft : CATCH.hard), 0, 1);
  if (k >= 1) return out;
  const ease = k * k * (3 - 2 * k);
  spot.copy(out);
  out.lerpVectors(from, spot, ease);
  // Up first and along after, so that it goes under them and not through them.
  out.y = lerp(from.y, spot.y, 1 - (1 - k) ** 3) + 5 * k * (1 - k);
  return out;
}
/** Whoever stands in its way is scooped up. */
export function swept(at: THREE.Vector3, time: number, soft: boolean): boolean {
  if (time < T.rides + 0.1 || time > T.leaps) return false;
  const now = gait(time, soft);
  onMouse(now, 0, 0, 0.8, spot);
  return Math.hypot(at.x - spot.x, at.z - spot.z) < 3.5 && at.y < now.at.y + 2.6;
}
