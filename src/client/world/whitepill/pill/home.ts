import * as THREE from 'three';
import { borrowSet } from '../../concert/office/set';
import type { Kit } from '../act';
import { waysOf } from './growing';
import { layOn, whitePill } from './keepsake';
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
  return { set, jukebox, pill, stand, ways };
}
