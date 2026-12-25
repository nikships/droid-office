import * as THREE from 'three';
import { bearing, type Owner } from './owner';

/**
 * How one place becomes the next around the owner. 'ring', 'level' and 'door' happen in the world: both places are
 * drawn from the same pair of eyes, and depth decides which of them each pixel has reached.
 */
export type Seam =
  | 'cut'
  | 'mix'
  /** Overexposes to white and back. */
  | 'white'
  /** The next place swells out of a point until everything is inside it. */
  | 'ring'
  /** A plane sweeps through; behind it is the next place. */
  | 'level'
  /** The next place is through a rectangle standing in this one. It comes to whoever does not go to it. */
  | 'door';

/** The shape of a seam at one moment, in the metres of the place being left. */
export type Gate = {
  /** The middle of the ring or the door, or a point the plane goes through. */
  at: THREE.Vector3;
  /** The way the plane travels, or the way the door faces. Unit length. */
  normal: THREE.Vector3;
  /** Of the ring. */
  radius: number;
  /** Half the width and height of the door. */
  half: THREE.Vector2;
  /** Light along the edge, bright enough to bloom. */
  glow: THREE.Color;
  /** How far that light reaches, in metres. */
  width: number;
};
export const newGate = (): Gate => ({ at: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), radius: 0, half: new THREE.Vector2(1, 1), glow: new THREE.Color(1, 1, 1), width: 0.2 });

export type Spot = { at: THREE.Vector3; yaw: number };
/** Where somebody comes into a place. */
export type Arrival = {
  /** The soles of the feet. */
  at: THREE.Vector3;
  /** The way they face. Left out, the place turns so that its focus is wherever they are already looking. */
  yaw?: number;
  /** The spot in the place they leave that lands on `at`. Left out, wherever they will be when their body crosses. */
  from?: Spot;
};

/** The two places laid over one another for the length of a seam. */
export type Link = {
  /** From the metres of the place being left into those of the next. */
  to: THREE.Matrix4;
  back: THREE.Matrix4;
  /** Added to a yaw on the way in. */
  turn: number;
  /** Metres there for each metre here. */
  scale: number;
  /** The owner as they were when it began. */
  began: { at: THREE.Vector3; yaw: number; size: number };
};

const spin = new THREE.Matrix4();
/** `foot` is the ground under the owner, and `wait` the seconds until their body crosses. */
export function link(owner: Owner, arrival: Arrival, focus: THREE.Vector3, size: number, foot: number, wait: number): Link {
  // Somebody already running arrives where they will be by then, not where they set off.
  const from = arrival.from ?? { at: new THREE.Vector3(owner.at.x, foot, owner.at.z).addScaledVector(owner.velocity, wait * 0.8).setY(foot), yaw: owner.yaw };
  const yaw = arrival.yaw ?? bearing(arrival.at, focus);
  const scale = size / owner.size;
  const turn = Math.atan2(Math.sin(yaw - from.yaw), Math.cos(yaw - from.yaw));
  const to = new THREE.Matrix4()
    .makeTranslation(arrival.at.x, arrival.at.y, arrival.at.z)
    .multiply(spin.makeRotationY(turn))
    .scale(new THREE.Vector3(scale, scale, scale))
    .multiply(spin.makeTranslation(-from.at.x, -from.at.y, -from.at.z));
  return { to, back: to.clone().invert(), turn, scale, began: { at: new THREE.Vector3(owner.at.x, foot, owner.at.z), yaw: owner.yaw, size: owner.size } };
}
/** The same two places the other way round. `began` is how the owner stands in the one that is now left behind. */
export const flip = ({ to, back, turn, scale }: Link, began: Link['began']): Link => ({ to: back, back: to, turn: -turn, scale: 1 / scale, began });

/** What a seam looks like when the act says nothing about it. */
export function shape(seam: Seam, progress: number, owner: Owner, { began }: Link, out: Gate): Gate {
  const { size } = began;
  const k = Math.min(progress, 0.9999);
  const s = Math.sin(began.yaw);
  const c = Math.cos(began.yaw);
  out.glow.setRGB(1, 0.96, 0.88).multiplyScalar(2.4 * (1 - k * k));
  out.width = 0.12 * size * (1 + 6 * k);
  out.half.set(1.3, 1.7).multiplyScalar(size * THREE.MathUtils.smoothstep(k, 0, 0.25));
  // Both reach everywhere there is before the seam ends, so nothing on the horizon is left to pop.
  out.radius = (size * 5 * k * k) / (1 - k);
  if (seam === 'level') {
    out.normal.set(0, 1, 0);
    out.at.copy(began.at).y += size * (-2 + (4 * k) / (1 - k));
  } else if (seam === 'door') {
    const away = size * THREE.MathUtils.lerp(7, -1.5, k * k * (3 - 2 * k));
    out.normal.set(s, 0, c);
    out.at.set(owner.at.x - s * away, began.at.y + out.half.y, owner.at.z - c * away);
  } else out.at.copy(began.at).y += 0.9 * size;
  return out;
}
