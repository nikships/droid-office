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
import { buildPond, overWater } from '../fair/pond';
import { buildRise } from '../fair/rise';
import { buildVolley } from '../fair/volley';
import { land, on, PERCH, POND, ROOM, STAGE, START, START_BEAT, T } from '../fair/way';
import { buildWire } from '../fair/wire';
import { waveReach } from '../hill';
import { feet } from '../hill/feet';
import { cueAt, type Cue } from '../score';
import { buildFlowers, type Bloom } from '../toys/flowers';

/** Times its own size, the headliner is a hundred metres tall. */
const GIANT = 56;
/** Metres over the grass at which the sun finds them. They come down on it as the word is sung. */
const DROP = 9;
const FALL = T.grass - T.start;
const DRIFTING = (2 * DROP) / FALL ** 2 / GRAVITY;
/** Seconds a wave through the grass and the crowd is worth drawing. */
const WAVE = 8;
/** Every so many steps, flowers come up in one. */
const STRIDES = 3;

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
  const flight = buildFlight();
  await breathe();
  const volley = buildVolley(rise);
  const landings = buildFlowers(12, 90, land);
  const steps = buildFlowers(40, 7, land);
  const perch = new THREE.Vector3(PERCH.x + 0.3, PERCH.y, PERCH.z);
  const water = on(15, 52);
  const clover = buildClover(rise, [
    { to: (cue) => flight.hands(1, cue) ?? water, high: 1.2 },
    { to: () => water, high: 8 },
    { to: () => perch, high: 5 },
    { to: () => wire.net, high: 6 },
  ]);
  const toys = new THREE.Group();
  toys.add(cards.mesh, flume.group, pond.mesh, clover.group, wire.group, flight.group, volley.mesh, landings.mesh, steps.mesh);
  scene.add(toys);
  rise.carry(toys);

  const grade = look({ bloom: 0.42, bloomThreshold: 1.05, vignette: 0.2, saturation: 1.1 });
  const solids: Solid[] = [];
  /** What feet stand on: the clover is a cushion on the grass. */
  const underfoot = (x: number, z: number) => ground(x, z) + clover.thick(x, z);
  const afloat = (x: number, z: number) => Math.max(ground(x, z), POND.level + rise.at(x, z));
  const venue: Venue = { ground: underfoot, solids, bounds: ROOM, far: 4200, near: 0.05 };
  const middle = new THREE.Vector3(ROOM.x, 0, ROOM.z);
  const seen = footprint();

  /** Where waves have started: wherever the owner comes down hard, first of all on the grass, and from them again as the hill is planted. */
  const pulses = (cue: Cue, owner: Owner) => {
    const found: { at: THREE.Vector3; time: number; strong: number }[] = [];
    for (const time of [T.touch2, T.plant]) if (cue.time >= time && cue.time < time + WAVE) found.push({ at: (owner.trail.seen(time, seen)?.at ?? START).clone(), time, strong: 1 });
    for (const { kind, at, time, strength } of owner.deeds.log)
      if (time > cue.time - WAVE && time <= cue.time && (kind === 'emote' || (kind === 'land' && strength > 9))) found.push({ at, time, strong: kind === 'emote' ? 0.8 : Math.min(1, strength / 18) });
    return found.sort((a, b) => a.time - b.time);
  };
  const blooms = (owner: Owner) => {
    const [big, small]: [Bloom[], Bloom[]] = [[], []];
    for (const { id, kind, at, time, strength } of owner.deeds.log) {
      if (overWater(at.x, at.z) || clover.thick(at.x, at.z) > 0 || at.y > ground(at.x, at.z) + 0.4) continue;
      if (kind === 'emote' || (kind === 'land' && strength > 4)) big.push({ id, at, born: time, radius: kind === 'emote' ? 1.8 : 0.8 + strength * 0.13 });
      else if (kind === 'step' && id % STRIDES === 0) small.push({ id, at, born: time + 0.12, radius: 0.34 });
    }
    return [big, small] as const;
  };

  return {
    id: 'bliss',
    scene,
    look: grade,
    spawn({ time }) {
      const k = Math.min(1, Math.max(0, time - T.start) / FALL);
      return { at: START.clone().setY(START.y + DROP * (1 - k * k)), yaw: 0 };
    },
    venue(cue, { at, deeds }) {
      venue.gravity = cue.time < T.grass + 0.3 && !deeds.last('land') ? DRIFTING : 1;
      const wet = overWater(at.x, at.z);
      venue.ground = wet ? afloat : underfoot;
      venue.footing = wet ? 'water' : clover.thick(at.x, at.z) > 0.1 ? 'soft' : 'grass';
      venue.slick = wet ? 0.86 : 0;
      venue.bounce = wet ? 0.64 : 0;
      wire.place();
      solids.length = 0;
      solids.push(flume.floor(), wire.solid, ...cards.dealt(cue.time));
      return venue;
    },
    focus: (_, out) => out.set(0, 24, -20),
    play(cue, owner) {
      pond.play(cue, owner);
      if (flume.play(cue, owner, host) || flight.play(cue, owner, host) || wire.play(cue, owner, host)) return;
      clover.play(cue, owner, host);
      volley.play(cue, owner, host);
    },
    press: (cue, owner) => volley.press(cue, owner, host),
    prompt: (cue, owner) => flight.prompt(cue, owner) ?? wire.prompt(cue, owner) ?? volley.prompt(cue, owner),
    grip: (cue, owner) => flight.grip(cue, owner) ?? wire.grip(cue, owner) ?? volley.grip(cue, owner),
    self(cue, owner) {
      if (flume.riding(owner, cue.time) || wire.riding(owner, cue.time)) return { pose: 'sit' };
      return flight.riding(owner, cue.time) >= 0 ? { pose: 'hang' } : null;
    },
    squad: (cue, owner) => flight.squad(cue, owner) ?? flume.squad(cue, owner),
    update(cue, owner) {
      scene.add(hill.group, performer.group, crowd.group);
      const waves = pulses(cue, owner);
      hill.update(cue, {
        hour: 1,
        wind: 0.6,
        clouds: 0.55,
        meadow: 1,
        basin: POND,
        feet: feet(cue, owner, ground),
        kick: { from: STAGE, beats: cue.beat - START_BEAT + 14, strength: 0.7 },
        touches: waves.slice(-4).map(({ at, time, strong }) => ({ at, radius: 1.5, age: cue.time - time, bright: 2.6 * strong })),
        shadow: { at: owner.at, reach: 34 },
      });
      const last = waves.at(-1);
      const age = last ? cue.time - last.time : WAVE;
      crowd.update(cue, {
        shape: 'ring',
        present: 1,
        hype: 1,
        daylight: 1,
        center: middle,
        clear: 40,
        sea: 200,
        ground: land,
        crest: last && { at: last.at, radius: waveReach(age), high: last.strong * (1 - age / WAVE) },
        wave: 0,
        owner,
      });
      cards.update(cue, owner);
      clover.update(cue, owner);
      pond.update(cue, owner);
      wire.update(cue, owner);
      flight.update(cue, owner);
      volley.update(cue, owner);
      const [big, small] = blooms(owner);
      landings.update(cue, big, 0.7);
      steps.update(cue, small, 0.7);
      const { group } = performer;
      group.position.copy(STAGE);
      group.scale.setScalar(GIANT);
      performer.update(cue, { move: 'groove', energy: 1, sun: 1, gaze: owner.eye });
    },
    dispose() {
      scene.remove(hill.group, performer.group, crowd.group, ex.group);
      for (const toy of [cards, flume, pond, clover, wire, flight, volley, landings, steps, rise]) toy.dispose();
      env.dispose();
      release(scene);
    },
  };
};
