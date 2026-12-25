import * as THREE from 'three';
import { leadOf } from '../../../sound/concert/kinds';
import type { Handle, Spot } from '../../concert/act';
import { droidsReady } from '../../concert/office/droids';
import { bearing, footprint, type Owner } from '../../concert/owner';
import { breathe } from '../../concert/turns';
import type { Solid, Venue } from '../../concert/venue';
import { mix, reflections } from '../../whitepill/stage/kit';
import { look, release, type MakeAct } from '../act';
import { doorway } from '../night/doorway';
import { Blanket, type Held } from '../night/blanket';
import { furniture, KERB, outside, roots } from '../night/office';
import { DANCING as CROWD, Pairs } from '../night/pairs';
import { BEGINS, Strokes } from '../night/strokes';
import { belongings } from '../night/belongings';
import {
  approach,
  BED,
  beside,
  blanket,
  boxAt,
  BOX,
  carries,
  CAUGHT,
  caught,
  comesOn,
  dancer,
  darkness,
  DESKS,
  door,
  DOOR,
  drawn as step,
  asks,
  draws,
  hemAt,
  KEEPER,
  LETS_GO,
  lifted,
  OFFICE,
  opened,
  packs,
  PULL,
  rootsAt,
  SET_DOWN,
  SLAB,
  SPARE,
  swept,
  switches,
  T,
  takes,
} from '../night/way';
import { lamplight } from '../night/lamplight';
import { Bedding, hardHat } from '../office/bedding';
import { Homeward } from '../office/homeward';
import { Macrohard } from '../office/macrohard';
import { polished } from '../office/nightfloor';
import { buildCopies, type Performance } from '../performer';
import { beatAt, type Cue, cueAt, ramp } from '../score';

/** The part of the hat's brim that gets held. */
const BRIM = new THREE.Vector3(0.18, 0.004, 0.16);
/** The desk where the real one sits, and not a copy: the first on the right of the aisle but one. */
const FAVOURITE = 6;
/** The desks go down through the floor, and take this long about it. */
const SINKS = [T.mirror - 0.35, T.mirror + 0.2] as const;
const DEEP = 2.4;
/** Metres from the owner's eyes that their hands can hold something. */
const ARM = 0.66;
/** From here on the two of them are dancing, and no longer in the office. */
const DANCING = T.mirror - 0.3;
const MOON = '#8fb4ff';
const SCREENS = '#a9ccff';
const WASH = '#5fa8ff';
const MACHINE = { half: [3.95, 2.8], z: -2.8, high: 33 } as const;
/** Light that runs out over the floor, tile by tile: from under the owner as the warm air catches them, from the machine as it starts, and twice from the bed. */
const WAVES = [
  { at: T.in + 0.3, from: SET_DOWN, tint: new THREE.Color('#5fb4ff'), bright: 0.5 },
  { at: T.macrohard, from: new THREE.Vector3(), tint: new THREE.Color('#58c8ff'), bright: 0.7 },
  { at: T.sleeps, from: BED, tint: new THREE.Color('#ff9a4a'), bright: 0.5 },
  { at: T.floor, from: BED, tint: new THREE.Color('#ff9a4a'), bright: 0.7 },
] as const;
const wave = (time: number, { uWave, uWaveTint }: { uWave: THREE.IUniform<THREE.Vector4>; uWaveTint: THREE.IUniform<THREE.Color> }) => {
  const last = WAVES.findLast(({ at }) => time >= at);
  if (!last || time > T.lift + 0.5) return void uWave.value.setW(0);
  const age = time - last.at;
  uWave.value.set(last.from.x, last.from.z, 13 * age + 5 * age * age, last.bright * Math.exp(-1.1 * age));
  uWaveTint.value.copy(last.tint);
};

export const night: MakeAct = async (kit) => {
  await droidsReady();
  const { performer, double, host, soft } = kit;
  const scene = new THREE.Scene();
  const midnight = new THREE.Color().setRGB(0.006, 0.012, 0.06);
  const hazy = new THREE.Color().setRGB(0.035, 0.07, 0.235);
  const nothing = new THREE.Color().setRGB(0.0006, 0.001, 0.003);
  const fog = new THREE.Fog(midnight.clone(), 26, 74);
  scene.background = fog.color;
  scene.fog = fog;
  const studio = reflections(host.renderer, { sky: '#23407e', horizon: '#3a5a96', ground: '#0a1020', key: '#bcd8ff', strength: 0.35 });
  const clock = { value: 0 };
  const tower = new Macrohard(studio.texture, [4.4, 1.9]);
  await breathe();
  const cables = roots(clock);
  await breathe();
  const bed = new Bedding();
  const slab = new THREE.Mesh(new THREE.BoxGeometry(SLAB[0] * 2, BED.y, SLAB[1] * 2).translate(0, BED.y / 2, 0), new THREE.MeshStandardMaterial({ color: '#4c515c', roughness: 0.92 }));
  slab.receiveShadow = slab.castShadow = true;
  const quilt = new Blanket();
  quilt.mesh.position.y = BED.y;
  const near: Held = { at: new THREE.Vector3(), firm: 0 };
  const far: Held = { at: new THREE.Vector3(), firm: 0 };
  const bedside = new THREE.Group();
  bedside.position.set(BED.x, 0, BED.z);
  bed.group.position.y = BED.y;
  bedside.add(slab, bed.group, quilt.mesh);
  const hat = hardHat();
  await breathe();
  const desks = furniture(studio.texture);
  await breathe();
  const spare = belongings(studio.texture);
  await breathe();
  const world = outside(studio.texture);
  await breathe();
  const colors = host.workers.length > 3 ? host.workers.map((w) => w.color) : ['#2f7fd0', '#f0b429', '#3aa676', '#d64a8a', '#7b5fd6', '#d8dee8'];
  const home = new Homeward(15, colors, OFFICE.glass + 1.1, [OFFICE.far + 2, 14]);
  home.group.position.y = KERB;
  world.room.add(home.group);
  await breathe();
  const dust = lamplight();
  const floor = polished(studio.texture, [cables.group, spare.group, dust.group, home.group, performer.group, double.group]);
  const copies = await buildCopies(Math.max(DESKS.length, CROWD), ['type', 'groove']);

  const pair = [
    { who: performer, side: 1 },
    { who: double, side: -1 },
  ] as const;
  const dancing = (cue: Cue): Performance => ({ move: 'groove', energy: 1, night: 1, room: 0.12, glow: 0.12 + 0.5 * ramp(cue.time, T.talking, T.glow) + (soft ? 0 : 0.12 * cue.kick) });
  await breathe();
  const strokes = await Strokes.build((time, side, left, right) => {
    const { who } = pair[side > 0 ? 0 : 1];
    who.group.removeFromParent();
    who.group.position.set(0, 0, 0);
    who.group.rotation.set(0, 0, 0);
    who.group.scale.setScalar(1);
    const cue = cueAt(time, soft);
    who.update(cue, dancing(cue));
    left.copy(who.hands.left);
    right.copy(who.hands.right);
  });
  await breathe();
  const pairs = new Pairs(strokes.steps);
  await breathe();
  const way = doorway(DOOR);

  // Four lamps for the whole place, so no shader changes in the middle of the song and no pixel pays for one that is out.
  // The one over the bed and the one on the machine come back as the light in the dancers' hands.
  const lamp = new THREE.SpotLight('#ffbe78', 0, 9, 1.12, 0.75, 1.6);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1024, 1024);
  lamp.shadow.radius = 5;
  lamp.shadow.bias = -0.0008;
  lamp.shadow.normalBias = 0.02;
  // The moon, and in the office what comes off all those screens.
  const moon = new THREE.DirectionalLight(MOON, 1);
  const wash = new THREE.SpotLight(WASH, 0, 60, 0.6, 1, 0.9);
  const sky = new THREE.HemisphereLight('#5f82d8', '#141a30', 0.6);
  const hands = [
    { light: lamp, color: new THREE.Color('#ff8a3a') },
    { light: wash, color: new THREE.Color('#8fc4ff') },
  ];
  scene.add(tower.group, cables.group, bedside, dust.group, hat, floor.mesh, desks.group, world.group, copies.mesh, strokes.mesh, pairs.mesh, way.mesh, lamp, lamp.target, spare.group, wash, wash.target, moon, sky);

  const grade = look({ bloom: 0.55, bloomThreshold: 1, exposure: 1.15, vignette: 0.34, saturation: 1.12, grain: 0.02 });
  const m = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const worn = { at: new THREE.Vector3(), q: new THREE.Quaternion(), size: new THREE.Vector3() };
  const seat = new THREE.Vector3();
  const hem = new THREE.Vector3();
  const reach = new THREE.Vector3();
  const spot = new THREE.Vector3();
  const print = footprint();
  const drawn = new THREE.Color();
  const half = new THREE.Vector2();

  /** The corner of the hem that is towards the owner, brought up to where they can have hold of it. */
  const corner = (k: number, owner: Owner, out: THREE.Vector3) => {
    hemAt(k, out).z += 0.4;
    const reach = spot.subVectors(out, owner.eye);
    return reach.length() < ARM ? out : out.copy(owner.eye).add(reach.setLength(ARM));
  };
  /** How firmly the owner has it. */
  const firm = (time: number, owner: Owner) => {
    const { from, shared } = blanket(time, owner);
    return shared && owner.eye.distanceTo(BED) < 2.3 ? ramp(time, from - 0.02, from + 0.12) * (1 - ramp(time, from + LETS_GO, from + LETS_GO + 0.14)) : 0;
  };
  /** They came through the pinball's drain, and are still falling when they get here. */
  const fell = (owner: Owner) => (owner.trail.when(T.in, print)?.at.y ?? 0) > 4;

  const handle: Handle = { grip: 'hold', at: new THREE.Vector3(), yaw: 0, apart: 0.2 };
  const wall = (x: number): Solid => ({ x, z: (OFFICE.far + OFFICE.back) / 2, half: [0.2, 40], top: 9 });
  const walls = [wall(-OFFICE.glass - 0.1), wall(OFFICE.glass + 0.1), ...[OFFICE.far, OFFICE.back].map((z): Solid => ({ x: 0, z, half: [12, 0.2], top: 9 }))];
  const machine: Solid = { x: 0, z: MACHINE.z, half: MACHINE.half, top: MACHINE.high };
  const asleep: Solid[] = [
    { x: BED.x, z: BED.z, half: SLAB, top: BED.y },
    { x: BED.x + 0.1, z: BED.z, half: [1.05, 0.42], top: 2.4 },
    { x: KEEPER.x, z: KEEPER.z, radius: 0.3, top: 2 },
  ];
  const cells = DESKS.map(({ cell }) => cell);
  const places: Solid[] = [...DESKS.map(({ at: { x, z } }): Solid => ({ x, z: z + 0.35, half: [0.72, 0.62], top: 0.78 })), { x: SPARE.x, z: SPARE.z, half: [0.75, 0.36], top: 0.6 }];
  const venue: Venue = { ground: () => 0 };
  /** The desks come up out of the floor between two frames. Whoever stands where one belongs is not pushed out of the way of it. */
  const furnished = (owner: Owner) => {
    const stood = owner.trail.seen(T.lift, print)?.at;
    return stood ? places.filter(({ x, z, half }) => Math.abs(stood.x - x) > half![0] + 0.5 || Math.abs(stood.z - z) > half![1] + 0.5) : places;
  };

  const starts = ({ time }: Cue) => (time < T.lift ? SET_DOWN.clone() : new THREE.Vector3(0, 0, time < T.mirror ? -2 : -14));

  return {
    id: 'night',
    scene,
    look: grade,
    spawn: (cue) => ({ at: starts(cue), yaw: 0 }),
    arrive: () => ({ at: caught(T.in, new THREE.Vector3()), yaw: 0 }),
    leaves: (_, owner) => swept(T.end, owner, new THREE.Vector3()),
    venue({ time }, owner) {
      const dark = time > SINKS[1];
      const up = lifted(time, soft);
      machine.bottom = up;
      machine.top = MACHINE.high + up;
      const solids = dark ? [] : [...walls, ...(time < SINKS[0] ? asleep : []), machine, ...(time > T.lift && time < SINKS[0] ? furnished(owner) : [])];
      return Object.assign<Venue, Venue>(venue, {
        // Whoever stands on a cable is let down as it goes up without them.
        ground: time < T.lift ? rootsAt : (x, z) => rootsAt(x, z) * (1 - ramp(time, T.lift, T.lift + 0.3)),
        solids,
        gravity: dark ? 0.62 : 1,
        lens: mix(60, 68, ramp(time, T.glow, T.mine)),
        footing: dark ? 'glass' : 'floor',
        far: 1200,
        size: 1,
      });
    },
    gate({ time }, owner, _, gate) {
      const k = Math.max(0, time - T.go) / (T.end - T.go);
      const yaw = approach(owner, time, gate.at);
      gate.normal.set(Math.sin(yaw), 0, Math.cos(yaw));
      opened(k, gate.half);
      gate.at.y = gate.half.y;
      gate.glow.setRGB(1, 0.97, 0.9).multiplyScalar(2.6 * Math.exp(-1.4 * k));
      gate.width = 0.3 + 2.4 * Math.exp(-9 * k);
    },
    focus({ time }, out, owner) {
      if (time < T.lift) return out.set(BED.x, 0.9, BED.z);
      if (time < DANCING) {
        out.set(0, 1.3, Math.min(-8, owner.at.z - 9));
        // Whoever is still at the bedside has all of the headliner in the picture, and the office beside it.
        const by = ramp(Math.hypot(KEEPER.x - owner.at.x, KEEPER.z - owner.at.z), 3.4, 1.8) * ramp(owner.at.z - KEEPER.z, 0.2, 0.9);
        return out.lerp(spot.set(KEEPER.x, 0.95, KEEPER.z).sub(owner.eye).setLength(12).add(owner.eye), 0.45 * by);
      }
      if (time < T.yours) return out.set(-Math.sin(strokes.began), 0, -Math.cos(strokes.began)).multiplyScalar(5).add(strokes.centre).setY(1.4);
      door(owner, time, out);
      return out.setY(3);
    },
    play(cue, owner, dt) {
      const { time } = cue;
      const passed = (when: number) => time >= when && time - dt < when;
      strokes.follow(time, owner);
      if (time < T.in + CAUGHT && fell(owner)) owner.body.hold(caught(time, spot));
      if (draws(time, owner, !!owner.deeds.last('asked'))) owner.deeds.note('drawn', time, owner.at);
      const steps = step(time, owner, spot);
      if (steps) owner.body.hold(steps, 0.8);
      if (takes(time, owner)) {
        owner.deeds.note('hem', time, BED);
        host.sound('rustle', 1);
      }
      const { from, shared, k } = blanket(time, owner);
      if (shared && time < from + LETS_GO) owner.body.hold(beside(k, spot), 0.5);
      if (passed(T.lift)) {
        host.sound('thud', 0.8);
        owner.body.shake(0.5);
      }
      if (passed(T.lift + 0.3)) host.sound('whoosh', 0.5);
      for (const i of switches(time, owner)) {
        owner.deeds.note('lamp', time, DESKS[i].lamp, undefined, 1, String(i));
        host.sound('click', 0.5);
      }
      if (packs(time, owner)) {
        owner.deeds.note('box', time, BOX);
        host.sound('rustle', 0.7);
      }
      if (passed(SINKS[0])) host.sound('splash', 0.35);
      if (passed(T.go - leadOf('sail'))) host.sound('sail', 1);
      if (time >= T.go) owner.body.hold(swept(time, owner, spot));
    },
    press({ time }, owner) {
      if (time < T.lift) {
        if (asks(time, owner)) owner.deeds.note('asked', time, owner.at);
        return true;
      }
      if (time < SINKS[0]) {
        if (packs(time, owner, true)) {
          owner.deeds.note('box', time, BOX);
          host.sound('rustle', 0.7);
          return true;
        }
        const [i] = switches(time, owner, true);
        if (i === undefined) return false;
        owner.deeds.note('lamp', time, DESKS[i].lamp, undefined, 1, String(i));
        host.sound('click', 0.8);
        return true;
      }
      if (time > T.go) return true;
      const { yaw, at: feet } = owner;
      at.set(feet.x + 0.4 * Math.cos(yaw), feet.y + 1.1, feet.z - 0.4 * Math.sin(yaw)).addScaledVector(owner.ahead, 0.5);
      owner.deeds.note('line', time, at, owner.ahead);
      host.sound('spark', 0.6);
      return true;
    },
    prompt({ time }, owner) {
      if (asks(time, owner)) return 'Click to pull the blanket up';
      if (packs(time, owner, true)) return 'Click to take your things';
      if (time > T.shift + 0.25 && time < T.anymore) return owner.deeds.last('lamp') ? null : 'Click to switch a lamp off';
      if (time > T.talking && time < T.glow) return owner.deeds.last('line') ? null : 'Move to draw. Click to throw light';
      return null;
    },
    grip({ time }, owner) {
      if (time >= T.go) return 'fly';
      if (carries(time, owner)) {
        handle.yaw = boxAt(time, owner, handle.at);
        handle.apart = 0.42;
        return handle;
      }
      if (firm(time, owner) < 0.3) return null;
      handle.yaw = 0;
      handle.apart = 0.2;
      // Both fists are on the cloth, and not one of them past its edge.
      corner(blanket(time, owner).k, owner, handle.at).x -= 0.13;
      return handle;
    },
    squad({ time }, owner) {
      if (time < SINKS[0]) return null;
      const centre = time < T.go ? strokes.centre : owner.at;
      return owner.friends.map((_, i): Spot => {
        // Behind the owner's shoulders, out of the way of the two who are dancing.
        const angle = strokes.began + (i % 2 ? -1 : 1) * (2.05 + 0.5 * (i >> 1));
        const stood = new THREE.Vector3(centre.x - Math.sin(angle) * 4.8, owner.at.y * ramp(time, T.go, T.end), centre.z - Math.cos(angle) * 4.8);
        return { at: stood, yaw: bearing(stood, owner.at), settled: ramp(time, SINKS[0], T.talking), pose: time < T.go ? 'stand' : 'fly' };
      });
    },
    update(cue, owner) {
      const t = cue.time;
      clock.value = t;
      scene.add(performer.group, double.group);
      strokes.show(cue, owner);
      const { k: tuck, from } = blanket(t, owner);
      const settled = from + PULL;
      const hatted = Math.max(T.floor, from + LETS_GO + 0.1);
      const lift = ramp(t, hatted, hatted + 0.55);
      const dim = ramp(t, Math.max(T.lift - 0.12, hatted + 0.3), Math.max(T.lift + 0.35, hatted + 0.7));
      const office = ramp(t, T.lift + 0.1, T.shift + 0.3);
      const black = ramp(t, ...SINKS);
      const up = lifted(t, soft);
      const awake = ramp(t, T.in - 0.6, T.in);
      const wound = ramp(t, T.until + 0.15, T.mine + 0.3);
      const rush = Math.max(0, t - T.go) / (T.end - T.go);

      // The pool of light opens up to whoever comes to it.
      const close = ramp(owner.at.distanceTo(BED), 7.5, 2.2);
      lamp.intensity = mix(mix(42, 60, close), 5, dim) * (1 - black);
      lamp.angle = mix(1.1, 1.25, close);
      lamp.distance = mix(11, 14, close);
      lamp.color.setRGB(1, mix(0.62, 0.5, dim), mix(0.3, 0.2, dim));
      lamp.position.set(BED.x + 1.5, 2.8, BED.z + 1.2);
      lamp.target.position.set(BED.x + 0.25, 0.3, BED.z - 0.2);
      lamp.penumbra = 0.75;
      lamp.shadow.autoUpdate = t < T.shift;
      lamp.shadow.intensity = t < DANCING ? 1 : 0;
      wash.color.set(WASH);
      wash.position.set(-3.5, 0.6, 9);
      wash.target.position.set(0, 17 + up, 0);
      wash.angle = 0.6;
      wash.distance = 60;
      wash.decay = 0.9;
      wash.intensity = 150 * awake * Math.exp(-up / 30) * (1 - black);
      const lit = office * (1 - black);
      moon.position.set(12, 14, 16).lerp(spot.set(-2, 3, 30), lit);
      moon.color.set(MOON).lerp(drawn.set(SCREENS), lit);
      moon.intensity = mix(mix(0.3, 1.95, office), 0.12, black);
      sky.intensity = mix(mix(0.24, 0.5, office), 0.06, black);
      // It starts up from the floor as they come down past it, and then sleeps, breathing as whoever lies at its foot does.
      const breath = 0.5 - 0.5 * Math.cos((Math.PI * (t - T.macrohard)) / (T.sleeps - T.macrohard));
      const struck = t < T.macrohard ? 0 : Math.exp(-2.4 * (t - T.macrohard));
      tower.show(t, cue.beat, awake, 34 * ramp(t, T.in - 0.6, T.macrohard) - 0.5, breath, struck);
      cables.uniforms.gain.value = 2.2 + 2.6 * cue.kick + 3 * struck;
      wave(t, floor.uniforms);
      tower.group.position.y = cables.group.position.y = up;
      tower.group.visible = cables.group.visible = up < 160 && black < 1;
      const sunk = DEEP * black;
      bedside.position.y = desks.group.position.y = -sunk;
      world.room.position.y = -7 * black;
      bedside.visible = desks.group.visible = world.room.visible = black < 1;
      home.show(t, cue.soft ? 1 : ramp(t, T.you, T.anymore));
      world.uniforms.shown.value = 1 - black;
      world.uniforms.bright.value = mix(0.17, 1, office);

      const dark = darkness(owner);
      const levels = DESKS.map(({ row }, i) => ramp(t, comesOn(row), comesOn(row) + 0.14) * (1 - ramp(t, dark[i], dark[i] + 0.09)));
      desks.light(levels);
      floor.light(levels, cells);
      desks.group.visible &&= t > T.lift;
      spare.group.visible = t > T.lift && black < 1;
      spare.desk.position.y = -sunk;
      spare.box.rotation.y = boxAt(t, owner, spare.box.position);
      if (!owner.deeds.last('box')) spare.box.position.y -= sunk;
      const pixel = (2 * Math.tan(THREE.MathUtils.degToRad(33))) / Math.max(1, host.plateHeight);
      let n = 0;
      for (const [i, desk] of DESKS.entries()) {
        if (i === FAVOURITE) continue;
        // Whoever comes by is looked up at, and followed for as long as a neck allows.
        spot.subVectors(owner.eye, desk.at);
        const level = Math.hypot(spot.x, spot.z);
        // And as each lamp goes out, whoever sat by it looks up at the one who is leaving.
        const left = ramp(t, dark[i] + 0.04 + 0.2 * ((i * 0.618) % 1), dark[i] + 0.4 + 0.2 * ((i * 0.618) % 1));
        const minds = Math.max(ramp(level, 7.5, 4), left) * ramp(spot.z / level, -0.35, 0.25);
        copies.set(n++, {
          matrix: m.makeTranslation(desk.at.x, -sunk, desk.at.z),
          move: 'type',
          beat: Math.min(cue.beat, beatAt(dark[i])) + ((i * 7) % 16) * 0.5,
          night: 0.25 + 0.75 * (1 - levels[i]),
          turn: i,
          yaw: minds * THREE.MathUtils.clamp(Math.atan2(spot.x, spot.z), -1.3, 1.3),
          pitch: minds * THREE.MathUtils.clamp(Math.atan2(spot.y - 1.05, level) + 0.18, -0.2, 0.6),
        });
      }
      if (desks.group.visible) copies.commit(n, t, 0.12 + 0.43 * office);
      else if (t > SINKS[1]) {
        const stood = owner.trail.seen(BEGINS, print);
        pairs.show(cue, stood?.at ?? owner.at, stood?.yaw ?? owner.yaw, copies, pixel);
      }
      copies.mesh.visible = desks.group.visible || t > SINKS[1];
      pairs.mesh.visible = t > SINKS[1] && t < T.yours + 0.6;

      if (t < DANCING) {
        performer.group.position.copy(KEEPER);
        performer.group.rotation.set(0, 0, 0);
        hemAt(tuck, hem).z -= 0.4;
        const holding = ramp(t, T.in, T.macrohard) * (1 - ramp(t, settled - 0.2, settled));
        far.firm = holding;
        far.at.copy(hem).sub(bedside.position).y -= BED.y;
        near.firm = firm(t, owner);
        corner(tuck, owner, near.at).sub(bedside.position).y -= BED.y;
        const breath = Math.sin(t * 1.05);
        bed.show(1 - dim * 0.94, breath);
        // Nobody sees the cloth breathe from between the desks.
        if (t < T.shift || tuck < 1) quilt.show(tuck, near, far, breath);
        bed.brow.decompose(worn.at, worn.q, worn.size);
        worn.at.add(BED);
        const taking = ramp(t, hatted - 0.35, hatted) * (1 - ramp(t, hatted + 0.55, hatted + 0.8));
        const act = { move: 'sit', energy: 0.35, sing: true, gaze: t > from && t < T.lift ? BED : owner.eye, night: 1, room: mix(0.5, 0.35, office), sun: 0.4 } as const;
        performer.update(cue, { ...act, touch: { hand: 'left', at: hem, amount: holding } });
        const { center } = performer.globe;
        hat.position.set(center.x, center.y + 0.135, center.z);
        hat.rotation.set(-0.12, 0.2, -0.13);
        hat.scale.setScalar(mix(1, 1.22, lift));
        if (lift < 1) {
          // The hat knows where it is going, and the hand goes with it, holding on by the brim.
          hat.position.lerpVectors(worn.at, spot.copy(hat.position), lift);
          hat.position.y += 0.16 * Math.sin(lift * Math.PI);
          hat.position.z += 0.24 * Math.sin(lift * Math.PI);
          hat.quaternion.slerp(worn.q, 1 - lift);
        }
        hat.updateMatrixWorld(true);
        if (taking > 0) performer.update(cue, { ...act, touch: { hand: 'left', at: hat.localToWorld(reach.copy(BRIM)), amount: Math.max(taking, holding), grip: 0.85 } });
        double.group.position.copy(DESKS[FAVOURITE].at);
        double.group.rotation.set(0, 0, 0);
        double.group.visible = t > T.lift;
        double.update(cue, { move: 'type', energy: 0.8, gaze: owner.at.z < 1 ? owner.eye : undefined, sing: true, night: 1 - levels[FAVOURITE], sun: 0.8, room: 0.12 + 0.4 * levels[FAVOURITE] });
      }
      hat.visible = t < DANCING;
      for (const [i, { who, side }] of pair.entries()) {
        const gone = ramp(t, T.mine, T.mine + 0.4);
        if (t >= DANCING) {
          who.group.rotation.set(0, dancer(t, side, strokes.centre, strokes.facing, seat), 0);
          // On "That's" each of them is drawn out into one more line of light, and goes up into the wings.
          who.group.position.copy(seat).y += 5 * gone * gone;
          who.group.scale.set((1 - gone) ** 2 + 0.01, 1 + 2.5 * gone * gone, (1 - gone) ** 2 + 0.01);
          const act = dancing(cue);
          who.update(cue, { ...act, gaze: t < T.dance ? owner.eye : undefined, glow: (act.glow ?? 0) + 2.5 * gone });
          who.group.visible = gone < 1;
        }
        if (t < DANCING) continue;
        const { light, color } = hands[i];
        light.color.copy(color);
        light.target.position.lerpVectors(who.hands.left, who.hands.right, 0.5).y -= 0.35;
        light.position.subVectors(owner.eye, light.target.position).setY(0).setLength(0.9).add(light.target.position).y += 0.9;
        light.angle = 1.45;
        light.penumbra = 1;
        light.distance = 12;
        light.decay = 1.6;
        light.intensity = (4 + 5 * ramp(t, T.talking, T.glow) + (soft ? 0 : 2.4 * cue.kick)) * (1 - gone) * black;
      }

      const u = strokes.uniforms;
      strokes.mesh.visible = t > DANCING;
      u.uWind.value = wound;
      u.uTurn.value = (owner.trail.seen(Math.min(t, T.until), print)?.yaw ?? owner.yaw) + 0.07 * Math.sin(0.7 * Math.max(0, t - T.until));
      u.uLean.value = ramp(t, T.yours, T.go);
      u.uRush.value = rush;
      u.uBeat.value = cue.kick;
      u.uGain.value = mix(0.6, 0.42, wound) + (soft ? 0 : 0.14 * cue.kick);
      u.uPixel.value = pixel;
      const yaw = approach(owner, t, at);
      u.uDoor.value.copy(at).setY(DOOR.high * 0.45);
      way.mesh.position.copy(at);
      way.mesh.rotation.y = yaw;
      const burst = Math.max(0, t - T.go);
      const ajar = 0.012 * ramp(t, T.yours, T.out) + 0.05 * ramp(t, T.out, T.go);
      opened(rush, half);
      way.show(burst > 0 ? Math.max(ajar, soft ? ramp(burst, 0, 0.5) : Math.min(1, (half.x * 2) / DOOR.wide)) : ajar, 0.35 * ramp(t, T.yours, T.go) * (1 - 0.7 * Math.min(1, rush)), 1 - 0.6 * Math.min(1, rush));
      way.mesh.scale.set(Math.max(1, (half.x * 2) / DOOR.wide), (half.y * 2) / DOOR.high, 1);
      // From "Go." on the door is the real one, with the next place in it. The floor goes on showing this one. Reduced motion has no such seam.
      way.mesh.visible = t > T.yours;
      way.mirrored(soft || burst < 0.02 ? null : floor.mesh.getRenderTarget());

      const f = floor.uniforms;
      floor.show(black);
      floor.rest(t < T.in);
      f.uUnder.value = (0.12 * awake * (0.5 + breath) + 0.5 * struck + 0.9 * ramp(t, T.lift, T.lift + 0.2)) * Math.exp(-up / 9) * (1 - black);
      dust.show(t, spot.copy(BED).add(bed.lampAt), (1 - dim) * (1 - black), awake * (1 - office), pixel);
      f.uRing.value.set(strokes.centre.x, strokes.centre.z, cue.phase, cue.driving && !soft ? black * (1 - ramp(t, T.glow, T.mine)) : 0);
      fog.color.lerpColors(midnight, hazy, office).lerp(nothing, black);
      fog.near = mix(mix(26, 9, office), 200, black);
      fog.far = mix(mix(74, 64, office), 900, black);
      const day = ramp(burst, 0, 0.2);
      grade.bloom = mix(mix(0.6, 0.45, office), mix(0.95, 0.6, day), black);
      grade.bloomThreshold = mix(1, mix(0.55, 1.1, day), black);
      grade.exposure = mix(1.15, 1, black);
      const warmth = Math.max(0, 1 - owner.at.distanceTo(BED) / 7) * (1 - 0.85 * dim) * (1 - black);
      grade.hands
        .setRGB(0.2 + 0.9 * warmth, 0.26 + 0.5 * warmth, 0.46 + 0.1 * warmth)
        .multiplyScalar(1 + 0.8 * office * (1 - black))
        .lerp(drawn.setRGB(0.5, 0.45, 0.6).multiplyScalar(0.7 + 0.5 * wound + 1.4 * Math.min(1, rush)), black);
    },
    dispose() {
      performer.group.removeFromParent();
      double.group.removeFromParent();
      copies.mesh.removeFromParent();
      copies.dispose();
      strokes.mesh.removeFromParent();
      strokes.dispose();
      pairs.dispose();
      floor.mesh.removeFromParent();
      floor.dispose();
      way.dispose();
      studio.dispose();
      tower.dispose();
      release(scene);
    },
  };
};
