import * as THREE from 'three';
import { footprint, type Owner } from '../../concert/owner';
import { cellOf, DESK_LAMP, GRID } from '../office/nightfloor';
import { ramp, sung, timeOfBar } from '../score';
import { hemOf } from './blanket';

const BUILT = 'Somebody built a Macrohard';
const SHIFT = "I'll take the night shift";
const DANCE = 'When two of us get talking';
const PLACE = "That's my happy place";
export const T = {
  in: timeOfBar(41),
  macrohard: sung(BUILT, 'Macrohard'),
  sleeps: sung(BUILT, 'sleeps'),
  floor: sung(BUILT, 'floor'),
  lift: timeOfBar(43),
  shift: sung(SHIFT, 'shift'),
  you: sung(SHIFT, 'You'),
  anymore: sung(SHIFT, 'anymore'),
  mirror: timeOfBar(45),
  talking: sung(DANCE, 'talking'),
  dance: sung(DANCE, 'dance'),
  until: sung(DANCE, 'until'),
  glow: sung(DANCE, 'glow'),
  mine: sung(PLACE, "That's"),
  yours: sung(PLACE, 'Yours'),
  out: sung(PLACE, 'out'),
  go: sung(PLACE, 'Go'),
  end: timeOfBar(49),
} as const;
const { clamp, lerp } = THREE.MathUtils;

/** Where the warm air off the machine sets the owner down, out of the pinball's drain. */
export const SET_DOWN = new THREE.Vector3(0, 0, 10.5);
/** They come in this fast, both forwards and down, and the air takes this long to take most of it off them. */
const FALLING = 52;
const SOFTENS = 0.25;
export const CAUGHT = 0.95;
export function caught(time: number, out: THREE.Vector3): THREE.Vector3 {
  const left = FALLING * SOFTENS * Math.exp(-Math.max(0, time - T.in) / SOFTENS);
  return out.copy(SET_DOWN).add({ x: 0, y: left, z: left });
}

/** The low concrete step the bed is on, and half its width and depth. It leaves the way into the office clear. */
export const BED = new THREE.Vector3(-1.9, 0.3, 2.7);
export const SLAB = [1.55, 0.85] as const;
/** The headliner, across the bed from the owner. */
export const KEEPER = new THREE.Vector3(BED.x + 0.28, BED.y, BED.z - 0.66);

/** Cables thick enough to climb, half sunk in the floor. The mesh and the ground are both made from this. */
export const ROOTS: readonly { thick: number; along: readonly (readonly [x: number, z: number])[] }[] = [
  {
    thick: 0.24,
    along: [
      [-5.6, 5.2],
      [-3, 7],
      [-0.6, 7.7],
      [2, 7.3],
      [4.4, 8.6],
      [7.4, 8.2],
    ],
  },
  {
    thick: 0.55,
    along: [
      [-3.4, 0.2],
      [-4.4, 1.6],
      [-4.8, 4.2],
      [-6.6, 6.8],
      [-9.4, 7.8],
    ],
  },
  {
    thick: 0.5,
    along: [
      [3.2, 0.2],
      [3.5, 2.6],
      [5, 4.4],
      [5.6, 6.6],
      [8.8, 9.4],
    ],
  },
  {
    thick: 0.34,
    along: [
      [2.3, 0.2],
      [2.8, 2.8],
      [2.6, 5],
      [3.6, 9.8],
      [2.4, 13],
    ],
  },
  {
    thick: 0.36,
    along: [
      [-3.8, 0.2],
      [-4.2, 3.2],
      [-2.8, 5.6],
      [-4, 9.4],
      [-3, 13],
    ],
  },
];
/** Share of a root's thickness that its middle lies above the floor. */
export const PROUD = 0.35;
export function rootsAt(x: number, z: number): number {
  let high = 0;
  for (const { thick, along } of ROOTS)
    for (let i = 1; i < along.length; i++) {
      const [ax, az] = along[i - 1];
      const [bx, bz] = along[i];
      const [dx, dz] = [bx - ax, bz - az];
      const k = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
      const off = Math.hypot(x - ax - dx * k, z - az - dz * k);
      if (off < thick) high = Math.max(high, PROUD * thick + Math.sqrt(thick * thick - off * off));
    }
  return high;
}

/** How far the machine has lifted off the floor. */
export const lifted = (time: number, soft = false) => (soft ? 9 : 14) * Math.max(0, time - T.lift) ** 1.8;

/** Seconds the blanket takes from the knees to the chin, and how long the owner's hands stay on it. */
export const PULL = 0.95;
export const LETS_GO = 0.68;
/** Nobody can take the blanket before the headliner has looked round, and nobody sleeps cold if they never do. */
const OFFERED = T.macrohard + 0.3;
const ALONE = T.floor - 0.08;
const BESIDE = 1.9;
const CALLED = 3.4;
/** Whether the owner takes the other end of the blanket right now. */
export function takes(time: number, owner: Owner, clicked = false): boolean {
  if (time < OFFERED || time > ALONE || owner.deeds.last('hem')) return false;
  return Math.hypot(owner.at.x - BED.x, owner.at.z - BED.z) < (clicked ? CALLED : BESIDE);
}
/** When the blanket started up, and how much of the way it has gone. */
export function blanket(time: number, owner: Owner) {
  const deed = owner.deeds.last('hem');
  const from = deed?.time ?? ALONE;
  return { from, shared: !!deed, k: clamp((time - from) / PULL, 0, 1) };
}

/** The middle of the blanket's hem, in the place's own metres. */
export function hemAt(k: number, out: THREE.Vector3): THREE.Vector3 {
  const { x, y } = hemOf(k);
  return out.set(BED.x + x, BED.y + y, BED.z);
}
/** Where the owner stands to pull it: beside the hem, with the bed between them and the headliner. */
export const beside = (k: number, out: THREE.Vector3) =>
  hemAt(k, out)
    .setY(BED.y)
    .setZ(BED.z + 0.78);

/** Two files of desks either side of the aisle, ahead of the owner and behind them. */
export const OFFICE = { ...GRID, files: [-GRID.files[1], -GRID.files[0], ...GRID.files], glass: 7.9, far: -41, back: 31 } as const;
const ROWS = Array.from({ length: GRID.rows * 2 + 1 }, (_, i) => (i <= GRID.rows ? i : GRID.rows - i)).filter((row) => row >= 0 || row <= GRID.behind);
export const DESKS: readonly { at: THREE.Vector3; row: number; lamp: THREE.Vector3; cell: number }[] = ROWS.flatMap((row) =>
  OFFICE.files.map((x, file) => {
    const at = new THREE.Vector3(x, 0, GRID.near - row * GRID.pitch);
    return { at, row, lamp: at.clone().add(DESK_LAMP), cell: cellOf(row, file) };
  }),
);
/** How many rows from the middle of the room, where the owner comes from. */
const deep = (row: number) => (row >= 0 ? row : GRID.behind - row);
/** The light goes away from the owner down the room, and comes back out of it to them. */
export const comesOn = (row: number) => T.lift + 0.25 + deep(row) * 0.08;
const goesOut = (row: number) => lerp(T.anymore, T.mirror - 0.3, 1 - deep(row) / GRID.rows);
const PASSED = 2.5;
const AIMED = Math.cos(0.3);
const FAR = 16;

/** When each lamp goes out: as the owner passes it, or with the rest of its row. */
export function darkness(owner: Owner): number[] {
  const out = DESKS.map(({ row }) => goesOut(row));
  for (const { kind, what, time } of owner.deeds.log) if (kind === 'lamp') out[Number(what)] = Math.min(out[Number(what)], time);
  return out;
}
/** The lamps the owner switches off right now: whatever they are beside, or the one they look at when they click. */
export function switches(time: number, owner: Owner, clicked = false): number[] {
  const dark = darkness(owner);
  const lit = DESKS.map((_, i) => i).filter((i) => time > comesOn(DESKS[i].row) + 0.3 && time < dark[i]);
  if (!clicked) return lit.filter((i) => Math.hypot(DESKS[i].lamp.x - owner.at.x, DESKS[i].lamp.z - owner.at.z) < PASSED);
  const way = new THREE.Vector3();
  let best = AIMED;
  let found: number[] = [];
  for (const i of lit) {
    const off = way.subVectors(DESKS[i].lamp, owner.eye).length();
    const straight = way.dot(owner.ahead) / off;
    if (off > FAR || straight < best) continue;
    best = straight;
    found = [i];
  }
  return found;
}

/** Seconds in which the two of them change sides. */
const SWAPS = 1.05;
/**
 * One of the two who come to dance with the owner. They keep to where the owner is looking, `facing`, and weave across
 * it past each other, so what they draw is a braid.
 */
export function dancer(time: number, side: 1 | -1, centre: THREE.Vector3, facing: number, out: THREE.Vector3): number {
  const { talking, dance, until, mirror } = T;
  const turn = (Math.PI * Math.max(0, time - dance)) / SWAPS;
  const angle = facing + side * 0.52 * Math.cos(turn);
  const away = lerp(11, 3.2, ramp(time, mirror - 0.35, talking)) + side * 0.65 * Math.sin(turn);
  out.set(centre.x - Math.sin(angle) * away, 0, centre.z - Math.cos(angle) * away);
  return angle + side * Math.PI * 2 * ramp(time, dance - 0.1, until + 0.45);
}

/** The door stands wherever the owner looked on "Yours", so that nobody has to go and find it. */
export const DOOR = { away: 26, wide: 5, high: 9 } as const;
const print = footprint();
export function door(owner: Owner, time: number, out: THREE.Vector3): number {
  const seen = owner.trail.seen(Math.min(time, T.yours), print);
  const yaw = seen?.yaw ?? owner.yaw;
  out.copy(seen?.at ?? owner.at).setY(0);
  out.x -= Math.sin(yaw) * DOOR.away;
  out.z -= Math.cos(yaw) * DOOR.away;
  return yaw;
}

/** "Go." takes the owner this far, off their feet and faster and faster, and the door comes the rest of the way. */
const SWEPT = 7;
const RAISED = 1.1;
export function swept(time: number, owner: Owner, out: THREE.Vector3): THREE.Vector3 {
  const from = owner.trail.seen(Math.min(time, T.go), print);
  out.copy(from?.at ?? owner.at);
  const k = clamp((time - T.go) / (T.end - T.go), 0, 1.6);
  if (k <= 0) return out;
  const { x, y, z } = out;
  door(owner, time, out);
  const way = Math.atan2(x - out.x, z - out.z);
  return out.set(x - Math.sin(way) * SWEPT * k * k, y + RAISED * ramp(k, 0, 1), z - Math.cos(way) * SWEPT * k * k);
}
/** Half the width and height of the open door, from "Go." at 0 to the bar at 1. */
export const opened = (k: number, out: THREE.Vector2) => out.set((DOOR.wide / 2) * ramp(k, -0.02, 0.2) + 5 * k * k, DOOR.high / 2 + 2 * k * k);
/** Where the door is by now. It stands still until "Go.", is all round the owner on the bar, and then behind them. */
export function approach(owner: Owner, time: number, out: THREE.Vector3): number {
  const yaw = door(owner, time, out);
  if (time <= T.go) return yaw;
  const k = (time - T.go) / (T.end - T.go);
  const { at } = owner;
  const away = k < 1 ? lerp(Math.hypot(out.x - at.x, out.z - at.z), 0.5, k * k) : 0.5 - 9 * (k - 1);
  out.set(at.x - Math.sin(yaw) * away, 0, at.z - Math.cos(yaw) * away);
  return yaw;
}
