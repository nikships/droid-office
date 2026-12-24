import * as THREE from 'three';
import { FLOOR, JUKEBOX, LOFT } from '../../../../shared/layout';
import { borrowSet, type Lamp, type Spot } from '../../concert/office/set';
import { Shift } from '../../concert/office/shift';
import type { Venue } from '../../concert/venue';
import { look, type MakeAct, release } from '../act';
import { buildSpray } from '../colony/spray';
import { aboard, ADRIFT, daylight, LAKE, ploughed, ROAD, sailed, skims, STOPPED } from '../colony/voyage';
import { borrowCargo } from '../office/cargo';
import { walls } from '../office/shell';
import { ramp, timeOfBar } from '../score';
import { mix } from '../stage/kit';

const BAR = { sets: timeOfBar(9), clear: timeOfBar(11), dive: timeOfBar(12), skims: timeOfBar(14), quiet: timeOfBar(15), ploughs: timeOfBar(15.75) } as const;

/** How long the wind takes to put somebody back who went over the side. */
const CAUGHT = 1.5;
/** Metres outside the edge of the deck, negative on it. */
const over = ({ x, z }: THREE.Vector3) => Math.max(FLOOR.minX - x, x - FLOOR.maxX, FLOOR.minZ - z, z - FLOOR.maxZ);

export const unfold: MakeAct = async (kit) => {
  const { soft, host, colony } = kit;
  const set = await borrowSet(kit);
  const { scene } = set;
  const gone = walls(set);
  const { cargo, back } = await borrowCargo(kit, set);
  const shift = new Shift(set, undefined, host.workers);
  const guests = new THREE.Group();
  const spray = buildSpray(colony.noise);
  guests.add(shift.droids.group, spray.group);
  // The office has its own lights, and a different number of them would mean compiling every one of its materials again.
  const lamps: THREE.Object3D[] = [];
  colony.group.traverse((node) => {
    if (node instanceof THREE.Light) lamps.push(node);
  });

  const ship = new THREE.Matrix4();
  const afloat = new THREE.Matrix4();
  const light = new THREE.Color();
  const to = new THREE.Vector3();
  const eyes = new THREE.Color(1, 1.12, 1.2);
  const glow: Lamp[] = Array.from({ length: 4 }, (_, i) => ({ at: new THREE.Vector3(-16.5, 2.6, [-9, -3, 3, 9][i]), reach: 34, color: new THREE.Color(1, 0.5, 0.2), power: 1 }));
  const spots: Spot[] = Array.from({ length: 16 }, () => ({ at: new THREE.Vector3(), toward: new THREE.Vector3(), reach: 4, color: new THREE.Color(), power: 0 }));
  const settled = new THREE.Color(1, 0.94, 0.86);
  const plain = new THREE.Color(1, 1, 1);
  const grade = look({ film: 0, bloom: 0.42, grain: 0.02, vignette: 0.25 });

  const solids = (set.venue.solids ?? []).filter((solid) => solid.top < 2.9 && Math.abs(solid.x) < FLOOR.maxX && Math.abs(solid.z) < FLOOR.maxZ && !(solid.x > LOFT.minX - 6 && solid.z > LOFT.minZ));
  const onDeck = (beside: number) => (x: number, z: number) => (x > FLOOR.minX && x < FLOOR.maxX && z > FLOOR.minZ && z < FLOOR.maxZ ? 0 : beside);
  const deck = onDeck(-Infinity);
  const landed = onDeck(ROAD);
  const raft: Venue = { ...set.venue, ground: deck, solids, near: 0.06, far: 3600 };
  const weight = (time: number) => mix(ADRIFT, 1, ramp(time, BAR.ploughs, STOPPED)) * mix(1, 0.45, ramp(time, BAR.dive, BAR.dive + 0.8) * (1 - ramp(time, BAR.skims - 0.5, BAR.skims)));

  return {
    id: 'unfold',
    scene,
    look: grade,
    spawn: () => ({ at: new THREE.Vector3(JUKEBOX.x - 2.35, 0, JUKEBOX.z + 0.47), yaw: Math.PI / 2 }),
    arrive: (_cue, owner) => ({ at: owner.at.clone(), yaw: owner.yaw, from: { at: owner.at.clone(), yaw: owner.yaw } }),
    focus: (_cue, out) => out.set(-40, 6, 0),
    venue: ({ time }) => ({ ...raft, solids: [...solids, ...cargo.solids(time)], ground: time < STOPPED ? deck : landed, gravity: weight(time) }),
    play({ time }, { at, body, deeds }) {
      const caught = deeds.last('overboard');
      if (caught) {
        const k = (time - caught.time) / caught.strength;
        if (k < 1) return body.hold(to.lerpVectors(caught.at, caught.toward, k * k * (3 - 2 * k)).setY(mix(caught.at.y, caught.toward.y, k) + 8 * k * (1 - k)));
      }
      // Close to the end nobody may be below the road when it arrives.
      if (time > STOPPED || over(at) < 0 || (at.y > (time < BAR.ploughs ? -1 : ROAD) && over(at) < 7)) return;
      to.set(THREE.MathUtils.clamp(at.x, FLOOR.minX + 2, FLOOR.maxX - 2), 1.7, THREE.MathUtils.clamp(at.z, FLOOR.minZ + 2, FLOOR.maxZ - 2));
      deeds.note('overboard', time, at, to, THREE.MathUtils.clamp(STOPPED + 0.3 - time, 0.6, CAUGHT));
      host.sound('whoosh', 0.9);
    },
    update(cue, owner) {
      const { time } = cue;
      const clear = ramp(time, BAR.sets, timeOfBar(11));
      grade.tint.lerpColors(settled, plain, clear);
      grade.hands.setRGB(1, 0.86, 0.72).lerp(plain, clear * 0.6);
      set.begin();
      set.guard(() => {
        const { lease } = set;
        lease.add(scene, guests, cargo.group, colony.group);
        cargo.sail(time, owner.at);
        for (const node of gone) if (node.visible) lease.hide(node);
        for (const lamp of lamps) lease.hide(lamp);
        if (scene.background) lease.set(scene, 'background', null);
        colony.update(cue, { ...daylight(time), path: 2.2, clear: [], lake: LAKE, furrow: ploughed(time), afloat: afloat.copy(aboard(time, soft, ship)).invert() });
        set.mood({ overhead: 0.77, rows: 0, air: light.setRGB(0.42, 0.33, 0.22), bulbs: 0.8, glow: 1, unlit: 1, daylight: 0 });
        set.light(cargo.glows(spots), glow);
        const wave = skims(time);
        spray.group.visible = wave > 0.01;
        spray.uniforms.time.value = time;
        spray.uniforms.speed.value = sailed(time).speed;
        spray.uniforms.power.value = wave * (soft ? 0.5 : 0.82 + 0.24 * cue.kick);
        spray.uniforms.water.value = -ship.elements[13];
        shift.show(eyes, () => ({ gaze: { yaw: 0, pitch: 0 }, lid: 1 }));
      });
    },
    drawn: () => set.end(),
    dispose() {
      set.dispose();
      colony.group.removeFromParent();
      release(guests, new Set([colony.noise]));
      back();
    },
  };
};
