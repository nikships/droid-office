import * as THREE from 'three';
import { footprint, type Owner } from '../../concert/owner';
import type { Performance, Performer } from '../performer';
import { ramp, type Cue } from '../score';
import { type Lay, local, STREET, T } from './way';

/** The headliner at its full height, 150 m, head and shoulders with the towers. */
export const GIANT = 150 / 1.8;
/** Its size as it lets go of the swing beside them. */
const RIDER = 1.25;
/** Metres up from its feet to the middle of its globe. */
const FACE = 1.54 * GIANT;
/** How deep it wades, and how low it gets down: the globe with its hill then stands on the water like a moon coming up. */
const WADES = -16;
const LOW = 22 - FACE;
/** In front of its feet that its open hand is, how far off it stays until it reaches out, and where it lands. */
const REACH = 46;
const OFF = 80;
const LANDS = -322;
/** Up to its chin in the canal at the edge of the park, both hands on the rim. */
export const RESTS = new THREE.Vector3(0, LOW, -131);
export const RIM = { x: 10, y: STREET + 1.6, z: -99 } as const;

const { lerp } = THREE.MathUtils;
const cameIn = footprint();
const first = new THREE.Vector3();

/** Where its feet are, and how big it is. While it holds them the hand has the last word, see `carry`. */
export function giantAt(time: number, owner: Owner, lay: Lay, palm: THREE.Vector3, out: THREE.Vector3): number {
  const b = local(time);
  const deep = STREET + WADES;
  if (b < 4) {
    const k = Math.max(0, b / 4);
    // Ahead of them from the first moment, and further ahead the bigger it gets, so that all of it stays in view.
    const from = owner.trail.seen(T.start, cameIn)?.at ?? first.set(0, 79, -189);
    out.set(lerp(from.x + 1.7, 0, k), lerp(from.y - 1.5, deep, k * k), lerp(from.z - 7, LANDS, k ** 0.8));
  } else {
    const comes = ramp(b, 5.8, 8.8);
    const reaches = ramp(b, 9.2, 10.9);
    const up = ramp(time, T.lifts, T.tops);
    out.set(0, lerp(lerp(deep, LOW, comes), 8 - 1.13 * GIANT, reaches), lerp(LANDS, lay.z - OFF, comes));
    out.z = lerp(out.z, palm.z - REACH, reaches);
    out.y = lerp(out.y, deep, up);
    out.lerp(RESTS, ramp(b, 20.6, 25.6));
  }
  return RIDER * (GIANT / RIDER) ** ramp(b, 0, 4);
}

const [point, off, goal] = Array.from({ length: 3 }, () => new THREE.Vector3());
const [level, parent] = [new THREE.Quaternion(), new THREE.Quaternion()];
const UP = new THREE.Vector3(0, 1, 0);

/** Poses the headliner so that its open right hand lies flat exactly at `palm`, whatever the rest of it is doing. */
export function carrier({ group, update, hands }: Performer, cue: Cue) {
  const wrist = group.getObjectByName('handR')!;
  // The way its hand lies when it kneels to somebody small is the way it has to lie here.
  update(cue, { move: 'kneel', energy: 0 });
  const flat = wrist.getWorldQuaternion(new THREE.Quaternion());
  const settle = (amount: number) => {
    wrist.worldToLocal(point.copy(hands.right));
    level.setFromAxisAngle(UP, group.rotation.y).multiply(flat);
    level.premultiply(wrist.parent!.getWorldQuaternion(parent).invert());
    wrist.quaternion.slerp(level, amount);
    group.updateMatrixWorld(true);
    wrist.localToWorld(hands.right.copy(point));
  };
  return (now: Cue, performance: Performance, palm: THREE.Vector3, amount: number) => {
    const touch = [performance.touch ?? []].flat();
    if (amount <= 0) return update(now, performance);
    const reach = (at: THREE.Vector3) => update(now, { ...performance, touch: [...touch, { hand: 'right', at, amount, palm: 1 }] });
    reach(goal.copy(palm));
    settle(amount);
    off.subVectors(palm, hands.right).multiplyScalar(amount);
    // Moved with what it reaches for, it is the same pose again, and the hand is there.
    group.position.add(off);
    reach(goal.copy(palm).add(off));
    settle(amount);
  };
}
