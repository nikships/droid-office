import * as THREE from 'three';
import type { Solid } from '../../concert/venue';
import { BIN, BOARD, capAt, CAPS, capNamed, DESK, KEY_TOP, LAMP, MONITOR, MUG, NOTES, RIM, ROOF, RUBBER } from './place';

/** Where somebody comes in, the key the headliner is waiting for them on, and whether they have the screen behind them. */
export type Mark = { at: THREE.Vector3; waits: number; away: boolean };
const mark = (key: string, waits: string, away = false): Mark => ({ at: new THREE.Vector3(CAPS[capNamed(key)].x, KEY_TOP, CAPS[capNamed(key)].z), waits: capNamed(waits), away });
/** Whichever way they look, the rest of the keyboard is laid out in front of them: along it from either Ctrl, at the screen from the space bar, and at their office from the top row. */
export const MARKS = [mark('ctrl', 'G'), mark('ctrl ', 'K'), mark('space', '5'), mark('6', 'space', true)] as const;
export const MARK = MARKS[0].at;
/** The one for somebody who looks this way, as a yaw on the desk. */
export function markFor(yaw: number): Mark {
  const [x, z] = [-Math.sin(yaw), -Math.cos(yaw)];
  if (Math.abs(z) > Math.abs(x)) return MARKS[z < 0 ? 2 : 3];
  return MARKS[x > 0 ? 0 : 1];
}
/** The one somebody has just been set down on, if they have. */
export const markAt = (at: THREE.Vector3) => MARKS.find((one) => one.at.distanceTo(at) < 1);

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
/** Where feet go in there: from the foot of the two keys to the paper piled up at the other side, and never so near any of it that it is all they can see. */
export const PEN_IN = { x: BIN.x + 1.6, z: BIN.z, radius: 3.6 } as const;
export function paperAt(x: number, z: number): number {
  const [dx, dz] = [x - BIN.x, z - BIN.z];
  const r = Math.hypot(dx, dz) / BIN.radius;
  return BED.y + BED.scale * (-14.2 + 11 * r * r) + 0.16 * Math.sin(dx * 1.7 + 1) * Math.sin(dz * 1.9);
}
export const BOTTOM = new THREE.Vector3(BIN.x, paperAt(BIN.x, BIN.z), BIN.z);
/** One page too big to kick, stuck between the two keys: whoever walks straight at them stops where they can see them both. */
export const STUCK: Solid = { x: BIN.x - 2.35, z: BIN.z - 0.13, half: [0.5, 0.75], top: BOTTOM.y + 2.4, footing: 'soft' };

/** The top of the monitor as it was moulded, in its own metres: level along the front, falling away behind and round at the sides. 0 is past the edge. */
const ACROSS = [0, 1.2, 1.8, 2.2, 2.5, 2.75, 2.95] as const;
const LID: readonly (readonly [back: number, ...heights: number[]])[] = [
  [0.06, 5.55, 5.55, 5.54, 5.53, 5.5, 5.41, 5.2],
  [-0.3, 5.57, 5.57, 5.56, 5.55, 5.52, 5.44, 5.26],
  [-0.68, 5.5, 5.5, 5.5, 5.46, 5.4, 5.25, 4.9],
  [-0.9, 5.48, 5.48, 5.44, 5.37, 5.25, 5.02, 4.45],
  [-1.2, 5.44, 5.43, 5.4, 5.32, 5.19, 4.94, 0],
  [-1.5, 5.3, 5.29, 5.25, 5.16, 4.99, 4.57, 0],
  [-1.8, 5.12, 5.11, 5.06, 4.94, 4.67, 0, 0],
  [-2.1, 4.91, 4.9, 4.83, 4.64, 0, 0, 0],
  [-2.4, 4.68, 4.66, 4.55, 3.77, 0, 0, 0],
  [-2.7, 4.5, 4.48, 4.25, 0, 0, 0, 0],
  [-3, 4.41, 4.38, 3.67, 0, 0, 0, 0],
  [-3.65, 4.17, 4.05, 0, 0, 0, 0, 0],
];
export function lidAt(x: number, z: number): number {
  const side = Math.abs(x - MONITOR.x) / MONITOR.scale;
  const back = (z - MONITOR.z) / MONITOR.scale;
  const row = LID.findIndex(([at]) => at <= back);
  const column = ACROSS.findIndex((at) => at >= side);
  if (row < 1 || column < 0) return -Infinity;
  const c = Math.max(1, column);
  const k = (side - ACROSS[c - 1]) / (ACROSS[c] - ACROSS[c - 1]);
  const [near, far] = [LID[row - 1], LID[row]];
  const four = [near[c], near[c + 1], far[c], far[c + 1]];
  if (four.includes(0)) return -Infinity;
  const { lerp } = THREE.MathUtils;
  return MONITOR.scale * lerp(lerp(four[0], four[1], k), lerp(four[2], four[3], k), (near[0] - back) / (near[0] - far[0]));
}
/** The best seat on the monitor: at one end of it, looking along it. */
export const STALL = new THREE.Vector3(ROOF.x + 4.4, 0, ROOF.z + 1.9);
STALL.y = lidAt(STALL.x, STALL.z);
/** The front of the monitor, where there is room to sit. */
export const SCREEN: Solid = { x: MONITOR.x, z: MONITOR.z - 0.75, half: [ROOF.half[0] - 0.15, 0.85], top: ROOF.y - 0.1, footing: 'metal' };
export const SOLIDS: readonly Solid[] = [
  SCREEN,
  // The rest of it, in steps that stay just under the skin: feet are on `lidAt`.
  { x: MONITOR.x, z: MONITOR.z - 2.4, half: [5.3, 0.8], top: 10.3, footing: 'metal' },
  { x: MONITOR.x, z: MONITOR.z - 4, half: [4.3, 0.8], top: 8.8, footing: 'metal' },
  { x: MONITOR.x, z: MONITOR.z - 6.1, half: [3.5, 1.3], top: 7.9, footing: 'metal' },
  { x: MONITOR.x, z: MONITOR.z - 0.4, radius: 3.5, top: 0.42 },
  { x: MUG.x, z: MUG.z, radius: 0.72 * MUG.scale, top: 1.7 * MUG.scale, footing: 'glass' },
  { x: LAMP.x, z: LAMP.z, radius: 1.12 * LAMP.scale, top: 0.3 * LAMP.scale, footing: 'metal' },
  { x: LAMP.x, z: LAMP.z, radius: 0.5, top: 6 * LAMP.scale, footing: 'metal' },
  { x: NOTES.x, z: NOTES.z, half: [0.68 * NOTES.scale, 0.64 * NOTES.scale], yaw: NOTES.yaw, top: 0.3 * NOTES.scale, footing: 'soft' },
  { x: RUBBER.x, z: RUBBER.z, half: [0.44 * RUBBER.scale, 0.21 * RUBBER.scale], yaw: RUBBER.yaw, top: 0.25 * RUBBER.scale, footing: 'soft' },
];

/** The highest thing under a point, for whoever is put there by the song and not by their own feet. */
export function topAt(x: number, z: number): number {
  let y = Math.max(flatAt(x, z), lidAt(x, z));
  for (const { x: sx, z: sz, half, radius, top } of SOLIDS) if (half ? Math.abs(x - sx) < half[0] && Math.abs(z - sz) < half[1] : Math.hypot(x - sx, z - sz) < radius!) y = Math.max(y, top);
  return y;
}

/** Four places along the two edges that meet at each corner of the desk, clear of whatever stands there. */
const CORNERS = [-1, 1].flatMap((sx) =>
  [-1, 1].map((sz) => {
    const edge = (at: (along: number) => [x: number, z: number]) => {
      const free: THREE.Vector3[] = [];
      for (let along = 4.8; free.length < 2; along += 1.4) {
        const [x, z] = at(along);
        const y = topAt(x, z);
        if (y < 0.8) free.push(new THREE.Vector3(x, y, z));
      }
      return free;
    };
    const [long, short] = [edge((along) => [sx * (DESK.half[0] - along), sz * (DESK.half[1] - 1)]), edge((along) => [sx * (DESK.half[0] - 1), sz * (DESK.half[1] - along)])];
    return { sx, sz, places: [long[0], short[0], long[1], short[1]] };
  }),
);
/** How far somebody has backed into a corner, 0 to 1, and where there is room for whoever came along: behind them there is no desk. */
export function cornered({ x, y, z }: THREE.Vector3): { into: number; places: readonly THREE.Vector3[] } {
  const { places } = CORNERS.find(({ sx, sz }) => sx === (x < 0 ? -1 : 1) && sz === (z < 0 ? -1 : 1))!;
  const out = Math.max(DESK.half[0] - Math.abs(x), DESK.half[1] - Math.abs(z));
  return { into: y > 3 ? 0 : THREE.MathUtils.smoothstep(3.4 - out, 0, 1.2), places };
}
