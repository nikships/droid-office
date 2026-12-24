import * as THREE from 'three';
import { colourful } from '../../concert/crowd/crowd';
import { lens, look, release, type MakeAct } from '../act';
import { STRANGERS, unorange } from '../crowd';
import { buildCircle, buildMeteors, through, type View } from '../city/circle';
import { droidWhole } from '../city/droid';
import { buildHeavens } from '../city/heavens';
import { buildLast } from '../city/last';
import { moonlit } from '../city/moonlit';
import { buildOffice } from '../city/office';
import { buildPark } from '../city/park';
import { FIRST_OUT, KERB, lawnAt, STOREY } from '../city/plan';
import { buildSkyline } from '../city/towers';
import { ramp, sung, timeOfBar, type Cue } from '../score';
import { breathe } from '../../concert/turns';

const START = 53;
const T = {
  go: sung('Go touch', 'Go', 1),
  touch: sung('Go touch', 'touch', 1),
  grass: sung('Go touch', 'grass', 1),
  close: sung('Close all', 'Close', 3),
  windows: sung('Close all', 'windows', 3),
  bliss: sung('Bliss is', 'Bliss', 1),
  real: sung('Bliss is', 'real', 1),
  place: sung('Bliss is', 'place', 1),
  lawn: timeOfBar(55.5),
  wide: timeOfBar(56),
  giant: timeOfBar(57),
  up: timeOfBar(58.25),
  end: timeOfBar(61),
};
/** Metres tall: head and shoulders with the towers. */
const GIANT = 150 / 1.8;
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const DUSK = { air: new THREE.Color(0.12, 0.2, 0.52), high: new THREE.Color(0.012, 0.042, 0.23) };
const NIGHT = { air: new THREE.Color(0.008, 0.022, 0.06), high: new THREE.Color(0.0015, 0.004, 0.015) };

export const city: MakeAct = async ({ host, performer, crowd, soft }) => {
  const scene = new THREE.Scene();
  const uniforms: Record<string, THREE.IUniform> = {
    uBeat: { value: 0 },
    uTime: { value: 0 },
    uKick: { value: 0 },
    /** How much of the city is lit. */
    uTown: { value: 1 },
    uStars: { value: 0 },
    uDusk: { value: 1 },
    uAir: { value: DUSK.air.clone() },
    uHigh: { value: DUSK.high.clone() },
    uLamps: { value: [0, 0] },
    uFlies: { value: 0 },
    uLoose: { value: 0 },
    /** Whether the first window looks into the modelled room. */
    uHole: { value: 0 },
    uShoes: { value: 0 },
    uMiddle: { value: new THREE.Vector3() },
    /** Height of the frame in pixels. */
    uTall: { value: 1000 },
  };
  const heavens = buildHeavens(host.renderer, uniforms);
  await breathe();
  const skyline = buildSkyline(uniforms);
  await breathe();
  const park = buildPark(uniforms);
  await breathe();
  const last = buildLast(uniforms);
  const colors = [...host.workers.map(({ color }) => color).filter(colourful), ...STRANGERS].map(unorange);
  await breathe();
  const droid = droidWhole();
  await breathe();
  const office = buildOffice(droid, colors[0]);
  office.group.position.set(skyline.first.x, skyline.first.y - STOREY / 2, skyline.first.z);
  const shell = moonlit(performer.group);
  const rim = new THREE.Color();
  await breathe();
  const circle = buildCircle(droid, colors);
  // The light that got out of the last window goes over on "real"; the rest follow on the bars.
  const meteors = buildMeteors([
    { from: [-0.42, 0.46], to: [0.66, -0.02], at: T.real - 0.04, long: 0.75, size: 1 },
    { from: [0.3, 0.7], to: [0.72, 0.18], at: timeOfBar(59.75), long: 0.4, size: 0.4 },
    { from: [-0.1, 0.42], to: [-0.6, -0.12], at: timeOfBar(60), long: 0.5, size: 0.55 },
    { from: [-0.42, 0.5], to: [-0.08, 0.06], at: timeOfBar(60.5), long: 0.35, size: 0.35 },
    { from: [0.42, 0.55], to: [-0.12, -0.2], at: timeOfBar(60.75), long: 0.5, size: 0.6 },
  ]);
  const sky = new THREE.HemisphereLight('#ffffff', '#20301c', 1);
  const galaxy = new THREE.DirectionalLight('#a9c6ff', 0);
  galaxy.position.copy(heavens.heart).multiplyScalar(100);
  const lamps = [0, 1, 2].map(() => new THREE.PointLight('#ffb060', 0, 60, 1.6));
  const candle = new THREE.PointLight('#ffc070', 0, 260, 1.1);
  const grade = look();
  scene.add(skyline.mesh, heavens.group, park.group, last.window, last.spark, office.group, circle.group, meteors.mesh, shell.group, sky, galaxy, candle, ...lamps);

  const grip = new THREE.Vector3();
  const spot = new THREE.Vector3();
  const pinch = new THREE.Vector3();
  const target = new THREE.Vector3();
  const rise = new THREE.Vector3();
  const kerbside = new THREE.Vector3(-9, 0.3, KERB - 4);
  let sparked = 0;
  const view: View = { at: new THREE.Vector3(), quaternion: new THREE.Quaternion(), fov: 64, aspect: 1.6 };
  const facing = new THREE.Euler();
  /** On your back in the grass, feet to the avenue. */
  const lying = (cue: Cue) => {
    const k = cue.soft ? 4 : local(cue) - 21;
    view.at.set(0, 0.42 + lawnAt(0, 1.9), 1.9);
    view.quaternion.setFromEuler(facing.set(1.4 - 0.12 * (1 - ramp(k, 0, 3)), 0, 0.012 * k - 0.06, 'YXZ'));
    view.fov = 64 - 0.35 * k;
    const { width, height } = host.remaster.sizes().render;
    view.aspect = width / height;
    return view;
  };
  const local = (cue: Cue) => cue.beat - (START - 1) * 4;
  const shot = (time: number) => (time < T.lawn ? 0 : time < T.wide ? 1 : time < T.giant ? 2 : time < T.up ? 3 : 4);

  return {
    id: 'city',
    scene,
    look: grade,
    update(cue) {
      const { time } = cue;
      const beat = local(cue);
      const on = shot(time);
      scene.add(crowd.group, performer.group);
      const { height } = host.remaster.sizes().render;
      // Every beat a little less of the city, and so a little more of the sky.
      const gone = Math.max(0, beat - FIRST_OUT - 0.5);
      const stepped = (Math.floor(gone) + ramp(gone - Math.floor(gone), 0, 0.35)) / 5;
      const town = Math.max(0, 1 - stepped);
      const dark = 1 - town;
      const out = ramp(time, T.windows, T.windows + 0.12);
      uniforms.uBeat.value = beat;
      uniforms.uTime.value = time;
      uniforms.uKick.value = cue.kick;
      uniforms.uTown.value = town * town;
      uniforms.uDusk.value = 1 - ramp(beat, 2, 8);
      uniforms.uStars.value = 0.9 * dark ** 1.6 + 0.35 * ramp(time, T.windows, T.windows + 0.9);
      uniforms.uAir.value.copy(DUSK.air).lerp(NIGHT.air, ramp(beat, 1, 8));
      uniforms.uHigh.value.copy(DUSK.high).lerp(NIGHT.high, ramp(beat, 1, 8));
      uniforms.uLamps.value[0] = ramp(beat, 8, 11);
      uniforms.uLamps.value[1] = ramp(beat, 11.5, 13);
      // Stepped on, the lawn lets go of its fireflies.
      uniforms.uFlies.value = ramp(time, T.grass - 0.05, T.grass + 0.5);
      uniforms.uLoose.value = Math.max(0, time - T.grass);
      uniforms.uShoes.value = ramp(beat, 8.6, 13.5) * 0.8 + 0.2 * ramp(beat, 7.5, 10);
      uniforms.uTall.value = height;

      // Above the park or away among the stars there is nobody near enough to see the grass.
      const high = on === 4;
      park.blades.visible = on > 0 && !high;
      park.shoes.visible = on === 1;
      park.flies.visible = on > 0 && !high;
      park.group.visible = !high;
      skyline.mesh.visible = !high;
      uniforms.uHole.value = on === 0 ? 1 : 0;
      office.group.visible = on === 0;
      if (on === 0) office.update(beat, { air: uniforms.uAir.value, high: uniforms.uHigh.value }, soft);
      circle.group.visible = meteors.mesh.visible = on === 4;

      const night = ramp(beat, 1, 8);
      sky.color.setRGB(0.5, 0.66, 1);
      sky.intensity = mix(1.5, on === 2 || on === 4 ? 0.8 : 0.55, night);
      galaxy.intensity = (on === 3 ? 0.55 + 2.6 * out : 0.55) * dark;
      const near = [
        [4, KERB + 3],
        [-14, KERB + 1],
        [20, KERB - 6],
      ];
      lamps.forEach((lamp, i) => {
        if (on < 2) lamp.position.set(near[i][0], 4.2, near[i][1]);
        else if (on === 2) lamp.position.set([0, 21, -21][i], 7, [38, 32, 32][i]);
        else lamp.position.set([13, -13, 0][i], 5, [36, 36, 8][i]);
        lamp.intensity = [90, 80, 80][i] * ramp(beat, 9, 11) * (0.9 + 0.35 * cue.kick) * (on === 4 ? 0.7 : 1);
      });

      const present = on === 0 || high ? 0 : 1;
      crowd.update(cue, {
        shape: 'lawn',
        present,
        hype: 0,
        glow: 0,
        clear: on === 4 ? 0.9 : on === 3 ? 4.5 : 3,
        ground: lawnAt,
        lane: on === 1 ? { to: kerbside, radius: 1.2, wide: 2.2 } : undefined,
        kerb: KERB,
        barefoot: 1,
        stroll: { from: on === 1 ? 46 : 26, arrived: on === 1 ? ramp(beat, 7, 15) : on === 2 ? 0.45 + 0.55 * Math.min(1, (beat - 12) / 2.6) : 1 },
        lie: on === 1 ? 0 : on === 2 ? Math.min(1, Math.max(0, (beat - 12.6) / 2.6)) : 1,
      });

      performer.group.visible = shell.group.visible = on >= 3;
      last.window.visible = on === 3;
      if (on === 3) {
        performer.group.position.set(6, -4, -128);
        // He leans in to the window, and back to watch the light go.
        const near = ramp(time, T.close - 0.3, T.windows - 0.1) * (1 - ramp(time, T.windows + 0.15, T.windows + 0.9));
        performer.group.rotation.set(0.02 * near, 0.06 - 0.1 * near, 0.012 * Math.sin((beat * Math.PI) / 4));
        performer.group.scale.setScalar(GIANT);
        // Held by its edge, between finger and thumb, and brought up to the globe to be looked at.
        last.window.position.set(-43, 92 + 1.2 * Math.sin((beat * Math.PI) / 4), -92);
        grip.copy(last.window.position).add(spot.set(12.5, -3, 5));
        // One finger, held back and then flicked at it on the word, as at a switch.
        const flick = ramp(time, T.windows - 0.14, T.windows);
        const wick = last.window.position.clone().add(spot.set(mix(24, 13, flick), mix(-12, -9, flick), mix(40, 26, flick)));
        const heart = heavens.heart.clone().normalize().multiplyScalar(500);
        performer.update(cue, {
          move: 'idle',
          energy: 0.6,
          sing: false,
          night: 1,
          storm: 0,
          room: 0.05 + 0.04 * out,
          gaze: pinch.copy(last.window.position).lerp(heart, ramp(time, T.windows + 0.05, T.windows + 0.75)),
          touch: [
            { hand: 'right', at: grip, amount: 1, point: 0.25 },
            { hand: 'left', at: wick, amount: near, point: 1, palm: 0.5 },
          ],
        });
      }
      shell.update({
        behind: spot.copy(heavens.heart).setY(0.75).setX(0.75).normalize(),
        edge: rim.setRGB(0.55, 0.85, 1.5).multiplyScalar((on === 3 ? 1.2 + 1 * out : 0.8) * dark),
        lamp: last.window.position,
        warm: on === 3 ? 1 - out : 0,
        solid: 0.62,
        standing: on === 3,
      });
      if (on === 4) {
        const { real } = T;
        lying(cue);
        circle.update(view, beat - 21.1, time - real, uniforms.uStars.value, soft);
        meteors.update(view, time);
        performer.group.scale.setScalar(1);
        grip.copy(circle.seat(performer.group, view, beat - 21.1, 1.6));
        // Follow it across, and stay pointing at where it went.
        const over = ramp(time, real, real + 0.6);
        spot.subVectors(grip, view.at);
        grip.add(through(view, mix(-0.2, 0.3, over), mix(0.5, 0.1, over), target).multiplyScalar(0.25));
        performer.update(cue, { move: 'idle', energy: 0.25, sing: false, night: 1, storm: 0, room: 0.12, gaze: grip, touch: { hand: 'left', at: grip, amount: ramp(beat, 22.2, 23.4), point: 1 } });
      }
      last.window.rotation.set(0.1, 0.12, 0.04 * Math.sin((beat * Math.PI) / 4));
      last.window.scale.setScalar(24);
      const lit = 1 - out;
      candle.position.copy(last.window.position).add(spot.set(-3, 0, 22));
      candle.intensity = on === 3 ? 900 * lit : 0;

      // Put out, the light gets away: up from between two fingers, and on up into the sky, where it stays.
      const flight = ramp(time, T.windows + 0.05, T.place);
      rise.set(-43, 92, -88);
      spot
        .copy(heavens.heart)
        .lerp(target.set(0, 1, -0.05), 0.62)
        .normalize()
        .multiplyScalar(1400);
      sparked = flight ** 2.2;
      last.update(lit, beat, { size: on === 4 ? 0.2 + 0.1 * ramp(time, T.bliss, T.real) : 0.12, glow: out * (on === 4 ? 1 - ramp(time, T.real - 0.02, T.real + 0.05) : 0.8) });

      grade.exposure = 1;
      grade.bloom = 0.75;
      grade.bloomThreshold = 0.95;
      grade.vignette = 0.22;
      grade.saturation = 1.1;
    },
    camera(cue, camera) {
      const { time } = cue;
      const beat = cue.soft ? Math.floor(local(cue) / 4) * 4 + 2 : local(cue);
      const at = camera.position;
      switch (shot(time)) {
        case 0: {
          // Out of one window until there is a city round it.
          const k = ramp(beat, 2, 5.5) ** 1.8;
          const { first } = skyline;
          at.set(mix(first.x + 0.42 - 0.05 * beat, 0, k), mix(first.y - 0.02, 64, k), mix(first.z + 3.25 + 0.12 * beat, 78 + 1.4 * (beat - 4), k));
          target.set(mix(first.x + 0.02, 0, k ** 0.9), mix(first.y - 0.08, 92 + 1.6 * Math.max(0, beat - 3), k), first.z - 1);
          camera.lookAt(target);
          lens(camera, mix(38, 58, k));
          break;
        }
        case 1: {
          const k = beat - 10;
          at.set(2.6 - k * 0.45, 0.95, KERB + 1.25);
          camera.lookAt(-9, -0.9, KERB - 1.6);
          lens(camera, 40);
          break;
        }
        case 2: {
          const k = ramp(beat, 11.5, 17);
          at.set(mix(5, -3, k), mix(3.4, 11.5, k), mix(34, 47, k));
          camera.lookAt(0, mix(3, 9.5, k), mix(-6, -20, k));
          lens(camera, 50);
          break;
        }
        case 3: {
          const k = ramp(beat, 15.5, 21.5);
          at.set(mix(-7, -5, k), 2.3, mix(38, 33, k));
          camera.lookAt(-7, mix(64, 70, k), -128);
          lens(camera, 46);
          break;
        }
        default: {
          lying(cue);
          at.copy(view.at);
          camera.quaternion.copy(view.quaternion);
          lens(camera, view.fov);
        }
      }
      uniforms.uMiddle.value.set(at.x, 0, at.z).addScaledVector(target.set(0, 0, -1).applyQuaternion(camera.quaternion).setY(0), shot(time) === 4 ? 4 : 9);
      last.window.lookAt(at);
      if (shot(time) === 4)
        last.spark.position
          .copy(through(view, -0.42, 0.46, target))
          .multiplyScalar(900)
          .add(at);
      else last.spark.position.copy(rise).lerp(spot.add(at), sparked);
    },
    standing(cue) {
      return local(cue) < 12 ? null : { position: new THREE.Vector3(0, lawnAt(0, 30), 30), facing: new THREE.Vector3(0, 40, -100), radius: 40, gravity: 4 };
    },
    dispose() {
      scene.remove(crowd.group, performer.group);
      performer.group.visible = true;
      heavens.dispose();
      release(scene);
    },
  };
};
