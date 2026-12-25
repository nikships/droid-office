import * as THREE from 'three';
import type { Spot } from '../../concert/act';
import type { Gate } from '../../concert/seam';
import { footprint, wrap, type Owner } from '../../concert/owner';
import type { Solid } from '../../concert/venue';
import { clamp01, pop } from '../../whitepill/stage/kit';
import { beatAt, ramp, timeOfBeat, type Cue } from '../score';
import { BLIND, buildOffice, DOOR, EAVES, FLOOR, ROOF, WALLS } from '../toys/office';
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
/** Metres that nothing growing on the hill comes up to. */
const TALLEST = 0.6;
/** Seconds the way through takes to open to its full height. */
const RISES = 0.35;
/** When it stops waiting for them and comes. */
const COMES = OPENS + 0.45;
/** Seconds the friends take to get to its door. */
const HOP = 0.8;
/** Metres in front of them the door is at a moment after that: from right in front of them to right behind. */
const before = (time: number) => {
  const k = clamp01((time - OPENS) / (CLOSES - OPENS));
  return THREE.MathUtils.lerp(7, -1.5, k * k * (3 - 2 * k));
};
/** Where the friends see them in, either side of the door and clear of the window with the jukebox: across from its middle and out from its sill. */
const USHERS = [
  [-3.6, 0.9],
  [1.75, 1.2],
  [-4.4, 2],
  [2.9, 2.1],
] as const;
/** As their body crosses into the next place. */
const STEP = before(T.end);

/** A small office on the hill, its door open and a light on. It waits, and then it goes to them. */
export function buildHome(ground: (x: number, z: number) => number) {
  const office = buildOffice();
  const { group } = office;
  // The hill behind the open door is never seen, as the next place is in it. This stops it from being painted there, a little behind the frame.
  const stop = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ colorWrite: false }));
  stop.renderOrder = -2;
  const outside = new THREE.Group().add(group, stop);
  // It is near and hides a lot, so it goes first.
  group.traverse((node) => {
    if (node instanceof THREE.Mesh && !(node.material as THREE.Material).transparent) node.renderOrder = -1;
  });
  const [eye, corner] = [new THREE.Vector3(), new THREE.Vector3()];
  const inside = new THREE.Matrix4();
  let open = false;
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
    const sill = ground(door.x, door.z) + SILL;
    door.y = THREE.MathUtils.lerp(sill, feet, comes);
    // Uphill of them it stays on top of the grass until the last step, or the hill would fill the doorway.
    door.y += Math.max(0, sill - door.y) * (1 - ramp(cue.time, T.end - 0.45, T.end));
    middle.set(-DOOR.x, 0, -DOOR.z).multiplyScalar(SCALE).applyAxisAngle(UP, yaw).add(door);
  };
  const block = ([x, z]: readonly number[]): Solid => ({ x: 0, z: 0, top: 0, half: [x * SCALE, z * SCALE], footing: 'floor' });
  const [floor, walls, roof] = [block(FLOOR), WALLS.map(({ half }) => block(half)), ROOF.map(({ half }) => block(half))];
  const solids = [...walls, floor, ...roof];
  const ushers: readonly Spot[] = USHERS.map(() => ({ at: new THREE.Vector3(), yaw: 0, pose: 'stand', settled: 0 }));
  return {
    group: outside,
    /** Nothing but its front and what is in the doorway is in the picture: every corner of the view ends on it, over the top of the grass. */
    fills(camera: THREE.Camera) {
      if (!open) return false;
      inside.copy(group.matrixWorld).invert();
      eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inside);
      const off = eye.z - DOOR.z;
      return (
        off > 0 &&
        CORNERS.every(([x, y]) => {
          corner.set(x, y, 0.5).unproject(camera).applyMatrix4(inside).sub(eye);
          if (corner.z >= 0) return false;
          corner.multiplyScalar(off / -corner.z).add(eye);
          if (corner.x < BLIND.x[0] || corner.x > BLIND.x[1] || corner.y < BLIND.y[0] || corner.y > BLIND.y[1]) return false;
          corner.applyMatrix4(group.matrixWorld);
          return corner.y > ground(corner.x, corner.z) + TALLEST;
        })
      );
    },
    /** Out of its way before it sets off, as it would go right through them, and each to one side of its door. */
    squad(cue: Cue, owner: Owner, along: (Spot | null)[]): (Spot | null)[] {
      if (cue.time < COMES - HOP - 0.3) return along;
      place(cue, owner);
      return along.map((other, i) => {
        const spot = ushers[i];
        const settled = ramp(cue.time, COMES - HOP - 0.1 * i, COMES - 0.1 * i);
        if (settled <= 0) return other;
        const [x, z] = USHERS[i];
        spot.at.set(x, 0, z).multiplyScalar(SCALE).applyAxisAngle(UP, yaw).add(door);
        spot.at.y = Math.max(ground(spot.at.x, spot.at.z), door.y - SILL) + 3.2 * settled * (1 - settled);
        spot.yaw = Math.atan2(spot.at.x - owner.at.x, spot.at.z - owner.at.z);
        spot.settled = settled;
        return spot;
      });
    },
    /** Its walls, and a roof for whoever is thrown on to it, while it stands still. */
    walls(cue: Cue, owner: Owner): readonly Solid[] {
      if (cue.time < T.bliss + 0.6 || cue.time > COMES) return NONE;
      place(cue, owner);
      WALLS.forEach(({ x, z }, i) => {
        spot.set(x, 0, z).multiplyScalar(SCALE).applyAxisAngle(UP, yaw).add(middle);
        Object.assign(walls[i], { x: spot.x, z: spot.z, yaw, top: middle.y + EAVES * SCALE });
      });
      ROOF.forEach(({ y, z }, i) => {
        spot.set(0, y, z).multiplyScalar(SCALE).applyAxisAngle(UP, yaw).add(middle);
        Object.assign(roof[i], { x: spot.x, z: spot.z, yaw, top: spot.y + 0.05, bottom: spot.y - 0.05 });
      });
      Object.assign(floor, { x: middle.x, z: middle.z, yaw, top: middle.y + 0.05 });
      return solids;
    },
    gate(cue: Cue, owner: Owner, gate: Gate) {
      place(cue, owner);
      gate.normal.set(Math.sin(yaw), 0, Math.cos(yaw));
      gate.half.set((DOOR.wide / 2) * SCALE, (DOOR.high / 2) * SCALE * ramp(cue.time, OPENS, OPENS + RISES));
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
      outside.visible = up > 0;
      if (!outside.visible) return;
      place(cue, owner);
      const through = ramp(time, OPENS, OPENS + RISES);
      open = through === 1 && time < CLOSES;
      stop.visible = through > 0 && time < CLOSES;
      stop.rotation.y = yaw;
      stop.scale.set((DOOR.wide / 2) * SCALE - 0.03, Math.max(0.001, (DOOR.high / 2) * SCALE * through - 0.03), 1);
      stop.position.set(door.x - Math.sin(yaw) * 0.04, door.y + (DOOR.high / 2) * SCALE * through, door.z - Math.cos(yaw) * 0.04);
      group.position.copy(middle);
      group.rotation.y = yaw;
      group.scale.set(SCALE * Math.min(1, 0.4 + pop(up)), SCALE * pop(up), SCALE * Math.min(1, 0.4 + pop(up)));
      office.update({ door: pop(clamp01((time - T.place + 0.1) / 0.5)), lamp: 1, since: time - T.bliss - 0.7, kick: cue.kick, beat: cue.beat });
    },
    dispose() {
      office.dispose();
      stop.geometry.dispose();
      stop.material.dispose();
    },
  };
}
const UP = new THREE.Vector3(0, 1, 0);
const CORNERS = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
] as const;
const NONE: readonly Solid[] = [];
