import * as THREE from 'three';
import type { Palms } from '../night/palms';
import type { Move } from '../performer';
import { ramp } from '../score';
import { mix } from '../stage/kit';
import { peakAt } from './chart';
import { swiftAt } from './current';
import { F } from './when';

/** As big as the sky: a hundred and fifty metres from sole to crown. */
export const GIANT = 150 / 1.8;
/** The middle of its chest, from its feet, at its own size. It turns about that. */
const CHEST = 1.25;
const CROWN = 1.8;

const Y = new THREE.Vector3(0, 1, 0);
const side = new THREE.Vector3();
const basis = new THREE.Matrix4();
const headed = new THREE.Vector3();
const chest = new THREE.Vector3();

/** Lies along a heading with its chest to the ground, rolled towards whoever is on its right by `lean`. */
function prone(heading: THREE.Vector3, lean: number, out: THREE.Quaternion) {
  headed.copy(heading).normalize();
  chest.copy(headed).multiplyScalar(headed.y).sub(Y).normalize().applyAxisAngle(headed, lean);
  side.crossVectors(headed, chest);
  return out.setFromRotationMatrix(basis.makeBasis(side, headed, chest));
}
const euler = new THREE.Euler();
/** On its feet, or would be if there were any ground, facing back at the owner. */
const facing = (yaw: number, pitch: number, out: THREE.Quaternion) => out.setFromEuler(euler.set(pitch, yaw, 0, 'YXZ'));

export type Stance = { chest: THREE.Vector3; turn: THREE.Quaternion };
type Place = readonly [from: number, takes: number, move: Move, energy: number, at: (time: number, out: Stance, them: THREE.Vector3) => void];
const way = new THREE.Vector3();
/** Share of the way that somebody goes that it goes along with them. */
const GOES = 0.9;
/** On the curve, which stays where it is whoever flies off. */
const onPeak = (time: number, over: number, at: THREE.Vector3, them: THREE.Vector3) => at.set(0, peakAt(time) + CHEST * GIANT + over, -318).addScaledVector(them, -GOES);
const PLACES: readonly Place[] = [
  // Ahead of them with its arms out, flying backwards, so that it is the first thing they see.
  [-1e9, 1, 'reach', 0.9, (time, { chest: at, turn }) => void (at.set(6 * Math.sin(time * 0.5), -14 + 3 * Math.sin(time * 1.1), -172), facing(0, 0.06, turn))],
  // Over the edge on its back, falling away below them with its face up to theirs.
  [
    F.wake - 0.25,
    1.5,
    'float',
    1,
    (time, { chest: at, turn }) => {
      const over = ramp(time, F.tips, F.dropped);
      at.set(-14 * over, mix(-6, -52, over), mix(-165, -128, over));
      facing(0.1 * over, -0.62 * over, turn);
    },
  ],
  // Rolls over at the bottom and goes ahead on their left, a hand in the wheat.
  [
    F.low - 0.75,
    1.15,
    'skim',
    1,
    (time, { chest: at, turn }) => {
      at.set(-56, 27 + 2 * Math.sin(time * 1.3), -150);
      prone(way.set(0.06, 0.05, -1), -0.32, turn);
    },
  ],
  [
    F.climb - 0.1,
    1,
    'soar',
    1,
    (time, { chest: at, turn }) => {
      at.set(-66, 30, -150);
      swiftAt(time, way);
      prone(way.setY(way.y * 0.8), -0.3, turn);
    },
  ],
  // Round in front again, on top of the curve, with all of them in its hands.
  [F.most - 0.6, 1.1, 'conduct', 1, (time, { chest: at, turn }, them) => void (onPeak(time, 0, at, them), facing(0, 0.05, turn))],
  [F.outcome - 0.35, 0.4, 'jump', 1, (time, { chest: at, turn }, them) => void (onPeak(time, 14 * ramp(time, F.outcome - 0.1, F.outcome + 0.5), at, them), facing(0, -0.04, turn))],
  [F.red - 0.5, 0.8, 'reach', 0.9, (time, { chest: at, turn }) => void (at.set(0, -4 + 3 * Math.sin(time * 1.1), -165), facing(0, 0.05, turn))],
  // To them, wherever they have got to.
  [F.im - 0.35, 1.1, 'offer', 0.7, (time, { chest: at, turn }, them) => void (at.set(6, -26 + 2 * Math.sin(time * 1.1), -92).add(them), facing(-0.08, 0.12, turn))],
  [F.smarter + 0.1, 1.1, 'cup', 0.7, (_time, { turn }) => void turn.identity()],
];

const [was, is] = [
  { chest: new THREE.Vector3(), turn: new THREE.Quaternion() },
  { chest: new THREE.Vector3(), turn: new THREE.Quaternion() },
];
/** How far it has lifted its hands from its chest to its face, as `Palms` counts it. */
export const lifted = (time: number) => 0.5 * ramp(time, F.love + 0.25, F.still + 0.45);
/** How far from the middle of it anybody gets, in metres. */
export const ROOM = 21;
/** Keeps somebody out of its body. Its arms are for them to fly round, and quick enough to get out of the way. */
export function outOf({ at, head }: Lead, body: THREE.Vector3) {
  way.subVectors(head, at);
  const k = THREE.MathUtils.clamp(headed.subVectors(body, at).dot(way) / way.lengthSq(), 0, 1);
  headed.addScaledVector(way, -k);
  const near = headed.length();
  if (near < ROOM) body.addScaledVector(headed, (ROOM - near) / Math.max(near, 0.01));
}
export type Lead = {
  time: number;
  /** Its feet, and the way it lies. */
  at: THREE.Vector3;
  turn: THREE.Quaternion;
  move: Move;
  was: Move;
  blend: number;
  energy: number;
  head: THREE.Vector3;
};
export const newLead = (): Lead => ({ time: 0, at: new THREE.Vector3(), turn: new THREE.Quaternion(), move: 'reach', was: 'reach', blend: 1, energy: 1, head: new THREE.Vector3() });

/** The headliner, at any moment of the flight. `them` is about where the owner is, and `under` where its two open hands have to be in the end, with its face to `yaw`. */
export function leadAt(time: number, palms: Palms, them: THREE.Vector3, under: THREE.Vector3, yaw: number, out: Lead): Lead {
  out.time = time;
  const n = PLACES.findLastIndex(([from]) => time >= from);
  const [from, takes, move, energy] = PLACES[n];
  const { y, z } = palms.wrists(lifted(time));
  const settle = (i: number, place: Stance) => {
    // With somebody in its hands it is they who say where it stands.
    PLACES[i][4](time, place, them);
    if (i === PLACES.length - 1) {
      facing(yaw, 0, place.turn);
      place.chest.set(0, CHEST - y - palms.floor(0, palms.middle), -z - palms.middle).applyQuaternion(place.turn);
      place.chest.multiplyScalar(GIANT).add(under);
    }
    // It keeps its distance from whoever flies up to it, and goes along with whoever flies away, until it comes to them.
    if (i < PLACES.length - 2) place.chest.addScaledVector(them, GOES);
  };
  settle(n, is);
  const k = ramp(time, from, from + takes);
  if (k < 1 && n > 0) {
    settle(n - 1, was);
    is.chest.lerp(was.chest, 1 - k);
    is.turn.slerp(was.turn, 1 - k);
  }
  out.turn.copy(is.turn);
  out.at.copy(side.set(0, -CHEST * GIANT, 0).applyQuaternion(is.turn)).add(is.chest);
  out.head
    .set(0, CROWN * GIANT, 0)
    .applyQuaternion(is.turn)
    .add(out.at);
  if (lifted(time) > 0) return Object.assign(out, { move: 'raise', was: 'cup', blend: lifted(time), energy });
  return Object.assign(out, { move, was: PLACES[Math.max(0, n - 1)][2], blend: Math.min(1, (time - from) / Math.min(takes, 0.9)), energy });
}
