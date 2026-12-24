import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import { TANK } from '../ex/roof';
import { ramp } from '../score';
import type { Solid } from '../../concert/venue';
import { PERCH } from './costar';
import { flatAt, SCREEN, SOLIDS } from './ground';
import { LANDED } from './ride';
import { was } from './tale';
import { T } from './times';

const { clamp } = THREE.MathUtils;
/** Two metres of air between its fins and their toes. */
const AWAY = 3.6;
const WIDE = 1.6;
const spot = new THREE.Vector3();
const print = { yaw: 0 };

/** Somewhere flat enough for three fins: all of it on the desk, the keyboard or the monitor. */
function fits(x: number, z: number, y: number) {
  const roof = SCREEN.top - 0.5 < y;
  // Up there it shares the front of the monitor with the two who are sitting on it, and the mouse has the back.
  if (roof)
    return (
      Math.abs(x - SCREEN.x) < SCREEN.half![0] - 0.9 &&
      Math.abs(z - SCREEN.z) < SCREEN.half![1] - 0.9 &&
      gap(LANDED, x, z) > 1.1 &&
      Math.hypot(x - PERCH.at.x, z - PERCH.at.z) > 2.9 &&
      Math.hypot(x - PERCH.at.x + TANK.x, z - PERCH.at.z + TANK.z) > TANK.reach + WIDE
    );
  if (Math.abs(x) > 24 || Math.abs(z) > 10.4) return false;
  return SOLIDS.every((solid) => gap(solid, x, z) > WIDE);
}
/** Metres between a point and the side of something, whichever way that is turned. */
const gap = ({ x: sx, z: sz, half, radius = 0, yaw }: Solid, x: number, z: number) => {
  if (!half) return Math.hypot(x - sx, z - sz) - radius;
  const [wide, deep] = yaw ? [Math.max(...half), Math.max(...half)] : half;
  return Math.max(Math.abs(x - sx) - wide, Math.abs(z - sz) - deep);
};

/** Where the rocket comes down: two metres from wherever they are standing, on the side they are looking at if there is room. */
export function padFor(owner: Owner, out: THREE.Vector3): THREE.Vector3 {
  const when = T.touch - 1.05;
  was(owner, when, spot);
  const step = owner.trail.steps.findLast(({ time }) => time <= when);
  print.yaw = step?.yaw ?? 0;
  const high = spot.y > SCREEN.top - 1.5;
  const y = high ? SCREEN.top : 0;
  for (const away of [AWAY, AWAY + 1, AWAY + 2.4])
    for (const turn of [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.3, -2.3, Math.PI]) {
      const a = print.yaw + turn;
      const [x, z] = [spot.x - Math.sin(a) * away, spot.z - Math.cos(a) * away];
      if (fits(x, z, y || 0)) return out.set(x, high ? y : Math.max(0, flatAt(x, z)), z);
    }
  return high ? out.set(SCREEN.x + 4.9, y, SCREEN.z + 2) : out.set(clamp(spot.x + AWAY, -20, 20), 0, 9.6);
}

/** Metres above the pad, the speed there and how hard the engine burns. */
export function flight(t: number) {
  if (t < T.touch) {
    const s = Math.max(0, (T.touch - t) / 1.15);
    return { height: 46 * s ** 2.2, speed: -88 * s ** 1.2, thrust: ramp(t, T.touch - 1.3, T.touch - 0.9) * (1 - ramp(t, T.touch - 0.02, T.touch + 0.12)) };
  }
  if (t < T.lifts) return { height: 0, speed: 0, thrust: ramp(t, T.lifts - 0.2, T.lifts) * 0.5 };
  const s = t - T.lifts;
  return { height: 60 * s ** 1.9, speed: 114 * s ** 0.9, thrust: 1 };
}

/** The two blows it deals: coming down and going up. How hard they are at a distance from it. */
export const BLOWS = [
  { at: T.touch, force: 7, lift: 0 },
  { at: T.lifts, force: 10, lift: 7.5 },
] as const;
export const nearness = (away: number) => 1 / (1 + (Math.max(0, away - 2) / 6) ** 2);
/** How far the ring of a blow has run over the desk, and what is left of it there. */
export function ripple(t: number, away: number): number {
  let most = 0;
  for (const { at, force } of BLOWS) {
    const late = t - at - away / 34;
    if (late > 0) most += (force / 10) * Math.exp(-late * 5) * Math.sin(late * 34) * nearness(away);
  }
  return most;
}
