import type * as THREE from 'three';
import type { Deed } from '../../concert/owner';
import { envelope, ramp } from '../score';
import { mix, seeded } from '../stage/kit';
import { risen } from './balloons';
import { type Anchor, toLocal, toWorld } from './page';
import { W } from './when';

/** Everybody who goes up at dusk, for as long as they are up there, whichever place they are in by then. All of it is measured from the middle of the owner's basket, and ahead is the way they faced when it was folded round them. */

/** The friends, two to a basket, close enough to wave to: metres to the right, up and ahead, how big, and seconds after the owner that they leave the ground. */
export const NEIGHBOURS = [
  { u: -6.3, y: 0.25, v: 9, size: 0.42, late: -0.05 },
  { u: 7.7, y: -0.45, v: 8.8, size: 0.42, late: 0.05 },
] as const;
export const HEADLINER = { u: 1.9, y: 0.7, v: 6.2, size: 0.3, late: 0 } as const;
export const FLEET = (() => {
  const random = seeded(167);
  return Array.from({ length: 28 }, (_, i) => {
    const a = (i / 28) * Math.PI * 2 + random() * 0.5;
    const away = mix(38, 260, (i % 7) / 7 + random() * 0.14);
    return { u: Math.sin(a) * away, v: Math.cos(a) * away, y: mix(-4, 34, random() ** 1.5) * (away / 130), size: mix(0.9, 1.3, random()), late: 1.4 * random() - 0.5, turn: random() * 6 };
  });
})();
/** Stars, let down on threads as it gets dark, clear of whoever goes up beside them. */
export const STARS = (() => {
  const random = seeded(90);
  return Array.from({ length: 44 }, (_, i) => {
    const a = i * 2.39996;
    const away = mix(12, 52, Math.sqrt((i + 0.5) / 44));
    return { u: Math.sin(a) * away, v: Math.cos(a) * away, y: mix(7, 48, random()), size: mix(2.4, 6, random()), late: 0.5 * random(), sway: random() * 6, turn: -a };
  }).filter(({ u, v }) => NEIGHBOURS.every((other) => Math.hypot(u - other.u, v - other.v) > 6));
})();

/** Seconds that a pull on the cord burns for, metres that the first one lifts them, about, and the most that all of them do. */
export const FLAME = 0.9;
const LIFTS = 2.2;
const MOST = 2.6;
type Pulls = readonly Pick<Deed, 'time'>[];

/** How high the floor of the owner's basket is over the ground it was folded on. However often they pull, they stay among the others. */
export function floorAt(time: number, pulls: Pulls) {
  const asked = pulls.reduce((sum, pull) => sum + LIFTS * ramp(time, pull.time, pull.time + 1.3), 0);
  return 0.14 + risen(time - W.work - 0.15) + MOST * (1 - Math.exp(-asked / MOST));
}
/** 0 to 1: how far down the cord is, and how hard the flame burns for it. */
export const pulled = (time: number, pulls: Pulls) => pulls.reduce((most, pull) => Math.max(most, envelope(time, pull.time - 0.01, pull.time + 0.09, pull.time + 0.4, pull.time + FLAME)), 0);
/** The end of the cord that works the burner, from the middle of the basket: right, up and back. It is loose, so it swings along to the right hand of whoever moves about. */
export function cordEnd(anchor: Anchor, owner: THREE.Vector3, pull: number, out: THREE.Vector3) {
  const { u, v } = toLocal(anchor, owner.x, owner.z, { u: 0, v: 0 });
  return out.set(u + 0.5, 1.5 - 0.24 * pull, -v - 0.62);
}
/** The floor of a balloon beside theirs: the neighbours', and then the headliner's. None of them hangs quite still. */
export function berth(i: number, time: number, anchor: Anchor, out: THREE.Vector3) {
  const { u, y, v, late } = i < 2 ? NEIGHBOURS[i] : HEADLINER;
  const loose = 0.5 * ramp(time, W.over, W.end);
  // The sheet shuts right round where they belong, so they come in from outside it as it opens.
  const apart = 1 + 1.3 * (1 - ramp(time, W.over, W.over + 0.5));
  return toWorld(anchor, u * apart + loose * Math.sin(time * 0.8 + i * 2.1), v * apart, out, y + 0.14 + risen(time - W.work - 0.15 - late) + loose * Math.sin(time * 1.3 + i * 1.7));
}
