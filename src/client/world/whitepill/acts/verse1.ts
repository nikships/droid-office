import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import type { Solid, Venue } from '../../concert/venue';
import { look, release, type MakeAct } from '../act';
import { AT } from '../clockout/times';
import { MAX_CLEARINGS } from '../colony/air';
import { heaveAt } from '../colony/heave';
import { deliver } from '../monuments/assets';
import { ease } from '../monuments/motion';
import type { Cue } from '../score';
import { mix } from '../stage/kit';
import { buildCup } from '../street/cup';
import { buildDigit } from '../street/digit';
import { buildParadise } from '../street/paradise';
import { clearings, FENCE, goalFor, Rubble, STOPS, survey, world, type Frame } from '../street/plan';
import { BALL, boot, flight, goalFolds, lift, nearest, read, ride, rubble, touch, wave, type Street } from '../street/shape';
import { buildStart } from '../street/race';
import { buildStair } from '../street/stair';
import { buildTallies } from '../street/tallies';
import { ON } from '../street/times';

const BLOCKS = 260;
/** Still plain blocks. */
const PLAIN = new Set(['clock']);

export const verse1: MakeAct = async (kit) => {
  const scene = new THREE.Scene();
  scene.fog = kit.colony.fog;
  kit.colony.useShadows(kit.host.renderer);
  const grade = look({ exposure: 0.88 });
  const heap = new Rubble();
  const assets = await deliver(kit.host.renderer, ['race', 'zero', 'years', 'paradise', 'conjecture']);
  const [start, digit, stair, tallies] = [buildStart(assets), buildDigit(assets), buildStair(assets), buildTallies(assets)];
  const [paradise, cup] = [buildParadise(assets), buildCup(assets)];
  scene.add(start.group, digit.group, stair.group, tallies.group, paradise.group, cup.near, cup.far, cup.loose, cup.flags);
  const TALL = { race: 18, years: 11, dominoes: 8, paradise: 13, cup: 15 };
  /** Puts a monument on its site, sunk as far as it has folded, and says whether it is there at all. */
  const seat = (name: keyof typeof TALL, group: THREE.Object3D, street: Street, time: number, folds = street.find(name)?.folds ?? Infinity, at?: (site: Frame) => Frame) => {
    const site = street.find(name);
    const down = time > folds ? ease(time, folds, 0.5) : 0;
    group.visible = Boolean(site) && down < 1;
    if (!site || !group.visible) return false;
    const { x, z, yaw } = at ? at(site) : site;
    group.position.set(x, -TALL[name] * down, z);
    group.rotation.y = yaw;
    return true;
  };

  const paint = new THREE.MeshStandardMaterial({ color: '#d9c6a6', roughness: 0.8 });
  const boxes = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 1, 2).translate(0, 0.5, 0), paint, BLOCKS);
  const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 24).translate(0, 0.5, 0), paint, BLOCKS);
  for (const mesh of [boxes, posts]) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
  }
  const place = new THREE.Matrix4();
  const spin = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const pose = (mesh: THREE.InstancedMesh, solids: readonly Solid[]) => {
    mesh.count = solids.length;
    for (const [i, s] of solids.entries()) {
      const [x, z] = s.half ?? [s.radius!, s.radius!];
      mesh.setMatrixAt(i, place.compose(new THREE.Vector3(s.x, 0, s.z), spin.setFromAxisAngle(up, s.yaw ?? 0), new THREE.Vector3(x, s.top, z)));
    }
    mesh.instanceMatrix.needsUpdate = true;
  };

  const stage = { ground: null as null | ((x: number, z: number) => number) };
  const venue: Venue = {
    ground: (x, z) => stage.ground!(x, z),
    solids: heap.solids,
    keep(at) {
      at.x = THREE.MathUtils.clamp(at.x, -FENCE.x, FENCE.x);
      at.z = Math.min(at.z, FENCE.back);
    },
  };
  const shape = (cue: Cue, owner: Owner) => {
    const street = read(owner, cue.time);
    const clock = street.find('clock');
    return { street, heave: clock ? wave(clock, cue.time) : null };
  };

  return {
    id: 'verse1',
    scene,
    look: grade,
    spawn(cue) {
      const stop = STOPS.findLast((s) => cue.time >= s.word - 1) ?? STOPS[0];
      const at = world(stop.usual, new THREE.Vector3(0, 0, stop.from));
      if (cue.time > AT.tonight) at.y = ride(cue.time).up;
      return { at, yaw: stop.usual.yaw };
    },
    venue(cue, owner) {
      const { street, heave } = shape(cue, owner);
      rubble(street, cue.time, heap);
      stage.ground = (x, z) => kit.colony.height(x, z) + (heave ? heaveAt(heave, x, z) : 0);
      return venue;
    },
    focus(cue, out, owner) {
      const { time } = cue;
      const street = read(owner, time);
      if (street.cup && street.kick && time > street.kick.time && time < ON.eighty - 0.8) return flight(street.cup, street.kick, time, out);
      const stop = street.all.at(-1) ?? { ...STOPS[0].usual, name: STOPS[0].name };
      const height = { race: 5, zero: 7, years: 4, paradise: 4, cup: 5, dominoes: 3, clock: 14 }[stop.name];
      if (time > AT.tonight) return out.set(stop.x, 8, stop.z - 110);
      return world(stop, out.set(0, height, stop.name === 'clock' ? -26 : stop.name === 'dominoes' ? -40 : 0));
    },
    play(cue, owner, dt) {
      const { time } = cue;
      survey(owner, time);
      const { street } = shape(cue, owner);
      touch(owner, street, time, kit.host.sound);
      lift(owner, street, time, dt);
    },
    press(cue, owner) {
      const { time } = cue;
      const { street } = shape(cue, owner);
      const { deeds, at } = owner;
      if (street.string && !street.dropped && time > AT.end - 1) {
        deeds.note('let go', time, at, owner.ahead);
        return true;
      }
      if (street.cup && time > ON.world && time < ON.math && !deeds.last('kick') && Math.hypot(street.cup.x - at.x, street.cup.z - at.z) < BALL.reach + 3) {
        boot(owner, street, time, kit.host.sound);
        return true;
      }
      const i = time > ON.years && time < ON.last && !deeds.last('topple') ? nearest(street, at, 1.8) : -1;
      if (i < 0) return false;
      deeds.note('topple', time, at, owner.ahead, 1, String(i));
      kit.host.sound('click', 1);
      return true;
    },
    grip: (cue, owner) => (cue.time > AT.tonight && !owner.deeds.last('let go') ? 'hang' : 'free'),
    update(cue, owner) {
      scene.add(kit.colony.group);
      const { time } = cue;
      const { street, heave } = shape(cue, owner);
      const doom = ease(time, AT.world - 0.3, 0.5) * (1 - ease(time, AT.absolutely, 0.4));
      const night = ease(time, AT.tonight, 3.5);
      // Dread for each headline, sun for its punchline.
      const dread = Math.max(1 - ease(time, ON.race - 0.1, 0.5), ease(time, ON.kill - 0.4, 0.5) * (1 - ease(time, ON.week, 0.6)));
      kit.colony.update(cue, {
        day: mix(mix(0.88 - 0.34 * dread, 0.24, doom), 0.18, night),
        gold: 0.75,
        wind: 0.5 * (1 - doom),
        heave: heave ?? undefined,
        clear: clearings(street.all, time, MAX_CLEARINGS),
        shadow: { x: owner.at.x, z: owner.at.z - 14, reach: 44 },
      });
      if (seat('race', start.group, street, time)) start.show(cue, owner, street);
      digit.show(cue, street);
      if (seat('years', stair.group, street, time)) stair.show(cue, owner, street);
      if (seat('dominoes', tallies.group, street, time)) tallies.show(cue, street);
      if (seat('paradise', paradise.group, street, time)) {
        const site = street.find('paradise')!;
        paradise.show(cue, owner, site, site.since);
      }
      seat('cup', cup.near, street, time);
      const goal = street.cup && goalFolds(street.cup);
      cup.loose.visible = seat('cup', cup.far, street, time, goal, goalFor);
      cup.loose.position.y = cup.far.position.y;
      cup.flags.visible = false;
      if (street.cup && time < ON.last + 1.6) cup.show(cue, owner, street);
      const { solids } = rubble({ ...street, all: street.all.filter((s) => PLAIN.has(s.name)), zero: null }, time, new Rubble());
      pose(
        boxes,
        solids.filter((s) => s.half),
      );
      pose(
        posts,
        solids.filter((s) => s.radius !== undefined),
      );
    },
    dispose() {
      scene.remove(kit.colony.group);
      start.dispose();
      paradise.dispose();
      cup.dispose();
      release(scene);
      assets.dispose();
    },
  };
};
