import * as THREE from 'three';
import type { Gate } from '../../concert/seam';
import { footprint, wrap, type Owner } from '../../concert/owner';
import type { Solid } from '../../concert/venue';
import { clamp01, pop } from '../../whitepill/stage/kit';
import { beatAt, ramp, timeOfBeat, type Cue } from '../score';
import { buildOffice, DOOR, EAVES, FLOOR, WALLS } from '../toys/office';
import { T } from './way';

const SCALE = 1.15;
/** Metres from them at which its door comes up, and how far to the left of where they look, so that it hides nobody. */
const AWAY = 11;
const ASIDE = 0.4;
/** Its floor is this far over the grass at the door: one step up. */
const SILL = 0.17;
/** Beats before and after the bar line in which the way through is open. */
export const LEAD = 4;
export const TAIL = 2;
const OPENS = timeOfBeat(beatAt(T.end) - LEAD);
const CLOSES = timeOfBeat(beatAt(T.end) + TAIL);
/** When it stops waiting for them and comes. */
const COMES = OPENS + 0.45;
/** Metres in front of them the door is at a moment after that: from right in front of them to right behind. */
const before = (time: number) => {
  const k = clamp01((time - OPENS) / (CLOSES - OPENS));
  return THREE.MathUtils.lerp(7, -1.5, k * k * (3 - 2 * k));
};
/** As their body crosses into the next place. */
const STEP = before(T.end);

/** A small office on the hill, its door open and a light on. It waits, and then it goes to them. */
export function buildHome(ground: (x: number, z: number) => number) {
  const office = buildOffice();
  const { group } = office;
  const seen = footprint();
  const door = new THREE.Vector3();
  const middle = new THREE.Vector3();
  const spot = new THREE.Vector3();
  const step = { at: new THREE.Vector3(), yaw: 0 };
  let yaw = 0;
  const ahead = (from: THREE.Vector3, turn: number, away: number, out: THREE.Vector3) => out.set(from.x - Math.sin(turn) * away, 0, from.z - Math.cos(turn) * away);
  /** Puts `door` on the sill of it, `middle` under its roof, and `yaw` the way somebody faces who walks in. */
  const place = (cue: Cue, owner: Owner) => {
    const first = owner.trail.seen(T.bliss, seen) ?? { at: owner.at, yaw: owner.yaw };
    yaw = first.yaw + ASIDE;
    ahead(first.at, yaw, AWAY, door);
    const comes = ramp(cue.time, COMES, T.end);
    if (comes > 0) {
      const then = owner.trail.seen(OPENS, seen) ?? { yaw: owner.yaw };
      door.lerp(ahead(owner.at, then.yaw, before(cue.time), spot), comes);
      yaw += wrap(then.yaw - yaw) * comes;
    }
    // Whoever is up in the air has it come up to them, and nobody comes in through the floor or the roof.
    const feet = cue.time < T.end ? owner.at.y : (owner.trail.seen(T.end, seen)?.at.y ?? owner.at.y);
    door.y = THREE.MathUtils.lerp(ground(door.x, door.z) + SILL, feet, comes);
    middle.set(-DOOR.x, 0, -DOOR.z).multiplyScalar(SCALE).applyAxisAngle(UP, yaw).add(door);
  };
  const floor: Solid = { x: 0, z: 0, top: 0, half: FLOOR.map((v) => v * SCALE) as [number, number], footing: 'floor' };
  const solids = [...WALLS.map(({ half }): Solid => ({ x: 0, z: 0, top: 0, half: [half[0] * SCALE, half[1] * SCALE], footing: 'floor' })), floor];
  return {
    group,
    /** Its walls, while it stands still. */
    walls(cue: Cue, owner: Owner): readonly Solid[] {
      if (cue.time < T.bliss + 0.6 || cue.time > COMES) return NONE;
      place(cue, owner);
      WALLS.forEach(({ x, z }, i) => {
        spot.set(x, 0, z).multiplyScalar(SCALE).applyAxisAngle(UP, yaw).add(middle);
        Object.assign(solids[i], { x: spot.x, z: spot.z, yaw, top: middle.y + EAVES * SCALE });
      });
      Object.assign(floor, { x: middle.x, z: middle.z, yaw, top: middle.y + 0.05 });
      return solids;
    },
    gate(cue: Cue, owner: Owner, gate: Gate) {
      place(cue, owner);
      gate.normal.set(Math.sin(yaw), 0, Math.cos(yaw));
      gate.half.set((DOOR.wide / 2) * SCALE, (DOOR.high / 2) * SCALE * ramp(cue.time, OPENS, OPENS + 0.35));
      gate.at.copy(door).y += gate.half.y;
      gate.glow.set('#ffcf8a').multiplyScalar(1.1);
      gate.width = 0.05;
    },
    /** The spot in front of its door that the owner is on as they cross, wherever that is. */
    step(cue: Cue, owner: Owner) {
      place(cue, owner);
      ahead(door, yaw, -STEP, step.at).setY(door.y);
      step.yaw = yaw;
      return step;
    },
    /** The ground it stands on, where no grass comes up through the boards. */
    plot(cue: Cue, owner: Owner) {
      if (cue.time < T.bliss) return undefined;
      place(cue, owner);
      return { at: middle, radius: 3.1 * SCALE };
    },
    /** Where it is, to look at. */
    door(cue: Cue, owner: Owner, out: THREE.Vector3) {
      place(cue, owner);
      return out.copy(door).setY(door.y + 1.3);
    },
    update(cue: Cue, owner: Owner) {
      const { time } = cue;
      const up = clamp01((time - T.bliss) / 0.75);
      group.visible = up > 0;
      if (!group.visible) return;
      place(cue, owner);
      group.position.copy(middle);
      group.rotation.y = yaw;
      group.scale.set(SCALE * Math.min(1, 0.4 + pop(up)), SCALE * pop(up), SCALE * Math.min(1, 0.4 + pop(up)));
      office.update({ door: pop(clamp01((time - T.place + 0.1) / 0.5)), lamp: 1 });
    },
    dispose: () => office.dispose(),
  };
}
const UP = new THREE.Vector3(0, 1, 0);
const NONE: readonly Solid[] = [];
