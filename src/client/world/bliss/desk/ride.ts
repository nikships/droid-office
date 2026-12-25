import * as THREE from 'three';
import type { Handle } from '../../concert/act';
import { footprint, type Owner } from '../../concert/owner';
import type { Solid } from '../../concert/venue';
import { beatAt, envelope, ramp } from '../score';
import { flatAt, lidAt, MARK } from './ground';
import type { Gait } from './mouse';
import { BOARD, KEY_TOP, PEN, RIM, ROOF } from './place';
import type { Tale } from './tale';
import { T } from './times';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const { clamp, lerp } = THREE.MathUtils;
const [heel, spot] = [v(0, 0, 0), v(0, 0, 0)];
/** The two ways past the keyboard, by how far down the desk they run: over the letters, and along the front of it. */
const LANES = [3.2, 9.5] as const;
/** From its bed straight at whoever is on the desk, round the end of the keyboard and home the other way, to a pad of notes it can jump off. */
function road(aim: THREE.Vector3): THREE.CatmullRomCurve3 {
  const near = v(clamp(aim.x, -15, 11.5), 0, clamp(aim.z, 0.4, 9.8));
  const [out, home] = near.z < 6.6 ? LANES : [LANES[1], LANES[0]];
  const points = [v(PEN.heel, 0, PEN.z), v(PEN.heel - 3, 0, lerp(PEN.z, near.z, 0.1)), near];
  for (const x of [2, -7, -12]) if (x < near.x - 4) points.push(v(x, 0, lerp(near.z, out, clamp((near.x - x) / 9, 0, 1))));
  const turn = Math.min(-15.6, near.x - 2.2);
  points.push(v(turn, 0, (out + home) / 2), v(-11.6, 0, home), v(-2, 0, home), v(8, 0, home));
  if (home === LANES[1]) points.push(v(14.6, 0, 6.6));
  points.push(v(16.3, 0, 0.8), v(13.6, 0, -4.4));
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  curve.arcLengthDivisions = 400;
  return curve;
}
let way = road(MARK);
let aimed = MARK.clone();
const print = footprint();
/** Takes the road that goes through wherever this owner stood as it set off. Anything that asks after the mouse asks this first. */
export function headFor(owner: Owner) {
  const then = owner.trail.when(T.rides, print);
  spot.copy(then?.at ?? MARK);
  // Somebody on the run is met where they will be.
  const before = then && owner.trail.when(T.rides - 0.25, print);
  if (before) spot.addScaledVector(heel.copy(spot).sub(before.at), 1.6);
  if (spot.distanceToSquared(aimed) < 1e-6) return;
  aimed = spot.clone();
  way = road(aimed);
}
/** Where it comes down on the monitor. Nothing holds it there: it skids over the crown, down the back and off the desk, and is not seen again. */
const PARKED = { at: v(ROOF.x + 4.2, lidAt(ROOF.x + 4.2, ROOF.z + 0.5), ROOF.z + 0.5), yaw: -Math.PI / 2 } as const;
/** `over` is just short of where the lid ends for something that far to the side. */
const SKID = { lasts: 0.73, over: ROOF.z - 3.28 } as const;
/** When it has gone. */
export const GONE = T.roof + SKID.lasts + 0.75;
const SPRING = 0.42;
/** When it is round the end of the keyboard and on its way back, whichever road it took. */
export const TURNS = lerp(T.rides, T.leaps, 0.6);
/** How long and wide it is to whoever walks into it, lying still. */
const HULK = { ahead: 0.15 + 0.9, long: 3.55, wide: 1.95, tall: 2.3 } as const;
export const ASLEEP: Solid = { x: PEN.heel - HULK.ahead * BOARD.scale, z: PEN.z, half: [HULK.long, HULK.wide], top: HULK.tall };
/** Whether somebody is in the middle of it, and has to be let out before it can be solid to them. */
export const amid = ({ x, z, half, top }: Solid, at: THREE.Vector3) => Math.abs(at.x - x) < half![0] + 0.3 && Math.abs(at.z - z) < half![1] + 0.3 && at.y < top - 0.35 && at.y > top - HULK.tall - 0.5;

const [at, ahead] = [v(0, 0, 0), v(0, 0, 0)];
/** Metres along the road: it takes off hard and keeps a gallop. */
const gone = (time: number) => {
  const k = clamp((time - T.rides) / (T.leaps - T.rides), 0, 1);
  return way.getLength() * (k < SPRING ? (k * k) / (2 * SPRING) : k - SPRING / 2) * (1 / (1 - SPRING / 2));
};
/** How high it stands on whatever is under it. A key is a cobble to it. */
const under = (x: number, z: number) => Math.max(0, flatAt(clamp(x, -25, 25), clamp(z, -11, 11)));

/** The mouse spans several keys. Its wheels cross the rim gradually, not one key edge at a time. */
const tread = (x: number, z: number) => KEY_TOP * (1 - ramp(Math.abs(x - BOARD.x), RIM.keys[0] - 0.6, RIM.frame[0] + 0.6)) * (1 - ramp(Math.abs(z - BOARD.z), RIM.keys[1] - 0.6, RIM.frame[1] + 0.6));
const [noseAt, tailAt, heelDirection] = [v(0, 0, 0), v(0, 0, 0), v(0, 0, 0)];
function heading(u: number, out: THREE.Vector3) {
  const half = 1.4 / way.getLength();
  way.getPointAt(Math.min(1, u + half), noseAt);
  way.getPointAt(Math.max(0, u - half), tailAt);
  return out.subVectors(noseAt, tailAt).normalize();
}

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
    const u = clamp(gone(time) / way.getLength(), 0, 1);
    way.getPointAt(u, at);
    heading(u, ahead);
    const yaw = Math.atan2(ahead.x, ahead.z);
    const stride = beatAt(time) * 2;
    const f = stride - Math.floor(stride);
    const bound = soft ? 0.12 : 0.55;
    const [nose, heel] = [tread(at.x + ahead.x * 3, at.z + ahead.z * 3), tread(at.x - ahead.x * 3, at.z - ahead.z * 3)];
    const lean = heading(Math.min(1, u + 0.03), heelDirection).cross(ahead).y;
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
  const start = way.getPointAt(1, at);
  heading(1, ahead);
  const k = clamp((time - T.leaps) / (T.roof - T.leaps), 0, 1);
  const [from, to] = [Math.atan2(ahead.x, ahead.z), PARKED.yaw];
  if (k >= 1) return skid(time - T.roof, soft);
  return {
    at: leap(start, k, v(0, 0, 0)),
    yaw: from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * ramp(k, 0, 0.8),
    rear: (0.75 * (1 - k) ** 1.5 - 0.3 * k ** 3 * (1 - k) * 4) * ramp(k, 0, 0.3),
    roll: 0,
    fury: 0.95,
    flare: 0.8 * (1 - k),
    wheel: -time * 30 * (1 - k),
    flying: 1,
  };
}
/** From the pad of notes onto the monitor. It clears the edge of it by a good metre before it comes down. */
const leap = (from: THREE.Vector3, k: number, out: THREE.Vector3) => out.set(lerp(from.x, PARKED.at.x, k), lerp(from.y, PARKED.at.y, k) + 4 * k * (1 - k) * 4.6, lerp(from.z, PARKED.at.z, ramp(k, 0, 1)));
const JUMPS = 15;
/** A spot on the way it has come, `back` metres behind it and `side` metres to its left, and which way it was going there. */
export function trodden(time: number, back: number, side: number, out: THREE.Vector3): number {
  const long = way.getLength();
  const far = (time < T.leaps ? gone(time) : long + JUMPS * clamp((time - T.leaps) / (T.roof - T.leaps), 0, 1)) - back;
  const u = clamp(far / long, 0, 1);
  way.getTangentAt(clamp(u, 0.002, 0.998), ahead);
  way.getPointAt(u, out);
  if (far < 0) out.addScaledVector(ahead, far);
  if (far > long) leap(at.copy(out), (far - long) / JUMPS, out);
  const flat = Math.hypot(ahead.x, ahead.z);
  const [dx, dz] = [ahead.x / flat, ahead.z / flat];
  out.x += dz * side;
  out.z -= dx * side;
  // Up onto the keys and down again over a stride, not in one step.
  if (far <= long) out.y = (under(out.x + dx * 0.5, out.z + dz * 0.5) + under(out.x, out.z) + under(out.x - dx * 0.5, out.z - dz * 0.5)) / 3;
  return Math.atan2(dx, dz);
}
/** Whoever comes along holds on to the tail and skis behind, each on their own line. */
export function skier(i: number, time: number, soft: boolean, out: THREE.Vector3): number {
  const beat = beatAt(time);
  const weave = (i % 2 ? -1 : 1) * (0.6 + (soft ? 0.1 : 0.35) * Math.sin(beat * Math.PI * 0.5 + i * 1.9));
  const yaw = trodden(time, TOWED + i * 2.1, weave, out);
  if (!soft) out.y += 0.22 * Math.max(0, Math.sin(beat * Math.PI + i * 2.2)) ** 2;
  return yaw;
}
const TOWED = 3.7;
/** Over the crown sideways, nose round to the back, down the slope and off it. */
function skid(since: number, soft: boolean): Gait & { flying: number } {
  const k = clamp(since / SKID.lasts, 0, 1);
  const past = Math.max(0, since - SKID.lasts);
  const pace = (2 * (PARKED.at.z - SKID.over)) / SKID.lasts;
  const x = PARKED.at.x - 1.3 * (1 - (1 - k) ** 2);
  const z = lerp(PARKED.at.z, SKID.over, k * k) - pace * past;
  const [y, down] = [lidAt(x, Math.max(z, SKID.over)), lidAt(x, Math.max(z, SKID.over) - 0.1)];
  const slope = Math.atan2(y - down, 0.1);
  return {
    at: v(x, y - pace * Math.tan(slope) * past - 9 * past * past, z),
    yaw: PARKED.yaw - (Math.PI / 2) * ramp(k, 0, 0.55),
    rear: -slope * ramp(k, 0.1, 0.6) - 2.4 * past,
    roll: (soft ? 0.05 : 0.22) * Math.sin(Math.PI * clamp(k / 0.6, 0, 1)),
    fury: 0.95 * (1 - ramp(k, 0.2, 1)),
    flare: 0.6 * Math.sin(Math.PI * k),
    wheel: 0,
    flying: 0,
  };
}

const turn = new THREE.Euler();
const HEEL = v(0, 0, -0.9);
/** A point of the mouse in the metres of the desk, `x`, `y` and `z` being the mouse's own. */
export function onMouse({ at: where, yaw, rear = 0, roll = 0 }: Gait, x: number, y: number, z: number, out: THREE.Vector3) {
  turn.set(-rear, yaw, roll, 'YXZ');
  heel.copy(HEEL).applyEuler(turn);
  return out.set(x, y, z).applyEuler(turn).sub(heel).multiplyScalar(BOARD.scale).add(where);
}
/** The owner rides behind the headliner. Feet are below the back of it, because they are sitting. */
const seat = v(0, 0, 0);
const pillion = (time: number, soft: boolean, out: THREE.Vector3) => {
  out.set(0, 0, 0);
  let total = 0;
  const frame = time * 60;
  for (let i = Math.ceil(frame - 4); i <= frame + 4; i++) {
    const weight = (1 - ((i - frame) / 4) ** 2) ** 2;
    out.addScaledVector(onMouse(gait(i / 60, soft), 0, 0.62, -0.62, seat), weight);
    total += weight;
  }
  out.divideScalar(total);
  out.y -= 0.62;
  return out;
};

const strap: Handle = { grip: 'hold', at: v(0, 0, 0), yaw: 0, apart: 0.38 };
/** The owner's hands on its tail, which comes back to them out of the headliner's. */
export function reins(from: THREE.Vector3, { yaw }: Gait): Handle {
  strap.at.set(from.x + Math.sin(yaw) * 0.45, from.y + 1.06, from.z + Math.cos(yaw) * 0.45);
  strap.yaw = yaw + Math.PI;
  return strap;
}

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
  // The further off they were roped, the longer it takes to haul them in.
  const long = 1 + 0.05 * Math.max(0, pillion(since, soft, out).distanceTo(from) - 6);
  pillion(time, soft, out);
  const k = clamp((time - since) / ((soft ? CATCH.soft : CATCH.hard) * long), 0, 1);
  if (k >= 1) return out;
  const ease = k * k * (3 - 2 * k);
  spot.copy(out);
  out.lerpVectors(from, spot, ease);
  // Up first and along after, so that it goes under them and not through them.
  out.y = lerp(from.y, spot.y, ramp(k, 0, 0.8)) + 20 * k * k * (1 - k) ** 2;
  return out;
}
/** Whoever stands in its way is scooped up. */
export function swept(at: THREE.Vector3, time: number, soft: boolean): boolean {
  if (time < T.rides + 0.1 || time > T.leaps) return false;
  const now = gait(time, soft);
  onMouse(now, 0, 0, 0.8, spot);
  return Math.hypot(at.x - spot.x, at.z - spot.z) < 3.5 && at.y < now.at.y + 2.6;
}
