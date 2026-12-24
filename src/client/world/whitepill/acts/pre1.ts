import * as THREE from 'three';
import { lens, look, PALETTE, release, type MakeAct } from '../act';
import { buildClock, buildReply } from '../clockout/clock';
import { buildOffice } from '../clockout/office';
import { AT } from '../clockout/times';
import { deliver } from '../monuments/assets';
import { flurry } from '../monuments/flurry';
import { ease, ring, track } from '../monuments/motion';
import { timeOfBar } from '../score';
import { mix } from '../stage/kit';

const bar = timeOfBar;

type Shot = { until: number; move: ReturnType<typeof track> };
const SHOTS: readonly Shot[] = [
  {
    // From between the ears, up a clock with a minute left on it.
    until: AT.relief - 0.1,
    move: track([
      { at: bar(32.25), from: [-5, 1.7, 50], to: [0, 15, -10], fov: 46 },
      { at: AT.world, from: [-2.5, 1.5, 41], to: [0, 16.5, -10], fov: 50 },
      { at: AT.youre, from: [-1, 1.5, 38], to: [2, 17, -8], fov: 54 },
      { at: AT.absolutely + 0.1, from: [0, 2.6, 46], to: [0, 12.5, 0], fov: 48 },
      { at: AT.right, from: [0, 3.4, 43], to: [0, 12.5, 0], fov: 46 },
      { at: AT.office - 0.3, from: [1, 6, 48], to: [0, 13, -4], fov: 46 },
      { at: AT.office + 0.9, from: [4, 21, 66], to: [-3, 10, -4], fov: 44 },
      { at: AT.relief - 0.1, from: [5, 23, 62], to: [-2, 11, -6], fov: 43 },
    ]),
  },
  {
    // Up at the dial for the nine and the five, then down with them.
    until: AT.tonight - 0.02,
    move: track([
      { at: AT.relief - 0.1, from: [5, 14, 16], to: [-0.5, 18.4, -7], fov: 44 },
      { at: AT.nine, from: [3.5, 14, 13], to: [-1, 18, -7], fov: 46 },
      { at: AT.five, from: [2, 8, 19], to: [0, 12.4, -7], fov: 52 },
      { at: AT.tonight, from: [1, 2.2, 25], to: [-0.6, 4.4, -4], fov: 54 },
    ]),
  },
  {
    // Out through the field as the office leaves it, to where the crowd is gathering.
    until: Infinity,
    move: track([
      { at: AT.tonight - 0.02, from: [3, 2, 44], to: [0, 15, -6], fov: 50 },
      { at: bar(37), from: [0, 2.2, 56], to: [0, 24, -6], fov: 54 },
      { at: bar(38), from: [-8, 3, 80], to: [0, 30, -6], fov: 50 },
      { at: bar(39), from: [-7, 1.6, 66], to: [0, 13, 0], fov: 46 },
    ]),
  },
];
const HELD: Record<number, number> = { 0: AT.right, 1: AT.five, 2: bar(37.5) };

const STAGE = [-52, -39, -26, -13, 0, 13, 26, 39, 52].map((x) => ({ x, z: x === 0 ? 2 : -6, radius: x === 0 ? 13 : 11 }));
const FLOOR = [-23, -11, 11, 23].map((x) => ({ x, z: 18.5, radius: 14 }));

export const pre1: MakeAct = async (kit) => {
  const scene = new THREE.Scene();
  scene.fog = kit.colony.fog;
  kit.colony.useShadows(kit.host.renderer);
  const assets = await deliver(kit.host.renderer, ['clock', 'bubble', 'office']);
  const { quarry } = assets;
  const clock = buildClock(assets);
  const reply = buildReply(assets);
  const staff = kit.host.workers.length ? kit.host.workers.map((w) => w.color) : [PALETTE.poppy, PALETTE.sky, PALETTE.wheat, PALETTE.mint];
  const office = buildOffice(assets, staff);
  const embers = flurry(quarry, { shape: 'spark', count: 420, colors: ['#ff5a1c', '#ff2a10', '#ffb04a'], box: [90, 3, 60], size: 0.13, throw: [1.5, 2], fall: -3.4, over: 5, loop: 5, seed: 1159 });
  const cards = flurry(quarry, { shape: 'paper', count: 260, colors: ['#e8dcc0', '#d9c9a4', PALETTE.wheat], box: [46, 3, 24], size: 0.55, throw: [5, 16], fall: 1.4, over: 0.8, seed: 17 });
  cards.mesh.position.set(0, 1, 18);
  scene.add(clock.group, reply.group, office.group, embers.mesh, cards.mesh);

  // Their reflections are painted for daylight, so they have to be dimmed with it.
  const shiny = [...clock.skins, ...reply.skins, ...office.skins].map((material) => ({ material, day: material.envMapIntensity }));
  const crown = new THREE.Vector3();
  const middle = new THREE.Vector3();
  const grade = look({ bloom: 0.55, bloomThreshold: 1.05 });
  const dread = new THREE.Color(1, 0.5, 0.4);
  const plain = new THREE.Color(1, 1, 1);
  const on = (time: number) => SHOTS.findIndex((shot) => time < shot.until);

  return {
    id: 'pre1',
    scene,
    look: grade,
    update(cue) {
      scene.add(kit.colony.group, kit.crowd.group);
      const { time, soft } = cue;
      const doom = 1 - ease(time, AT.absolutely - 0.04, soft ? 0.8 : 0.22);
      const night = ease(time, AT.tonight + 0.1, bar(37.75) - AT.tonight);
      const gathering = ease(time, bar(36.9), bar(38.4) - bar(36.9));
      const day = mix(mix(0.92, 0.24, doom), 0.16, night);
      kit.colony.update(cue, {
        day,
        gold: mix(mix(0.8, 1, doom), 0.35, night ** 2),
        wind: mix(0.45, 0.35, night) + 0.4 * doom,
        path: 3.2 * (1 - night),
        clear: [...STAGE, ...FLOOR.map((c) => ({ ...c, radius: c.radius * ease(time, AT.absolutely, 0.5) * (1 - ease(time, bar(37), 2)) }))],
        ripple: { x: 0, z: 8, radius: 8 + 70 * Math.max(0, time - AT.absolutely), strength: 1.6 * ease(time, AT.absolutely, 0.05) * Math.exp(-1.6 * Math.max(0, time - AT.absolutely)) },
        shadow: { x: 0, z: 10, reach: 46 },
      });
      for (const { material, day: full } of shiny) material.envMapIntensity = full * mix(mix(1, 0.3, doom), 0.14, night);
      clock.update(cue, doom, night);
      reply.update(cue);
      office.update(cue, night, clock.crown(time, crown));
      embers.set(time - bar(28), doom);
      cards.set(time - AT.tonight);
      kit.crowd.update(cue, { shape: 'field', present: gathering, hype: 0.35, lights: 0.45 * ease(time, bar(37.25), 1.3), center: middle, clear: 24, glow: 0.12 * night });
      grade.tint.copy(plain).lerp(dread, doom);
      grade.exposure = mix(mix(1, 0.95, doom), 0.88, night);
      grade.saturation = mix(1.12, 1.2, doom);
      grade.vignette = mix(mix(0.24, 0.45, doom), 0.32, night);
      grade.grain = 0.035 - 0.02 * doom;
      grade.split = soft ? 0 : 4 * Math.exp(-9 * Math.max(0, time - AT.absolutely)) * (time > AT.absolutely ? 1 : 0);
    },
    camera(cue, camera) {
      const i = on(cue.time);
      const { move } = SHOTS[i];
      lens(camera, move(cue.soft ? HELD[i] : cue.time, camera));
      if (!cue.soft) camera.position.y += 0.4 * ring(cue.time, AT.absolutely, 34, 8) + 0.12 * ring(cue.time, AT.right, 34, 9);
    },
    dispose() {
      scene.remove(kit.colony.group, kit.crowd.group);
      office.dispose();
      release(scene);
      assets.dispose();
    },
  };
};
