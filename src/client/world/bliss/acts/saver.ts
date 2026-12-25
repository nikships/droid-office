import * as THREE from 'three';
import { leadOf } from '../../../sound/concert/kinds';
import type { Sound, Spot } from '../../concert/act';
import { footprint, type Owner } from '../../concert/owner';
import type { Arrival } from '../../concert/seam';
import { reflections, seeded } from '../../whitepill/stage/kit';
import { look, release, type MakeAct } from '../act';
import { cascade } from '../saver/cascade';
import { confetti } from '../saver/confetti';
import { flock } from '../saver/flock';
import { deck } from '../saver/deck';
import { giants } from '../saver/giants';
import { atmosphere, firmament, type Air } from '../saver/gloss';
import { hero } from '../saver/hero';
import { CALLS, meters, type Call } from '../saver/meters';
import { lattice, pipework } from '../saver/pipes';
import { ribbons } from '../saver/ribbons';
import { ride } from '../saver/ride';
import { soundtrack } from '../saver/sound';
import { holes, lift, sprouts } from '../saver/sprout';
import { stairs } from '../saver/stairs';
import { SATIN, track } from '../saver/track';
import { REACH, tunnel, type Sweet } from '../saver/tunnel';
import { ENTRY } from '../pinball/library';
import { STEP_IN } from '../pinball/ride';
import { BEAT, buildWay, TURNS } from '../saver/way';
import { barAt, ramp, timeOfBar, timeOfBeat, type Cue } from '../score';
import { breathe } from '../../concert/turns';

const START = 29;
const FIRST = (START - 1) * 4;
const OPENS = timeOfBar(START);
const beatOf = (time: number) => (barAt(time) - START) * 4;
const startOf = (beat: number) => timeOfBeat(FIRST + beat);

const MORNING: Air = { zenith: '#0a3fc4', azure: '#2b7bee', haze: '#a4dcff', nadir: '#1a55d2', sun: '#fff1d0', sunAt: [-0.5, 0.62, -0.6], fog: 1 / 210, box: 1 };
const EVENING: Air = { zenith: '#051a78', azure: '#0f49cc', haze: '#58b4ff', nadir: '#0a2a8c', sun: '#ffe9c4', sunAt: [0.3, 0.3, -0.9], fog: 1 / 360, box: 0.9 };
const GALA: Air = { zenith: '#0a34b8', azure: '#2f86f2', haze: '#c9ecff', nadir: '#0f4ab8', sun: '#fff0c8', sunAt: [0, 0.34, -1], fog: 1 / 700, box: 1 };

/** Behind milky walls, where nobody can see it done, the hill is taken away and the city put in its place. */
const SWAP = 4.6;
/** Where somebody stands in the grass who did not walk there, with the famous hill ahead. */
const MEADOW = { x: 4, z: 62 } as const;
/** The headliner points on these beats, and the street answers: both sides, then its right, then its left. */
const POINTS: readonly (readonly [beat: number, side: number])[] = [
  [12, 0],
  [13, -1],
  [14, 1],
];
/** On top of what the body can be heard doing whenever it is thrown. */
const HEARD: Partial<Record<string, readonly [Sound, number]>> = {
  out: ['whoosh', 1],
  caught: ['whoosh', 0.7],
};

export const saver: MakeAct = async (kit) => {
  const { soft, host, hill } = kit;
  const scene = new THREE.Scene();
  const air = atmosphere(MORNING, soft);
  const sky = firmament(host.renderer, air);
  const way = buildWay(soft);
  /** The ride begins under the owner's feet, wherever in the grass that is. */
  const shift = air.uniforms.uShift.value;
  const meadow = new THREE.Vector3(MEADOW.x, hill.heightAt(MEADOW.x, MEADOW.z), MEADOW.z);
  const step = footprint();
  const settle = (owner: Owner, time: number) => {
    const at = time < OPENS ? (owner.here ? owner : null) : owner.trail.when(OPENS, step);
    if (at) shift.set(at.at.x, hill.heightAt(at.at.x, at.at.z), at.at.z);
    else shift.copy(meadow);
  };

  await breathe();
  const sound = soundtrack(START - 1, START + 9);
  const floor = deck(air, way, sound);
  const steps = stairs(air, way, host.workers);
  const path = ride(way, floor, steps, shift, (x, z) => hill.heightAt(x + shift.x, z + shift.z) - shift.y);
  await breathe();
  const star = hero(way, floor, steps);

  const near = new THREE.Vector3();
  const flown = Array.from({ length: 90 }, (_, i) => ({ beat: i * 0.1, at: way.at(i * 0.1, new THREE.Vector3()) }));
  const lead = star.pipe.points.slice(1).flatMap((p, i) => [0.25, 0.5, 0.75, 1].map((k) => star.pipe.points[i].clone().lerp(p, k)));
  await breathe();
  const pipes = pipework(
    [
      star.pipe,
      ...sprouts(),
      ...lattice({
        random: seeded(29),
        cell: 4.4,
        min: [-62, -15, way.at(8.4, near).z - 6],
        max: [70, 100, 44],
        count: 150,
        radius: [1.3, 0.85, 1.55, 0.7, 1.1],
        colors: ['#7fe3f5', '#b4e33f', '#fff04a', '#2f6bff', '#fbfdff', '#ff5f8f', '#3cbf48', '#7c5cff'],
        from: 0.4,
        until: 9,
        // Open air down the middle for the owner, and for the pipe beside them.
        clear: (at) => flown.every(({ beat, at: p }) => near.copy(p).sub(at).length() > (beat < TURNS.swallowed ? 10.4 : 8.4)) && lead.every((p) => near.copy(p).sub(at).length() > 7) && (at.y > 6 || Math.hypot(at.x, at.z) > 24),
      }),
    ],
    air,
  );
  await breathe();
  const cap = lift(way, air);
  const flume = tunnel(way, air);
  await breathe();
  const city = meters(air, sound, host.workers, way);
  await breathe();
  const cards = cascade(air, host.workers, way);
  const light = ribbons(air, cards.plan, way);
  await breathe();
  const satin = track(way, air);
  await breathe();
  const dealers = giants(air, host.workers, way);
  await breathe();
  const paper = confetti(air, way);
  const wings = flock(air, way);
  scene.add(cap.mesh, pipes.group, floor.group, city.group, cards.group, steps.group, light.group, satin.mesh, dealers.group, paper.mesh, wings.mesh, sky.mesh, flume.group);
  await breathe();
  const env = reflections(host.renderer, { sky: '#1f63dc', horizon: '#a9d8ff', ground: '#2f6fe0', key: '#ffffff' });
  scene.environment = env.texture;
  const key = new THREE.DirectionalLight('#fff1d6', 2.2);
  key.position.set(-30, 60, 40);
  const fill = new THREE.HemisphereLight('#bfe0ff', '#3f7be0', 1.1);
  scene.add(key, fill);
  const grade = look({ bloom: 0.55, bloomThreshold: 1.1, vignette: 0.24, saturation: 1.1 });
  const eye = new THREE.Vector3();
  const pointed = POINTS.map(([beat, side]): Call => ({ beat, side, z: floor.middle(beat) - 25 }));

  /** Whether the owner went by near enough to a sweet, and how long ago. */
  const caught = (owner: Owner, { beat, at }: Sweet, time: number) => {
    const then = startOf(beat);
    if (time < then) return -1;
    const there = owner.trail.when(then, step);
    return there &&
      near
        .copy(there.at)
        .sub(shift)
        .setY(there.at.y - shift.y + 0.9)
        .distanceTo(at) < REACH
      ? time - then
      : -1;
  };
  /** Clicks in the street throw up the side of it the owner is looking at. */
  const calls = (owner: Owner): Call[] => {
    const own = owner.deeds
      .all('press')
      .map(({ time, at, toward }) => ({ beat: beatOf(time), side: Math.abs(toward.x) < 0.35 * Math.abs(toward.z) ? 0 : Math.sign(toward.x), z: at.z - shift.z }))
      .filter(({ beat }) => beat > TURNS.out - 0.2 && beat < TURNS.edge);
    return [...pointed, ...own.slice(pointed.length - CALLS)];
  };
  const landings = (owner: Owner, time: number, from: number) =>
    owner.deeds.log
      .filter((deed) => (deed.kind === 'land' || deed.kind === 'launch') && deed.time >= startOf(from) - 0.02 && deed.time <= time)
      .map((deed) => ({ x: deed.at.x - shift.x, z: deed.at.z - shift.z, age: time - deed.time, hard: Math.min(1, deed.strength / 14) }));

  const spawn = (cue: Cue): Arrival => {
    shift.copy(meadow);
    return { at: path.spawn(beatOf(cue.time), cue.time, new THREE.Vector3()).add(shift), yaw: 0 };
  };

  return {
    id: 'saver',
    scene,
    look: grade,
    spawn,
    arrive(cue, owner): Arrival {
      // Off the same hill on to the same hill: nothing moves, and nobody can say when it happened.
      const { x, y, z } = owner.at;
      const here = Math.abs(owner.size - 1) < 0.05 && Math.hypot(x, z) < 130 && Math.abs(hill.heightAt(x, z) - y) < 3;
      if (!here) return spawn(cue);
      const at = owner.at.clone();
      return { at, yaw: owner.yaw, from: { at: at.clone(), yaw: owner.yaw } };
    },
    venue(cue, owner) {
      settle(owner, cue.time);
      return path.venue(beatOf(cue.time), cue.time, owner.at);
    },
    focus(cue, out) {
      return star.focus(beatOf(cue.time), out).add(shift);
    },
    play(cue, owner, dt) {
      settle(owner, cue.time);
      const beat = beatOf(cue.time);
      const told = path.play(beat, cue.time, dt, owner, startOf);
      const heard = HEARD[told ?? ''];
      if (heard) host.sound(...heard);
      if (told === 'tight') owner.body.shake(0.5);
      if (beat >= TURNS.tight && !owner.deeds.last('knot')) owner.deeds.note('knot', cue.time, way.at(TURNS.through, near).add(shift));
      const passed = (when: number) => beat >= when && beat - dt / BEAT < when;
      if (passed(TURNS.tight - leadOf('bow') / BEAT)) host.sound('bow', 1);
      if (passed(0)) {
        host.sound('pipe', 1);
        owner.body.shake(0.6);
      }
      for (const sweet of flume.sweets) {
        const since = cue.time - startOf(sweet.beat);
        if (since >= 0 && since < dt && caught(owner, sweet, cue.time) >= 0) host.sound('chime', 0.4);
      }
    },
    press(cue) {
      const beat = beatOf(cue.time);
      if (beat < TURNS.out || beat > TURNS.edge - 0.5) return false;
      host.sound('press', 0.8);
      return true;
    },
    prompt(cue, owner) {
      const beat = beatOf(cue.time);
      if (beat > 4.4 && beat < 7) return 'A or D to climb the walls';
      if (beat > TURNS.out && beat < TURNS.lands) return 'Click to throw up the street';
      if (beat >= TURNS.lands && beat < 14) return owner.deeds.all('jump').some(({ time }) => time > startOf(TURNS.lands)) ? 'Click to throw up the street' : 'Space on the kick';
      if (beat > TURNS.stairs && beat < 22) return 'Space to skip a landing';
      return null;
    },
    squad(cue, owner) {
      const beat = beatOf(cue.time);
      if (beat < TURNS.caught) return null;
      // Strung out along the ribbon ahead, on its two edges, so the middle of the view stays the bow's.
      const settled = ramp(beat, TURNS.caught, TURNS.caught + 1.4);
      return owner.friends.map((_, i): Spot => {
        const at = way.at(Math.min(beat + 0.32 + 0.2 * i, TURNS.through + 0.9), new THREE.Vector3());
        at.x += (i % 2 ? 1 : -1) * (SATIN - 0.35);
        return { at: at.add(shift), yaw: 0, settled, pose: 'fly' };
      });
    },
    grip(cue) {
      const beat = beatOf(cue.time);
      if (beat < TURNS.thrown) return 'free';
      if (beat < TURNS.swallowed) return 'fly';
      if (beat < TURNS.lands) return 'fall';
      return beat < TURNS.edge || (beat > TURNS.stairs && beat < TURNS.caught) ? 'free' : 'fly';
    },
    /** The bow was tied round a parcel. What is inside is quiet, and lit by one window. */
    gate(cue, owner, _progress, gate) {
      const knot = owner.deeds.last('knot');
      if (!knot) return;
      const beat = beatOf(cue.time);
      const open = ramp(beat, TURNS.undone, TURNS.undone + 0.9) * (1 - ramp(beat, TURNS.through + 0.15, TURNS.through + 0.7));
      gate.normal.set(0, 0, 1);
      gate.half.set(ENTRY.half * open, ENTRY.high * (0.15 + 0.85 * open) * Math.min(1, 8 * open));
      gate.at.copy(knot.at);
      gate.at.y += gate.half.y;
      gate.at.z += ENTRY.away + STEP_IN.at.z;
      gate.glow.setRGB(3, 2.1, 0.9);
      gate.width = 0.5;
    },
    update(cue: Cue, owner) {
      settle(owner, cue.time);
      const beat = beatOf(cue.time);
      const outdoors = beat < SWAP;
      if (beat < 20) air.set(MORNING, EVENING, ramp(beat, SWAP, 7.5));
      else air.set(EVENING, GALA, ramp(beat, 23.5, TURNS.tight));
      // The flume, then the street, then the cards.
      if (air.even) air.even.value = 0.75 - 0.15 * ramp(beat, 8, 9.5) - 0.6 * ramp(beat, 23, 25);
      sky.uniforms.uRays.value = ramp(beat, 27.6, 28.2) * (0.75 + 0.35 * cue.kick);
      sky.uniforms.uTurn.value = soft ? 0 : beat * 0.35;
      sky.mesh.visible = !outdoors;
      // The hill brings its own sun.
      key.intensity = outdoors ? 0 : 2.2;
      fill.intensity = outdoors ? 0 : 1.1;
      if (outdoors) {
        scene.add(hill.group);
        hill.update(cue, { hour: 1, wind: 0.5, clouds: 0.62, grown: 1, touches: holes(hill, shift, beat) });
      }
      cap.update(beat, cue.kick);
      cap.mesh.visible &&= outdoors;
      pipes.group.visible = beat > 0 && beat < 17;
      if (pipes.group.visible) pipes.update(beat, cue.kick);
      flume.group.visible = beat > TURNS.swallowed - 2.2 && beat < 17;
      if (flume.group.visible) flume.update(beat, cue.kick, 1 - ramp(beat, SWAP + 0.1, SWAP + 0.75), (sweet) => caught(owner, sweet, cue.time));

      const { group } = kit.performer;
      scene.add(group);
      const turn = star.turn(beat, eye.copy(owner.eye).sub(shift));
      group.position.copy(turn.at).add(shift);
      group.rotation.set(0, turn.yaw, turn.roll, 'ZYX');
      group.scale.setScalar(turn.scale);
      group.visible = beat > 0.1;
      eye.copy(owner.eye);
      kit.performer.update(cue, { ...turn.act, gaze: eye, sun: ramp(beat, 27.5, 28) });

      const street = !outdoors && beat < 30;
      city.group.visible = street;
      if (street) city.update(cue.time, beat, cue.kick, 1, ramp(beat, 27.4, 28) * 0.92, calls(owner));
      floor.group.visible = !outdoors && beat < 20;
      if (floor.group.visible) floor.update(cue.time, beat, cue.kick, landings(owner, cue.time, TURNS.out + 0.5), kit.performer.feet);
      cards.group.visible = !outdoors;
      if (cards.group.visible) cards.update(beat, cue.kick);
      steps.update(beat, cue.kick, landings(owner, cue.time, TURNS.stairs - 0.5));
      light.update(beat, cue.kick);
      satin.update(beat, cue.kick);
      dealers.update(beat, cue.kick);
      paper.update(cue.time - startOf(TURNS.tight));
      wings.update(beat, cue.kick);
    },
    dispose() {
      scene.remove(kit.performer.group, hill.group);
      light.dispose();
      env.dispose();
      sky.dispose();
      sound.dispose();
      release(scene);
    },
  };
};
