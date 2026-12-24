import * as THREE from 'three';
import { ramp } from '../score';
import { BOTTOM, MARK } from './ground';
import { BIN } from './place';
import { T } from './times';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** Where the arrow lets go of them: over the middle of the bin, higher than its rim. */
const OVER = v(BIN.x, 2.6, BIN.z);
/** Shares of the drag spent getting up to speed and slowing down. */
const [IN, OUT] = [0.3, 0.3];
const LEVEL = 1 / (1 - (IN + OUT) / 2);
const pull = (u: number) => (u <= 0 ? 0 : u < IN ? (LEVEL * u * u) / (2 * IN) : u < 1 - OUT ? LEVEL * (u - IN / 2) : u < 1 ? 1 - (LEVEL * (1 - u) ** 2) / (2 * OUT) : 1);

/** The way from wherever they stood to the bin: up off the desk, in front of everything on it, and out over the edge. */
export class Haul {
  readonly road: THREE.CatmullRomCurve3;
  readonly length: number;
  constructor(readonly from: THREE.Vector3) {
    const front = Math.max(from.z, 5.4);
    const points = [from.clone()];
    if (from.x > -17) points.push(v(from.x - 3.4, Math.max(from.y, 0.9) + 1.5, THREE.MathUtils.lerp(from.z, front, 0.7)));
    for (const x of [6, -7, -18]) if (x < from.x - 9) points.push(v(x, 3.1 + 0.05 * (from.x - x), THREE.MathUtils.lerp(front, 4.6, 0.4)));
    points.push(v(-26.5, Math.max(5, from.y), 2.6), OVER);
    this.road = new THREE.CatmullRomCurve3(points, false, 'centripetal');
    this.road.arcLengthDivisions = 300;
    this.length = this.road.getLength();
  }
  /** Where somebody it has hold of is at a moment of the story. */
  at(t: number, out: THREE.Vector3): THREE.Vector3 {
    if (t <= T.drags) return out.copy(this.from);
    if (t <= T.drops) return this.road.getPointAt(pull((t - T.drags) / (T.drops - T.drags)), out);
    const k = Math.min(1, (t - T.drops) / (T.binned - T.drops));
    return out.copy(OVER).lerp(BOTTOM, k * k);
  }
  /** The way it is going, level. */
  along(t: number, out: THREE.Vector3): THREE.Vector3 {
    this.road.getTangentAt(THREE.MathUtils.clamp(pull((t - T.drags) / (T.drops - T.drags)), 0.01, 0.99), out).setY(0);
    return out.normalize();
  }
  /** The moment it passes a share of the road. */
  when(share: number): number {
    let [low, high] = [0, 1];
    for (let i = 0; i < 24; i++) {
      const middle = (low + high) / 2;
      if (pull(middle) < share) low = middle;
      else high = middle;
    }
    return THREE.MathUtils.lerp(T.drags, T.drops, high);
  }
}

let last = new Haul(MARK);
export function haulFrom(from: THREE.Vector3): Haul {
  if (!last.from.equals(from)) last = new Haul(from);
  return last;
}
const plain = new Haul(MARK);
/** Where the song would have had them, if nobody was there to walk anywhere. */
export const told = (time: number, out: THREE.Vector3) => (time < T.binned ? plain.at(time, out) : out.copy(BOTTOM));
/** How tightly the box has closed on them, 0 to 1. */
export const boxed = (t: number) => ramp(t, T.draws, T.drawn);
