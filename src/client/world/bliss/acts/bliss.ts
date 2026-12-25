import * as THREE from 'three';
import { clamp01, mix, pop } from '../../whitepill/stage/kit';
import { lens, look, type MakeAct } from '../act';
import type { Gathering } from '../crowd';
import { WALLPAPER, waveReach, type Touch, type Weather } from '../hill';
import { STRIDE } from '../performer';
import { beatAt, cueAt, ramp, sung, timeOfBar, timeOfBeat, type Cue } from '../score';
import { buildBall } from '../toys/ball';
import { buildFlowers } from '../toys/flowers';
import { buildKites, flyers } from '../toys/kites';
import { buildOffice } from '../toys/office';
import { buildSeedling } from '../toys/seedling';
import { buildSlide } from '../toys/slide';
import { buildSwing } from '../wire/swing';
import { breathe, patiently } from '../../concert/turns';

const T = {
  start: timeOfBar(79),
  touch: sung('Go touch', 'touch', 2),
  grass: sung('Go touch', 'grass', 2),
  kites: timeOfBar(81),
  close: sung('Close all', 'Close', 5),
  dance: timeOfBar(83),
  slide: timeOfBar(85),
  swing: timeOfBar(86),
  kneel: timeOfBar(87),
  go: sung('Go touch', 'Go', 3),
  touch2: sung('Go touch', 'touch', 3),
  plant: sung('Go touch', 'grass', 3),
  bloom: timeOfBar(89),
  shut: sung('Close all', 'windows', 7),
  home: timeOfBar(91),
  place: sung('Bliss is', 'place', 3),
  end: timeOfBar(93),
};
/** On the hill the headliner is this many times its own size: twenty-five metres. */
const GIANT = 14;
/** How far it leans when it is down on its knees. */
const BOW = 0.9;
/** Swings once to a bar: pushed off on one, furthest out on three. */
const SWAY = 0.62;
/** The headliner beside the swing, and at the end, when it is the size of the door it stands in. */
const PUSHER = 1.55;
const HOST = 1.9;

export const bliss: MakeAct = async (kit) => {
  const { hill, host, soft, performer, ex, crowd } = kit;
  const scene = new THREE.Scene();
  const { heightAt } = hill;
  const on = (x: number, z: number, y = 0) => new THREE.Vector3(x, heightAt(x, z) + y, z);

  const env = hill.reflections(host.renderer, cueAt(T.dance), { hour: 1 }, on(0, 10, 3));
  scene.environment = env.texture;
  scene.environmentIntensity = 0.5;
  scene.fog = hill.fog;
  hill.useShadows(host.renderer);

  await breathe();
  const slide = buildSlide([on(-20, -4, 6.5), on(-13, 1, 6), on(-6, 3, 4.6), on(-3, 10, 3.6), on(-9, 17, 2.8), on(-6, 25, 2), on(2, 31, 1.2)], heightAt);
  // The wind takes them up the hill, and none of them flies between a camera and what it is looking at.
  const sights = [
    [on(8, 33, 0.4), new THREE.Vector3(0.5, 31, -9)],
    [on(8, 33, 0.4), new THREE.Vector3(1, 22, -9)],
    [on(12, 35, 5), new THREE.Vector3(1, 16, 14)],
    [on(12, 35, 5), new THREE.Vector3(3, 11, 15)],
    [new THREE.Vector3(18, 29, 38), new THREE.Vector3(1, 31, -9)],
    [new THREE.Vector3(24, 36, 41), new THREE.Vector3(1, 24, -9)],
    [on(24.7, 17, 0.9), on(20, 15, 1.6)],
    ...[0.1, 0.3, 0.5, 0.7, 0.9].map((s) => {
      const [here, there, way] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      slide.ride(s, here, way);
      slide.ride(s + 0.1, there, way);
      return [here, there];
    }),
  ].map(([from, to]) => new THREE.Line3(from, to));
  const near = new THREE.Vector3();
  await breathe();
  const kites = buildKites(
    flyers(120, new THREE.Vector3(3, 0, 16), 36, heightAt)
      .map((kite) => ({ ...kite, bearing: -1.2 + kite.bearing * 0.7, line: kite.line * 0.8, scale: kite.scale * 1.25 }))
      .filter(({ hand, line, lift, bearing }) => {
        const flown = new THREE.Vector3(Math.cos(lift) * Math.cos(bearing), Math.sin(lift), Math.cos(lift) * Math.sin(bearing)).multiplyScalar(line).add(hand);
        return hand.z > 2 && sights.every((sight) => sight.closestPointToPoint(flown, true, near).distanceTo(flown) > 5.5);
      })
      .slice(0, 26),
    soft,
  );
  await breathe();
  const ball = buildBall(1.7);
  const swing = buildSwing({ heightAt });
  swing.group.position.copy(on(20, 15));
  swing.group.rotation.y = -0.25;
  await breathe();
  const flowers = buildFlowers(soft ? 2600 : 5200, new THREE.Vector3(3, 0, 18), 27, heightAt);
  await breathe();
  const seedling = buildSeedling();
  await breathe();
  const office = buildOffice();
  office.group.position.copy(on(-6, 3, 0.05));
  office.group.rotation.y = 0.16;
  office.group.scale.setScalar(1.9);
  office.group.updateMatrixWorld(true);
  const step = office.group.localToWorld(new THREE.Vector3(1.15, 0.1, 2.12));
  const within = office.group.localToWorld(new THREE.Vector3(0.1, 0.05, 0.1));
  const inward = Math.atan2(within.x - step.x, within.z - step.z) + Math.PI * 2;
  const props = [kites.group, slide.group, ball.mesh, swing.group, flowers.group, seedling.hill, seedling.glass, seedling.clouds, office.group];
  scene.add(...props);

  // The globe is hidden only while this scene draws, because every act shares the one headliner.
  const globe = performer.group.getObjectByName('globe');
  let hollow = false;
  scene.onBeforeRender = () => {
    if (globe && hollow) globe.visible = false;
  };
  scene.onAfterRender = () => {
    if (globe) globe.visible = true;
  };

  const grade = look({ bloom: 0.42, bloomThreshold: 1.05, vignette: 0.22, saturation: 1.1 });
  const first = on(5, 17);
  const second = on(4.5, 17);
  const stage = on(1, -9);
  /** Past everything the hand touches, so the crowd leaves all of that open. */
  const brow = on(3, 4);
  const knees = on(1, -2, -GIANT * 0.52);
  const floor = on(-0.4, 19, -0.06);
  const middle = new THREE.Vector3(1, 0, 6);
  const around = new THREE.Vector3(0.6, 0, 21.6);
  /** Where the middle of the globe is while the headliner kneels. */
  const head = new THREE.Vector3(0, Math.cos(BOW), Math.sin(BOW)).multiplyScalar(1.54 * GIANT).add(knees);
  const [gaze, spot, ahead, aim, held] = Array.from({ length: 5 }, () => new THREE.Vector3());
  const up = new THREE.Vector3(0, 1, 0);
  const pusher = new THREE.Vector3();
  const [left, right] = [new THREE.Vector3(), new THREE.Vector3()];

  const audience = (cue: Cue): Gathering => {
    const { time } = cue;
    if (time >= T.dance && time < T.slide) return { shape: 'ring', present: 1, hype: 1, daylight: 1, center: around, clear: 4.4, sea: 0 };
    const held = (time > T.start && time < T.touch) || (time >= T.kneel && time < T.plant);
    const field = { shape: 'field', present: 1, hype: held ? 0.15 : 1, daylight: 1, center: middle, clear: 13, sea: 60 } as const;
    if (time < T.kites) return { ...field, lane: { to: brow, radius: 7, wide: 15 } };
    if (time < T.dance) return { ...field, lane: { to: stage, radius: 1.9, wide: 9 } };
    if (time < T.swing) return field;
    if (time < T.kneel) return { ...field, lane: { to: swing.group.position, radius: 4, wide: 5 } };
    if (time < T.bloom) return { ...field, lane: { to: brow, radius: 8, wide: 15 } };
    return field;
  };
  for (const time of [T.dance, T.kites]) {
    await breathe();
    await patiently(() => crowd.update(cueAt(time), audience(cueAt(time))));
  }

  function update(cue: Cue) {
    const { time, beat } = cue;
    const lively = soft ? 0.3 : 1;
    scene.add(hill.group, performer.group);
    const wide = time >= T.home;
    const planting = time >= T.kneel && time < T.home;
    const dancing = time >= T.dance && time < T.slide;
    const riding = time >= T.slide && time < T.swing;
    const swinging = time >= T.swing && time < T.kneel;
    const giant = time < T.dance || planting;
    const angle = -SWAY * lively * Math.cos((beat / 4) * Math.PI * 2);
    if (swinging) {
      swing.update(angle);
      swing.group.updateWorldMatrix(true, false);
      // As far behind the seat as its arms are long when the swing is all the way back.
      pusher.copy(swing.group.localToWorld(spot.set(0.35, 0, -2.19 * Math.sin(SWAY * lively) - 1.0)));
      pusher.y = heightAt(pusher.x, pusher.z) - 0.05;
    }

    const touches: Touch[] = [
      { at: first, radius: 1.8, age: time - T.touch, bright: 2.8 },
      { at: first, radius: 1.8, age: time - T.grass, bright: 2.8 },
      { at: second, radius: 2.2, age: time - T.plant, bright: 2.8 },
    ];
    const shadow = dancing ? { at: floor, reach: 14 } : swinging ? { at: swing.group.position, reach: 14 } : riding ? { at: on(-6, 14), reach: 24 } : wide ? { at: on(-4, 6), reach: 26 } : { at: on(2, 10), reach: 36 };
    const weather: Weather = {
      hour: 1,
      wind: 0.65,
      clouds: 0.55,
      touches: touches.filter((t) => t.age >= 0 && t.age < 9),
      shadow,
      lush: wide ? 0.8 : dancing ? 0.35 : 0.42,
      trodden: wide || dancing ? undefined : { at: middle, clear: 13, beyond: 30 },
      stood: dancing ? { at: floor, radius: 0.5 } : swinging ? { at: pusher, radius: 0.6 } : undefined,
    };
    hill.update(cue, weather);

    // The little hill leaves the globe, and the hand goes with it.
    const carried = ramp(time, T.touch2 + 0.15, T.plant);
    held.lerpVectors(head, second, carried);
    held.y += Math.sin(carried * Math.PI) * 1.6;

    const { group } = performer;
    if (giant) {
      const down = planting ? ramp(time, T.kneel - 1, T.kneel + 0.25) * (1 - ramp(time, T.bloom - 0.3, T.bloom + 0.8)) : 1 - ramp(time, T.kites - 0.1, T.kites + 0.7);
      group.position.lerpVectors(stage, knees, down);
      group.rotation.set(BOW * down, 0, 0);
      group.scale.setScalar(GIANT);
      gaze.set(4, 9, 60).lerp(planting ? second : first, down * 0.75);
      if (planting) {
        spot.copy(held).add(ahead.set(2.2, 0.6, -0.6));
        const reach = ramp(time, T.kneel - 0.3, T.touch2) * (1 - ramp(time, T.bloom - 0.5, T.bloom));
        performer.update(cue, { move: 'groove', energy: 1 - down, gaze, sun: 1, touch: { hand: 'left', at: spot, amount: reach } });
      } else {
        spot.copy(first);
        spot.y += 6 * (1 - ramp(time, T.start - 0.1, T.touch));
        performer.update(cue, { move: 'groove', energy: 1 - down, gaze, sun: 1, touch: { hand: 'left', at: spot, amount: 1 - ramp(time, T.kites - 0.3, T.kites + 0.2), point: 0.8 } });
      }
    } else {
      group.scale.setScalar(1);
      if (dancing) {
        group.position.copy(floor);
        group.rotation.set(0, 0.1, 0);
        performer.update(cue, { move: 'groove', energy: 1, sun: 1, gaze: gaze.set(1, floor.y + 1.2, 30) });
      } else if (riding) {
        slide.ride(rideAt(time), spot, ahead);
        group.position.copy(spot);
        group.rotation.set(0, Math.atan2(ahead.x, ahead.z), 0);
        performer.update(cue, { move: 'ride', energy: 1, sun: 1 });
      } else if (swinging) {
        group.position.copy(pusher);
        group.rotation.set(0, -0.4, 0);
        group.scale.setScalar(PUSHER);
        // Both hands meet it on its way back, and stay on it until it has left.
        const round = (beat + 2) % 4;
        const shove = ramp(round, 1.1, 1.7) * (1 - ramp(round, 2.7, 3.1));
        const hold = (at: THREE.Vector3, x: number) => swing.group.localToWorld(at.copy(swing.seat).add(ahead.set(x, 0.95 * Math.cos(angle), -0.95 * Math.sin(angle) - 0.2)));
        swing.group.localToWorld(spot.copy(swing.seat)).y += 1.1;
        performer.update(cue, {
          move: 'idle',
          energy: 0.8,
          sun: 1,
          gaze: spot,
          touch: [
            { hand: 'left', at: hold(left, 0.3), amount: shove },
            { hand: 'right', at: hold(right, -0.3), amount: shove },
          ],
        });
      } else {
        // At the door as it opens, a wave on the last word, and in at the pace its feet keep.
        const since = beat - beatAt(T.place);
        const walked = Math.max(0, since - 2.3) * STRIDE * HOST;
        group.scale.setScalar(HOST);
        group.position.lerpVectors(step, within, clamp01(walked / step.distanceTo(within)));
        group.rotation.set(0, mix(office.group.rotation.y, inward, ramp(since, 1.9, 2.6)), 0);
        const wag = 0.15 * lively * Math.sin(since * Math.PI * 2);
        spot
          .set(-0.5 + wag, 1.66 - Math.abs(wag) * 0.3, 0.12)
          .multiplyScalar(HOST)
          .applyAxisAngle(up, group.rotation.y)
          .add(group.position);
        performer.update(cue, {
          move: 'walk',
          was: 'idle',
          blend: ramp(since, 2, 2.5),
          energy: 0.6,
          sun: 1,
          gaze: since < 2 ? WALLPAPER.position : undefined,
          touch: { hand: 'right', at: spot, amount: ramp(since, -0.35, 0.1) * (1 - ramp(since, 1.7, 2.2)) },
        });
      }
    }

    // The ex, forgiven: beside the giant, beside the dancer, then on the swing.
    if (wide || riding) ex.group.removeFromParent();
    else {
      scene.add(ex.group);
      if (swinging) {
        ex.group.scale.setScalar(1.5);
        // It leans with the ropes, so it stays on the seat.
        spot.copy(swing.seat).add(ahead.set(0, Math.cos(angle), -Math.sin(angle)).multiplyScalar(1.42));
        ex.group.position.copy(swing.group.localToWorld(spot));
        ex.group.rotation.set(-angle, 0.35, 0, 'YXZ');
        ex.update(cue, { mood: 'swoon', energy: 0.8 });
      } else if (dancing) {
        ex.group.scale.setScalar(1.6);
        ex.group.position.copy(on(1.5, 18.7, 2.15 + 0.12 * cue.kick * lively));
        ex.group.rotation.set(0, -0.15, 0, 'XYZ');
        ex.update(cue, { mood: 'dance', energy: 1 });
      } else {
        ex.group.scale.setScalar(GIANT * 1.15);
        ex.group.position.copy(on(planting && time < T.bloom ? -23 : -17, -12, GIANT * 1.35));
        ex.group.rotation.set(0, 0.2, 0, 'XYZ');
        ex.update(cue, { mood: 'dance', energy: 1 });
      }
    }
    swing.group.visible = swinging;
    slide.group.visible = riding;

    // Two windows to a beat are thrown open as kites, and on the last "windows" every one of them is shut.
    const beats = (time - T.close) / (timeOfBeat(1) - timeOfBeat(0));
    kites.group.visible = !wide && !dancing;
    kites.update(cue, { wind: 0.8, shadows: time >= T.bloom, out: (i) => Math.min(clamp01((beats - i * 0.16) / 3.4), 1 - clamp01((time - T.shut - i * 0.03) / 0.5)) });

    ball.mesh.visible = !wide && !riding && !swinging;
    ball.bounce(Math.max(0, beat - (79 - 1) * 4) / 2, on(24, 29), on(23.8, 28.9), 6.5 * lively + 1, heightAt);

    // The globe opens, its weather gets out, and the little hill in it is set down and takes.
    const opened = planting ? ramp(time, T.go, T.touch2 + 0.2) * (1 - ramp(time, T.bloom - 0.6, T.bloom - 0.1)) : 0;
    hollow = opened > 0.001;
    seedling.glass.visible = hollow;
    seedling.glass.position.copy(performer.globe.center);
    seedling.glass.scale.setScalar(performer.globe.radius * GIANT);
    seedling.open(opened);
    seedling.clouds.position.copy(head);
    seedling.clouds.scale.setScalar(performer.globe.radius * GIANT);
    seedling.free(planting && time < T.bloom ? time - T.go - 0.12 : -1);
    const taken = ramp(time, T.plant + 0.12, T.plant + 0.85);
    seedling.hill.visible = hollow && taken < 1;
    seedling.hill.position.copy(held);
    seedling.hill.position.y -= 0.9 * carried + 2.4 * taken;
    const size = GIANT * 0.46;
    const spread = size * (1 + 0.7 * taken);
    seedling.hill.scale.set(spread, size * (1 + 0.25 * Math.sin(clamp01((time - T.plant) / 0.45) * Math.PI)), spread);
    seedling.hill.rotation.y = (time - T.go) * 0.4;
    flowers.update(cue, { at: second, radius: time < T.plant ? 0 : waveReach(time - T.plant), wind: 0.7 });

    office.group.visible = wide;
    office.update({ door: pop(clamp01((time - T.home + 0.15) / 0.45)), lamp: 6 });

    if (wide) crowd.group.removeFromParent();
    else {
      scene.add(crowd.group);
      crowd.update(cue, audience(cue));
    }
    // Eyes that have been in the dark need a moment for the first sky.
    grade.exposure = 1 + (soft ? 0.2 : 0.5) * (1 - ramp(time, T.start, T.start + 0.6));
  }

  function rideAt(time: number) {
    const k = clamp01((time - T.slide) / (T.swing - T.slide));
    return soft ? 0.42 + 0.06 * k : 0.1 + 0.86 * k ** 1.25;
  }

  function camera(cue: Cue, camera: THREE.PerspectiveCamera) {
    const { time } = cue;
    const still = cue.soft;
    const through = (a: number, b: number) => (still ? 0.5 : clamp01((time - a) / (b - a)));
    const ease = (a: number, b: number) => (still ? 0.6 : ramp(time, a, b));
    const shoot = (fov: number) => {
      camera.position.y = Math.max(camera.position.y, heightAt(camera.position.x, camera.position.z) + 0.14);
      camera.up.copy(up);
      camera.lookAt(aim);
      lens(camera, fov);
    };
    if (time < T.kites) {
      // On your back in the grass: all sky, a face the size of a house, and a finger coming down. Then up, to watch the wave go.
      const k = ease(T.touch - 0.15, T.kites);
      camera.position.copy(on(mix(8, 13, k), mix(31, 41, k), mix(0.5, 13, k)));
      aim.set(mix(3.4, 2, k), mix(11.5, 7, k), mix(16, 10, k));
      return shoot(mix(60, 50, k));
    }
    if (time < T.dance) {
      // Down among the dancing feet.
      const k = through(T.kites, T.dance);
      camera.position.copy(on(mix(8.5, 7, k), mix(34, 32.5, k), 0.42));
      aim.set(0, mix(13, 17.5, ease(T.kites, T.kites + 1)), -6);
      return shoot(58);
    }
    if (time < T.slide) {
      // Close, at head height, with everybody right behind.
      const k = through(T.dance, T.slide);
      camera.position.copy(on(mix(-1.2, 2, k), mix(23.2, 22.8, k), 1.7));
      aim.set(0.5, floor.y + 0.95, floor.z);
      return shoot(44);
    }
    if (time < T.swing) {
      const s = rideAt(time);
      slide.ride(s - 0.06, camera.position, ahead);
      camera.position.y += 1.8;
      slide.ride(Math.min(1, s + 0.05), aim, ahead);
      aim.y += 0.85;
      return shoot(66);
    }
    if (time < T.kneel) {
      const k = through(T.swing, T.kneel);
      swing.group.localToWorld(camera.position.set(mix(5, 4.6, k), 0, still ? -1.1 : mix(0.6, 0.1, k)));
      camera.position.y = heightAt(camera.position.x, camera.position.z) + 0.95;
      swing.group.localToWorld(aim.set(0, 1.5, -0.75));
      return shoot(47);
    }
    if (time < T.bloom) {
      const k = ease(T.plant, T.bloom);
      camera.position.copy(on(mix(11, 14, k), mix(33, 40, k), mix(4.2, 9, k)));
      aim.set(3, mix(10.6, 9, k), 15);
      return shoot(52);
    }
    if (time < T.home) {
      // Level with its eyes, looking down on everybody.
      const k = ease(T.bloom, T.home);
      camera.position.set(mix(18, 27, k), mix(28, 38, k), mix(38, 43, k));
      aim.set(1, mix(17, 16, k), -3);
      return shoot(50);
    }
    const settle = still ? 1 : 1 - (1 - clamp01((time - T.home) / (T.end - T.home))) ** 3;
    camera.position.copy(WALLPAPER.position);
    camera.position.z += 5 * (1 - settle);
    aim.copy(WALLPAPER.target);
    return shoot(WALLPAPER.fov);
  }

  return {
    id: 'bliss',
    scene,
    look: grade,
    update,
    camera,
    standing: (cue) => (cue.time < T.home ? { position: on(6, 34), facing: stage, radius: 14, gravity: 5 } : null),
    dispose() {
      if (globe) globe.visible = true;
      ex.group.rotation.order = 'XYZ';
      scene.remove(hill.group, performer.group, ex.group, crowd.group, ...props);
      env.dispose();
      for (const toy of [kites, slide, ball, swing, flowers, seedling, office]) toy.dispose();
    },
  };
};
