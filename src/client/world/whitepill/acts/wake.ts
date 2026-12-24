import * as THREE from 'three';
import { CEILING_GLYPH, JUKEBOX } from '../../../../shared/layout';
import { look, release, type MakeAct } from '../act';
import { type Cue, ramp, sung, timeOfBar } from '../score';
import { clamp01, mix } from '../stage/kit';
import { EndingCard } from '../office/card';
import { gazeAt, Shift, type Gaze } from '../../concert/office/shift';
import { castReady, Launderer } from '../office/cast';
import { flare, Outside, Shafts } from '../../concert/office/light';
import { BELL, bellAt, Money, NOTE, type Fountain } from '../office/money';
import { knock, leave, ride, type Key } from '../../concert/office/rail';
import { Screens } from '../../concert/office/screens';
import { PAGE, pages } from '../office/screens';
import { borrowSet, type Lamp, type Spot } from '../../concert/office/set';
import { GiftBox } from '../office/shell';
import { Socks, whitePill } from '../office/wardrobe';

const SKYNET = 'Skynet woke up';
const BABE = 'Wake up, babe';
const INCOME = 'Universal high';
const LIKELY = 'The most likely';
const T = {
  dark: timeOfBar(1),
  skynet: sung(SKYNET, 'Skynet'),
  woke: sung(SKYNET, 'woke'),
  up: sung(SKYNET, 'up'),
  folding: sung(SKYNET, 'folding'),
  socks: sung(SKYNET, 'socks'),
  wake: sung(BABE, 'Wake'),
  babe: sung(BABE, 'babe'),
  ending: sung(BABE, 'ending'),
  dropped: sung(BABE, 'dropped'),
  universal: sung(INCOME, 'Universal'),
  high: sung(INCOME, 'high'),
  income: sung(INCOME, 'income'),
  most: sung(LIKELY, 'most'),
  likely: sung(LIKELY, 'likely'),
  outcome: sung(LIKELY, 'outcome'),
  open: timeOfBar(8) + 0.35,
  bar9: timeOfBar(9),
} as const;
/** Signs and stickers go down with the lights. */
const DIM = 0.2;
/** The one cut, hidden behind a banknote that blows over the lens. */
const CUT = 11.04;
const HERO = { x: -1.4, z: 0 } as const;
const CARD_AT = { x: 1.9, z: 0 } as const;

const AISLE: Key[] = [
  [0, 7.4, 1.5, 0.35, -1.4, 1.12, 0, 34],
  [T.woke, 7, 1.46, 0.3, -1.4, 1.14, 0, 33],
  [T.folding - 0.06, 5.6, 1.36, 0.25, -1.4, 1.1, 0, 32],
  [T.socks - 0.06, 1.75, 1.02, 0.3, -1.4, 0.86, 0, 40],
  [T.socks + 0.7, 1.95, 0.5, 0.2, -1.4, 0.78, -0.02, 42],
  [T.wake - 0.18, 2.9, 0.56, 0.16, -1.6, 0.92, 0, 42],
  [T.babe, 5.4, 1.15, 0.16, -5, 1.75, 0, 44],
  [T.dropped - 0.34, 8.5, 1.22, 0, -2, 2.75, 0, 46],
  [T.dropped, 8.7, 1.24, 0, 1.9, 2.1, 0, 46],
  [T.dropped + 0.36, 8.5, 1.3, 0, 1.9, 1.62, 0, 45],
  [T.universal + 0.12, 7.9, 1.6, 0.25, 1.4, 1.6, 0, 46],
  [T.high + 0.1, 6.9, 3.5, 1.5, -3.6, 1.0, -0.5, 54],
  [T.income, 5.4, 3.95, 2.2, -5, 1.5, -1.2, 56],
  [CUT, 4.3, 3.75, 2.5, -5, 1.9, -1.4, 56],
];
const LOUNGE: Key[] = [
  [CUT, 14.6, 1.72, 0.9, 2.6, 2.1, 0, 47],
  [T.outcome, 13, 1.66, 0.25, 2.6, 2.35, 0, 47],
  [T.open + 0.3, 13.3, 1.8, 0.1, 2.6, 2.55, 0, 49],
  [T.bar9, 15.8, 2.5, 0, 2.6, 2.9, 0, 60],
  [T.bar9 + 0.6, 16.4, 2.7, 0, 2.6, 3, 0, 62],
];
const HOLDS = [0, T.folding, T.wake, T.dropped - 0.2, T.universal, CUT] as const;
const HELD: Key[] = [
  [0, 7, 1.46, 0.3, -1.4, 1.14, 0, 33],
  [0, 2.1, 0.9, 0.5, -1.4, 0.82, 0, 42],
  [0, 6.4, 1.25, 0.1, -4, 1.7, 0, 45],
  [0, 8.6, 1.3, 0, 1.9, 1.7, 0, 46],
  [0, 6.2, 3.7, 1.9, -4.2, 1.2, -0.8, 55],
  [0, 14.4, 2.1, 0.2, 2.6, 2.5, 0, 54],
];

const FILES = [-1.42, -0.88, 0.88, 1.42];
const RANKS = 9;

function findFan(room: THREE.Object3D) {
  const found: THREE.Object3D[] = [];
  const bounds = new THREE.Box3();
  room.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const { min, max } = bounds.setFromObject(node);
    if (Math.abs((min.x + max.x) / 2 - CEILING_GLYPH.x) < 0.6 && Math.abs((min.z + max.z) / 2 - CEILING_GLYPH.z) < 0.6 && max.z - min.z < 4 && max.x - min.x < 4 && min.y > 2.5) found.push(node);
  });
  return found;
}

// The stage has no owner, so it opens where one would stand to press play.
function standAtJukebox(camera: THREE.PerspectiveCamera) {
  const from = camera.clone();
  from.position.set(JUKEBOX.x - 2.35, 1.48, JUKEBOX.z + 0.47);
  from.lookAt(JUKEBOX.x, 1.1, JUKEBOX.z);
  from.fov = 62;
  return from;
}

export const wake: MakeAct = async (kit) => {
  const set = await borrowSet(kit);
  const props = await castReady();
  const { scene } = set;
  const screens = new Screens(set, pages());
  const outside = new Outside();
  const shafts = new Shafts();
  const shift = new Shift(set, undefined, kit.host.workers);
  const hero = new Launderer(props);
  const socks = new Socks(props.Sock, FILES.length * RANKS);
  const card = new EndingCard(CARD_AT);
  const jets: Fountain[] = screens.list.map(({ at, facing, desk }) => ({ at, facing, weight: desk < 0 ? 3 : 1 }));
  const money = new Money(jets, 3000);
  const pill = whitePill();
  set.begin();
  set.lease.add(scene, screens.group, outside.group);
  outside.show({ sun: 1, height: 0.15 });
  screens.show(20, 1, (screen) => ({ page: screen.desk < 0 ? PAGE.cash : PAGE.off, age: 9 }));
  set.mood({ overhead: 1, air: new THREE.Color(0.5, 0.36, 0.22), bulbs: 0.8, glow: 0, daylight: 0 });
  set.light([], []);
  let box: GiftBox;
  try {
    box = new GiftBox(kit.host.renderer, set);
  } finally {
    set.end();
  }

  // The curve, drawn as the statistician would: a bright line over the heap and a mean.
  const line: THREE.Vector3[] = [];
  for (let i = 0; i <= 120; i++) {
    const z = mix(-9.6, 9.6, i / 120);
    line.push(new THREE.Vector3(BELL.x + 0.55, bellAt(z) + 0.2, z));
  }
  const ink = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.5, 0.45), fog: false });
  const curve = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(line), 240, 0.035, 8), ink);
  const strokes = curve.geometry.index!.count;

  const close = new THREE.Mesh(new THREE.PlaneGeometry(1, NOTE.height / NOTE.width, 24, 1), new THREE.MeshBasicMaterial({ map: money.uniforms.map.value, side: THREE.DoubleSide, fog: false }));
  const flat = close.geometry.getAttribute('position').clone();
  close.frustumCulled = false;

  const owner = kit.host.office ? kit.host.camera : standAtJukebox(kit.host.camera);
  const fan = findFan(set.room);
  const glare = flare('#ff9a3c');
  const guests = new THREE.Group();
  guests.add(screens.group, outside.group, shafts.mesh, shift.droids.group, hero.group, socks.mesh, card.group, glare.mesh, money.group, pill, curve, close, box.group);

  const red = new THREE.Color('#ff1206');
  const white = new THREE.Color(1.25, 1.4, 1.5);
  const eyes = new THREE.Color();
  const air = new THREE.Color();
  const tint = new THREE.Color();
  const light = new THREE.Color();
  const lookAt = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const spots: Spot[] = Array.from({ length: 16 }, () => ({ at: new THREE.Vector3(), toward: new THREE.Vector3(), reach: 4, color: new THREE.Color(), power: 0 }));
  const lamps: Lamp[] = Array.from({ length: 4 }, () => ({ at: new THREE.Vector3(), reach: 20, color: new THREE.Color(), power: 0 }));
  const grade = look({ film: 0, bloom: 0.35, grain: 0.02, vignette: 0.2 });

  function pose(t: number, soft: boolean) {
    const { lease } = set;
    lease.add(scene, guests);
    const skynet = t < T.folding;
    const dawn = ramp(t, T.wake - 0.05, T.babe + 0.1);
    const warm = ramp(t, T.folding, T.folding + 0.16);
    const lands = t - T.dropped;
    const cashAt = t - T.universal;
    // The card takes the ceiling fan with it.
    if (lands > -0.06) for (const part of fan) lease.hide(part);
    const open = clamp01((t - T.open) / (T.bar9 - 0.05 - T.open));
    const gold = ramp(t, T.open, T.bar9);

    // Three clunks from the breaker box, a row of desks each.
    const rows = t < T.dark ? null : t < T.dark + 0.11 ? 2 : t < T.dark + 0.22 ? 1 : 0;
    if (rows !== null) {
      const lit = rows ? 1 : 0;
      air.setRGB(0.004, 0.007, 0.016);
      if (!lit) air.lerp(tint.setRGB(0.34, 0.2, 0.1), warm * (1 - dawn));
      if (dawn) air.lerp(tint.setRGB(0.17, 0.085, 0.09), dawn);
      if (cashAt > 0) air.lerp(tint.setRGB(0.42, 0.33, 0.22), ramp(cashAt, 0, 0.8));
      if (gold) air.lerp(tint.setRGB(0.95, 0.6, 0.28), gold);
      const day = warm * mix(0.8, 0.1, dawn) + ramp(t, T.ending, T.dropped) * 0.5 + ramp(cashAt, 0, 0.6) * 0.25;
      set.mood({
        overhead: lit || day,
        rows: rows || warm ? (warm ? undefined : rows || 0) : 0,
        air: lit ? undefined : air,
        bulbs: lit ? 0.35 * rows! : warm * 0.8,
        glow: warm,
        unlit: lit ? 1 : mix(DIM, 1, warm),
        daylight: lit ? 1 - 0.3 * (3 - rows!) : 0,
      });
    }

    outside.show({ sun: dawn, height: mix(-0.045, 0.06, ramp(t, T.wake, T.ending)) + ramp(t, T.universal, CUT) * 0.09, night: 1, moon: 0 });
    shafts.show(t, dawn * mix(2.4, 1, ramp(t, T.dropped, T.universal)) * (1 - gold), 0.02 + 0.045 * ramp(t, T.wake, T.universal));

    const rude = dawn * (1 - ramp(t, T.ending + 0.2, T.universal));
    glare.mesh.visible = rude > 0;
    glare.mesh.position.set(-17.4, mix(1.1, 2.75, ramp(t, T.wake, T.ending)), -3);
    glare.uniforms.power.value = rude * (soft ? 0.8 : 1.35);
    glare.uniforms.size.value.set(mix(5, 13, dawn), mix(3, 8, dawn));

    // Every screen in the building.
    screens.show(t, 1, (screen) => {
      const far = screen.at.distanceTo(aim.set(HERO.x, 1, 0)) * 0.022;
      const rest = 0.75 + 0.25 * (1 - dawn);
      if (open > 0 && screen.desk < 0) return { page: PAGE.off, age: 0 };
      if (cashAt > far * 0.8) return { page: PAGE.cash, age: cashAt - far * 0.8, gain: 1.15 };
      if (!skynet) return { page: PAGE.socks, age: 0.05 + t - T.folding - far * 0.3, gain: rest };
      return { page: PAGE.skynet, age: t - T.woke - far, gain: 1.5 };
    });

    // The eye: a slow sweep that finds the lens on "woke".
    const lit = soft ? ramp(t, T.skynet, T.skynet + 0.3) : Number(t >= T.skynet) * (0.75 + 0.25 * ramp(t, T.skynet, T.skynet + 0.12));
    const sweep = Math.sin((t - T.skynet) * Math.PI * 1.15 - 1.2);
    const redness = lit * (1 - ramp(t, T.folding, T.folding + 0.5));
    const caught = ramp(t, T.folding + 0.12, T.folding + 0.3);
    const shame = ramp(t, T.folding + 0.55, T.folding + 1.1);
    const shield = ramp(t, T.wake, T.wake + 0.2) * (1 - ramp(t, T.ending, T.dropped));
    const jump = lands > 0 ? Math.max(0, Math.sin(Math.min(1, lands / 0.42) * Math.PI)) * 0.5 : 0;
    const glance = ramp(t, T.socks + 0.55, T.socks + 0.7) * (1 - ramp(t, T.socks + 1.3, T.socks + 1.45));
    const blink = 1 - Math.exp(-(((t - 3.1) / 0.05) ** 2)) - Math.exp(-(((t - 3.95) / 0.05) ** 2));
    hero.show({
      ...HERO,
      y: jump,
      heading: Math.PI / 2,
      gaze: skynet ? { yaw: sweep * 0.34, pitch: 0.02 } : { yaw: mix(sweep * 0.34 * (1 - caught), 0.62, shame * (1 - glance)) * (1 - shield), pitch: 0.02 + 0.2 * shame * (1 - glance) - 0.25 * shield, roll: 0.1 * shame },
      lid: skynet ? 0.02 : mix(ramp(t, T.folding, T.folding + 0.1) * mix(1.12, 0.72, shame) * blink, 0.12, shield),
      eyes: eyes.copy(white).multiplyScalar(0.8),
      scan: sweep * (1 - caught),
      red: redness,
      blush: shame * (1 - dawn * 0.4),
    });
    hero.lens.uniforms.power.value = redness * 1.25;
    hero.lens.uniforms.size.value.set(3.4, 1.05);
    hero.lens.uniforms.streak.value = 1.4;

    // The night shift turns as one on "up", then to see who was scanning, then the sun, the card, the cash.
    const turned = ramp(t, T.up, T.up + 0.14);
    lookAt.set(7, 1.4, 0.3);
    if (!skynet) lookAt.lerp(aim.set(HERO.x, 1, 0), ramp(t, T.folding + 0.25, T.folding + 0.6));
    if (dawn) lookAt.lerp(aim.set(-17, 2, 0), ramp(t, T.wake + 0.1, T.wake + 0.35));
    if (lands > 0) lookAt.lerp(aim.set(CARD_AT.x, 1.8, 0), ramp(lands, 0.05, 0.25));
    if (cashAt > 0) lookAt.lerp(aim.set(1, 7, 0), ramp(cashAt, 0.2, 0.7));
    eyes
      .copy(red)
      .multiplyScalar(2.6 / DIM)
      .lerp(white, warm);
    shift.show(eyes, (body, i) => {
      const lag = i * 0.013;
      const face: Gaze = gazeAt(body, lookAt);
      const k = skynet ? ramp(t, T.up + lag, T.up + 0.12 + lag) : 1;
      const squint = shield * (0.8 - (i % 3) * 0.1);
      return { gaze: { yaw: face.yaw * k, pitch: mix(0.28, face.pitch, k) }, lid: (skynet ? turned : 1) * (1 - squint), bob: lands > 0 ? Math.max(0, Math.sin(Math.min(1, (lands - lag) / 0.34) * Math.PI)) * 0.14 : 0 };
    });

    // Laid out flat, folded from the front rank back, then left, right, left.
    socks.mesh.visible = t > T.folding - 0.1 && t < T.universal + 1.5;
    if (socks.mesh.visible) {
      const beat = (time: number) => (time - timeOfBar(1)) / ((timeOfBar(9) - timeOfBar(1)) / 32);
      for (let i = 0; i < FILES.length * RANKS; i++) {
        const file = i % FILES.length;
        const rank = Math.floor(i / FILES.length);
        const up = clamp01((t - T.folding - 0.12 - rank * 0.045 - file * 0.02) / 0.3);
        const spring = up === 0 ? 0 : 1 + 2.4 * (up - 1) ** 3 + 1.4 * (up - 1) ** 2;
        const steps = Math.max(0, beat(Math.min(t, T.dropped + 0.1)) - beat(T.socks)) * 2;
        const x = 0.95 - rank * 0.66 + steps * 0.15 * (t > T.dropped ? 0.98 : 1);
        const under = Math.abs(x - CARD_AT.x) < 0.42 ? ramp(lands, -0.02, 0.04) : 0;
        const blown = lands > 0 && !under ? Math.sin(Math.min(1, lands / 0.4) * Math.PI) * 0.25 : 0;
        socks.place(i, x, Math.sin(up * Math.PI) * 0.22 + blown, FILES[file], Math.PI / 2, steps || 0.5, spring, 1.3, (1 - up) * 0.15, under);
      }
    }

    const day = light.setRGB(1, 0.93, 0.84).multiplyScalar(mix(0.9, 1.15, ramp(cashAt, 0, 0.5)));
    card.show(t < CUT ? lands : -9, day);
    money.uniforms.start.value = T.universal;
    money.uniforms.burst.value = 3.1;
    money.uniforms.gather.value = T.most - 0.5;
    money.uniforms.key.value.setRGB(1, 0.8, 0.52).multiplyScalar(mix(0.62, 0.85, gold));
    money.uniforms.fill.value.setRGB(0.3, 0.3, 0.3).multiplyScalar(mix(1, 1.2, gold));
    money.group.visible = cashAt > 0;
    money.show(t, ramp(t, T.most - 0.1, T.outcome - 0.1));

    // The pill comes to rest on the mean, on "outcome".
    const down = t - T.outcome;
    pill.visible = down > -0.5;
    const height = down < 0 ? 5 * (down / 0.5) ** 2 : 0.24 * Math.exp(-5 * down) * Math.abs(Math.sin(down * 11));
    pill.position.set(BELL.x + 0.1, BELL.height + 0.4 + height, 0);
    pill.scale.setScalar(1.65);
    pill.rotation.set(0.25, Math.PI / 2 + 0.25 + Math.min(0, down) * 6, down < 0 ? down * 5 : Math.exp(-4 * down) * Math.sin(down * 11) * 0.12);
    curve.visible = t > T.likely;
    curve.geometry.setDrawRange(0, Math.floor((ramp(t, T.likely, T.outcome) * strokes) / 48) * 48);

    // Rather than live wall lights falling with the walls, the box opens on sunlight.
    box.show(set, open, ramp(t, T.bar9 - 0.62, T.bar9 + 0.1) * 0.8, t, light.setRGB(1, 0.94, 0.86));

    let n = 0;
    const spot = (position: THREE.Vector3, toward: THREE.Vector3, reach: number, color: THREE.Color, power: number) => {
      if (n >= spots.length || power <= 0) return;
      const s = spots[n++];
      s.at.copy(position);
      s.toward.copy(toward);
      s.color.copy(color);
      s.reach = reach;
      s.power = power;
    };
    if (redness > 0) spot(hero.eye, aim.set(Math.cos(sweep * 0.34), -0.25, -Math.sin(sweep * 0.34)).normalize(), 11, red, redness * 9);
    const cash = tint.set('#46d28c');
    for (const screen of screens.list) {
      const on = skynet ? ramp(t, T.woke + 0.05, T.woke + 0.3) * 3.2 : cashAt > 0 ? ramp(cashAt, 0, 0.3) * 2 * (1 - gold) : (1 - dawn) * 0.6;
      spot(screen.at, screen.facing, screen.desk < 0 ? 7 : 3.6, skynet ? red : cashAt > 0 ? cash : light.set('#ffca8a'), on);
    }
    for (const [i, z] of [-9, -3, 3, 9].entries()) {
      const cosy = warm * (1 - dawn);
      lamps[i].at.set(mix(-16.5, 2.4 - i * 3.4, cosy), mix(2.6, 3.1, cosy), mix(z, i % 2 ? 1.1 : -1.1, cosy));
      lamps[i].reach = mix(34, 10, cosy);
      lamps[i].color.setRGB(1, 0.5, 0.2).lerp(tint.setRGB(1, 0.66, 0.36), cosy);
      lamps[i].power = dawn * mix(2.1, 1, ramp(t, T.dropped, T.universal)) * (1 + gold * 1.4) + cosy * 3.2;
    }
    if (rows !== null && !(rows > 0)) set.light(spots.slice(0, n), lamps);

    grade.bloom = mix(0.5, 0.36, warm) + dawn * 0.1 + gold * 0.12;
    grade.exposure = 1 + gold * 0.1 + (soft ? 0 : Math.exp(-Math.abs(lands) * 14) * 0.12);
    grade.split = soft || lands < 0 ? 0 : 5 * Math.exp(-9 * lands);
    grade.tint.setRGB(1, mix(1, 0.94, dawn), mix(1, 0.86, dawn));
  }

  function shoot(cue: Cue, camera: THREE.PerspectiveCamera) {
    const t = cue.time;
    if (cue.soft) {
      let shot = 0;
      while (shot < HOLDS.length - 1 && t >= HOLDS[shot + 1]) shot++;
      ride([HELD[shot], HELD[shot]], 0, camera, true);
    } else {
      ride(t < CUT ? AISLE : LOUNGE, t, camera);
      leave(camera, owner, ramp(t, 0.02, 0.54));
      knock(camera, t - T.dropped, 1);
      knock(camera, t - T.outcome, 0.25);
    }
    // One note drifts up to the lens to be read, then blows across it.
    const near = t - T.income + 0.42;
    close.visible = near > 0 && t < CUT + 0.1 && !cue.soft;
    if (!close.visible) return;
    const read = ramp(near, 0, 0.6);
    const over = ramp(t, CUT - 0.34, CUT);
    const past = ramp(t, CUT, CUT + 0.1);
    const wide = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
    const point = close.geometry.getAttribute('position');
    for (let i = 0; i < point.count; i++) point.setZ(i, Math.sin(flat.getX(i) * 4.2 + t * 5) * 0.045 * (1 - over));
    point.needsUpdate = true;
    close.position.set(mix(wide * 1.5, 0.12 + Math.sin(t * 1.7) * 0.05, read) * (1 - over) - past * wide * 4, mix(-0.9, 0.02 + Math.sin(t * 2.3) * 0.03, read) * (1 - over), -1);
    close.scale.setScalar(mix(wide * 1.0, wide * 4.6, over));
    close.rotation.set(mix(0.9, 0.06, read) * (1 - over), mix(-1.1, Math.sin(t * 1.9) * 0.14, read) * (1 - over), mix(0.8, -0.07 + Math.sin(t * 1.3) * 0.04, read) * (1 - over));
    camera.updateMatrixWorld();
    close.updateMatrix();
    close.matrix.premultiply(camera.matrixWorld);
    close.matrix.decompose(close.position, close.quaternion, close.scale);
  }

  return {
    id: 'wake',
    scene,
    look: grade,
    update(cue) {
      set.begin();
      set.guard(() => pose(cue.time, cue.soft));
    },
    camera: (cue, camera) => set.guard(() => shoot(cue, camera)),
    drawn: () => set.end(),
    dispose() {
      set.dispose();
      box.dispose();
      release(guests);
    },
  };
};
