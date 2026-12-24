import * as THREE from 'three';
import { SEATING_BY_ID } from '../../../../shared/layout';
import { KEYS, TOP, TRAVEL } from './keyboard';

/** How tall the owner is on their own desk, against the size they are in front of it. */
export const SMALL = 0.05;
const seat = SEATING_BY_ID.get('boss-chair')!;
/** The middle of the top of the owner's desk, in the metres of the office. */
export const TOP_AT = new THREE.Vector3(seat.x, seat.y + 0.83, seat.z - 1);
/** The show's machine faces the open side of the loft, so that its screen is what grows in front of whoever is flown in from there. */
export const TURNED = Math.PI;
/** From the metres of somebody that small, with that point as zero, to those of the office. */
export const toOffice = new THREE.Matrix4()
  .makeTranslation(TOP_AT)
  .multiply(new THREE.Matrix4().makeRotationY(TURNED))
  .scale(new THREE.Vector3(SMALL, SMALL, SMALL));

/** Half the width and depth of the desk, how thick its top is and how far down the floor is. */
export const DESK = { half: [26, 12], thick: 1.6, floor: -0.83 / SMALL, round: 0.4 } as const;

/** The keyboard, scaled so that a key is one stride. */
export const BOARD = { x: -3, z: 2.6, scale: 3.4 } as const;
export const KEY_TOP = TOP * BOARD.scale;
export const KEY_SINK = TRAVEL * BOARD.scale;
const PITCH = 0.34 * BOARD.scale;
export type Spot = { label: string; row: number; x: number; z: number; half: readonly [x: number, z: number] };
/** Every key where it lies on the desk. */
export const CAPS: readonly Spot[] = KEYS.map(({ label, x, z, units }) => ({ label, row: Math.round(z / 0.34 + 2.5), x: BOARD.x + x * BOARD.scale, z: BOARD.z + z * BOARD.scale, half: [(units * PITCH) / 2, PITCH / 2] }));
export const capNamed = (label: string) => CAPS.findIndex((cap) => cap.label === label);
export const SPACE = capNamed('space');
/** How far the board reaches from its middle, keys and frame. */
export const RIM = { keys: [7.5 * PITCH, 3 * PITCH], frame: [2.85 * BOARD.scale, 1.32 * BOARD.scale], lip: 0.2 * BOARD.scale } as const;

/** The key under a point of the desk, or -1. */
export function capAt(x: number, z: number): number {
  const row = Math.floor((z - BOARD.z) / PITCH + 3);
  if (row < 0 || row > 5) return -1;
  return CAPS.findIndex((cap) => cap.row === row && Math.abs(x - cap.x) <= cap.half[0]);
}

export const MONITOR = { x: -3, z: -4.4, scale: 2 } as const;
/** The flat top of the monitor, where two can sit and look at the sky. */
export const ROOF = { y: 5.55 * MONITOR.scale, x: MONITOR.x, z: MONITOR.z - 1.3 * MONITOR.scale, half: [3 * MONITOR.scale, 1.75 * MONITOR.scale] } as const;
export const MUG = { x: -19, z: -4, scale: 3.4 } as const;
export const LAMP = { x: 20, z: -7, scale: 2.6 } as const;
export const NOTES = { x: 9.6, z: -7.2, scale: 3.4, yaw: -0.32 } as const;
export const RUBBER = { x: -22.3, z: 3.2, scale: 3.4, yaw: 1.25 } as const;
/** Where the mouse sleeps, by its middle and by its heel. */
export const PEN = { x: 14.6, z: 2.4, heel: 18 } as const;
/** A waste-paper basket on the floor, off the left end of the desk. */
export const BIN = { x: -35.5, z: 1.5, radius: 7.6, base: 5.6, floor: DESK.floor + 0.5, rim: DESK.floor + 12 } as const;
