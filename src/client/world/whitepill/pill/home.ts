import * as THREE from 'three';
import { borrowSet, type OfficeSet } from '../../concert/office/set';
import { gazeAt } from '../../concert/office/shift';
import type { Kit } from '../act';
import { ramp } from '../score';
import { mix } from '../stage/kit';
import { waysOf } from './growing';
import { LAST, layOn, whitePill } from './keepsake';
import type { Stand } from './nesting';
import { PLACES } from './places';

export const HOME = PLACES.length - 1;
/** They come to rest off the corner of the jukebox, where they have its front, the pill on top of it and the length of their office behind it. */
const CORNER = { yaw: -0.4, away: 1.65, lands: { aside: [-0.42, 0.3], back: [1.35, 1.85] } } as const;

/** Their own jukebox in the live office, with the last pill laid where it will be left for them, and the way there. */
export async function openHome(kit: Kit) {
  const set = await borrowSet(kit);
  let jukebox: THREE.Object3D | undefined;
  set.room.traverse((node) => {
    if ((node.userData.interact as { kind?: string } | undefined)?.kind === 'jukebox') jukebox ??= node;
  });
  if (!jukebox) throw new Error('The office has no jukebox');
  let neon: THREE.MeshToonMaterial | undefined;
  jukebox.traverse((node) => {
    if (node instanceof THREE.Mesh && node.material.name === 'JukeboxTube') neon = node.material;
  });
  if (!neon) throw new Error('The jukebox has no light');
  const pill = whitePill();
  layOn(jukebox, pill);
  const at = pill.position.clone().applyMatrix4(jukebox.matrixWorld);
  const lying = new THREE.Vector3(0, 1, 0).applyEuler(pill.rotation).transformDirection(jukebox.matrixWorld);
  const { yaw, away, lands } = CORNER;
  // Either end of it will do.
  const lies = Math.atan(Math.tan(Math.atan2(-lying.z, lying.x) - yaw));
  const stand: Stand = { size: 1, pill: at, yaw, held: { away, up: at.y }, lies, lands };
  const ways = waysOf(kit, PLACES);
  ways.lay(HOME, stand);
  return { set, jukebox, neon, pill, stand, ways };
}

const turn = new THREE.Euler();
const part = (body: THREE.Object3D, name: string) => body.children.find((child) => child.name === name);

/**
 * Whoever is at a desk just now looks up from it to the owner, and they wave, one after the other from the nearest on.
 * `up` is how far they have turned, 0 to 1, and `ago` the seconds since the first arm went up.
 */
export function greet({ desks, lease }: OfficeSet, eye: THREE.Vector3, up: number, ago: number) {
  if (up <= 0) return;
  const crew = desks.flatMap(({ seat }) => seat.children.flatMap(({ children }) => children.filter((body) => part(body, 'worker-head') && part(body, 'worker-arm'))));
  const away = (body: THREE.Object3D) => Math.hypot(body.matrixWorld.elements[12] - eye.x, body.matrixWorld.elements[14] - eye.z);
  crew.sort((a, b) => away(a) - away(b));
  for (const [i, body] of crew.entries()) {
    const head = part(body, 'worker-head')!.rotation;
    const arm = part(body, 'worker-arm')!.rotation;
    const { yaw, pitch } = gazeAt(body.matrixWorld, eye, 1.25);
    lease.copy(head, turn.set(mix(head.x, pitch, up), mix(head.y, yaw, up), mix(head.z, 0, up)));
    const since = ago - 0.09 * i;
    const waves = up * ramp(since, 0, 0.3);
    if (waves <= 0) continue;
    lease.copy(arm, turn.set(arm.x * (1 - waves), arm.y, mix(arm.z, 2.2, waves)));
    // The hand goes to and fro over the elbow.
    const forearm = part(part(body, 'worker-arm')!, 'worker-forearm')?.rotation;
    if (forearm) lease.copy(forearm, turn.set(forearm.x * (1 - waves), forearm.y, mix(forearm.z, 0.45 + 0.5 * Math.sin(since * 12), waves)));
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const tilt = new THREE.Quaternion();
const lies = new THREE.Quaternion();
const foot = new THREE.Vector3();
/** Rocks the pill on whatever it lies on, end over end and a little less each time. `ago` is the seconds since it was put down or touched. */
export function rock(pill: THREE.Object3D, laid: { position: THREE.Vector3; quaternion: THREE.Quaternion }, ago: number, hard: number) {
  const lean = ago > 0 ? hard * Math.exp(-4.2 * ago) * Math.sin(ago * 19) : 0;
  lies.copy(laid.quaternion);
  // The way it lies is its own y, and it rocks about what is level across that.
  tilt.setFromAxisAngle(foot.set(0, 1, 0).applyQuaternion(lies).cross(UP).normalize(), lean);
  pill.quaternion.copy(tilt).multiply(lies);
  foot.set(0, LAST.radius, 0).applyQuaternion(tilt);
  pill.position.copy(laid.position).add(foot).y -= LAST.radius;
}
