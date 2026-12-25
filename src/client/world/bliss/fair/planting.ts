import * as THREE from 'three';
import type { Host } from '../../concert/act';
import { footprint, type Owner } from '../../concert/owner';
import { clamp01 } from '../../whitepill/stage/kit';
import type { Ex } from '../ex';
import type { Mound } from '../hill/shape';
import type { Performer, Touch } from '../performer';
import { ramp, timeOfBar, type Cue } from '../score';
import { buildSeedling } from '../toys/seedling';
import { land, on, STAGE, START, T } from './way';

/** Times its own size, the headliner is a hundred metres tall. */
export const GIANT = 56;
/** How far it leans over on its knees, and where that has the middle of its globe from its feet, in its own sizes. */
const BOW = 0.45;
const REACH = new THREE.Vector3(0.06, 0.24, 0.97);
/** Metres from the owner to the middle of the globe, over the grass and along it. */
const NEAR = 41;
const OVER = 16;
/** Metres ahead of them at which the little hill is set down, and at which the big one has its middle. */
const SET = 21;
const MIDDLE = 5;
/** How wide the new hill is, and how high over the sea its top. */
const WIDE = 56;
const TOP = 25;
/** The little hill as it leaves the globe and as it touches the grass, times its own size. */
const [CARRIED, SMALL] = [0.46, 0.3];
/** Seconds the ground takes to come up. Any faster and it throws whoever is on it. */
const GROWS = 3.1;
/** When it straightens up again, and how long that takes. */
const UP = T.plant + 0.25;
const RISES = 1.9;
const BAR = timeOfBar(2) - timeOfBar(1);
/** How fast each of its stomps throws whoever stands on the meadow: up to their chest, over their head, and higher than a house. */
const THROWN = [6.8, 9, 12] as const;
/** Beside the giant, over the hill. */
const EX = on(48, -84, GIANT * 1.42);

/** The headliner behind the hill, and what it comes down to do. */
export function buildPlanting(scene: THREE.Scene, performer: Performer, ex: Ex) {
  const seedling = buildSeedling();
  const group = new THREE.Group();
  group.add(seedling.hill, seedling.glass, seedling.clouds);
  // Every place shares the one headliner, so its globe is only gone while this one draws.
  const globe = performer.group.getObjectByName('globe');
  let hollow = false;
  scene.onBeforeRender = () => {
    if (globe && hollow) globe.visible = false;
  };
  scene.onAfterRender = () => {
    if (globe) globe.visible = true;
  };

  const seen = footprint();
  const where = (owner: Owner | undefined, time: number, out: THREE.Vector3) => out.copy(owner?.trail.seen(time, seen)?.at ?? START);
  const [knelt, toward, held, spot, hand, gaze, bowed] = Array.from({ length: 7 }, () => new THREE.Vector3());
  /** Level, from somebody to where the headliner stands. */
  const facing = (from: THREE.Vector3, out: THREE.Vector3) => out.copy(STAGE).sub(from).setY(0).normalize();
  const set = new THREE.Vector3();
  const palms: Touch[] = (['left', 'right'] as const).map((hand) => ({ hand, at: new THREE.Vector3(), amount: 0, grip: 0.35 }));
  /** Where the little hill touches the grass. */
  const landing = (owner: Owner) => {
    where(owner, T.touch2, set).addScaledVector(facing(set, toward), SET);
    return set.setY(land(set.x, set.z));
  };
  const mound: Mound = { at: { x: 0, z: 0 }, radius: WIDE, high: 0 };

  return {
    group,
    landing,
    /** The hill that comes up under the owner, or undefined before it does. Without an owner, under somebody who has only just come. */
    mound(cue: Cue, owner?: Owner): Mound | undefined {
      if (cue.time <= T.plant) return undefined;
      where(owner, T.plant, spot).addScaledVector(facing(spot, toward), MIDDLE);
      mound.at.x = spot.x;
      mound.at.z = spot.z;
      mound.high = Math.max(13, TOP - land(spot.x, spot.z)) * ramp(cue.time, T.plant, T.plant + GROWS);
      return mound;
    },
    play(cue: Cue, owner: Owner, host: Host) {
      for (const [kind, time, strong] of [['knees', T.kneel - 0.2, 0.35], ['planted', T.plant, 0.8], ...T.stomps.map((time, i) => [`stomp-${i}`, time, 0.35 + 0.15 * i] as const)] as const) {
        if (cue.time < time || cue.time > time + 0.3 || owner.deeds.last(kind)) continue;
        owner.deeds.note(kind, cue.time, landing(owner));
        owner.body.shake(strong);
        const stomps = kind.startsWith('stomp');
        host.sound(stomps ? 'stomp' : 'planted', stomps ? 1 : 0.4 + 0.75 * strong);
        // Only off the grass: nobody is shaken off a stair, a cloud or a net.
        const { x, y, z } = owner.at;
        if (!stomps || !owner.grounded || owner.body.riding || y > land(x, z) + 0.8) continue;
        owner.body.launch(owner.velocity.x, THROWN[Number(kind.slice(6))], owner.velocity.z);
      }
    },
    update(cue: Cue, owner: Owner) {
      const { time } = cue;
      const down = ramp(time, T.down, T.kneel - 0.1) * (1 - ramp(time, UP, UP + RISES));
      where(owner, T.down, knelt);
      facing(knelt, toward);
      const yaw = Math.atan2(-toward.x, -toward.z);
      const { group: body } = performer;
      body.scale.setScalar(GIANT);
      body.rotation.set(BOW * down, yaw * down, 0, 'YXZ');
      // Its globe comes down in front of them, wherever that puts its feet.
      bowed
        .copy(knelt)
        .addScaledVector(toward, NEAR)
        .setY(land(knelt.x, knelt.z) + OVER);
      spot.copy(REACH).multiplyScalar(-GIANT).applyAxisAngle(Y, yaw).add(bowed);
      body.position.lerpVectors(STAGE, spot, down);

      const carried = ramp(time, T.touch2, T.plant);
      const taken = ramp(time, T.plant + 0.05, T.plant + 1.5);
      landing(owner);
      gaze.copy(owner.eye).lerp(set, down * ramp(time, T.kneel, T.touch2 + 0.3));
      const open = ramp(time, T.kneel, T.touch2 + 0.25) * (1 - ramp(time, UP + 0.4, UP + 1.4));
      const reach = ramp(time, T.kneel - 0.5, T.touch2) * (1 - ramp(time, UP, UP + 0.6));
      // The hand has it by the side that is nearer the headliner.
      hand.lerpVectors(bowed, set, carried).y += 7 * Math.sin(carried * Math.PI);
      // One hand on either side of it, under its edge.
      const wide = GIANT * (THREE.MathUtils.lerp(CARRIED, SMALL, carried) * 0.5 + 0.015);
      for (const [i, side] of [-1, 1].entries()) palms[i].at.set(hand.x + toward.z * side * wide, hand.y - 0.02 * GIANT * (1 - carried) + 0.03 * GIANT * carried, hand.z - toward.x * side * wide);
      for (const palm of palms) palm.amount = reach;
      const stomps = ramp(time, T.dance - BAR, T.dance - 0.6 * BAR);
      performer.update(cue, down > 0 ? { move: 'kneel', was: 'stomp', blend: down, energy: 1 - 0.8 * down, sun: 1, gaze, touch: palms } : { move: 'stomp', was: 'groove', blend: stomps, energy: 1, sun: 1, gaze, touch: palms });

      hollow = open > 0.001;
      const round = performer.globe.radius * GIANT;
      seedling.glass.visible = hollow;
      seedling.glass.position.copy(performer.globe.center);
      seedling.glass.quaternion.copy(body.quaternion);
      seedling.glass.scale.setScalar(round);
      seedling.open(open);
      seedling.clouds.position.copy(performer.globe.center);
      seedling.clouds.scale.setScalar(round * 0.8);
      seedling.free(time - T.kneel - 0.12);
      held.lerpVectors(performer.globe.center, set, carried);
      const size = GIANT * THREE.MathUtils.lerp(CARRIED, SMALL, carried);
      const spread = size * (1 + 1.1 * taken);
      seedling.hill.visible = hollow && taken < 1;
      seedling.hill.position.copy(held);
      seedling.hill.position.y += 7 * Math.sin(carried * Math.PI) - 0.42 * round * (1 - carried) - 0.34 * size * taken;
      seedling.hill.scale.set(spread, size * (1 - 0.35 * taken + 0.3 * Math.sin(clamp01((time - T.plant) / 0.4) * Math.PI)), spread);
      seedling.hill.rotation.y = (time - T.kneel) * 0.5;

      ex.group.scale.setScalar(GIANT * 1.15);
      ex.group.position.copy(EX);
      ex.group.rotation.set(0, -0.35, 0);
      ex.update(cue, { mood: 'swoon', was: 'dance', blend: down, energy: 1 });
    },
    dispose() {
      if (globe) globe.visible = true;
      performer.group.rotation.order = 'XYZ';
      seedling.dispose();
    },
  };
}
const Y = new THREE.Vector3(0, 1, 0);
