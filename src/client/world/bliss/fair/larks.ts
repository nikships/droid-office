import * as THREE from 'three';
import type { Spot } from '../../concert/act';
import { footprint, type Owner } from '../../concert/owner';
import { ramp, type Cue } from '../score';
import { overWater } from './pond';
import { land, POND, STAGE, T } from './way';

/** Seconds from one place to the next, through the air. */
const LEAP = 0.75;
/** Metres over the grass from which the friends would rather fly with the owner. */
const LOW = [5, 8] as const;
/** Metres of grass to one radian of somebody rolling over it. */
const GIRTH = 0.5;
const ROLLS = 2.1;
const BOUNCE = 2;
/** Whoever is on one of these has the friends along already. */
const RIDES = ['flume', 'kite-0', 'kite-1', 'kite-2'] as const;

/**
 * The first stomp throws the friends into the best of the meadow, each into something of their own, and never further
 * than the owner can see: one hangs from a kite, one bounces, one rolls down the hill at them, and one lies in the grass
 * they come by. Every stomp after it throws those two on ahead again. They are back on their feet for the planting.
 */
export function buildLarks() {
  const step = footprint();
  const early = footprint();
  const [ahead, aside, from] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const over = (at: THREE.Vector3, high = 0) => at.setY((overWater(at.x, at.z) ? POND.level : land(at.x, at.z)) + high);
  const face = (at: THREE.Vector3) => {
    ahead.subVectors(STAGE, at).setY(0).normalize();
    aside.set(-ahead.z, 0, ahead.x);
  };
  const beside = (out: THREE.Vector3, at: THREE.Vector3, on: number, right: number) => out.copy(at).addScaledVector(ahead, on).addScaledVector(aside, right);
  /** Where the owner will be soon after a stomp, going on as they were. */
  const met = (owner: Owner, stomp: number, out: THREE.Vector3) => {
    const now = owner.trail.seen(stomp, step)!;
    const before = owner.trail.seen(stomp - 0.3, early)!;
    out
      .subVectors(now.at, before.at)
      .multiplyScalar(1 / 0.3)
      .setY(0)
      .clampLength(0, 8);
    return out.multiplyScalar(1.1).add(now.at);
  };

  type Place = { at: THREE.Vector3; yaw: number; tip?: number };
  const napping = (owner: Owner, stomp: number): Place => {
    met(owner, stomp, from);
    face(from);
    return { at: over(beside(new THREE.Vector3(), from, 5.5, -2)), yaw: Math.atan2(-ahead.x, -ahead.z) + 0.9 };
  };
  const rolling = (owner: Owner, stomp: number, time: number): Place => {
    met(owner, stomp, from);
    face(from);
    const k = ramp(time, stomp + 0.5 * LEAP, stomp + 0.5 * LEAP + ROLLS);
    const gone = 15 * k;
    return { at: over(beside(new THREE.Vector3(), from, 11 - gone, 2.3)), yaw: Math.atan2(-aside.x, -aside.z), tip: -gone / GIRTH };
  };
  /** Thrown on from the place of the stomp before to the place of this one. */
  const thrown = (owner: Owner, time: number, place: (owner: Owner, stomp: number, time: number) => Place, out: Spot, high: number) => {
    const n = T.stomps.findLastIndex((stomp) => time >= stomp);
    const now = place(owner, T.stomps[n], time);
    const k = ramp(time, T.stomps[n], T.stomps[n] + LEAP);
    if (n > 0 && k < 1) {
      const was = place(owner, T.stomps[n - 1], time);
      now.at.lerpVectors(was.at, now.at, k).y += 4 * high * k * (1 - k);
      if (now.tip !== undefined) now.tip = was.tip! * (1 - k) + now.tip * k;
    }
    Object.assign(out, { yaw: now.yaw, tip: now.tip }).at.copy(now.at);
  };

  const seats: readonly Spot[] = (['hang', 'fly', 'lie', 'lie'] as const).map((pose) => ({ at: new THREE.Vector3(), yaw: 0, pose, settled: 0 }));
  const spots: (Spot | null)[] = [];
  const starts = T.stomps[0];
  /** How far they are into it, before the owner has gone anywhere. */
  const into = (i: number, time: number) => ramp(time, starts + 0.05 * i, starts + 0.05 * i + LEAP) * (1 - ramp(time, T.down - 0.1 + 0.08 * i, T.down + 0.8 + 0.08 * i));

  const larks = {
    /** Theirs while they are at it, and otherwise whatever they do along with the owner. */
    squad(cue: Cue, owner: Owner, along: readonly (Spot | null)[]): (Spot | null)[] {
      const { time } = cue;
      const { deeds } = owner;
      const got = Math.max(...RIDES.map((kind) => deeds.last(kind)?.time ?? -Infinity));
      spots.length = 0;
      const calm = 1 - ramp(owner.at.y - land(owner.at.x, owner.at.z), ...LOW);
      // On a ride with them since before, or for a moment now, they have better things to do.
      const free = got > starts ? 1 - ramp(time, got, got + 0.3) : got > starts - 6 ? 0 : 1;
      owner.friends.forEach((_, i) => {
        const settled = into(i, time) * calm * free;
        if (settled <= 0) return void spots.push(along[i] ?? null);
        const spot = seats[i];
        face(owner.at);
        if (i === 0) {
          // Far enough out that the headliner's face, when it leans in, is not behind them.
          over(beside(spot.at, owner.at, 6.4, 4.7), 1.7 + 0.35 * Math.sin(time * 2.1));
          spot.yaw = Math.atan2(-ahead.x, -ahead.z) + 0.5 * Math.sin(time * 1.3);
        } else if (i === 1) {
          const p = (((cue.beat / BOUNCE) % 1) + 1) % 1;
          over(beside(spot.at, owner.at, 5, -3.2), 8 * p * (1 - p));
          spot.yaw = Math.PI * 2 * p;
        } else if (i === 2) thrown(owner, time, rolling, spot, 2.4);
        else thrown(owner, time, napping, spot, 2.4);
        spot.at.y += 6 * (1 - settled);
        spot.settled = settled;
        spots.push(spot);
      });
      return spots;
    },
    /** Who hangs from a kite, or null while nobody does. */
    flier: (cue: Cue, owner: Owner): Spot | null => larks.squad(cue, owner, [])[0] ?? null,
  };
  return larks;
}
