import * as THREE from 'three';
import { EYE_HEIGHT } from '../../../player';
import { borrowSet, type OfficeSet } from '../../concert/office/set';
import { type Deed, wrap } from '../../concert/owner';
import type { Kit } from '../act';
import { DURATION, ramp, timeOfBar } from '../score';
import { mix } from '../stage/kit';
import type { Chase } from './chase';
import { busiest, type Table } from './crew';
import { waysOf } from './growing';
import { LAST, layOn, whitePill } from './keepsake';
import { SHUTS, type Stand, WALLS } from './nesting';
import { PLACES } from './places';

export const HOME = PLACES.length - 1;
/** Seconds of quiet after the last note, for whoever is at a desk to come over and go back. */
export const AFTER = 8;
/**
 * The way home, in seconds of the song: the office is in sight, the last pill is white again, it leaves for the jukebox
 * and lies there, everybody goes back to work, and the room is as it was.
 */
export const T = {
  seen: timeOfBar(WALLS[HOME - 1] + 0.12),
  white: timeOfBar(WALLS[HOME - 1] + SHUTS),
  calls: DURATION - 0.15,
  leaves: DURATION + 3.9,
  lands: DURATION + 5.25,
  back: DURATION + 6.35,
  over: DURATION + AFTER - 0.06,
} as const;

/** They come to rest beside the table most of their workers sit at, with the pill in the air between them. */
const BESIDE = { pill: 1.6, held: { away: 1.65, up: 1.96 }, lands: { aside: [-0.42, 0.42], back: [1.35, 1.85] } } as const;
const standAt = ({ x, z }: Table): Stand => ({
  size: 1,
  pill: new THREE.Vector3(x, BESIDE.held.up, Math.sign(z) * BESIDE.pill),
  yaw: z < 0 ? 0 : Math.PI,
  held: BESIDE.held,
  lands: BESIDE.lands,
});

type Home = { set: OfficeSet; table: Table; stand: Stand };
const homes = new WeakMap<Kit, Home>();
/** Their own office with the last pill in the air beside their workers, and the way there. The place before it asks first, and both have to be told the same. */
export async function openHome(kit: Kit) {
  const set = await borrowSet(kit);
  const table = homes.get(kit)?.table ?? busiest((id) => !!set.desks.find(({ def }) => def.id === id)?.seat.children.length);
  const home = homes.get(kit) ?? { set, table, stand: standAt(table) };
  homes.set(kit, home);
  const ways = waysOf(kit, PLACES);
  ways.lay(HOME, home.stand);
  return { ...home, pill: whitePill(), ways };
}

/** The jukebox, where the last pill is left for them. */
export function shelf(set: OfficeSet) {
  let jukebox: THREE.Object3D | undefined;
  set.room.traverse((node) => {
    if ((node.userData.interact as { kind?: string } | undefined)?.kind === 'jukebox') jukebox ??= node;
  });
  if (!jukebox) throw new Error('The office has no jukebox');
  const pill = new THREE.Object3D();
  layOn(jukebox, pill);
  const position = pill.position.applyMatrix4(jukebox.matrixWorld);
  return { jukebox, position, quaternion: pill.quaternion.premultiply(jukebox.getWorldQuaternion(new THREE.Quaternion())) };
}

const ARMS = 1.15;
/** Metres it keeps behind whoever walks off. */
const FOLLOWS = 1.3;
const HIGH = EYE_HEIGHT - 0.27;
/** How much higher or lower it hangs for whoever looks at the ceiling or at their feet. */
const lift = (up: number) => ARMS * (Math.max(0, up + 0.1) + Math.min(0, up + 0.35));
const ALONG = new THREE.Quaternion();
const spin = new THREE.Quaternion();
const axis = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);
const from = new THREE.Vector3();

/**
 * Where the pill hangs before it goes: over the way they came, and then in front of whoever turned away from it, or right
 * behind whoever walks off. Returns the way somebody faces who has it in front of them.
 */
export function hangs(time: number, stand: Stand, called: Deed | undefined, chase: Chase, out: THREE.Vector3): number {
  out.copy(stand.pill);
  const sinks = ramp(time, T.white - 0.05, T.white + 0.75);
  if (!called) {
    out.y = mix(stand.pill.y, HIGH, sinks);
    return stand.yaw;
  }
  const yaw = Math.atan2(-called.toward.x, -called.toward.z);
  const goes = ramp(time, called.time, called.time + 1.5);
  const was = Math.atan2(called.at.x - out.x, called.at.z - out.z);
  const round = yaw + wrap(was - yaw) * (1 - goes);
  const far = mix(Math.hypot(out.x - called.at.x, out.z - called.at.z), ARMS * Math.hypot(called.toward.x, called.toward.z), goes);
  out.set(called.at.x - Math.sin(round) * far, mix(stand.pill.y, HIGH, sinks) + lift(called.toward.y) * goes, called.at.z - Math.cos(round) * far);
  chase.on(out, ramp(time, called.time, called.time + 2.2) * chase.further(FOLLOWS), 0);
  const { round: back } = chase;
  if (back) {
    const k = ramp(time, back.time, back.time + 1.1);
    const [dx, dz] = [back.at.x - out.x, back.at.z - out.z];
    const from = Math.atan2(dx, dz);
    const to = from + wrap(Math.atan2(-back.toward.x, -back.toward.z) - from) * k;
    const off = mix(Math.hypot(dx, dz), ARMS, k);
    out.x = back.at.x - Math.sin(to) * off;
    out.z = back.at.z - Math.cos(to) * off;
  }
  return stand.yaw + wrap(yaw - stand.yaw) * goes;
}

/** The last pill on its way through the office. Returns how much of its flight is behind it. */
export function carryPill(pill: THREE.Object3D, time: number, stand: Stand, called: Deed | undefined, chase: Chase, struck: Deed | undefined, laid: { position: THREE.Vector3; quaternion: THREE.Quaternion }): number {
  const { position, quaternion } = pill;
  const yaw = hangs(time, stand, called, chase, position);
  position.y += 0.014 * Math.sin(time * 2.1);
  // It lies across their view.
  ALONG.setFromAxisAngle(UP, yaw).multiply(spin.setFromAxisAngle(axis.set(0, 0, 1), Math.PI / 2));
  quaternion.copy(ALONG).premultiply(spin.setFromAxisAngle(UP, 0.35 * Math.sin(time * 0.9)));
  const ago = struck ? time - struck.time : Infinity;
  if (ago < 1.1) {
    const k = ago / 1.1;
    position.y += 1.5 * k * (1 - k);
    axis.set(Math.cos(yaw), 0, -Math.sin(yaw));
    quaternion.premultiply(spin.setFromAxisAngle(axis, struck!.strength * Math.PI * 4 * (1 - (1 - k) ** 2)));
  }
  const flown = ramp(time, T.leaves, T.lands);
  if (flown > 0) {
    from.copy(position);
    position.lerpVectors(from, laid.position, flown);
    // Over the heads of everybody, and under the lamps.
    position.y += 4 * flown * (1 - flown) * 1.25;
    quaternion.slerp(laid.quaternion, flown).premultiply(spin.setFromAxisAngle(X, Math.PI * 6 * flown));
  }
  if (time > T.lands) rock(pill, laid, time - T.lands, 0.16);
  return flown;
}

const tilt = new THREE.Quaternion();
const lies = new THREE.Quaternion();
const foot = new THREE.Vector3();
/** Rocks the pill on whatever it lies on, end over end and a little less each time. `ago` is the seconds since it was put down. */
function rock(pill: THREE.Object3D, laid: { position: THREE.Vector3; quaternion: THREE.Quaternion }, ago: number, hard: number) {
  const lean = hard * Math.exp(-6 * ago) * Math.sin(ago * 19);
  lies.copy(laid.quaternion);
  // The way it lies is its own y, and it rocks about what is level across that.
  tilt.setFromAxisAngle(foot.set(0, 1, 0).applyQuaternion(lies).cross(UP).normalize(), lean);
  pill.quaternion.copy(tilt).multiply(lies);
  foot.set(0, LAST.radius, 0).applyQuaternion(tilt);
  pill.position.copy(laid.position).add(foot).y -= LAST.radius;
}
