import * as THREE from 'three';
import { lens, look, release, type MakeAct } from '../act';
import { reflections, seeded } from '../../whitepill/stage/kit';
import { cascade, lanes } from '../saver/cascade';
import { astride, hero, HERO_PIPE, RIDER } from '../saver/hero';
import { flight, surge, type Key } from '../saver/flight';
import { atmosphere, firmament, type Air } from '../saver/gloss';
import { lattice, pipework } from '../saver/pipes';
import { BOW } from '../saver/bow';
import { ribbons } from '../saver/ribbons';
import { OUTGROWN, sprout } from '../saver/sprout';
import { meters } from '../saver/meters';
import { soundtrack } from '../saver/sound';
import { float, street } from '../saver/street';
import { tunnel } from '../saver/tunnel';
import { barAt, ramp, timeOfBeat } from '../score';

const START = 29;

const MORNING: Air = { zenith: '#0a3fc4', azure: '#2b7bee', haze: '#a4dcff', nadir: '#1a55d2', sun: '#fff1d0', sunAt: [-0.5, 0.62, -0.6], fog: 1 / 135, box: 1 };

const EVENING: Air = { zenith: '#051a78', azure: '#0f49cc', haze: '#58b4ff', nadir: '#0a2a8c', sun: '#ffe9c4', sunAt: [0.3, 0.3, -0.9], fog: 1 / 360, box: 0.9 };

const GALA: Air = { zenith: '#0a34b8', azure: '#2f86f2', haze: '#c9ecff', nadir: '#0f4ab8', sun: '#fff0c8', sunAt: [0, 0.42, 1], fog: 1 / 700, box: 1 };

export const KEYS: readonly Key[] = [
  { beat: -2, at: [22, 118, 62], to: [16, 90, 8], fov: 56, roll: -0.16 },
  { beat: 0, at: [17, 98, 42], to: [9, 76, 4], fov: 58, roll: -0.12 },
  { beat: 1.5, at: [10, 89, 34], to: [1, 71, -2], fov: 60, roll: 0.04 },
  { beat: 3, at: [8, 77, 20], to: [0, 56, -18], fov: 62, roll: 0.1 },
  { beat: 4.5, at: [9, 60, 2], to: [0, 42, -40], fov: 64, roll: -0.06 },
  { beat: 5.6, at: [8, 34, -28], to: [3, 18, -72], fov: 66, roll: 0.04 },
  { beat: 6.4, at: [4, 14, -62], to: [5, 14, -90], fov: 70, roll: 0 },
  { beat: 7.2, at: [9, 18, -94], to: [4, 26, -124], fov: 78, roll: -0.12 },
  { beat: 8, at: [0, 30, -124], to: [0, 20, -190], fov: 70, roll: 0 },
  { beat: 9.5, at: [0, 22, -196], to: [1, 12, -270], fov: 64, roll: 0.05 },
  { beat: 11, at: [-3.5, 6, -268], to: [3, 15, -350], fov: 66, roll: 0.14 },
  { beat: 13, at: [3.5, 8, -392], to: [-2, 24, -480], fov: 64, roll: -0.12 },
  { beat: 14.6, at: [-4, 17, -484], to: [0, 27, -604], fov: 60, roll: 0 },
  { beat: 16, at: [-52, 46, -578], to: [0, 34, -604], fov: 62, roll: 0.05 },
  { beat: 17.2, at: [-84, 32, -660], to: [0, 22, -616], fov: 62, roll: 0.06 },
  { beat: 18.5, at: [-62, 4, -745], to: [0, 24, -630], fov: 64, roll: 0 },
  { beat: 19.8, at: [-66, -20, -752], to: [-28, 8, -650], fov: 68, roll: 0.04 },
  // One of them lands an arm's length in front of the lens and goes over it.
  { beat: 21.05, at: [-52, -30, -732], to: [-45, -17, -672], fov: 76, roll: -0.08 },
  { beat: 22.5, at: [18, -31, -872], to: [0, 34, -660], fov: 70, roll: 0 },
  { beat: 24, at: [20, -32, -910], to: [0, 46, -670], fov: 72, roll: 0.04 },
  { beat: 26, at: [6, -26, -950], to: [0, 66, -700], fov: 70, roll: -0.04 },
  { beat: 28, at: [0, -20, -990], to: [0, 76, -720], fov: 58, roll: 0 },
  { beat: 30, at: [0, -10, -1000], to: [0, 82, -720], fov: 58, roll: 0 },
  { beat: 31.4, at: [0, 66, -890], to: [0, 92, -650], fov: 62, roll: 0 },
  { beat: 33, at: [0, 92, -760], to: [0, 92, -560], fov: 70, roll: 0 },
];

/** From the headliner to the camera that rides the pipe with it. */
const OVER = new THREE.Vector3(9, 6.5, 16);

export const saver: MakeAct = (kit) => {
  const { soft, host } = kit;
  const scene = new THREE.Scene();
  const air = atmosphere(MORNING, soft);
  const sky = firmament(host.renderer, air);
  const route = flight(KEYS);
  const plan = lanes(host.workers);
  const near = new THREE.Vector3();
  const step = new THREE.Vector3();
  const seen = new THREE.Vector3();
  /** Where on its path the camera is. */
  const pushed = (beat: number) => (soft ? beat : surge(beat, 0.45));
  const show = street(route, pushed);
  const star = hero(route, plan[0], show);
  const chase = (beat: number) => ramp(beat, -1.4, 0.2) * (1 - ramp(beat, 4.8, 6.2));
  const eye = (beat: number, out: THREE.Vector3) => route.at(beat, out).lerp(star.smooth(beat, step).add(OVER), chase(beat));
  const track = Array.from({ length: 60 }, (_, i) => eye(-2 + i * 0.15, new THREE.Vector3()));
  const lead = HERO_PIPE.points.slice(1).flatMap((p, i) => [0.25, 0.5, 0.75, 1].map((k) => HERO_PIPE.points[i].clone().lerp(p, k)));
  const pipes = pipework(
    lattice({
      random: seeded(29),
      cell: 4.6,
      min: [-58, -22, -84],
      max: [58, 96, 40],
      count: 96,
      radius: [1.35, 0.85, 1.6, 0.7, 1.15],
      colors: ['#7fe3f5', '#b4e33f', '#fff04a', '#2459d6', '#fbfdff', '#ff5f8f', '#3c9f38', '#7c5cff'],
      from: -9,
      until: 8,
      // Open air down the middle for the camera and the one pipe it follows.
      clear: (at) => track.every((p) => near.copy(p).sub(at).length() > 11) && lead.every((p) => near.copy(p).sub(at).length() > 8),
    }),
    air,
  );
  const grass = sprout(kit.hill, air);
  const beatLength = timeOfBeat(1) - timeOfBeat(0);
  const leadPipe = pipework([HERO_PIPE], air);
  const bore = tunnel(route, 6.4, 8, air);
  const sound = soundtrack(START - 2, START + 9);
  const city = meters(air, sound, host.workers, show.calls);
  const stage = float(air, show, host.workers);
  const cards = cascade(air, host.workers, (beat, out) => route.at(beat, out));
  const light = ribbons(air, cards.plan);
  scene.add(grass.pipes.group, leadPipe.group, light.group, cards.group, city.group, stage.group, sky.mesh, pipes.group, bore.group);
  const env = reflections(host.renderer, { sky: '#1f63dc', horizon: '#a9d8ff', ground: '#2f6fe0', key: '#ffffff' });
  scene.environment = env.texture;
  const key = new THREE.DirectionalLight('#fff1d6', 2.2);
  key.position.set(-30, 60, 40);
  const fill = new THREE.HemisphereLight('#bfe0ff', '#3f7be0', 1.1);
  scene.add(key, fill);
  const grade = look({ bloom: 0.55, bloomThreshold: 1.1, vignette: 0.24, saturation: 1.1 });
  const at = new THREE.Vector3();
  const to = new THREE.Vector3();
  const beatOf = (time: number) => (barAt(time) - START) * 4;

  return {
    id: 'saver',
    scene,
    look: grade,
    update(cue) {
      const beat = beatOf(cue.time);
      if (beat < 20) air.set(MORNING, EVENING, ramp(beat, 6.4, 8));
      else air.set(EVENING, GALA, ramp(beat, 24, BOW.tight));
      // The pipe, then the street, then the cards.
      if (air.even) air.even.value = 0.75 - 0.15 * ramp(beat, 8, 9.5) - 0.6 * ramp(beat, 23, 25);
      sky.uniforms.uRays.value = ramp(beat, 27.6, 28.2) * (0.75 + 0.35 * cue.kick);
      sky.uniforms.uTurn.value = soft ? 0 : beat * 0.35;
      scene.add(kit.performer.group);
      // From here on the camera looks back at the city.
      key.position.set(-30, 60, beat < 16.6 ? 40 : -70);
      const outdoors = beat < OUTGROWN;
      grass.pipes.group.visible = outdoors;
      sky.mesh.visible = !outdoors;
      // The hill brings its own sun.
      key.intensity = outdoors ? 0 : 2.2;
      fill.intensity = outdoors ? 0 : 1.1;
      const { group } = kit.performer;
      if (outdoors) {
        scene.add(kit.hill.group);
        grass.update(cue, beat, beatLength);
        group.visible = beat > 0;
        astride(grass.lead, beat, group.position);
        group.rotation.set(0, 0.35, 0);
        group.scale.setScalar(RIDER);
        kit.performer.update(cue, { move: 'ride', energy: 1 });
      } else {
        if (kit.hill.group.parent === scene) scene.remove(kit.hill.group);
        group.visible = true;
        const turn = star.turn(beat);
        group.position.copy(turn.at);
        group.rotation.set(0, turn.yaw, 0);
        group.scale.setScalar(turn.scale);
        kit.performer.update(cue, turn.act);
      }
      leadPipe.group.visible = !outdoors && beat < 7.4;
      leadPipe.update(beat, cue.kick);
      light.update(beat, cue.kick);
      pipes.group.visible = !outdoors && beat < 7.4;
      bore.group.visible = !outdoors && beat < 9;
      city.group.visible = beat > 7;
      city.update(cue.time, beat, cue.kick, 1, ramp(beat, 27.4, 28) * 0.92);
      stage.group.visible = beat > 7 && beat < 19;
      if (stage.group.visible) stage.update(beat, cue.kick, cue.bass, kit.performer.feet);
      pipes.update(beat, cue.kick);
      cards.group.visible = beat > 7;
      cards.update(beat, cue.kick);
      bore.update(beat, cue.kick);
    },
    camera(cue, camera) {
      const raw = beatOf(cue.time);
      if (raw < OUTGROWN) {
        astride(grass.lead, raw, seen);
        seen.y += 3;
        lens(camera, grass.camera(raw, seen, soft, at, to));
        camera.near = 0.3;
        camera.position.copy(at);
        camera.up.set(0, 1, 0);
        camera.lookAt(to);
        return;
      }
      const beat = pushed(raw);
      lens(camera, route.fov(beat));
      camera.near = 0.3;
      camera.position.copy(eye(beat, at));
      const roll = soft ? 0 : route.roll(beat);
      camera.up.set(Math.sin(roll), Math.cos(roll), 0);
      // Halfway between the headliner itself and its smoothed way, so it swings about the frame at each corner without leaving it.
      star.smooth(beat, seen).lerp(star.place(Math.min(beat, 5.9), step), 0.5);
      seen.y += 3;
      camera.lookAt(route.to(beat, to).lerp(seen, chase(beat)));
    },
    dispose() {
      scene.remove(kit.performer.group, kit.hill.group);
      light.dispose();
      env.dispose();
      sky.dispose();
      sound.dispose();
      release(scene);
    },
  };
};
