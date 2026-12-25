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
  | 'door'
  /** This place is inside a pill of glass, and the next is all round it. It stays there to be looked into until the seam ends. */
  | 'hull';

/** The shape of a seam at one moment, in the metres of the place being left. */
export type Gate = {
  /** The middle of the ring, the door or the hull, or a point the plane goes through. */
  at: THREE.Vector3;
  /** The way the plane travels, the way the door faces, or the way the hull lies. Unit length. */
  normal: THREE.Vector3;
  /** Of the ring or the hull. */
  radius: number;
  /** Half the width and height of the door. For the hull, `x` is half its straight part. */
  half: THREE.Vector2;
  /** How far the hull has been spun about its middle, with everything in it, in radians. */
  turn: number;
  /** How far up the hull is white porcelain and not glass, in its radii: from -1, all of it glass, by way of 0 at its middle. */
  fill: number;
  /** How much of what is inside is gone, 0 to 1: a hull gives way to whatever the next place has standing there, and a ring to its own light. */
  shut: number;
  /** Light along the edge, bright enough to bloom. */
  glow: THREE.Color;
  /** How far that light reaches, in metres. */
  width: number;
};
export const newGate = (): Gate => ({ at: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), radius: 0, half: new THREE.Vector2(1, 1), turn: 0, fill: -1, shut: 0, glow: new THREE.Color(1, 1, 1), width: 0.2 });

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
  /** The lowest the feet can arrive at a walkable place, except at a fixed door or on a ride. */
  floor?: number;
};

/** Somebody can step off a ledge or dive while the next place is opening. Let its floor follow them down, but never up a jump. */
export function lower(link: Link, feet: number) {
  if (link.floor === undefined) return;
  const below = link.floor - (feet * link.scale + link.to.elements[13]);
  if (below <= 0) return;
  link.to.elements[13] += below;
  link.back.elements[13] -= below / link.scale;
}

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
  out.turn = out.shut = 0;
  out.fill = -1;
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
  if (seam === 'hull') {
    out.normal.set(1, 0, 0);
    out.radius = size * 6;
    out.half.set(size * 9, 0);
  }
  return out;
}

const corner = new THREE.Vector3();
const along = new THREE.Vector3();
const side = new THREE.Vector3();

/** The plate on the other side of a seam is only sampled through its opening. Returns that plate's index
 * and writes the bounds in picture coordinates, empty for an opening wholly out of sight. Close to crossing,
 * let the shader settle which side we're on. */
export function opening(seam: Seam, gate: Gate, eyes: THREE.PerspectiveCamera, out: THREE.Vector4, home: 0 | 1 = 0): 0 | 1 | null {
  if (seam !== 'door' && seam !== 'level' && seam !== 'ring') return null;
  const { at, normal, half } = gate;
  side.setFromMatrixPosition(eyes.matrixWorld).sub(at);
  // Outside a ring, rays pointing away from its centre cannot touch it. Even the halo along its limb
  // consults the far depth only where the closest approach lies ahead of the eye.
  const ring = seam === 'ring';
  const distance = ring ? side.length() - gate.radius : side.dot(normal);
  if (ring && distance <= 0) return null;
  // A page turning exactly about the eye splits the view by direction alone. Even a tiny offset
  // could round to the other side in the shader, so only trust identical points here.
  const fold = seam === 'level' && side.lengthSq() === 0;
  if (!fold && Math.abs(distance) < 0.001) return null;
  const other = (fold ? home === 0 : distance > 0) ? 1 : 0;
  let left = -1;
  let right = 1;
  let low = -1;
  let high = 1;
  if (seam === 'door') {
    side.set(-normal.z, 0, normal.x).normalize();
    left = low = Infinity;
    right = high = -Infinity;
    let behind = 0;
    for (let i = 0; i < 4; i++) {
      corner.copy(at).addScaledVector(side, i & 1 ? half.x : -half.x).y += i & 2 ? half.y : -half.y;
      corner.applyMatrix4(eyes.matrixWorldInverse);
      if (corner.z >= 0) {
        behind++;
        continue;
      }
      corner.applyMatrix4(eyes.projectionMatrix);
      left = Math.min(left, corner.x);
      low = Math.min(low, corner.y);
      right = Math.max(right, corner.x);
      high = Math.max(high, corner.y);
    }
    if (behind === 4) {
      out.setScalar(0);
      return other;
    }
    if (behind) return null;
  } else {
    // The plane's horizon: only rays with x*u + y*v >= z can reach its other side.
    along.copy(ring ? side : normal).transformDirection(eyes.matrixWorldInverse);
    if (other) along.negate();
    const x = along.x / eyes.projectionMatrix.elements[0];
    const y = along.y / eyes.projectionMatrix.elements[5];
    const z = along.z - 0.00001;
    if (z > Math.abs(x) + Math.abs(y)) {
      out.setScalar(0);
      return other;
    }
    if (x > 0) left = (z - Math.abs(y)) / x;
    if (x < 0) right = (z - Math.abs(y)) / x;
    if (y > 0) low = (z - Math.abs(x)) / y;
    if (y < 0) high = (z - Math.abs(x)) / y;
  }
  const share = (v: number) => THREE.MathUtils.clamp(v * 0.5 + 0.5, 0, 1);
  out.set(share(left), share(low), share(right), share(high));
  return other;
}

/** Once the ring contains every wall and the eye is safely inside, every ray hits the next place
 * before leaving the ring, whatever depth the place being left would have supplied. */
export function enclosed(gate: Gate, link: Link, next: THREE.PerspectiveCamera, box: THREE.Box3) {
  if (gate.shut || gate.turn) return false;
  const { min, max } = box;
  const eye = next.position;
  const lens = next.projectionMatrix.elements;
  const near = next.near * Math.hypot(1, 1 / lens[0], 1 / lens[5]);
  side.subVectors(eye, min).min(along.subVectors(max, eye));
  if (Math.min(side.x, side.y, side.z) <= near) return false;
  along.copy(gate.at).applyMatrix4(link.to);
  // Leave a margin for depth quantisation and samples on either side of a pixel.
  const radius = gate.radius * link.scale * 0.98;
  for (let i = 0; i < 8; i++) {
    corner.set(i & 1 ? min.x : max.x, i & 2 ? min.y : max.y, i & 4 ? min.z : max.z);
    if (corner.distanceToSquared(along) >= radius * radius || corner.distanceToSquared(eye) >= next.far * next.far) return false;
  }
  return true;
}

/** Metres from a point to the skin of the hull, below 0 inside it. */
export function outside({ at, normal, half, radius }: Pick<Gate, 'at' | 'normal' | 'half' | 'radius'>, point: THREE.Vector3): number {
  const reach = THREE.MathUtils.clamp(corner.subVectors(point, at).dot(normal), -half.x, half.x);
  return corner.addScaledVector(normal, -reach).length() - radius;
}
/** How deep into the view of a camera the hull begins. Whatever is nearer than this is in front of the glass. */
export function depth(gate: Gate, camera: THREE.PerspectiveCamera): number {
  const { at, normal, half, radius } = gate;
  camera.getWorldDirection(along);
  const ahead = side.subVectors(at, corner.setFromMatrixPosition(camera.matrixWorld)).dot(along);
  // The first holds wherever they look. The second is further off when the hull is before them.
  return Math.max(0.45 * outside(gate, side.setFromMatrixPosition(camera.matrixWorld)), ahead - Math.abs(normal.dot(along)) * half.x - radius);
}
/** The part of the picture the hull can be in, as left, bottom, right and top from 0 to 1. All of it for an eye inside. */
export function framed(gate: Gate, camera: THREE.PerspectiveCamera, out: THREE.Vector4): THREE.Vector4 {
  out.set(0, 0, 1, 1);
  if (outside(gate, side.setFromMatrixPosition(camera.matrixWorld)) <= 0) return out;
  let [left, low, right, high] = [1, 1, -1, -1];
  for (let i = 0; i < 8; i++) {
    const long = (i & 1 ? 1 : -1) * (gate.half.x + gate.radius);
    along.copy(gate.normal).multiplyScalar(long);
    side.set(-gate.normal.z, 0, gate.normal.x).multiplyScalar((i & 2 ? 1 : -1) * gate.radius);
    corner.copy(gate.at).add(along).add(side).y += (i & 4 ? 1 : -1) * gate.radius;
    corner.applyMatrix4(camera.matrixWorldInverse);
    if (corner.z > -camera.near) return out;
    corner.applyMatrix4(camera.projectionMatrix);
    left = Math.min(left, corner.x);
    right = Math.max(right, corner.x);
    low = Math.min(low, corner.y);
    high = Math.max(high, corner.y);
  }
  // What is seen through glass is a little off from where it is.
  const share = (v: number) => THREE.MathUtils.clamp(v * 0.5 + 0.5, 0, 1);
  return out.set(share(left - 0.04), share(low - 0.04), share(right + 0.04), share(high + 0.04));
}
