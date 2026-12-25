import * as THREE from 'three';
import { RADIUS } from '../colony/survey';
import type { Place } from './growing';
import { HELD, HULL } from './nesting';
import { DESK, FLOORED } from './rooms';

/** A giant for whom the whole colony is the pill round the room: the glass lies just outside its hull, clear of the flat valley floor. */
export const GIANT = (RADIUS + 8) / HULL.radius;
/** What the headliner holds out to them, with the sun coming up behind it at the end of the colony. */
export const OFFERED = { size: GIANT, pill: new THREE.Vector3(0, HELD.up * GIANT, 0), yaw: 0 } as const;
const VALLEY: Place = {
  room: { size: GIANT, floor: { x: 0, z: 0, half: [48, 280] }, shell: { at: new THREE.Vector3(0, RADIUS, 0), yaw: OFFERED.yaw } },
  stand: OFFERED,
  // Fields go right round it, so there is no underneath to hide.
  fill: -1,
};

/** Where the ending goes, from the innermost outwards: the office four times over with the colony in between, and then nothing but the Earth. */
export const PLACES: readonly Place[] = [{ room: FLOORED, stand: DESK }, { room: FLOORED, stand: DESK }, { room: FLOORED, stand: DESK }, VALLEY, { room: FLOORED, stand: DESK }, { room: FLOORED, stand: DESK }];
