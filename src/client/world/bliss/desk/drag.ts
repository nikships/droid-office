import * as THREE from 'three';
import { ramp } from '../score';
import { BOTTOM, MARK, STALL } from './ground';
import { BIN, MONITOR, MUG } from './place';
import { T } from './times';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** Where the arrow lets go of them: over the middle of the bin, higher than its rim. */
const OVER = v(BIN.x, 2.6, BIN.z);
/** Shares of the drag spent getting up to speed and slowing down. */
const [IN, OUT] = [0.5, 0.2];
const LEVEL = 1 / (1 - (IN + OUT) / 2);
const pull = (u: number) => (u <= 0 ? 0 : u < IN ? (LEVEL * u * u) / (2 * IN) : u < 1 - OUT ? LEVEL * (u - IN / 2) : u < 1 ? 1 - (LEVEL * (1 - u) ** 2) / (2 * OUT) : 1);

/** One clean line from wherever they stood to the bin, high enough over the desk to see down into it the whole way. */
export class Haul {
  readonly road: THREE.CatmullRomCurve3;
  readonly length: number;
  constructor(readonly from: THREE.Vector3) {
    const points = [from.clone()];
    // The monitor is the one thing in the way of anybody lower than its top.
    const blocked = from.y < 10.5 && from.z < MONITOR.z + 1 && from.x > MONITOR.x - 6.5;
    if (blocked) points.push(from.x < MONITOR.x + 7 ? v(from.x, 12.6, from.z) : v(from.x - 2, 4, 1.4));
    // Whoever stands under the mug goes up beside it first, and not through it.
    if (from.y < 5 && Math.hypot(from.x - MUG.x, from.z - MUG.z) < 6) points.push(v(from.x + (from.x > MUG.x ? 0.4 : -0.4), 7.6, from.z));
    const last = points[points.length - 1];
    for (const [share, up] of [
      [0.14, 2],
      [0.5, 4.4],
      [0.82, 5.2],
    ])
      points.push(
        v(0, 0, 0)
          .lerpVectors(last, OVER, share)
          .setY(THREE.MathUtils.lerp(Math.max(last.y, 6.4 * Math.min(1, share * 5)), OVER.y, share) + up),
      );
    points.push(OVER);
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
const plain = new Haul(STALL);
/** Where the song would have had them, if nobody was there to walk anywhere. */
export const told = (time: number, out: THREE.Vector3) => (time < T.roof ? out.copy(MARK) : time < T.binned ? plain.at(time, out) : out.copy(BOTTOM));
/** How tightly the box has closed on them, 0 to 1. */
export const boxed = (t: number) => ramp(t, T.draws, T.drawn);
