import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { colourful } from '../../concert/crowd/crowd';
import { costume, type Pose, Troupe } from '../../whitepill/monuments/troupe';
import { openQuarry } from '../../whitepill/monuments/materials';
import { lens, look, PALETTE, type MakeAct } from '../act';
import { waveReach, WALLPAPER } from '../hill';
import { buildPanes } from '../panes';
import { buildCanyon } from '../panes/canyon';
import { buildDeadTurf, buildSeeds, buildVerge } from '../panes/ground';
import { stride } from '../panes/stride';
import { buildTouching } from '../panes/touch';
import { type Cue, ramp, sung, timeOfBar, timeOfBeat } from '../score';

const CLOSE = 'Close all your windows';
const GRASS = 'Go touch the grass';
const BLISS = 'Bliss is a real place';
const FIRST = (21 - 1) * 4;
const T = {
  grass: timeOfBar(23),
  touch: sung(GRASS, 'touch'),
  lift: sung(GRASS, 'the'),
  green: sung(GRASS, 'grass'),
  last: timeOfBar(25),
  shut: sung(CLOSE, 'windows', 1),
  bliss: sung(BLISS, 'Bliss'),
  place: timeOfBar(27),
  /** He stops, lets go of the laptop, and is on his back by the time the next act starts to show. */
  stops: timeOfBeat(107),
  drops: timeOfBeat(108),
  falls: timeOfBeat(109),
  lands: timeOfBeat(110),
} as const;

/** The last window: as wide as the country behind it, standing between the blade of grass and the hill. */
const LAST = { width: 76, height: 48, z: 80 } as const;
const SEED = { x: 4, z: 150 } as const;
const GIANT = 6;

const { lerp, clamp } = THREE.MathUtils;

/** Over the brow, down the near side, and how big he is against a droid at a desk. */
const BROW = { x: -1.4, z: 3 } as const;
const REST = { x: 2.6, z: 11.5, size: 1.8 } as const;
const HEADING = Math.atan2(REST.x - BROW.x, REST.z - BROW.z);
const RUN = Math.hypot(REST.x - BROW.x, REST.z - BROW.z);
/** Seconds he takes to pull up, over his last step. */
const BRAKE = timeOfBeat(107) - timeOfBeat(106);
const PACE = RUN / (T.stops - T.bliss - 0.1 - BRAKE / 2);
/** Two steps to the beat. */
const STEP = (PACE * BRAKE) / 2;
const STAND: Pose = { neck: [-0.1, 0, 0], armL: [0, 0, -0.12], armR: [0, 0, 0.12], forearmL: [-0.2, 0, 0], forearmR: [-0.2, 0, 0] };
/** Arms out, chin up: the whole of him ready to go over backwards. */
const OPEN: Pose = { neck: [-0.34, 0, 0.08], armL: [-0.25, 0, -1.45], armR: [-0.25, 0, 1.45], forearmL: [-0.15, 0, -0.1], forearmR: [-0.15, 0, 0.1], footL: [0, 0, 0], footR: [0, 0, 0] };
/** Down, one knee up and both hands behind nothing at all. */
const LYING: Pose = { neck: [0.3, 0.25, 0], armL: [-0.1, 0, -1.9], armR: [-0.1, 0, 1.7], forearmL: [-0.3, 0, -0.5], forearmR: [-0.2, 0, 0.3], thighL: [-0.75, 0, 0], shinL: [1.15, 0, 0], thighR: [-0.12, 0, 0.12], shinR: [0.1, 0, 0] };
const PARTS = ['body', 'neck', 'armL', 'armR', 'forearmL', 'forearmR', 'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR'] as const;
function between(a: Pose, b: Pose, k: number): Pose {
  const pose: Pose = { lift: lerp(a.lift ?? 0, b.lift ?? 0, k), eyes: lerp(a.eyes ?? 1, b.eyes ?? 1, k) };
  for (const part of PARTS) {
    const from = a[part] ?? [0, 0, 0];
    const to = b[part] ?? [0, 0, 0];
    pose[part] = [lerp(from[0], to[0], k), lerp(from[1], to[1], k), lerp(from[2], to[2], k)];
  }
  return pose;
}

/** The laptop he brought with him. Its lid claps shut when it lands. */
function buildLaptop(sky: THREE.Texture) {
  const shell = new THREE.MeshStandardMaterial({ color: '#cfd8e4', metalness: 0.85, roughness: 0.28, envMap: sky });
  const screen = new THREE.MeshBasicMaterial({ color: new THREE.Color(PALETTE.sky).multiplyScalar(1.4) });
  const group = new THREE.Group();
  const lid = new THREE.Group();
  const base = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.035, 0.42, 4, 0.016), shell);
  const back = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.42, 0.024, 4, 0.011).translate(0, 0.21, 0), shell);
  const glass = new THREE.Mesh(new RoundedBoxGeometry(0.56, 0.35, 0.004, 3, 0.002).translate(0, 0.215, 0.013), screen);
  lid.position.set(0, 0.018, -0.2);
  base.castShadow = back.castShadow = true;
  lid.add(back, glass);
  group.add(base, lid);
  return {
    group,
    lid,
    dispose() {
      for (const mesh of [base, back, glass]) mesh.geometry.dispose();
      shell.dispose();
      screen.dispose();
    },
  };
}

/** Chorus one. Thousands of windows, one blade of grass, the last window, and what was behind them all along. */
export const windows: MakeAct = async (kit) => {
  const { hill, performer, host, soft } = kit;
  const scene = new THREE.Scene();
  hill.useShadows(host.renderer);
  const canyon = await buildCanyon(FIRST, soft);
  const quarry = openQuarry(host.renderer);
  const touching = buildTouching(quarry.sky);
  const seedAt = new THREE.Vector3(SEED.x, hill.heightAt(SEED.x, SEED.z), SEED.z);
  touching.group.position.copy(seedAt);

  const foot = hill.heightAt(WALLPAPER.position.x, LAST.z) - 1.2;
  const middle = new THREE.Vector3(WALLPAPER.position.x, foot + LAST.height / 2, LAST.z);
  const frame = await buildPanes([{ width: LAST.width, height: LAST.height, room: 'open', named: 'meeting', seed: 0.8 }], 'hero');
  const opening = frame.opening(0);
  const sash = await buildPanes([{ width: opening.width, height: opening.height, room: 'meeting', named: null, unit: 0.55, way: 'slam', glow: 1 }], 'mid');
  const m = new THREE.Matrix4();
  frame.place(0, m.makeTranslation(middle));
  sash.place(0, m.makeTranslation(middle.x + opening.x, middle.y + opening.y, middle.z - 0.8));
  const button = frame.button(0, new THREE.Vector3()).add(middle);

  const turf = buildDeadTurf(seedAt, hill.heightAt);
  const verge = buildVerge(new THREE.Vector3(middle.x, 0, LAST.z), LAST.width, hill.heightAt, soft);
  const seeds = buildSeeds(soft ? 60 : 320);
  const laptop = buildLaptop(quarry.sky);
  const walker = new Troupe(1, await costume(), quarry);
  const outdoors = new THREE.Group();
  outdoors.add(frame.mesh, sash.mesh, touching.group, turf.group, verge.mesh, seeds.mesh, laptop.group, walker.mesh);
  scene.add(canyon.group, outdoors);

  const grade = look({ bloom: 0.5, bloomThreshold: 1.05, vignette: 0.24, saturation: 1.12 });
  const sun = new THREE.Vector3();
  const from = new THREE.Vector3();
  const at = new THREE.Vector3();
  const color = host.workers.find(({ color }) => colourful(color))?.color ?? PALETTE.aqua;
  const rest = new THREE.Vector3(REST.x, hill.heightAt(REST.x, REST.z), REST.z);
  const held = new THREE.Vector3();
  const tread = { at: new THREE.Vector3(), radius: 1 };
  const shade = { at: new THREE.Vector3((BROW.x + REST.x) / 2, rest.y, (BROW.z + REST.z) / 2), reach: 11 };
  const uphill = Math.atan(hill.heightAt(REST.x, REST.z - 0.5) - hill.heightAt(REST.x, REST.z + 0.5));
  laptop.group.scale.setScalar(REST.size / 1.35);

  function runner(cue: Cue) {
    const { time } = cue;
    const until = T.stops - time;
    const left = until > BRAKE ? PACE * (until - BRAKE / 2) : (PACE * Math.max(0, until) ** 2) / (2 * BRAKE);
    const x = REST.x - left * Math.sin(HEADING);
    const z = REST.z - left * Math.cos(HEADING);
    const ground = hill.heightAt(x, z);
    const slope = hill.heightAt(x + Math.sin(HEADING) * 0.5, z + Math.cos(HEADING) * 0.5) - hill.heightAt(x - Math.sin(HEADING) * 0.5, z - Math.cos(HEADING) * 0.5);
    // The far side falls away too gently to hide him, so he climbs out of a dip nobody can see.
    const y = ground - 2.8 * ramp(left, RUN + 0.2, RUN + 3.6);
    const stopping = ramp(time, T.stops - 0.16, T.stops + 0.12);
    const turning = ramp(time, T.stops - 0.1, T.drops - 0.06);
    const open = ramp(time, T.drops - 0.02, T.falls);
    const down = clamp((time - T.falls) / (T.lands - T.falls), 0, 1);
    const drop = down * down;
    const since = Math.max(0, time - T.lands);
    const bounce = time > T.lands ? 0.09 * Math.exp(-since * 7) * Math.abs(Math.sin(since * 15)) : 0;
    let pose = between(stride(-left / STEP, STEP / REST.size, slope), STAND, stopping);
    pose = between(pose, OPEN, open);
    pose = between(pose, LYING, ramp(time, T.lands - 0.16, T.lands + 0.3));
    walker.mesh.visible = left < RUN + 3.6;
    const turn = lerp(HEADING, 0.1, turning);
    walker.set(0, { x, y: y + 0.12 * drop + bounce, z, turn, tilt: (uphill - 1.42) * drop + bounce, size: REST.size, color }, pose);
    walker.commit();
    seeds.update(held.set(x, y, z - 0.7), time - T.lands + 0.04);
    tread.at.set(x, y, z - 1.1 * drop);
    tread.radius = lerp(0.75, 1.25, drop);

    const fall = Math.max(0, time - T.drops);
    const landed = 0.3;
    const k = clamp(fall / landed, 0, 1);
    const lies = hill.heightAt(x - 1.27, z + 0.47) + 0.13;
    const side = held.set(Math.cos(turn) * -0.56, 0, Math.sin(turn) * 0.56);
    laptop.group.visible = walker.mesh.visible;
    laptop.group.position.set(lerp(x + side.x, x - 1.27, k), lerp(y + 0.83, lies, k * k), lerp(z + side.z, z + 0.47, k));
    laptop.group.rotation.set(lerp(0.1, 0.12 + uphill, k), turn + 0.5 * k, lerp(1.45, 0.08, k), 'YXZ');
    // Shut under his arm, thrown open as he lets go, and clapped shut for good.
    laptop.lid.rotation.x = Math.PI / 2 - 1.5 * Math.sin(clamp(fall / (landed + 0.1), 0, 1) * Math.PI);
  }

  function outside(cue: Cue) {
    const { time } = cue;
    runner(cue);
    const age = (time - T.lift) * 1.35;
    const green = age > 0 ? waveReach(age) * (1 + age * age) : 0;
    hill.update(cue, {
      hour: 1,
      wind: 0.5,
      clouds: 0.62,
      grown: time > T.last ? 1 : 0,
      sprouts: [{ at: seedAt, radius: green }],
      touches: time < T.last ? [{ at: seedAt, radius: 0.05, age }] : [],
      stood: walker.mesh.visible ? tread : undefined,
      shadow: time < T.last ? undefined : shade,
    });
    sun.copy(hill.sun.position).sub(hill.sun.target.position).normalize();
    touching.group.visible = time < T.last;
    frame.mesh.visible = sash.mesh.visible = time >= T.last;
    touching.update(cue, T.touch, T.lift, sun);
    turf.update(time < T.last ? green : Infinity, sun);
    verge.mesh.visible = time >= T.last;
    verge.update(time - T.shut - 0.4, time);

    // Two hops to warm up, and the third goes home.
    const beats = [T.last, timeOfBeat(97), T.shut];
    let press = 0;
    for (const beat of beats) press = Math.max(press, ramp(time, beat - 0.05, beat) * (1 - ramp(time, beat + 0.08, beat + 0.3)));
    frame.close(0, 0, press);
    sash.close(0, clamp((time - T.shut) / 0.62, 0, 1));
    for (const panes of [frame, sash]) {
      panes.light({ sun, fog: 0.0016 });
      panes.update(cue);
    }
    performer.group.visible = time >= T.last - 0.01;
    performer.group.scale.setScalar(GIANT);
    performer.group.position.set(button.x - 1, foot + LAST.height, LAST.z - 1.6);
    performer.group.rotation.set(0, -0.35, 0);
    performer.update(cue, { move: time < T.shut + 0.5 ? 'jump' : 'present', was: 'jump', blend: ramp(time, T.shut + 0.4, T.shut + 0.8), energy: 1, sun: 1 });
  }

  return {
    id: 'windows',
    scene,
    look: grade,
    update(cue) {
      const inside = cue.time < T.grass;
      canyon.group.visible = inside;
      outdoors.visible = !inside;
      if (inside) {
        scene.fog = null;
        scene.remove(hill.group, performer.group);
        canyon.update(cue);
      } else {
        scene.fog = hill.fog;
        scene.add(hill.group, performer.group);
        outside(cue);
      }
    },
    camera(cue, camera) {
      const { time } = cue;
      if (time < T.grass) {
        canyon.camera(cue, camera);
        return lens(camera, 52);
      }
      if (time < T.last) {
        const up = soft ? 0 : ramp(time, T.lift, T.last + 0.6);
        const high = up * up;
        // Looking away from the hill: it stays a secret until the last window is shut.
        camera.position.set(seedAt.x + 0.06 + 0.6 * high, seedAt.y + 0.07 + 9 * high, seedAt.z - 0.27 - 9 * high);
        at.set(seedAt.x + 0.03, seedAt.y + 0.05, seedAt.z);
        from.set(seedAt.x, seedAt.y - 2, seedAt.z + 60);
        camera.lookAt(at.lerp(from, ramp(time, T.lift, T.green + 0.5) * (soft ? 0 : 1)));
        camera.near = 0.01;
        return lens(camera, 34);
      }
      if (time < timeOfBeat(97)) {
        camera.position.set(middle.x - 6, foot + 5, LAST.z + 82);
        camera.lookAt(middle.x, foot + 23, LAST.z);
        return lens(camera, 48);
      }
      if (time < T.shut) {
        const k = ramp(time, timeOfBeat(97), T.shut);
        camera.position.set(button.x - 9, button.y - 7, LAST.z + lerp(36, 32, soft ? 0 : k));
        camera.lookAt(button.x - 4, button.y + 3.5, LAST.z);
        return lens(camera, 40);
      }
      // Straight through the frame and out the other side, to a picture that holds still until somebody runs into it.
      const push = soft ? (time < T.bliss ? 0 : 1) : ramp(time, T.shut + 0.55, T.place);
      from.set(middle.x, foot + 11, LAST.z + 50);
      camera.position.lerpVectors(from, WALLPAPER.position, push);
      at.set(middle.x, middle.y - 11, 0).lerp(WALLPAPER.target, push);
      // Closing by the same share of the distance each moment, so he grows evenly.
      const near = (1 - 0.15 ** ramp(time, timeOfBeat(103), T.drops + 0.2)) / 0.85;
      from.set(rest.x + 1.2, rest.y + 1.5 + (soft ? 0 : 1.2 * ramp(time, T.drops, T.lands + 0.3)), rest.z + 8.6);
      camera.position.lerp(from, near);
      from.set(rest.x + 0.5, rest.y + 0.85, rest.z);
      // Aim along the line of sight, not at a point sliding over sixty metres of hill.
      at.sub(camera.position).normalize();
      from.sub(camera.position).normalize();
      camera.lookAt(at.lerp(from, near).normalize().add(camera.position));
      lens(camera, lerp(54, WALLPAPER.fov, push));
    },
    dispose() {
      scene.remove(hill.group, performer.group);
      canyon.dispose();
      touching.dispose();
      turf.dispose();
      verge.dispose();
      seeds.dispose();
      laptop.dispose();
      frame.dispose();
      sash.dispose();
      walker.dispose();
      quarry.dispose();
      scene.clear();
    },
  };
};
