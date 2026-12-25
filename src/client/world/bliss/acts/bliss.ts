import * as THREE from 'three';
import { GRAVITY } from '../../../player';
import { breathe } from '../../concert/turns';
import { footprint, type Owner } from '../../concert/owner';
import type { Solid, Venue } from '../../concert/venue';
import { look, release, type MakeAct } from '../act';
import { buildCards } from '../fair/cards';
import { buildClover } from '../fair/clover';
import { buildFlight } from '../fair/flight';
import { buildFlume } from '../fair/flume';
import { buildHome } from '../fair/home';
import { buildHops } from '../fair/hops';
import { buildLarks } from '../fair/larks';
import { buildPlanting } from '../fair/planting';
import { buildPond, overWater } from '../fair/pond';
import { buildRise } from '../fair/rise';
import { buildSurf } from '../fair/surf';
import { buildVolley } from '../fair/volley';
import { CLOVER, land, on, PERCH, POND, ROOM, springs, STAGE, START, START_BEAT, T } from '../fair/way';
import { buildWire } from '../fair/wire';
import { waveReach } from '../hill';
import { feet } from '../hill/feet';
import { liftAt } from '../hill/shape';
import { cueAt, ramp, type Cue } from '../score';
import { buildFlowers, type Bloom } from '../toys/flowers';

/** Metres over the grass at which the sun finds them. They come down on it as the word is sung. */
const DROP = 9;
const FALL = T.grass - T.start;
const DRIFTING = (2 * DROP) / FALL ** 2 / GRAVITY;
/** Seconds a wave through the grass and the crowd is worth drawing. */
const WAVE = 8;
/** Every so many steps, flowers come up in one. */
const STRIDES = 3;
/** What can be heard coming up out of the grass, and where. */
const SPRUNG = [
  [CLOVER.x, CLOVER.z, 'pop'],
  [-14, 58, 'launch'],
  [0, 41, 'whoosh'],
  [PERCH.x, PERCH.z, 'pop'],
] as const;
/** The day goes by with the song: noon until the hill is planted, and for the last words a low sun from the side, that throws everybody's shadow across the grass. */
const hourAt = (time: number) => 1 + 0.62 * ramp(time, T.plant + 0.6, T.place);

export const bliss: MakeAct = async ({ host, hill, performer, crowd, ex }) => {
  const scene = new THREE.Scene();
  hill.useShadows(host.renderer);
  scene.fog = hill.fog;
  const env = hill.reflections(host.renderer, cueAt(T.dance), { hour: 1 }, new THREE.Vector3(0, 13, 10));
  scene.environment = env.texture;
  scene.environmentIntensity = 0.5;
  await breathe();

  const rise = buildRise();
  const ground = (x: number, z: number) => land(x, z) + rise.at(x, z);
  const cards = await buildCards(rise);
  await breathe();
  const flume = buildFlume(rise);
  await breathe();
  const pond = buildPond();
  const wire = buildWire(rise);
  await breathe();
  const planting = buildPlanting(scene, performer, ex);
  const flight = buildFlight(rise, planting.head);
  await breathe();
  const volley = buildVolley(rise);
  const surf = buildSurf(ground);
  await breathe();
  const hops = await buildHops(rise, hill.sun);
  const landings = buildFlowers(12, 90, land);
  const steps = buildFlowers(40, 7, land);
  const perch = new THREE.Vector3(PERCH.x + 0.3, PERCH.y, PERCH.z);
  const seat = new THREE.Vector3();
  const water = on(15, 52);
  const aimed = new THREE.Vector3();
  /** Where something that stands on the grass is by now. */
  const raised = (at: THREE.Vector3) => aimed.copy(at).setY(at.y + rise.at(at.x, at.z));
  const clover = buildClover(rise, [
    { to: (cue) => flight.hands(1, cue) ?? raised(water), high: 1.2 },
    { to: () => raised(water), high: 8 },
    { to: () => raised(perch), high: 5 },
    { to: () => raised(wire.net), high: 6 },
  ]);
  const larks = buildLarks();
  const home = buildHome(ground);
  /** The hill with nothing on it, and the crowd round it: most of what there is to draw, and none of it throws a shadow on the house. */
  const country = [...hill.group.children.filter((node) => !(node instanceof THREE.Light) && node !== hill.sun.target), crowd.group];
  const left = country.map(() => true);
  const { onBeforeRender, onAfterRender } = scene;
  scene.onBeforeRender = (renderer, _, camera, ...rest) => {
    // A pause to paint must come before Three pushes its render list. Throwing from a mesh leaves the whole hill on that stack.
    cards.paint();
    onBeforeRender.call(scene, renderer, scene, camera, ...rest);
    const hidden = home.fills(camera);
    for (const [i, node] of country.entries()) void ((left[i] = node.visible), (node.visible &&= !hidden));
  };
  scene.onAfterRender = (...args) => {
    for (const [i, node] of country.entries()) node.visible = left[i];
    onAfterRender.call(scene, ...args);
  };
  const toys = new THREE.Group();
  toys.add(cards.mesh, pond.mesh, flight.group, volley.mesh, landings.mesh, steps.mesh);
  scene.add(toys, flume.group, clover.group, wire.group);
  // The first picture is the hill, the sky and the headliner. What stands on the grass comes up out of it.
  rise.carry(flume.group, 11);
  rise.carry(wire.group, 10);
  rise.carry(clover.group, 1);
  rise.carry(toys);
  scene.add(planting.group, home.group, hops.group);
  /** The ground under everything, as it is at that moment. Ask before anything is stood on, ridden or drawn. */
  const lift = (cue: Cue, owner: Owner) => {
    const mound = planting.mound(cue, owner);
    rise.set(mound, cue.time);
    clover.set(cue);
    planting.look(cue, owner);
    return mound;
  };

  const grade = look({ bloom: 0.42, bloomThreshold: 1.05, vignette: 0.2, saturation: 1.1 });
  const solids: Solid[] = [];
  /** What feet stand on: the clover is a cushion on the grass. */
  const underfoot = (x: number, z: number) => ground(x, z) + clover.thick(x, z);
  const afloat = (x: number, z: number) => Math.max(ground(x, z), POND.level + rise.at(x, z));
  const venue: Venue = { ground: underfoot, solids, bounds: ROOM, far: 4200, near: 0.05 };
  const middle = new THREE.Vector3(ROOM.x, 0, ROOM.z);
  const seen = footprint();

  /** Where waves have started: wherever the owner comes down hard, first of all on the grass, where they send the ball off, and from them again as the hill is planted. */
  const pulses = (cue: Cue, owner: Owner) => {
    const found: { at: THREE.Vector3; time: number; strong: number }[] = [];
    if (cue.time >= T.touch2 && cue.time < T.touch2 + WAVE) found.push({ at: (owner.trail.seen(T.touch2, seen)?.at ?? START).clone(), time: T.touch2, strong: 0.8 });
    if (cue.time >= T.plant && cue.time < T.plant + WAVE) found.push({ at: planting.landing(owner).clone(), time: T.plant, strong: 1.2 });
    for (const time of T.stomps.slice(1)) if (cue.time >= time && cue.time < time + WAVE) found.push({ at: planting.slap(owner, time, new THREE.Vector3()), time, strong: 1 });
    for (const { kind, at, time, strength } of owner.deeds.log)
      if (time > cue.time - WAVE && time <= cue.time && (kind === 'emote' || kind === 'ball' || (kind === 'land' && strength > 9))) found.push({ at, time, strong: kind === 'land' ? Math.min(1, strength / 18) : 0.8 });
    return found.sort((a, b) => a.time - b.time);
  };
  const blooms = (owner: Owner, now: number) => {
    const [big, small]: [Bloom[], Bloom[]] = [[], []];
    for (const { id, kind, at, time, strength } of owner.deeds.log) {
      // The hill comes up past whatever they stood on before it.
      const floor = time > T.plant ? ground(at.x, at.z) : land(at.x, at.z);
      if (overWater(at.x, at.z) || clover.thick(at.x, at.z) > 0 || at.y > floor + 0.4) continue;
      if (kind === 'emote' || (kind === 'land' && strength > 4)) big.push({ id, at, born: time, radius: kind === 'emote' ? 1.8 : 0.8 + strength * 0.13 });
      else if (kind === 'step' && id % STRIDES === 0) small.push({ id, at, born: time + 0.12, radius: 0.34 });
    }
    const planted = owner.deeds.last('planted');
    big.push(...hops.blooms(owner, now));
    if (planted) big.push({ id: planted.id, at: planted.at, born: T.plant + 0.15, radius: 11 });
    return [big, small] as const;
  };

  return {
    id: 'bliss',
    scene,
    look: grade,
    spawn(cue) {
      const k = Math.min(1, Math.max(0, cue.time - T.start) / FALL);
      return { at: START.clone().setY(START.y + DROP * (1 - k * k) + liftAt(planting.mound(cue), START.x, START.z)), yaw: 0 };
    },
    venue(cue, owner) {
      const { at, deeds } = owner;
      lift(cue, owner);
      venue.gravity = cue.time < T.grass + 0.3 && !deeds.last('land') ? DRIFTING : 1;
      const wet = overWater(at.x, at.z);
      venue.ground = wet ? afloat : underfoot;
      venue.footing = wet ? 'water' : clover.thick(at.x, at.z) > 0.1 ? 'soft' : 'grass';
      venue.slick = wet ? 0.86 : 0;
      venue.bounce = wet ? 0.64 : 0;
      solids.length = 0;
      solids.push(...flume.floor(cue.time), ...wire.floor(cue.time), ...cards.dealt(cue.time), ...hops.floor(cue.time), ...home.walls(cue, owner));
      return venue;
    },
    wide: (cue) => (cue.time > T.bliss ? 6 : 0),
    focus(cue, out, owner) {
      if (cue.time > T.bliss) return home.door(cue, owner, out);
      planting.look(cue, owner);
      return planting.focus(cue, owner, out);
    },
    play(cue, owner, dt) {
      lift(cue, owner);
      for (const [x, z, how] of SPRUNG) if (springs(x, z) <= cue.time && springs(x, z) > cue.time - dt) host.sound(how, 0.7);
      planting.play(cue, owner, host);
      pond.play(cue, owner);
      if (flume.play(cue, owner, host) || flight.play(cue, owner, host) || wire.play(cue, owner, host) || surf.play(cue, owner, host, dt)) return volley.play(cue, owner, host, true);
      clover.play(cue, owner, host);
      hops.play(cue, owner, host, dt);
      volley.play(cue, owner, host);
    },
    press: (cue, owner) => volley.press(cue, owner, host),
    prompt: (cue, owner) => flight.prompt(cue, owner) ?? wire.prompt(cue, owner) ?? hops.prompt(cue, owner) ?? surf.prompt(cue, owner),
    grip: (cue, owner) => flight.grip(cue, owner) ?? wire.grip(cue, owner) ?? volley.grip(cue, owner),
    self(cue, owner) {
      if (flume.riding(owner, cue.time)) return { pose: 'sit', seat: flume.seat(cue, owner, seat) };
      if (wire.riding(owner, cue.time)) return { pose: 'sit', seat: wire.seat(cue, owner, seat) };
      if (surf.riding(owner, cue.time)) return { pose: 'sit' };
      return flight.riding(owner, cue.time) >= 0 ? { pose: 'hang' } : null;
    },
    squad: (cue, owner) => home.squad(cue, owner, larks.squad(cue, owner, flight.squad(cue, owner) ?? flume.squad(cue, owner))),
    doorstep(cue, owner) {
      lift(cue, owner);
      return home.step(cue, owner);
    },
    gate: (cue, owner, _progress, gate) => {
      lift(cue, owner);
      home.gate(cue, owner, gate);
    },
    update(cue, owner) {
      const mound = lift(cue, owner);
      const late = ramp(cue.time, T.plant + 0.6, T.place);
      scene.add(hill.group, performer.group, crowd.group, ex.group);
      const waves = pulses(cue, owner);
      hill.update(cue, {
        hour: hourAt(cue.time),
        wind: 0.6 - 0.35 * late,
        clouds: 0.55,
        meadow: 1,
        basin: POND,
        mound,
        stood: home.plot(cue, owner),
        feet: feet(cue, owner, ground),
        kick: { from: STAGE, beats: cue.beat - START_BEAT + 14, strength: 0.7 },
        touches: waves.slice(-4).map(({ at, time, strong }) => ({ at, radius: 1.5, age: cue.time - time, bright: 2.6 * strong })),
        shadow: { at: owner.at, reach: 34 },
      });
      const last = waves.at(-1);
      const age = last ? cue.time - last.time : WAVE;
      const room = planting.room(cue.time, owner);
      crowd.update(cue, {
        shape: 'ring',
        present: 1,
        hype: 1,
        daylight: 1,
        center: middle,
        clear: 40,
        sea: 200,
        ground: land,
        mound,
        crest: last && { at: last.at, radius: waveReach(age), high: last.strong * (1 - age / WAVE) },
        wave: ramp(cue.time, T.bliss, T.place),
        behold: planting.marvel(cue),
        // They run aside for a giant, and for what it sets down.
        lane: room > 0 ? { to: planting.knees, radius: 9 * room, wide: 34 * room } : undefined,
        owner,
        bears: surf.borne(cue, owner),
        fives: 1,
        room: 1.55,
      });
      cards.update(cue, owner);
      flume.clear(planting.marvel(cue)?.amount ?? 0);
      clover.update(cue, owner);
      pond.update(cue, owner);
      wire.update(cue, owner);
      flight.update(cue, owner, larks.flier(cue, owner));
      hops.update(cue, owner);
      volley.update(cue, owner);
      const [big, small] = blooms(owner, cue.time);
      landings.update(cue, big, 0.7);
      steps.update(cue, small, 0.7);
      planting.update(cue, owner);
      home.update(cue, owner);
      // Eyes that have been in the dark need a moment.
      scene.environmentIntensity = 0.5 - 0.22 * late;
      grade.exposure = 1 + 0.7 * (1 - ramp(cue.time, T.start, T.start + 0.8));
    },
    dispose() {
      scene.remove(hill.group, performer.group, crowd.group, ex.group);
      for (const toy of [cards, flume, pond, clover, wire, flight, hops, volley, landings, steps, rise, planting, home]) toy.dispose();
      env.dispose();
      release(scene);
    },
  };
};
