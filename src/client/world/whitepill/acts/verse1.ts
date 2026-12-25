import * as THREE from 'three';
import type { Handle, Spot } from '../../concert/act';
import type { Owner } from '../../concert/owner';
import type { Venue } from '../../concert/venue';
import { look, PALETTE, release, type MakeAct } from '../act';
import { AT } from '../clockout/times';
import { MAX_CLEARINGS } from '../colony/air';
import { heaveAt } from '../colony/heave';
import { LAKE, landfall, ploughed, skidOf, STOPPED, STRAIGHT } from '../colony/voyage';
import { deliver } from '../monuments/assets';
import { ease } from '../monuments/motion';
import type { Cue } from '../score';
import { mix } from '../stage/kit';
import { buildCup } from '../street/cup';
import { buildDigit } from '../street/digit';
import { buildDressing } from '../street/dressing';
import { buildFolk } from '../street/folk';
import { lightAt } from '../street/light';
import { buildParadise } from '../street/paradise';
import { clearings, FENCE, FINAL_WHISTLE, goalFor, LEVEL, local, paved, ROAD, road, Rubble, stop as stopFor, STOPS, survey, turned, world, type Frame } from '../street/plan';
import { COMES, LAST, STRUCK } from '../street/row';
import { BALL, boot, CLOCK_Z, DIGIT, flight, KEEP, LANDINGS, lift, nearest, read, ride, rubble, sideline, STAIR, touch, treads, waits, wave, type Street } from '../street/shape';
import { buildStart } from '../street/race';
import { buildStair } from '../street/stair';
import { buildTallies } from '../street/tallies';
import { barAt, BERTHS, buildTurn } from '../street/turn';
import { ON } from '../street/times';
import { breathe } from '../../concert/turns';

/** Metres from which a hand still sets the first domino off. */
const ASKS = 4.5;
/** Where friends stand while the last domino comes down, from the middle of its foot. */
const ASIDE = [
  [LAST.width / 2 + 1.5, 6.6],
  [-LAST.width / 2 - 1.3, 6],
  [LAST.width / 2 + 2.6, 9.4],
  [-LAST.width / 2 - 2.4, 8.4],
] as const;

export const verse1: MakeAct = async (kit) => {
  const scene = new THREE.Scene();
  scene.fog = kit.colony.fog;
  kit.colony.useShadows(kit.host.renderer);
  const grade = look({ exposure: 0.88 });
  const heap = new Rubble();
  const assets = await deliver(kit.host.renderer, ['race', 'zero', 'years', 'paradise', 'conjecture', 'clock', 'bubble', 'office']);
  const start = buildStart(assets);
  await breathe();
  const digit = buildDigit(assets);
  await breathe();
  const [stair, tallies] = [buildStair(assets), buildTallies(assets)];
  await breathe();
  const folk = buildFolk(assets.quarry, [...kit.host.workers.map((w) => w.color), PALETTE.poppy, PALETTE.sky, PALETTE.wheat, PALETTE.mint, PALETTE.orange, PALETTE.gold]);
  await breathe();
  const paradise = await buildParadise(assets);
  await breathe();
  const cup = buildCup(assets, folk.audience);
  scene.add(start.group, digit.group, stair.group, tallies.group, paradise.group, cup.near, cup.far, cup.loose, cup.flags);
  await breathe();
  const turn = await buildTurn(assets, kit.host.workers.length ? kit.host.workers.map((w) => w.color) : [PALETTE.poppy, PALETTE.sky, PALETTE.wheat, PALETTE.mint]);
  await breathe();
  const dressing = buildDressing(assets.quarry);
  scene.add(folk.group, turn.group, dressing.group);
  const TALL = { race: 18, years: 11, dominoes: 8, paradise: 13, cup: 15 };
  /** Puts a monument on its site, sunk as far as it has folded, and says whether it is there at all. */
  const seat = (name: keyof typeof TALL, group: THREE.Object3D, street: Street, { eye, ahead }: Owner, time: number, folds = street.find(name)?.folds ?? Infinity, at?: (site: Frame) => Frame) => {
    const site = street.find(name);
    const down = time > folds ? ease(time, folds, 0.5) : name === 'race' && site ? 1 - ease(time, site.since, 0.7) : 0;
    group.visible = Boolean(site) && down < 1;
    if (!site || !group.visible) return false;
    const { x, z, yaw } = at ? at(site) : site;
    // Far behind their back nobody sees it, and none of them culls itself.
    group.visible = (x - eye.x) * ahead.x + (z - eye.z) * ahead.z > -32;
    if (!group.visible) return false;
    group.position.set(x, -TALL[name] * down, z);
    group.rotation.y = yaw;
    return true;
  };

  // Their reflections are painted for daylight, so they have to be dimmed with it.
  const shiny = new Set<THREE.MeshStandardMaterial>();
  scene.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    for (const material of [node.material].flat()) if (material instanceof THREE.MeshStandardMaterial && material.envMap) shiny.add(material);
  });
  const days = new Map([...shiny].map((material) => [material, material.envMapIntensity]));
  const sickly = new THREE.Color(0.55, 0.96, 0.52);
  const plain = new THREE.Color(1, 1, 1);
  const middle = new THREE.Vector3();
  const spot = new THREE.Vector3();

  const land = { ground: null as null | ((x: number, z: number) => number), clock: null as Frame | null, side: FENCE.x };
  const crush = new THREE.Vector3();
  const bar: Handle = { grip: 'hang', at: new THREE.Vector3(), yaw: 0, apart: 0.58 };
  const spots: Spot[] = LANDINGS.map(() => ({ at: new THREE.Vector3(), yaw: 0 }));
  /** The wheat off the office floor. */
  const floorOf = ({ office }: Street, time: number) =>
    office && time > AT.absolutely
      ? [-25, -9, 9, 25].map((x) => {
          const { x: cx, z: cz } = world(office, spot.set(x, 0, 0));
          return { x: cx, z: cz, radius: 13 * ease(time, AT.absolutely, 0.6) * (1 - ease(time, AT.tonight + 0.6, 1.5)) };
        })
      : [];
  /** And off whatever the last domino comes down on. */
  const wallOf = (street: Street, time: number) => {
    const years = street.find('dominoes');
    if (!years || time < COMES - 0.3 || time > years.folds + 0.5) return [];
    const { last } = street.dominoes()!;
    const { x, z } = world(years, world(last, spot.set(0, 0, LAST.height / 2)));
    return [{ x, z, radius: 7.6 * ease(time, COMES - 0.3, 0.6) }];
  };
  const venue: Venue = {
    ground: (x, z) => land.ground!(x, z),
    solids: heap.solids,
    keep(at) {
      at.x = THREE.MathUtils.clamp(at.x, -land.side, land.side);
      at.z = Math.min(at.z, FENCE.back);
      // Nobody stands where the answer is about to.
      if (!land.clock || local(land.clock, spot.copy(at)).z >= KEEP) return;
      world(land.clock, spot.setZ(KEEP));
      at.set(spot.x, at.y, spot.z);
    },
  };
  /** What the raft left in the field, which depends on who was on it. */
  let track = ploughed(STOPPED, STRAIGHT);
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
      track = ploughed(STOPPED, STRAIGHT);
      const stop = STOPS.findLast((s) => cue.time >= s.word - 1) ?? STOPS[0];
      const at = world(stop.usual, new THREE.Vector3(0, 0, stop.from));
      if (cue.time > AT.tonight) {
        world(stopFor('clock').usual, at.set(0, 0, 9));
        const { up, along } = ride(cue.time);
        at.set(at.x, up, at.z - along);
      }
      return { at, yaw: stop.usual.yaw };
    },
    arrive(_cue, owner) {
      const skid = skidOf(owner);
      track = ploughed(STOPPED, skid);
      return landfall(owner, skid);
    },
    venue(cue, owner) {
      const { street, heave } = shape(cue, owner);
      rubble(street, cue.time, heap);
      const clock = street.find('clock');
      land.clock = clock && cue.time < AT.office ? clock : null;
      land.side = sideline(cue.time);
      // Everybody running the other way takes the owner a little with them.
      const crowded = clock ? ease(cue.time, AT.world + 0.5, 0.5) * (1 - ease(cue.time, AT.absolutely - 0.3, 0.3)) : 0;
      // Whoever is still beside the raft is brought up from the water.
      const ashore = Math.max(0, owner.at.z - FENCE.shore);
      venue.drift = clock && crowded > 0 ? turned(clock.yaw, crush.set(0, 0, 2.8 * crowded)) : ashore > 0 ? crush.set(0, 0, -Math.min(5, 2 + ashore)) : undefined;
      // The wave throws them once. It does not also carry them up on its crest.
      const thrown = cue.time - (owner.deeds.last('blast')?.time ?? -Infinity) < 1.2;
      // The valley floor is flat, and friends and crowds ask for it thousands of times a second.
      land.ground = (x, z) => (Math.abs(x) < LEVEL ? 0 : kit.colony.height(x, z)) + (heave && !thrown ? heaveAt(heave, x, z) : 0);
      venue.footing = paved(road(street.all, cue.time), owner.at.x, owner.at.z) ? 'floor' : 'grass';
      return venue;
    },
    focus(cue, out, owner) {
      const { time } = cue;
      const street = read(owner, time);
      if (street.cup && street.kick && time > street.kick.time && time < ON.eighty - 0.8) return flight(street.cup, street.kick, time, out);
      const stop = street.all.at(-1) ?? { ...STOPS[0].usual, name: STOPS[0].name };
      if (stop.name === 'dominoes') {
        // The middle of the loop until the last one stands up in front of them.
        const { x, z } = street.dominoes()!.last;
        const k = ease(time, COMES - 0.1, 0.4);
        return world(stop, out.set(mix(1, x, k), mix(2, 6, k), mix(-17, z, k)));
      }
      const height = { race: 5, zero: 7, years: 5, paradise: 4, cup: 5, clock: 14 }[stop.name];
      if (time > AT.tonight && street.stage) return out.set(street.stage.x, 8, street.stage.z);
      return world(stop, out.set(0, height, stop.name === 'clock' ? CLOCK_Z : stop.name === 'years' ? -7 : 0).setX(stop.name === 'zero' ? DIGIT.x : 0));
    },
    wide(cue, owner) {
      const last = read(owner, cue.time).all.at(-1);
      return last && cue.time < AT.tonight ? stopFor(last.name).wide : 0;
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
      const i = waits(street, time) ? nearest(street, at, time, ASKS) : -1;
      if (i < 0) return false;
      deeds.note('topple', time, at, owner.ahead, 1, String(i));
      kit.host.sound('click', 1);
      return true;
    },
    prompt: ({ time }, owner) => {
      const street = read(owner, time);
      return waits(street, time) && nearest(street, owner.at, time, ASKS) >= 0 ? 'Click to tip the first year over' : null;
    },
    grip(cue, owner) {
      if (cue.time < AT.tonight - 0.25 || owner.deeds.last('let go')) return null;
      barAt(owner, bar.at);
      bar.yaw = owner.yaw;
      return bar;
    },
    squad(cue, owner) {
      const { time } = cue;
      const street = read(owner, time);
      const stair = street.find('years');
      const climb = stair ? ease(time, ON.kill - 0.9, 0.9) * (1 - ease(time, ON.pope - 1.4, 0.5)) : 0;
      if (stair && climb > 0) {
        const tops = treads(time);
        for (const [i, [tread, x]] of LANDINGS.entries()) {
          world(stair, spots[i].at.set(x, tops[tread], STAIR.front - (tread + 0.5) * STAIR.run));
          Object.assign(spots[i], { yaw: stair.yaw + Math.PI, settled: climb, pose: 'stand' });
        }
        return spots;
      }
      // They see the last domino coming, and get out from under it to either side.
      const years = street.find('dominoes');
      const dives = years ? ease(time, COMES + 0.1, 0.55) * (1 - ease(time, AT.world - 0.2, 0.7)) : 0;
      if (years && dives > 0) {
        const { last } = street.dominoes()!;
        for (const [i, [x, z]] of ASIDE.entries()) {
          world(last, spots[i].at.set(x, 0, z));
          world(years, spots[i].at);
          Object.assign(spots[i], { yaw: years.yaw + last.yaw + (x < 0 ? -1 : 1) * (time < STRUCK ? 0.5 : 1.3), settled: dives, pose: 'stand' });
        }
        return spots;
      }
      const hung = ease(time, AT.tonight - 0.1, 0.5);
      if (hung <= 0) return null;
      for (const [i, [x, z, y]] of BERTHS.entries()) {
        spots[i].at.set(owner.at.x + x, Math.max(0, owner.at.y + y * ease(time, AT.tonight, 1.5)), owner.at.z + z);
        Object.assign(spots[i], { yaw: 0, settled: hung, pose: 'hang' });
      }
      return spots;
    },
    // The festival is the next place already, in the same field: it only has to come true around them.
    gate(_cue, _owner, _progress, gate) {
      gate.glow.setRGB(1, 0.72, 0.4).multiplyScalar(0.35);
    },
    update(cue, owner) {
      scene.add(kit.colony.group);
      const { time } = cue;
      const { street, heave } = shape(cue, owner);
      const doom = ease(time, AT.world - 0.3, 0.5) * (1 - ease(time, AT.absolutely, 0.4));
      const night = ease(time, AT.tonight - 0.4, 3.2);
      const light = lightAt(time, grade.tint);
      kit.colony.update(cue, {
        day: mix(mix(light.day, 0.24, doom), 0.18, night),
        gold: mix(light.gold, 0.75, night),
        haze: mix(light.haze, 1, night),
        clouds: light.clouds,
        wind: 0.5 * (1 - doom),
        heave: heave ?? undefined,
        path: 0,
        lake: LAKE,
        furrow: track,
        clear: clearings(street.all, time, MAX_CLEARINGS, [...floorOf(street, time), ...wallOf(street, time)]),
        road: { points: road(street.all, time), half: ROAD },
        shadow: { x: owner.at.x, z: owner.at.z - 14, reach: 44 },
      });
      const bounced = owner.deeds.last('awning');
      dressing.show(time, street.all, Math.max(Math.min(0.8, Math.max(0, (0.72 - light.day) * 2.5)), doom, night), bounced ? { at: bounced.at, since: time - bounced.time } : null);
      if (seat('race', start.group, street, owner, time)) start.show(cue, owner, street);
      digit.show(cue, street);
      if (seat('years', stair.group, street, owner, time)) stair.show(cue, owner, street);
      if (seat('dominoes', tallies.group, street, owner, time)) tallies.show(cue, street);
      if (seat('paradise', paradise.group, street, owner, time)) {
        const site = street.find('paradise')!;
        paradise.show(cue, owner, site, site.since);
      }
      seat('cup', cup.near, street, owner, time);
      cup.loose.visible = seat('cup', cup.far, street, owner, time, FINAL_WHISTLE, goalFor);
      cup.loose.position.y = cup.far.position.y;
      cup.flags.visible = false;
      if (street.cup && time < AT.absolutely + 1) cup.show(cue, owner, street);
      folk.show(cue, owner, street, heave && ((x, z) => heaveAt(heave, x, z)));
      turn.show(cue, owner, street, doom, night);
      for (const [material, full] of days) material.envMapIntensity = full * mix(mix(1, 0.3, doom), 0.14, night);
      // Where the stage is they know from the moment they take the string. Until it is there everybody finds their place.
      if (street.stage && time > AT.tonight + 0.02) {
        scene.add(kit.crowd.group);
        kit.crowd.update(cue, {
          shape: 'field',
          present: ease(time, AT.tonight + 0.35, 2.3),
          hype: 0.4,
          lights: 0.55 * ease(time, AT.tonight + 1, 1.5),
          center: middle.set(street.stage.x, 0, street.stage.z),
          // Not to the metre what the chorus asks for, or both would seat the same crowd over and over while they overlap.
          clear: 19.1,
          glow: 0.12 * night,
          owner,
        });
        // The very lamps the chorus is played under.
        scene.add(kit.pyro.group);
        kit.pyro.update(cue, { beams: 0.55 * ease(time, AT.tonight + 0.7, 2), colors: [PALETTE.gold, PALETTE.poppy, PALETTE.white, PALETTE.sky], center: middle, span: 90, light: 0.6 });
      } else for (const { group } of [kit.crowd, kit.pyro]) if (group.parent === scene) scene.remove(group);
      grade.tint.lerp(sickly, doom).lerp(plain, night);
      grade.exposure = mix(mix(light.exposure, 0.86, doom), 0.88, night);
      grade.saturation = mix(mix(light.saturation, 0.95, doom), 1.08, night);
      grade.vignette = mix(mix(0.28, 0.45, doom), 0.32, night);
      grade.split = cue.soft || time < AT.absolutely ? 0 : 4 * Math.exp(-9 * (time - AT.absolutely));
    },
    dispose() {
      scene.remove(kit.colony.group, kit.crowd.group, kit.pyro.group);
      start.dispose();
      paradise.dispose();
      cup.dispose();
      turn.dispose();
      release(scene);
      assets.dispose();
    },
  };
};
