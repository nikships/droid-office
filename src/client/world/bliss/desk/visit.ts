import * as THREE from 'three';
import { bearing, type Owner } from '../../concert/owner';
import { ramp } from '../score';
import type { Solid } from '../../concert/venue';
import { PERCH } from './costar';
import { flatAt, lidAt, SCREEN, SOLIDS } from './ground';
import { was } from './tale';
import { T } from './times';

const { clamp } = THREE.MathUtils;
/** Near enough to scorch them, and far enough off that they see all of it. */
const AWAY = 6.4;
const WIDE = 1.6;
/** The two ends of the level part of the monitor's top, either side of the two who sit in the middle. */
const DECKS = [-4.1, 4.1].map((side) => {
  const [x, z] = [SCREEN.x + side, SCREEN.z - 0.3];
  return new THREE.Vector3(x, lidAt(x, z), z);
});
const spot = new THREE.Vector3();

/** Somewhere flat enough for three fins: all of it on the desk or the keyboard. */
function fits(x: number, z: number) {
  if (Math.abs(x) > 24 || Math.abs(z) > 10.4) return false;
  return SOLIDS.every((solid) => gap(solid, x, z) > WIDE);
}
/** Metres between a point and the side of something, whichever way that is turned. */
const gap = ({ x: sx, z: sz, half, radius = 0, yaw }: Solid, x: number, z: number) => {
  if (!half) return Math.hypot(x - sx, z - sz) - radius;
  const [wide, deep] = yaw ? [Math.max(...half), Math.max(...half)] : half;
  return Math.max(Math.abs(x - sx) - wide, Math.abs(z - sz) - deep);
};

/** Whether they watch it from up there with the two of them. */
export const upstairs = (at: THREE.Vector3) => at.y > SCREEN.top - 1.5;
/** Where the rocket comes down: past the two of them for whoever is on the monitor, and for anybody below between them and it. */
export function padFor(owner: Owner, out: THREE.Vector3): THREE.Vector3 {
  const when = T.touch - 1.05;
  was(owner, when, spot);
  if (upstairs(spot)) return out.copy(DECKS[spot.x > PERCH.at.x ? 0 : 1]);
  const to = bearing(spot, PERCH.at);
  for (const away of [AWAY, AWAY - 1.4, AWAY + 1.6])
    for (const turn of [0.45, -0.45, 0.75, -0.75, 1.1, -1.1, 1.6, -1.6, 2.3, -2.3, Math.PI]) {
      const x = spot.x - Math.sin(to + turn) * away;
      const z = spot.z - Math.cos(to + turn) * away;
      if (fits(x, z)) return out.set(x, Math.max(0, flatAt(x, z)), z);
    }
  return out.set(clamp(spot.x + AWAY, -20, 20), 0, 9.6);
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
export const nearness = (away: number) => 1 / (1 + (Math.max(0, away - 2) / 9) ** 2);
/** How far the ring of a blow has run over the desk, and what is left of it there. */
export function ripple(t: number, away: number): number {
  let most = 0;
  for (const { at, force } of BLOWS) {
    const late = t - at - away / 34;
    if (late > 0) most += (force / 10) * Math.exp(-late * 5) * Math.sin(late * 34) * nearness(away);
  }
  return most;
}
