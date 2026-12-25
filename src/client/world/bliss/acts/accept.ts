import * as THREE from 'three';
import type { Sound, Spot } from '../../concert/act';
import { bearing, footprint, type Owner } from '../../concert/owner';
import type { Arrival } from '../../concert/seam';
import { reflections } from '../../whitepill/stage/kit';
import { look, release, type MakeAct } from '../act';
import type { Performance } from '../performer';
import { library, STAMPED, TOPS } from '../pinball/library';
import { BALL, DRAIN, FLIP, FORK, HITS, JACKPOT, LAUNCH, PLAYER, rolled } from '../pinball/path';
import { LANDS, piles } from '../pinball/piles';
import { flipped, PACK, packed, ride, STEP_IN } from '../pinball/ride';
import { stamps } from '../pinball/stamps';
import { table } from '../pinball/table';
import { atmosphere, firmament, material, solid, type Air, type Atmosphere } from '../saver/gloss';
import { BEAT } from '../saver/way';
import { barAt, ramp, timeOfBeat, type Cue } from '../score';
import { breathe } from '../../concert/turns';
import { EYE_HEIGHT } from '../../../player';

const START = 37;
const FIRST = (START - 1) * 4;
const beatOf = (time: number) => (barAt(time) - START) * 4;
const startOf = (beat: number) => timeOfBeat(FIRST + beat);

const NOON: Air = { zenith: '#0a3fc4', azure: '#2b7bee', haze: '#a4dcff', nadir: '#1a55d2', sun: '#fff1d0', sunAt: [-0.27, 1, -0.24], fog: 1 / 700, box: 1 };
const DUSK: Air = { zenith: '#07164f', azure: '#1a48ad', haze: '#66b2e6', nadir: '#0b2563', sun: '#ffe9b0', sunAt: [0.42, 0.34, 0.85], fog: 1 / 900, box: 0.5 };

/** The beat on which the last stamp has made up its mind where to land. */
const AIMED = 7.45;
/** The reader goes up through the dome, and is next seen over the flippers. */
const [GOES, GONE] = [6.3, 7.5] as const;
/** The reader's room is laid out facing the other way, so what is in it is turned round on the way out. */
const facing = (p: THREE.Vector3) => p.set(-p.x, p.y, -p.z);
const SEAT = new THREE.Vector3(0, 0, 0);
const ONTOP = new THREE.Vector3(-0.16, TOPS.y, TOPS.z - 0.1);
const HIT: readonly (readonly [beat: number, sound: Sound, strength: number, jolt: number])[] = [
  ...HITS.map(({ beat, tower }): [number, Sound, number, number] => (tower === undefined ? [beat, beat === JACKPOT ? 'shatter' : 'bounce', 1, 0.7] : [beat, 'bounce', 0.8, 0.45])),
  [JACKPOT, 'jackpot', 1, 0],
  [FLIP, 'launch', 1, 0],
];
/** Where the owner's friends stand to watch: either side of the reader, and out of the light. */
const WATCHING = [
  [-2.9, 0.9],
  [2.9, 0.9],
  [-4.6, -1.2],
  [4.6, -1.2],
] as const;
/** How near somebody has to come to a friend with their hands full for them to put it down: nobody is seen through who holds something. */
const NEAR = 3.4;
/** The drain: a slot in the way of the fall, as wide as the flippers are apart, that bursts open as they shut and closes over whoever is through. */
const SLOT = { half: [17, 14], opens: [FLIP - 0.2, DRAIN - 0.3], shuts: [DRAIN + 0.3, DRAIN + 0.75], faces: new THREE.Vector3(0, 0.72, -0.69).normalize() } as const;
/** Seconds the table goes on swaying after somebody has jumped on it. */
const SWAYS = 1.5;

/** The reader's own stamp: on the desk, up, down on the page, and back where it was. */
function held(beat: number, out: THREE.Vector3): THREE.Vector3 {
  const { smoothstep, lerp } = THREE.MathUtils;
  const there = smoothstep(beat, 3.3, 3.8) * (1 - smoothstep(beat, 4.5, 4.95));
  const up = beat < 3.8 ? smoothstep(beat, 3.3, 3.75) : beat < STAMPED.page ? 1 - ((beat - 3.8) / (STAMPED.page - 3.8)) ** 3 : beat < 4.45 ? 0 : Math.sin(Math.PI * Math.min(1, (beat - 4.45) / 0.5)) * 0.4;
  return out.set(lerp(-0.36, -0.13, there), TOPS.y + 0.012 + 0.3 * up, lerp(TOPS.z + 0.1, TOPS.z - 0.06, there));
}

export const accept: MakeAct = async (kit) => {
  const { soft, host } = kit;
  const scene = new THREE.Scene();
  const air = atmosphere(NOON, soft);
  const indoors: Atmosphere = { ...air, uniforms: { ...air.uniforms, uShift: { value: new THREE.Vector3() }, uFacing: { value: -1 } } };
  const still: Atmosphere = { ...air, uniforms: { ...air.uniforms, uShift: { value: new THREE.Vector3() } } };
  const sky = firmament(host.renderer, air);
  const room = await library(indoors);
  await breathe();
  const desk = stamps(still);
  const fed = piles(still);
  const park = await table(air);
  await breathe();
  const way = ride(startOf);
  const chrome = material(
    still,
    {},
    'varying vec3 vN, vP; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vN = position; vP = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
    'varying vec3 vN, vP; void main() { vec3 v = normalize(cameraPosition - vP), n = normalize(vN); vec3 r = reflect(-v, n); gl_FragColor = vec4(mix(studio(r), vec3(0.1, 0.24, 0.5), smoothstep(0.05, -0.35, r.y) * 0.7), 1.0); }',
  );
  const pack = PACK.map(() => solid(new THREE.SphereGeometry(BALL, 32, 24), chrome));
  scene.add(room.group, desk.group, fed.group, park.group, park.ball, sky.mesh, ...pack);
  const env = reflections(host.renderer, { sky: '#4f86dc', horizon: '#dcebff', ground: '#6f8fc0', key: '#ffffff' });
  scene.environment = env.texture;
  const key = new THREE.DirectionalLight('#fff1d6', 2.4);
  const fill = new THREE.HemisphereLight('#cfe2ff', '#8aa0c8', 1);
  scene.add(key, fill);
  const grade = look({ bloom: 0.5, bloomThreshold: 1.05, vignette: 0.26, saturation: 1.08 });

  const stamp = new THREE.Vector3();
  const reading = new THREE.Vector3();
  const to = new THREE.Vector3();
  const step = new THREE.Vector3();
  const ball = new THREE.Vector3();
  const under = new THREE.Vector3();
  const print = footprint();

  /** How far the table has lurched to the side since somebody last jumped on it. */
  const lurch = (owner: Owner, time: number) => {
    const age = time - (owner.deeds.last('tilt')?.time ?? -99);
    return age < 0 || age > SWAYS ? 0 : (soft ? 0.25 : 0.7) * Math.exp(-3 * age) * Math.sin(17 * age);
  };
  const spawn = (cue: Cue) => ({ at: way.spawn(beatOf(cue.time), new THREE.Vector3()), yaw: Math.PI });

  return {
    id: 'accept',
    scene,
    look: grade,
    spawn,
    arrive(cue, owner): Arrival {
      const knot = owner.deeds.last('knot');
      if (!knot || beatOf(cue.time) > 0.5) return spawn(cue);
      return { at: STEP_IN.at.clone(), yaw: Math.PI, from: { at: knot.at.clone(), yaw: 0 } };
    },
    // The night lies the way they are falling, and not the way they happen to look.
    doorstep: (cue, owner) => ({ at: way.leaves(beatOf(cue.time), owner), yaw: Math.PI }),
    gate(cue, owner, _progress, gate) {
      const beat = beatOf(cue.time);
      const open = (1 - (1 - ramp(beat, ...SLOT.opens)) ** 2) * (1 - ramp(beat, ...SLOT.shuts));
      gate.at.copy(way.leaves(beat, owner)).y += EYE_HEIGHT;
      gate.normal.copy(SLOT.faces);
      gate.half.set(SLOT.half[0] * Math.min(1, 2.5 * open), SLOT.half[1] * open);
      gate.glow.setRGB(1, 0.62, 0.2).multiplyScalar(2.6 * Math.min(1, 4 * open));
      gate.width = 0.5 + 0.5 * open;
    },
    venue: (cue, owner) => way.venue(beatOf(cue.time), owner),
    focus(cue, out) {
      const beat = beatOf(cue.time);
      return beat < GOES ? out.set(0, 1.2, -0.2) : beat < LAUNCH ? out.set(0, 1.6, 9) : out.set(0, 30, PLAYER.at.z - 12);
    },
    play(cue, owner, dt) {
      const beat = beatOf(cue.time);
      const passed = (when: number) => beat >= when && beat - dt / BEAT < when;
      if (passed(0) && owner.at.z < STEP_IN.at.z + 1.5) {
        owner.body.shove(0, STEP_IN.slide);
        host.sound('squeak', 0.5);
      }
      for (const lands of LANDS) for (const [i, land] of lands.entries()) if (passed(land)) host.sound('rustle', 0.35 + 0.04 * i);
      if (passed(STAMPED.page)) host.sound('stamp', 1);
      if (passed(LAUNCH)) {
        host.sound('blastoff', 1);
        owner.body.shake(1);
      }
      for (const [when, sound, strength, jolt] of HIT) {
        if (!passed(when)) continue;
        host.sound(sound, strength);
        if (jolt) owner.body.shake(jolt);
      }
      if (way.hopped(beat, owner) > 0.42 && cue.time - (owner.deeds.last('tilt')?.time ?? -99) > SWAYS) {
        owner.deeds.note('tilt', cue.time, owner.at);
        host.sound('thud', 1);
        owner.body.shake(0.8);
      }
    },
    press(cue, owner) {
      const beat = beatOf(cue.time);
      if (beat >= LAUNCH - 0.5 && beat < LAUNCH) return false;
      host.sound(beat < LAUNCH ? 'press' : 'click', 1);
      if (beat < LAUNCH) owner.body.shake(0.12);
      return beat < DRAIN;
    },
    prompt(cue, owner) {
      const beat = beatOf(cue.time);
      if (beat > 0.8 && beat < 6) return owner.deeds.last('press') ? null : 'Click to stamp it';
      // While the plunger hangs over them, so that there is time to read it.
      if (beat > LAUNCH - 0.6 && beat < FORK.settled) return 'Hold A for the big jump';
      return beat > FLIP - 2.7 && beat < FLIP ? 'Click for the flippers' : null;
    },
    grip(cue, owner) {
      const beat = beatOf(cue.time);
      if (beat < LAUNCH) return beat > 0.5 && beat < LAUNCH - 0.9 ? desk.hands(cue.time, owner) : 'free';
      // Arms out for balance, and thrown up over the flippers.
      return beat < FLIP ? 'fly' : 'fall';
    },
    squad(cue, owner) {
      const beat = beatOf(cue.time);
      if (beat < LAUNCH - 0.4) {
        const settled = ramp(beat, 0.3, 1.5);
        // The first two feed the reader, faster and faster.
        const feeds = beat > 1 && beat < STAMPED.all;
        return owner.friends.map((friend, i): Spot => {
          const [x, z] = WATCHING[i % WATCHING.length];
          const at = new THREE.Vector3(x, 0, z);
          return { at, yaw: bearing(at, to.set(0, 0, beat < STAMPED.all ? -1.4 : -6)), settled, pose: feeds && i < LANDS.length && Math.min(at.distanceTo(owner.at), friend.at.distanceTo(owner.at)) > NEAR ? 'hold' : 'stand' };
        });
      }
      if (!packed(beat)) return 'away';
      const branch = way.branch(beat, owner);
      return owner.friends.map((_, i): Spot => {
        const [off, side] = PACK[i % PACK.length];
        const at = rolled(beat + off, new THREE.Vector3(), branch);
        at.x += side * 0.8;
        at.y += BALL;
        return { at, yaw: Math.PI, pose: 'stand' };
      });
    },
    update(cue, owner) {
      const beat = beatOf(cue.time);
      air.set(NOON, DUSK, ramp(beat, STAMPED.all, 8));
      if (air.even) air.even.value = 0.75 * ramp(beat, STAMPED.page, STAMPED.all) - 0.25 * ramp(beat, DRAIN - 0.6, DRAIN);
      sky.uniforms.uStars.value = ramp(beat, 8, 9) * 0.5;
      room.update(beat, cue.kick, held(beat, stamp));
      const presses = owner.deeds.all('press');
      const aimed = beat < AIMED ? null : owner.trail.when(startOf(AIMED), print);
      under.copy(aimed ? aimed.at : owner.at);
      if (under.length() > 9) under.set(0, 0, -4.5);
      desk.update(beat, cue.time, owner, presses, under);
      fed.update(beat);

      const outside = beat > 7;
      park.group.visible = outside;
      const sway = lurch(owner, cue.time);
      air.uniforms.uShift.value.set(sway, 0, 0);
      way.ball(beat, owner, ball);
      ball.x -= sway;
      const up = flipped(presses, cue.time, startOf);
      park.update(beat, cue.kick, ball, [up, up]);
      const branch = way.branch(beat, owner);
      pack.forEach((mesh, i) => {
        mesh.visible = packed(beat) && i < owner.friends.length;
        rolled(beat + PACK[i][0], mesh.position, branch).x += PACK[i][1] * 0.8;
      });

      const { group } = kit.performer;
      scene.add(group);
      let act: Performance;
      if (beat < GONE) {
        const hop = ramp(beat, 5.15, STAMPED.all);
        const flies = Math.max(0, beat - GOES);
        group.scale.setScalar(1);
        group.rotation.set(0, Math.PI, 0);
        group.position.lerpVectors(SEAT, ONTOP, hop);
        group.position.y += 4 * hop * (1 - hop) * 0.5 + 26 * flies * flies;
        facing(group.position);
        // One finger down the lines of code, a look at whoever has come in, then the stamp.
        const line = Math.max(0, beat + 1) * 1.6;
        const across = line % 1;
        reading.set(-0.05 - 0.17 * across, TOPS.y + 0.05, TOPS.z + 0.05 - 0.02 * Math.floor(line));
        const grip = ramp(beat, 2.8, 3.25);
        facing(reading.lerp(step.copy(stamp).setY(stamp.y + 0.23), grip));
        const looks = ramp(beat, 1.3, 1.7) * (1 - ramp(beat, 2.9, 3.3)) + ramp(beat, 4.3, 4.7);
        facing(to.set(-0.05, 0.4, 1)).lerp(owner.eye, Math.min(1, looks));
        act =
          beat < STAMPED.all
            ? { move: hop > 0 ? 'jump' : 'type', was: 'type', blend: hop, energy: 0.25, sing: true, gaze: to, touch: { hand: 'right', at: reading, amount: 1 - ramp(beat, 4.85, 5.15), point: 1 - grip } }
            : beat < GOES - 0.3
              ? { move: 'present', was: 'jump', blend: ramp(beat, STAMPED.all, 5.9), energy: 1, gaze: owner.eye }
              : { move: 'jump', was: 'present', blend: ramp(beat, GOES - 0.3, GOES), energy: 1, gaze: owner.eye };
        key.position.set(8, 30, 4);
        key.color.set('#fff1d6');
        key.intensity = 3 * (1 - 0.6 * ramp(beat, STAMPED.all, 7.6));
        fill.color.set('#cfe2ff');
        fill.groundColor.set(beat < STAMPED.all ? '#9fb0cc' : '#7fd07a');
        fill.intensity = 1.5;
      } else {
        group.rotation.set(0, Math.PI, 0);
        const won = ramp(beat, JACKPOT, JACKPOT + 0.4);
        // It leans in over the flippers as the ball comes down to them.
        const leans = ramp(beat, 13.6, 15);
        // On its toes to see over the loop, until the ball is out of it.
        const peers = 1 - ramp(beat, 11.6, 13.2);
        group.scale.setScalar(PLAYER.scale * (1 + 0.12 * leans + 0.14 * peers));
        group.position.copy(PLAYER.at);
        group.position.y += 7 * peers;
        group.position.z -= 14 * leans;
        const press = ramp(beat, 14.3, 14.85) * (1 - ramp(beat, FLIP + 0.3, FLIP + 0.7));
        act = { move: won > 0 && beat < 14.2 ? 'jump' : 'groove', was: 'groove', blend: won, energy: 1, gaze: owner.eye, sun: 0.6, touch: { hand: 'right', at: park.button, amount: press } };
        key.position.set(-40, 90, -60);
        key.color.set('#e6f0ff');
        key.intensity = 2.4;
        fill.color.set('#a9ccff');
        fill.groundColor.set('#d8e6a0');
        fill.intensity = 1.5 + 0.6 * cue.kick;
      }
      kit.performer.update(cue, act);
    },
    dispose() {
      scene.remove(kit.performer.group);
      env.dispose();
      sky.dispose();
      release(scene);
    },
  };
};
