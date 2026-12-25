import * as THREE from 'three';
import type { Host, Spot } from '../../concert/act';
import { since, type Owner } from '../../concert/owner';
import { aboard, Line } from '../../concert/rides';
import type { Solid } from '../../concert/venue';
import { PALETTE } from '../act';
import { ramp, type Cue } from '../score';
import { buildSlide } from '../toys/slide';
import type { Rise } from './rise';
import { land, PERCH } from './way';

const RADIUS = 1.2;
/** Metres a second they push off with, gain in a second, and never go beyond. */
const PUSH = 5;
const GAIN = 5.5;
const FASTEST = 18;
/** How far under the pipe's middle somebody sits, and their feet under that. */
const SEAT = RADIUS * 0.95;
const SOLES = 0.42;
/** And their feet this far ahead of them, on the glass. */
const AHEAD = 0.5;
const UP = new THREE.Vector3(0, 1, 0);

/** The pipes, sawn open: from the top of the cards down the face of the hill, twice across it, and off a lip over the pond. */
export function buildFlume(rise: Rise) {
  const line = new Line(
    (
      [
        [PERCH.x + 1.2, PERCH.y + 0.75, PERCH.z + 0.8],
        [-13.5, 15.2, 7],
        [-6, 13.2, 10.5],
        [1.5, 11.2, 14.5],
        [3.5, 9.6, 20],
        [-2, 8.1, 24.5],
        [-9.5, 6.6, 28],
        [-12, 5.2, 34],
        // High enough to walk under: this is the way up from the grass.
        [-7, 4.6, 39],
        [0, 4.1, 41],
        [6, 3.2, 42.4],
        [10.5, 3.3, 43.6],
      ] as const
    ).map((at) => new THREE.Vector3(...at)),
  );
  const slide = buildSlide(line, land, RADIUS);
  const perch = new THREE.Group();
  const deck = new THREE.Mesh(new THREE.CylinderGeometry(PERCH.radius, PERCH.radius, 0.22, 48), new THREE.MeshPhysicalMaterial({ color: PALETTE.luna, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1 }));
  deck.position.set(PERCH.x, PERCH.y - 0.11, PERCH.z);
  const steel = new THREE.MeshStandardMaterial({ color: PALETTE.cloud, roughness: 0.3, metalness: 0.1 });
  perch.add(deck);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    const [x, z] = [PERCH.x + Math.cos(a) * 1.3, PERCH.z + Math.sin(a) * 1.3];
    const tall = PERCH.y - land(x, z) + 0.2;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, tall, 16), steel);
    leg.position.set(x, PERCH.y - 0.2 - tall / 2 + 0.2, z);
    perch.add(leg);
  }
  for (const node of perch.children) node.castShadow = node.receiveShadow = true;
  slide.group.add(perch);
  const floor: Solid = { x: PERCH.x, z: PERCH.z, radius: PERCH.radius, top: PERCH.y, bottom: PERCH.y - 0.22, footing: 'metal' };

  const [ahead, behind, side, over, spot] = Array.from({ length: 5 }, () => new THREE.Vector3());
  /** How hard it turns there, to the right, as one over the radius. */
  const bend = (along: number) => {
    line
      .way(along - 2.5, behind)
      .setY(0)
      .normalize();
    line
      .way(along + 2.5, ahead)
      .setY(0)
      .normalize();
    return (behind.x * ahead.z - behind.z * ahead.x) / 5;
  };
  const gone = (age: number, from: number, push: number) => {
    const until = (FASTEST - push) / GAIN;
    const t = Math.min(age, until);
    return from + push * t + 0.5 * GAIN * t * t + FASTEST * Math.max(0, age - until);
  };
  const speed = (age: number, push: number) => Math.min(FASTEST, push + GAIN * Math.max(0, age));
  /** The soles of somebody sitting in it so far along at some speed: thrown up the wall in every bend. */
  const sits = (along: number, fast: number, out: THREE.Vector3) => {
    const lean = Math.atan((fast * fast * bend(along)) / 26);
    line.at(along, out);
    line.way(along, ahead);
    side.crossVectors(ahead, UP).normalize();
    over.crossVectors(side, ahead);
    // A bend to the right throws them left.
    out.addScaledVector(side, -Math.sin(lean) * SEAT).addScaledVector(over, -Math.cos(lean) * SEAT);
    out.y += rise.at(out.x, out.z) - SOLES;
    return out;
  };
  /** Somebody's place as it was before the ground came up, which is what the deed keeps: the hill can rise while they ride. */
  const meadow = (at: THREE.Vector3) => spot.copy(at).setY(at.y - rise.at(at.x, at.z));
  const riding = (owner: Owner, time: number) => {
    const deed = aboard(owner, 'flume', time);
    if (!deed) return null;
    const age = time - deed.time;
    return { deed, age, along: gone(age, line.nearest(deed.at), deed.strength), fast: speed(age, deed.strength) };
  };
  const friends: (Spot | null)[] = [];

  return {
    group: slide.group,
    /** The landing at the top, at the height the ground has it. */
    floor(time: number): readonly Solid[] {
      floor.top = PERCH.y + rise.at(PERCH.x, PERCH.z);
      floor.bottom = floor.top - 0.22;
      return rise.up(PERCH.x, PERCH.z, time) > 0.9 ? [floor] : [];
    },
    line,
    riding,
    /** Where their legs lie, for `self`. */
    seat(cue: Cue, owner: Owner, out: THREE.Vector3): THREE.Vector3 {
      const { along, fast } = riding(owner, cue.time)!;
      const { y } = sits(Math.min(along + AHEAD, line.length), fast, out);
      return out.copy(owner.at).setY(y + SOLES);
    },
    /** Nobody has to look at the headliner through sweets. */
    clear: slide.clear,
    /** Call every frame from `play`. */
    play(cue: Cue, owner: Owner, host: Host): boolean {
      const { body, deeds, at, size } = owner;
      let now = riding(owner, cue.time);
      if (!now) {
        if (body.riding || rise.up(PERCH.x, PERCH.z, cue.time) < 0.9 || since(deeds.last('flume-off'), cue) < 0.8) return false;
        const along = line.nearest(meadow(at));
        line.at(along, side);
        const near = spot
          .copy(at)
          .setY(at.y + 0.5 * size - rise.at(at.x, at.z))
          .distanceTo(side);
        const walkedIn = owner.grounded && along < 2.2 && Math.abs(at.y - rise.at(at.x, at.z) - PERCH.y) < 0.8;
        if (near > RADIUS * 1.15 || (owner.grounded && !walkedIn) || along > line.length - 4) return false;
        const along0 = Math.max(PUSH, owner.velocity.dot(line.way(along, ahead)));
        deeds.note('flume', cue.time, meadow(at), owner.ahead, Math.min(FASTEST, along0));
        host.sound('whoosh', 0.8);
        now = riding(owner, cue.time)!;
      }
      const over_ = now.along >= line.length;
      if (over_ || body.wish.hop) {
        deeds.note('flume-off', cue.time, at);
        line.way(Math.min(now.along, line.length), ahead).multiplyScalar(now.fast);
        body.launch(ahead.x, over_ ? 7.5 : Math.max(0, ahead.y) + 6, ahead.z);
        host.sound('launch', 1);
        return false;
      }
      body.hold(sits(now.along, now.fast, spot));
      return true;
    },
    /** Friends come down after them, one behind the other. */
    squad(cue: Cue, owner: Owner): (Spot | null)[] {
      friends.length = 0;
      const deed = owner.deeds.last('flume');
      for (let i = 0; i < owner.friends.length; i++) {
        const age = since(deed, cue) - 0.3 * (i + 1);
        const along = deed ? gone(Math.max(0, age), line.nearest(deed.at), PUSH) : Infinity;
        if (!deed || along >= line.length) {
          friends.push(null);
          continue;
        }
        const at = sits(along, speed(age, PUSH), new THREE.Vector3());
        line.way(along, ahead);
        friends.push({ at: at.setY(at.y + SOLES), yaw: Math.atan2(-ahead.x, -ahead.z), pose: 'sit', settled: ramp(age, -0.3, 0.2) * (1 - ramp(along, line.length - 3, line.length)) });
      }
      return friends;
    },
    dispose() {
      slide.dispose();
      for (const node of perch.children) (node as THREE.Mesh).geometry.dispose();
      steel.dispose();
      deck.material.dispose();
    },
  };
}
export type Flume = ReturnType<typeof buildFlume>;
