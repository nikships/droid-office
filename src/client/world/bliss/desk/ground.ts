import * as THREE from 'three';
import type { Solid } from '../../concert/venue';
import { BIN, BOARD, capAt, CAPS, DESK, KEY_TOP, LAMP, MONITOR, MUG, NOTES, RIM, ROOF, RUBBER, SPACE } from './place';

/** Where somebody stands who has nowhere better to be: on the space bar, in front of the monitor. */
export const MARK = new THREE.Vector3(CAPS[SPACE].x + 0.6, KEY_TOP, CAPS[SPACE].z);

/** The desk with nobody pressing anything: a car park, a keyboard standing on it, and nothing past the edge. */
export function flatAt(x: number, z: number): number {
  if (Math.abs(x) > DESK.half[0] - 0.35 || Math.abs(z) > DESK.half[1] - 0.35) return -Infinity;
  if (capAt(x, z) >= 0) return KEY_TOP;
  const inside = Math.min(RIM.frame[0] - Math.abs(x - BOARD.x), RIM.frame[1] - Math.abs(z - BOARD.z));
  // The frame has no step in it for feet: it is climbed like a kerb.
  return THREE.MathUtils.clamp(inside / (RIM.frame[0] - RIM.keys[0]), 0, 1) * 0.74;
}

/** The screwed-up paper in the bin: a hollow in the middle to land in, banked up at the wire. */
export const BED = { scale: BIN.radius / 27, y: BIN.floor + 8.44, reach: 5.1 } as const;
export function paperAt(x: number, z: number): number {
  const [dx, dz] = [x - BIN.x, z - BIN.z];
  const r = Math.hypot(dx, dz) / BIN.radius;
  return BED.y + BED.scale * (-14.2 + 11 * r * r) + 0.16 * Math.sin(dx * 1.7 + 1) * Math.sin(dz * 1.9);
}
export const BOTTOM = new THREE.Vector3(BIN.x, paperAt(BIN.x, BIN.z), BIN.z);

export const SCREEN: Solid = { x: MONITOR.x, z: MONITOR.z - 2.1, half: [ROOF.half[0], 3.5], top: ROOF.y };
export const SOLIDS: readonly Solid[] = [
  SCREEN,
  { x: MONITOR.x, z: MONITOR.z - 6.5, half: [4.4, 1], top: 9.4 },
  { x: MUG.x, z: MUG.z, radius: 0.72 * MUG.scale, top: 1.7 * MUG.scale },
  { x: LAMP.x, z: LAMP.z, radius: 1.12 * LAMP.scale, top: 0.3 * LAMP.scale },
  { x: LAMP.x, z: LAMP.z, radius: 0.5, top: 6 * LAMP.scale },
  { x: NOTES.x, z: NOTES.z, half: [0.68 * NOTES.scale, 0.64 * NOTES.scale], yaw: NOTES.yaw, top: 0.3 * NOTES.scale },
  { x: RUBBER.x, z: RUBBER.z, half: [0.44 * RUBBER.scale, 0.21 * RUBBER.scale], yaw: RUBBER.yaw, top: 0.25 * RUBBER.scale },
];

/** The highest thing under a point, for whoever is put there by the song and not by their own feet. */
export function topAt(x: number, z: number): number {
  let y = flatAt(x, z);
  for (const { x: sx, z: sz, half, radius, top } of SOLIDS) if (half ? Math.abs(x - sx) < half[0] && Math.abs(z - sz) < half[1] : Math.hypot(x - sx, z - sz) < radius!) y = Math.max(y, top);
  return y;
}
