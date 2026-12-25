import * as THREE from 'three';
import type { Deed, Owner } from '../../concert/owner';
import { STARS } from '../paper/aloft';
import { ramp } from '../score';
import { clamp01, mix, seeded } from '../stage/kit';
import type { Globe } from './globes';
import { BASE, START } from './ride';
import { B } from './when';
import { WORLDS } from './worlds';

/** Where the tree of all the endings has its root, far down in the water, and as how many times its size. Its lowest limbs reach out over the way down to the ship. */
export const TREE = { x: -9, y: -48, z: -43, size: 0.58 } as const;
export const inTree = ({ x, y, z }: THREE.Vector3) => new THREE.Vector3(TREE.x + x * TREE.size, TREE.y + y * TREE.size, TREE.z + z * TREE.size);
/** The one the headliner hands them, from the middle of the basket: right, up and ahead. */
const GIVEN = { x: 0.3, y: 1.46, v: 2.1, radius: 0.36, kind: 9 } as const;
/** Seconds that one takes to come when they reach for it, and that it stays. */
const COMES = 0.42;
const STAYS = 2;
/** Seconds that a shaken one spins for, and that it takes to settle. */
const SPINS = 0.9;
const SETTLES = 1.9;
/** Metres a second that the light runs out from the ship when all of them come back. */
export const AGAIN = 270;

type Hung = {
  /** From the middle of the basket: right, up and ahead. */
  u: number;
  y: number;
  v: number;
  radius: number;
  kind: number;
  /** Seconds after the word that it opens. */
  late: number;
  /** 0 to 1, when it goes out among the others. */
  fate: number;
};

/** Near ones as big as a head, and then further out and bigger. None is in the way of the balloons beside them. */
const HUNG: readonly Hung[] = (() => {
  const random = seeded(605);
  const taken = [
    [-6.3, 9, 3.4],
    [7.7, 8.8, 3.4],
    [1.9, 6.2, 2.6],
  ] as const;
  const out: Hung[] = [];
  for (let i = 0; out.length < 62; i++) {
    const share = out.length / 62;
    const near = share < 0.26;
    const away = near ? mix(2.9, 6.4, share / 0.26) : mix(8, 46, ((share - 0.26) / 0.74) ** 1.5);
    const a = i * 2.39996 + 0.5 * random();
    const [u, v] = [Math.sin(a) * away, Math.cos(a) * away];
    // Over the rim and under the mouth of the envelope when it is near, and anywhere at all further off.
    const y = near ? mix(0.7, 3, random()) : mix(-0.32, 0.36, random()) * away + 1.5;
    const radius = near ? mix(0.42, 0.72, random()) : mix(0.085, 0.13, random()) * away;
    if (taken.some(([x, z, room]) => Math.hypot(u - x, v - z) < room + radius)) continue;
    if (out.some((one) => Math.hypot(one.u - u, one.y - y, one.v - v) < (one.radius + radius) * 1.5)) continue;
    // Whichever world has its like furthest away.
    const alone = (kind: number) => out.reduce((least, one) => (one.kind === kind ? Math.min(least, Math.hypot(one.u - u, one.y - y, one.v - v) / (one.radius + radius)) : least), 40 + ((kind * 7 + out.length) % WORLDS.length));
    const kind = WORLDS.map((_, k) => k).reduce((best, k) => (alone(k) > alone(best) ? k : best));
    out.push({ u, y, v, radius, kind, late: near ? 0.055 * out.length : 0.75 + 1.3 * ((share - 0.26) / 0.74) + 0.2 * random(), fate: random() });
  }
  return out;
})();
const COUNT = HUNG.length + 1;

export type Hanging = ReturnType<typeof hangEndings>;
/** Every ending that is near enough to look into: where it is, whether it is open, and which of them the owner has reached for. */
export function hangEndings(perches: readonly THREE.Vector3[]) {
  const globes: Globe[] = Array.from({ length: COUNT }, () => ({ at: new THREE.Vector3(), radius: 1, yaw: 0, open: 0, lit: 0, kind: 0 }));
  const homes = Array.from({ length: COUNT }, (_, i) => inTree(perches[(i * 5 + 2) % perches.length]));
  const from = new THREE.Vector3();
  const near = new THREE.Vector3();

  /** Where one of them hangs when nobody has reached for it. */
  function hangs(i: number, time: number, basket: THREE.Vector3, hand: THREE.Vector3, out: THREE.Vector3) {
    if (i === HUNG.length) {
      out.set(basket.x + GIVEN.x, basket.y + GIVEN.y + 0.03 * Math.sin(time * 2.1), basket.z - GIVEN.v);
      const k = ramp(time, B.given - 0.1, B.given + 0.75);
      if (k < 1) out.lerp(hand, 1 - k).setY(out.y + 0.5 * Math.sin(k * Math.PI));
    } else {
      const { u, y, v, late } = HUNG[i];
      const a = 0.06 * (time - B.saw);
      const [c, s] = [Math.cos(a), Math.sin(a)];
      out.set(basket.x + u * c + v * s, basket.y + y + 0.12 * Math.sin(time * 1.3 + i * 1.9), basket.z + u * s - v * c);
      const star = STARS[i];
      // The paper stars were let down on threads. They come loose, and are these.
      const k = ramp(time, B.start - 0.2, B.saw + late);
      if (k < 1 && star) out.lerp(from.set(START.x + star.u, BASE + star.y, START.z - star.v), 1 - k);
      else if (k < 1) out.y += 24 * (1 - k);
    }
    const goes = B.gather + 0.05 + 0.5 * (i % 7) * 0.12;
    const k = ramp(time, goes, goes + 2.1);
    if (k <= 0) return out;
    // Round the trunk that is not there yet, and up to a twig of it.
    const home = homes[i];
    const [r0, a0] = [Math.hypot(out.x - TREE.x, out.z - TREE.z), Math.atan2(out.x - TREE.x, out.z - TREE.z)];
    const [r1, a1] = [Math.hypot(home.x - TREE.x, home.z - TREE.z), Math.atan2(home.x - TREE.x, home.z - TREE.z)];
    let turn = a1 - a0;
    while (turn < 0.6) turn += Math.PI * 2;
    const [r, angle] = [mix(r0, r1, k) + 16 * Math.sin(k * Math.PI), a0 + turn * k];
    return out.set(TREE.x + Math.sin(angle) * r, mix(out.y, home.y, k) + 7 * Math.sin(k * Math.PI), TREE.z + Math.cos(angle) * r);
  }

  /** When they reached for one, and when it lets go of them again: after a while, or when they reach for the next. */
  function held(i: number, reaches: readonly Deed[], shakes: readonly Deed[]) {
    const n = reaches.findLastIndex(({ what }) => what === String(i));
    if (n < 0) return null;
    const own = shakes.filter(({ what, time }) => what === String(i) && time > reaches[n].time);
    return { deed: reaches[n], shakes: own, until: Math.min(Math.max(reaches[n].time + COMES, own.at(-1)?.time ?? 0) + STAYS, reaches[n + 1]?.time ?? Infinity) };
  }

  return {
    globes,
    /** `hand` is where the headliner holds the one that it gives them. */
    pose(time: number, owner: Owner, basket: THREE.Vector3, hand: THREE.Vector3) {
      const reaches = owner.deeds.all('reach');
      const shaken = owner.deeds.all('shake');
      for (const [i, one] of globes.entries()) {
        one.stir = 0;
        const given = i === HUNG.length;
        const { radius, kind, late, fate } = given ? { ...GIVEN, late: B.given - B.saw + 0.3, fate: 0.4 } : HUNG[i];
        hangs(i, time, basket, hand, one.at);
        // It makes way for the first one they pick themselves.
        const picked = given ? reaches.find(({ what }) => what !== String(i)) : undefined;
        if (picked) {
          const k = ramp(time, picked.time, picked.time + 0.5) * (1 - ramp(time, B.gather, B.gather + 0.5));
          one.at.x += 1.15 * k;
          one.at.y += 0.35 * k;
        }
        const shuts = B.gather - 0.12 + 0.25 * fate;
        one.kind = kind;
        one.radius = radius;
        one.open = clamp01((time - B.saw - late) / 0.42) * (1 - ramp(time, shuts, shuts + 0.22));
        const goes = mix(B.out, B.dark - 0.25, fate);
        const home = homes[i];
        const back = B.hatch + (Math.hypot(home.x, home.z) + home.y * 0.5) / AGAIN;
        const flicker = time > goes - 0.35 && time < goes ? 0.7 + 0.8 * Math.max(0, Math.sin(time * 70 + i)) : 1;
        one.lit = ramp(time, given ? B.given - 0.55 : B.start - 1.6, given ? B.given - 0.2 : B.start) * flicker * (1 - ramp(time, goes, goes + 0.09) * (1 - ramp(time, back, back + 0.2)));
        one.yaw = Math.atan2(basket.x - one.at.x, basket.z - one.at.z);
        const reached = held(i, reaches, shaken);
        if (!reached) continue;
        const { deed, until, shakes } = reached;
        const comes = ramp(time, deed.time, deed.time + COMES);
        const leaves = ramp(time, until, until + 0.5);
        near.copy(owner.eye).addScaledVector(deed.toward, 0.92);
        near.y += -0.05 + 0.012 * Math.sin(time * 2.6) + 0.9 * leaves * leaves;
        one.at.lerp(near, comes).y += 0.35 * Math.sin(comes * Math.PI) * Math.min(1, one.at.distanceTo(near));
        one.radius = mix(radius, 0.23, comes);
        // It opens in front of them, has its moment, and lets itself go out.
        one.open = Math.max(one.open * (1 - comes), clamp01((time - deed.time - COMES * 0.55) / 0.45) * (1 - ramp(time, until, until + 0.3)));
        one.lit = Math.max(one.lit, comes) * (1 - ramp(time, until + 0.2, until + 0.5) * (1 - ramp(time, back, back + 0.2)));
        one.yaw = Math.atan2(owner.eye.x - one.at.x, owner.eye.z - one.at.z);
        for (const { time: when } of shakes) {
          const since = time - when;
          const jolt = Math.exp(-since * 6) * Math.min(1, since * 20);
          one.at.y += 0.07 * jolt * Math.sin(since * 34);
          one.at.x += 0.05 * jolt * Math.sin(since * 27);
          one.yaw += Math.PI * 2 * (1 - (1 - clamp01(since / SPINS)) ** 3);
          one.stir = Math.max(one.stir, ramp(since, 0, 0.09) * (1 - ramp(since, 0.5, SETTLES)));
        }
      }
    },
    /** The one they have in front of them and are looking at, or -1. */
    inHand(time: number, owner: Owner): number {
      const last = owner.deeds.last('reach');
      if (!last) return -1;
      const i = Number(last.what);
      const one = held(i, owner.deeds.all('reach'), owner.deeds.all('shake'));
      if (!one || time < last.time + COMES * 0.7 || time > one.until) return -1;
      return last.toward.angleTo(owner.ahead) < 0.42 ? i : -1;
    },
    /** The one that somebody means who looks that way, or -1. Needs `pose` to have run. */
    aimed(owner: Owner): number {
      const reaches = owner.deeds.all('reach');
      let [best, least] = [-1, 0.42];
      for (const [i, { at, lit, radius }] of globes.entries()) {
        if (lit < 0.3 || reaches.some(({ what }) => what === String(i))) continue;
        near.subVectors(at, owner.eye);
        const away = near.length();
        const off = near.angleTo(owner.ahead) - Math.atan(radius / Math.max(away, 0.3)) + away * 0.0015;
        if (off < least) [best, least] = [i, off];
      }
      return best;
    },
  };
}
