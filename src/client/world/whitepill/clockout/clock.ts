import * as THREE from 'three';
import { PALETTE } from '../act';
import type { Assets } from '../monuments/assets';
import { dust } from '../monuments/dust';
import { after, ease, exp, max, PI, ring, sin } from '../monuments/motion';
import { timeOfBar, type Cue } from '../score';
import { clamp01, mix, pop, thud } from '../stage/kit';
import { AT, drift } from './times';

const HOME = new THREE.Vector3(0, 0, -10);
const FLIP = { at: AT.right - 0.05, length: 0.75 };
const LIFT = AT.tonight + 0.45;
const GRAVITY = 42;

/** The clock's own hour: a minute a beat up to 11:59, round to nine, then a whole shift in one breath. */
function hourAt(time: number) {
  let minute = -3;
  for (const [i, bar] of [32.5, 32.75, 33].entries()) minute = mix(minute, i - 2, pop(after(time, timeOfBar(bar), 0.16)));
  // It strains at midnight, and never gets there.
  if (time < FLIP.at) for (const bar of [33.25, 33.5, 33.75]) minute += 0.55 * sin(PI * after(time, timeOfBar(bar), 0.3));
  const doom = 12 + minute / 60;
  const morning = mix(doom, 21, ease(time, FLIP.at, 1.35));
  return mix(morning, 29, ease(time, AT.nine + 0.05, AT.five - AT.nine));
}

type Fall = { name: 'N9' | 'N5'; at: number; out: readonly [x: number, z: number]; up: number; rest: number; spin: number };
const FALLS: readonly Fall[] = [
  { name: 'N9', at: AT.nine, out: [1.3, 11.5], up: 5, rest: 1.35, spin: -5.5 },
  { name: 'N5', at: AT.five, out: [0.7, 13], up: 6, rest: 1.35, spin: 6.5 },
];

/** Height over time of something thrown up from `high`, and how far along its path it is. */
function tumble(since: number, high: number, up: number, floor: number) {
  let t = since;
  let speed = up;
  let base = high - floor;
  let gone = 0;
  for (let bounce = 0; bounce < 4; bounce++) {
    const air = (speed + Math.sqrt(speed * speed + 2 * GRAVITY * base)) / GRAVITY;
    if (t < air) return { y: floor + base + speed * t - (GRAVITY / 2) * t * t, path: gone + t * 0.6 ** bounce };
    gone += air * 0.6 ** bounce;
    speed = (GRAVITY * air - speed) * 0.42;
    t -= air;
    base = 0;
  }
  return { y: floor, path: gone };
}
const landing = (high: number, up: number, floor: number) => (up + Math.sqrt(up * up + 2 * GRAVITY * (high - floor))) / GRAVITY;

/** The doomsday clock, which is the office punch clock with the lights off. */
export function buildClock({ quarry, model, prints }: Assets) {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const skins = {
    Case: quarry.paint({ roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.3, envMapIntensity: 0.45 }),
    Dark: quarry.paint({ color: '#17101a', roughness: 0.9 }),
    Dial: quarry.paint({ roughness: 0.55, envMapIntensity: 0.35 }),
    Ink: quarry.paint({ color: '#1b1220', roughness: 0.4 }),
    Alarm: quarry.paint({ roughness: 0.5 }),
    Brass: quarry.brass(),
    Inlay: quarry.paint({ color: '#2a1420', roughness: 0.6 }),
  };
  const tones = {
    Case: [new THREE.Color('#2b2027'), new THREE.Color('#5fa595')],
    Dial: [new THREE.Color('#a8927a'), new THREE.Color('#e9d9b6')],
    Alarm: [new THREE.Color('#c4141c'), new THREE.Color('#e9a040')],
  } as const;
  const clock = model('clock', skins);
  const part = (name: string) => clock.getObjectByName(name)!;
  clock.position.copy(HOME);
  body.add(clock);
  const falling = FALLS.map((fall) => {
    const node = part(fall.name);
    const from = node.position.clone();
    const high = from.y;
    const puff = dust(quarry, 1.6, 1, 22, 9);
    group.add(puff.mesh);
    return { ...fall, node, from, land: landing(high, fall.up, fall.rest), puff };
  });

  const card = new THREE.Mesh(new THREE.PlaneGeometry(3.7, 6.5).translate(0, -3.25, 0), quarry.paint({ baked: false, map: prints.card, roughness: 0.8, side: THREE.DoubleSide }));
  card.castShadow = true;
  clock.add(card);

  const lamp = new THREE.SpotLight('#ff4a26', 0, 0, 0.6, 0.8, 0);
  lamp.position.set(0, 3, 32);
  lamp.target.position.set(0, 17, -10);
  group.add(lamp, lamp.target);

  return {
    group,
    skins: Object.values(skins).concat(card.material),
    /** Where the balloons are tied, in the world. */
    crown: (time: number, into: THREE.Vector3) => into.set(HOME.x, HOME.y + 32 + drift(time - LIFT, 26, 0.75), HOME.z),
    update(cue: Cue, doom: number, night: number) {
      const { time, soft } = cue;
      const flip = ease(time, FLIP.at, FLIP.length);
      const cheer = soft ? flip : ease(flip, 0.42, 0.16);
      for (const name of ['Case', 'Dial', 'Alarm'] as const) skins[name].color.copy(tones[name][0]).lerp(tones[name][1], cheer);
      skins.Alarm.emissive.set('#ff1a08');
      skins.Alarm.emissiveIntensity = doom * (0.5 + (soft ? 0 : 0.5) * exp(-3 * cue.phase));
      skins.Dial.emissive.set(doom > 0 ? '#ff9a78' : '#ffce86');
      skins.Dial.emissiveIntensity = 0.3 * doom + 2.4 * night;
      lamp.intensity = 1.15 * doom;

      const shiver = soft ? 0 : 0.012 * sin(time * 70) * (ease(time, timeOfBar(33.25), 0.8) * (1 - ease(time, AT.absolutely, 0.1)) + ring(time, AT.five, 1, 5) * 8);
      clock.rotation.set(0, soft ? 0 : flip * PI * 2, shiver);
      const jolt = soft ? 0 : ring(time, AT.absolutely, 26, 7) * 0.5 + sin(PI * flip) * 3.2;
      const risen = drift(time - LIFT, 26, 0.75);
      clock.position.set(HOME.x, HOME.y + max(0, jolt) + risen, HOME.z);
      if (time > LIFT) clock.rotation.z += 0.045 * sin((time - LIFT) * 1.3) * ease(time, LIFT, 1);

      const hour = hourAt(time);
      part('Hour').rotation.z = (-hour / 12) * PI * 2;
      part('Minute').rotation.z = -hour * PI * 2;

      for (const { node, from, at, out, up, rest, spin, land, puff } of falling) {
        const since = time - at;
        const wound = ease(time, at - 0.3, 0.3) * (since < 0 ? 1 : 0);
        node.scale.setScalar(1 + 0.18 * wound + 0.6 * ease(time, at, 0.3));
        if (since <= 0) {
          node.position.copy(from);
          node.rotation.set(0, 0, 0.14 * wound * sin(time * 40) * (soft ? 0 : 1));
        } else {
          const { y, path } = tumble(since, from.y, up, rest);
          const settle = clamp01(since / (land * 1.9));
          node.position.set(from.x + out[0] * path, y - risen - 0.9 * ease(since, land * 1.7, 0.5), from.z + 0.6 + out[1] * path);
          node.rotation.set(-0.42 * settle - 1.05 * ease(since, land * 1.7, 0.5), 0.25 * settle, spin * path * (1 - settle) + 0.22 * settle * Math.sign(spin));
        }
        puff.mesh.position.set(HOME.x + from.x + out[0] * land, 0.6, HOME.z + from.z + 0.6 + out[1] * land);
        puff.set(since - land);
      }

      const out = soft ? ease(time, AT.five, 0.4) : thud(after(time, AT.five + 0.02, 0.34) * 1.6);
      card.visible = out > 0.001;
      // It feeds out of the slot, so only as much of the print shows as has come through.
      card.position.set(0, 7.2, 5.25);
      card.scale.y = out;
      prints.card.repeat.y = out;
      card.rotation.x = 0.05 * ring(time, AT.five + 0.3, 11, 2.4);
    },
  };
}
export type Clock = ReturnType<typeof buildClock>;

/** The reply. It lands on "absolutely" and steps aside once it has made its point. */
export function buildReply({ quarry, model }: Assets) {
  const group = new THREE.Group();
  const skins = {
    Bubble: quarry.paint({ color: PALETTE.poppy, roughness: 0.3, clearcoat: 0.9, clearcoatRoughness: 0.18, envMapIntensity: 0.4 }),
    Letter: quarry.paint({ color: '#fbeed4', roughness: 0.4, envMapIntensity: 0.35 }),
  };
  const kit = model('bubble', skins);
  const take = (name: string) => {
    const node = kit.getObjectByName(name)!;
    node.removeFromParent();
    return node;
  };
  const typing = new THREE.Group();
  const cloud = take('Typing');
  cloud.position.set(0, 0, 0);
  const bead = take('Dot');
  const dots = [-2.5, 0, 2.5].map((x) => {
    const dot = bead.clone();
    dot.position.set(x, 0, 1.35);
    return dot;
  });
  typing.add(cloud, ...dots);
  typing.position.set(13.5, 25.5, 4);
  const words = [
    { node: kit.getObjectByName('Your')!, at: AT.youre - 0.2, x: -6.15, size: 0.86 },
    { node: kit.getObjectByName('Absolutely')!, at: AT.youre - 0.2, x: 4.95, size: 0.86 },
    { node: kit.getObjectByName('Right')!, at: AT.right - 0.06, x: 0, size: 1.08 },
  ];
  for (const { node, x } of words) node.position.x = x;
  const puff = dust(quarry, 25, 7, 54, 4);
  group.add(kit, typing, puff.mesh);
  const floor = 0.5;

  return {
    group,
    skins: Object.values(skins),
    update(cue: Cue) {
      const { time, beat, soft } = cue;
      const thinking = pop(after(time, AT.typing - 0.1, 0.35)) * (1 - ease(time, AT.youre - 0.02, 0.16));
      typing.visible = thinking > 0.001;
      typing.scale.setScalar(max(0.001, thinking));
      typing.rotation.y = -0.2;
      for (const [i, dot] of dots.entries()) dot.position.y = 0.85 * max(0, sin((beat * 1.5 - i * 0.17) * PI * 2)) ** 1.5;

      const drop = soft ? ease(time, AT.absolutely - 0.4, 0.5) : thud(after(time, AT.absolutely - 0.4, 0.42) * 1.6 * 0.625 + max(0, time - AT.absolutely - 0.02) * 1.5);
      const aside = ease(time, AT.office - 0.35, 0.7);
      const hop = sin(PI * after(time, AT.office - 0.35, 0.7)) * 7;
      const gone = time - AT.tonight - 0.2;
      kit.visible = time > AT.absolutely - 0.45 && gone < 4;
      kit.position.set(mix(0, -31, aside), floor + mix(62, 0, drop) + hop + drift(gone, 17, 0.8), mix(11, -7, aside));
      kit.rotation.set(0, mix(0, 0.42, aside), 0.05 * sin(beat * PI * 0.5) * aside + 0.03 * sin(max(0, gone)));
      const press = soft ? 0 : 0.16 * ring(time, AT.absolutely, 17, 6) + 0.07 * ring(time, AT.right, 20, 7);
      kit.scale.set(1 + press * 0.6, 1 - press, 1 + press * 0.6);
      // Their shadows only show while it stands front and centre.
      const near = time < AT.relief;
      for (const { node } of words) node.traverse((part) => void (part.castShadow = near));
      for (const { node, at, size } of words) node.scale.setScalar(size * max(0.001, soft ? ease(time, at, 0.3) : pop(after(time, at, 0.34))));
      puff.mesh.position.set(0, 0.2, 11);
      puff.set(time - AT.absolutely);
    },
  };
}
