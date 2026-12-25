import * as THREE from 'three';
import { CEILING_GLYPH, FLOOR, JUKEBOX, LOFT } from '../../../../shared/layout';
import type { Spot as Place } from '../../concert/act';
import { DARK } from '../../concert/lobby';
import { flare, Outside, Shafts } from '../../concert/office/light';
import { borrowSet, type Lamp, type Spot } from '../../concert/office/set';
import { type Gaze, gazeAt, Shift } from '../../concert/office/shift';
import { footprint, type Owner } from '../../concert/owner';
import { breathe } from '../../concert/turns';
import type { Solid, Venue } from '../../concert/venue';
import { look, type MakeAct, release, unculled } from '../act';
import { Beam, HANGING } from '../office/beam';
import { borrowCargo, CASH, DOWN, OPENS } from '../office/cargo';
import { CARD } from '../office/card';
import { facing, HUNT, lines, type Marcher, marcher, paced, PAIRS, stood, sweep } from '../office/hunt';
import { type Bell, bellAt, DEEP, STEPS } from '../office/money';
import { Haunted, SAYS } from '../office/haunted';
import { inTheWay, landing, onBoard, onDeck, type Stand } from '../office/places';
import { beside, cardSolids, fallen, leaning, pushed, type Tip } from '../office/topple';
import { LID, WASHER } from '../office/rotary';
import { PAGE } from '../office/screens';
import { GiftBox, walls } from '../office/shell';
import { Socks } from '../office/wardrobe';
import { hidden, Washing } from '../office/washing';
import { type Cue, ramp, sung, timeOfBar } from '../score';
import { clamp01, mix } from '../stage/kit';
import { ADRIFT } from '../colony/voyage';

const PUSH = { text: 'Click to push it over', above: true };
const LIKELY = 'The most likely';
const T = {
  ...HUNT,
  universal: CASH,
  high: sung('Universal high', 'high'),
  most: sung(LIKELY, 'most'),
  likely: sung(LIKELY, 'likely'),
  outcome: sung(LIKELY, 'outcome'),
  /** The bass comes in and the walls go out. */
  open: OPENS,
  sinks: timeOfBar(8.5),
  /** The curve drops away, faster than anybody falls. */
  drops: timeOfBar(8.5) + 0.35,
  /** Nothing weighs what it did, and every foot leaves the floor. */
  free: timeOfBar(8.5) + 0.28,
  bar9: timeOfBar(9),
} as const;
const CEILING = 4.3;
const SKY = 8.4;
/** The curve goes up to the ceiling, waits for it to leave, goes on through, and puts everyone down on the deck. */
const curve = (t: number) => {
  const up = ramp(t, T.most - 0.1, T.outcome) * CEILING + ramp(t, T.open + 0.1, T.open + 0.95) * (SKY - CEILING);
  return up * (1 - ramp(t, T.drops, DOWN));
};
/** Signs and stickers go down with the lights. */
const DIM = 0.12;
/** Where the eye may open. It takes the second if the owner is standing under the first. */
const EYES = [new THREE.Vector3(-1.4, 2.42, 0), new THREE.Vector3(5.8, 2.42, 0)] as const;
const NEAR = 4.6;
/** Low in the west window, where the glare is, so that a low sun can throw their shadow the length of the room. */
const SUN = new THREE.Vector3(-17.3, 2.2, -3);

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

export const wake: MakeAct = async (kit) => {
  const set = await borrowSet(kit);
  const { cargo, back } = await borrowCargo(kit, set);
  const { props, screens, hero, rotary, money, card, beyond } = cargo;
  const { scene } = set;
  const solids = set.venue.solids ?? [];
  const { host } = kit;
  const outside = new Outside();
  const shafts = new Shafts();
  const shift = new Shift(set, undefined, host.workers);
  await breathe();
  const socks = new Socks(props.Sock, PAIRS);
  const beam = await Beam.make(host, scene, [...EYES, SUN], (work) => {
    set.begin();
    try {
      work();
    } finally {
      set.end();
    }
  });
  const washing = new Washing(beam);
  const leaving = [...walls(set), outside.group];
  // The pictures of the walls are taken in the light they will fall in.
  const box = await GiftBox.make(host, set, leaving, beyond.texture, (work) => {
    set.begin();
    try {
      set.lease.add(scene, screens.group, outside.group);
      outside.show({ sun: 1, height: 0.15 });
      screens.show(20, 1, (screen) => ({ page: screen.desk < 0 ? PAGE.cash : PAGE.off, age: 9 }));
      set.mood({ overhead: 1, air: new THREE.Color(0.5, 0.36, 0.22), bulbs: 0.8, glow: 0, daylight: 0 });
      set.light([], []);
      work();
    } finally {
      set.end();
      // Handing the scene back took them out of the group they came from.
      cargo.group.add(screens.group);
    }
  });
  const fan = findFan(set.room);
  const haunted = new Haunted();
  haunted.seats(screens.list);
  /** The notes that float off the jukebox while it plays. It is not in the mood. */
  const notes: THREE.Object3D[] = [];
  set.room.traverse((node) => {
    if ((node.userData.interact as { kind?: string } | undefined)?.kind === 'jukebox') node.traverse((part) => void (part instanceof THREE.Sprite && notes.push(part)));
  });
  const glare = flare('#ff9a3c');
  const guests = new THREE.Group();
  guests.add(outside.group, shafts.mesh, shift.droids.group, socks.mesh, glare.mesh, washing.group, box.group, beam.group, haunted.mesh);
  const seen = unculled(host, guests, cargo.group);

  const red = new THREE.Color('#ff1206');
  const ember = new THREE.Color(1, 0.03, 0.01);
  const amber = new THREE.Color(1, 0.3, 0.075);
  const white = new THREE.Color(1.25, 1.4, 1.5);
  const eyes = new THREE.Color();
  const air = new THREE.Color();
  const tint = new THREE.Color();
  const light = new THREE.Color();
  const lookAt = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const to = new THREE.Vector3();
  const feet = new THREE.Vector3();
  const from = new THREE.Vector3();
  const sunlit = new THREE.Vector3(-1, 0.2, 0);
  const pair: Marcher = { x: 0, y: 0, z: 0, heading: 0, stride: 0, fold: 0, tumble: 0, lean: 0 };
  const spots: Spot[] = Array.from({ length: 16 }, () => ({ at: new THREE.Vector3(), toward: new THREE.Vector3(), reach: 4, color: new THREE.Color(), power: 0 }));
  const lamps: Lamp[] = Array.from({ length: 4 }, () => ({ at: new THREE.Vector3(), reach: 20, color: new THREE.Color(), power: 0 }));
  const grade = look({ film: 0, bloom: 0.45, grain: 0.02, vignette: 0.25 });
  /** What the jukebox says, and from when. */
  const SPEECH = [
    [T.woke, SAYS.you],
    [T.up, SAYS.behind],
    [T.socks, SAYS.hide],
    [T.back, SAYS.found],
    [T.wake, SAYS.morning],
    [T.ending, SAYS.ending],
    [T.universal, SAYS.jackpot],
  ] as const;
  const SPOKEN = [new THREE.Color('#ff2a14'), new THREE.Color('#ff9a4a'), new THREE.Color('#46d28c')] as const;
  const spoken = { color: SPOKEN[0] as THREE.Color, power: 0, near: 0 };
  /** Whoever is still at the jukebox has their back to everything, so the glass shows it to them and the screen tells them. */
  function haunt(t: number, kick: number, owner: Owner, eye: { place: THREE.Vector3; lit: number; caught: number }, dawn: number, turned: number) {
    haunted.mesh.visible = t > T.dark && t < T.bar9;
    spoken.power = 0;
    if (!haunted.mesh.visible) return;
    for (const note of notes) if (note.visible) set.lease.hide(note);
    const { uniforms: u } = haunted.mesh.material;
    let i = SPEECH.length - 1;
    while (i >= 0 && t < SPEECH[i][0]) i--;
    const closing = ramp(t, T.sinks, T.sinks + 0.5);
    u.page.value = i < 0 || closing > 0 ? SAYS.off : SPEECH[i][1];
    u.was.value = i > 0 ? SPEECH[i - 1][1] : SAYS.off;
    u.age.value = i < 0 ? 0 : t - SPEECH[i][0];
    u.shut.value = i < 0 ? t - T.dark : closing;
    u.cover.value = ramp(t, T.dark, T.dark + 0.14) * (1 - ramp(t, T.drops, DOWN));
    u.time.value = t;
    u.kick.value = kick;
    u.lit.value = eye.lit;
    u.open.value = ramp(t, T.opens, T.opens + 0.32);
    u.caught.value = eye.caught;
    u.eye.value.copy(eye.place);
    u.sun.value.set(-17.4, mix(1.1, 2.75, ramp(t, T.wake, T.ending)), -3);
    u.dawn.value = dawn;
    u.day.value = ramp(t, T.universal, T.universal + 0.8);
    for (const [n, { seat }] of set.desks.entries()) haunted.stare(n, to.setFromMatrixPosition(seat.matrixWorld).setY(1.25), turned * (1 - u.day.value));
    if (i < 0 || closing > 0) return;
    spoken.color = SPOKEN[t < T.wake ? 0 : t < T.universal ? 1 : 2];
    const fresh = Math.exp(-u.age.value * 5);
    spoken.power = (0.75 + 0.35 * kick + 1.2 * fresh) * (1 - 0.6 * dawn);
    const [dx, dz] = [haunted.at.x - owner.at.x, haunted.at.z - owner.at.z];
    const away = Math.hypot(dx, dz);
    spoken.near = (1 - ramp(away, 1.2, 4.5)) * ramp((dx * -Math.sin(owner.yaw) + dz * -Math.cos(owner.yaw)) / Math.max(0.3, away), 0, 0.7);
  }

  const eyeFor = (owner: Owner) => {
    stood(owner, T.dark, from);
    return Math.hypot(from.x - EYES[0].x, from.z - EYES[0].z) < NEAR ? 1 : 0;
  };
  const linesFor = (owner: Owner) => {
    const eye = EYES[eyeFor(owner)];
    return lines(stood(owner, T.folding - 0.05, from), eye);
  };
  const cluttered = inTheWay(solids, CARD.height);
  /** Where it came down for everybody who has been here. The search is long and asked for many times a frame, and they stood where they stood. */
  const found = new WeakMap<Owner, { x: number; z: number; yaw: number; eye: number; spot: Stand }>();
  /** Where the card comes down: chosen as it is sung, a moment before it lands. */
  const cardFor = (owner: Owner): Stand => {
    const eye = eyeFor(owner);
    const { x, z } = stood(owner, T.dropped - 0.3, from);
    const yaw = facing(owner, T.dropped - 0.3);
    const last = found.get(owner);
    if (last && last.x === x && last.z === z && last.yaw === yaw && last.eye === eye) return last.spot;
    const spot = landing(cluttered, { x, z, yaw }, CARD.width, EYES[eye]);
    found.set(owner, { x, z, yaw, eye, spot });
    return spot;
  };
  /** Who pushed it over, and when. */
  const tipFor = ({ deeds }: Owner): Tip | null => {
    const tip = deeds.last('tip');
    return tip ? { time: tip.time, way: tip.strength > 0 ? 1 : -1 } : null;
  };
  const bell: Bell = { x: 0, z: 0, height: 0, sigma: 2.4 };
  /** Its mean is wherever they stand as it is sung, clear of the walls and of the loft. */
  const bellFor = (owner: Owner, time: number): Bell => {
    stood(owner, T.most, from);
    bell.x = THREE.MathUtils.clamp(from.x, FLOOR.minX + 2.5, FLOOR.maxX - 2.5);
    bell.z = THREE.MathUtils.clamp(from.z, FLOOR.minZ + 2.5, FLOOR.maxZ - 2.5);
    // Keep even the shoulder of the rising pile below headroom under the loft until its walls leave.
    if (bell.x > LOFT.minX - 7) bell.z = Math.min(bell.z, LOFT.minZ - 2 * bell.sigma);
    bell.height = curve(time);
    return bell;
  };
  const beneath = (x: number, z: number, y: number) => (x > FLOOR.minX && x < FLOOR.maxX && z > FLOOR.minZ && z < FLOOR.maxZ ? bellAt(bell, x, z) : set.venue.ground(x, z, y));
  const adrift = (x: number, z: number) => (onDeck(x, z) ? bellAt(bell, x, z) : -Infinity);
  // Feet that kept to the curve as it dropped would be pulled down with it.
  const bare = (x: number, z: number) => (onDeck(x, z) ? 0 : -Infinity);
  const washer: Solid = { x: 0, z: 0, radius: WASHER, top: LID };
  /** What has turned up in the room since the lights went, on top of what was there. */
  function furnished(room: Venue, owner: Owner, time: number): Venue {
    const { x, z } = EYES[eyeFor(owner)];
    const extra: Solid[] = [Object.assign(washer, { x, z, top: LID + Math.max(0, beneath(x, z, 0)) })];
    if (time > T.dropped) extra.push(...cardSolids(cardFor(owner), tipFor(owner), time).map((solid) => ({ ...solid, top: solid.top + Math.max(0, beneath(solid.x, solid.z, 0)) })));
    return { ...room, solids: [...(room.solids ?? []), ...extra] };
  }
  /** The walls are thin enough to run through at a sprint, and friends would. */
  const keep = (at: THREE.Vector3) => void ((at.x = THREE.MathUtils.clamp(at.x, FLOOR.minX + 0.3, FLOOR.maxX - 0.3)), (at.z = THREE.MathUtils.clamp(at.z, FLOOR.minZ + 0.3, FLOOR.maxZ - 0.3)));
  const dark: Venue = { ...set.venue, keep };
  const indoors: Venue = { ...dark, ground: beneath };
  // With the walls go everything that hung on them, and the street.
  const raft: Venue = { ...set.venue, ground: adrift, solids: solids.filter(onBoard) };

  const mark = footprint();
  /** The last few seconds of their way through the money, and the last few times they landed in it. */
  function wade(owner: Owner, time: number) {
    const { steps } = money.uniforms;
    let n = 0;
    for (const deed of owner.deeds.log.slice(-60)) if ((deed.kind === 'land' || deed.kind === 'slam') && time - deed.time < 3 && n < 4) steps.value[n++].set(deed.at.x, deed.at.z, deed.time, 1.2 + Math.min(1.3, deed.strength * 0.14));
    // At fixed beats of the clock, so a step stays where it was made.
    const every = 0.1;
    for (let k = 0; n < STEPS; k++) {
      const at = Math.floor(time / every - k) * every;
      const now = k === 0 ? time : at;
      const found = at > T.universal && owner.trail.when(now, mark);
      if (!found) {
        steps.value[n++].set(0, 0, 0, 0);
        continue;
      }
      const { x, z } = found.at;
      const y = found.at.y - bellAt(bell, x, z);
      const before = owner.trail.when(now - every, mark);
      const speed = before ? Math.hypot(x - before.at.x, z - before.at.z) / every : 0;
      steps.value[n++].set(x, z, now, y > 0.5 ? 0 : 0.12 + Math.min(1.1, speed * 0.16));
    }
  }
  const hang = (time: number) => (i: number) => {
    const down = Math.min(1, Math.max(0, (time - T.folding + 0.04 - i * 0.07) / 0.42));
    const drop = down === 0 ? 0 : 1 - (1 - down) ** 3 + 0.05 * Math.sin(down * Math.PI * 3) * (1 - down);
    return drop * (1 - ramp(time, T.dropped + 0.02 + i * 0.03, T.dropped + 0.3 + i * 0.03));
  };

  function pose({ time: t, soft, kick }: Cue, owner: Owner) {
    const { lease } = set;
    lease.add(scene, guests, cargo.group);
    const place = eyeFor(owner);
    const eye = EYES[place];
    const dawn = ramp(t, T.wake - 0.05, T.babe + 0.2);
    const lands = t - T.dropped;
    const cashAt = t - T.universal;
    const spot = cardFor(owner);
    if (lands > -0.06) for (const part of fan) lease.hide(part);

    // The breakers go a row of desks at a time, from the far wall to over their heads.
    const rows = t < T.dark ? null : t < T.dark + 0.11 ? 2 : t < T.dark + 0.22 ? 1 : 0;
    if (rows !== null) {
      air.setRGB(0.02, 0.022, 0.036);
      if (dawn) air.lerp(tint.setRGB(0.2, 0.11, 0.09), dawn);
      if (cashAt > 0) air.lerp(tint.setRGB(0.42, 0.33, 0.22), ramp(cashAt, 0, 0.8));
      const day = dawn * 0.12 + ramp(t, T.ending, T.dropped) * 0.4 + ramp(cashAt, 0, 0.6) * 0.25;
      set.mood({ overhead: rows ? 1 : day, rows, air: rows ? undefined : air, bulbs: rows ? 0.35 * rows : dawn * 0.8, glow: rows ? 0 : dawn, unlit: rows ? 1 : mix(DIM, 1, dawn), daylight: rows ? 1 - 0.3 * (3 - rows) : 0 });
    }
    outside.show({ sun: dawn, height: mix(-0.045, 0.06, ramp(t, T.wake, T.ending)) + ramp(t, T.universal, T.universal + 3) * 0.09, night: 1, moon: 0 });
    shafts.show(t, dawn * mix(2.4, 1, ramp(t, T.dropped, T.universal)), 0.02 + 0.045 * ramp(t, T.wake, T.universal));
    const rude = dawn * (1 - ramp(t, T.ending + 0.2, T.universal));
    glare.mesh.visible = rude > 0;
    glare.mesh.position.set(-17.4, mix(1.1, 2.75, ramp(t, T.wake, T.ending)), -3);
    glare.uniforms.power.value = rude * (soft ? 0.8 : 1.35);
    glare.uniforms.size.value.set(mix(5, 13, dawn), mix(3, 8, dawn));

    // It opens, hunts, and shuts as the sun comes in.
    const open = soft ? ramp(t, T.opens, T.opens + 0.3) : Number(t >= T.opens) * (0.7 + 0.3 * ramp(t, T.opens, T.opens + 0.12));
    const lit = open * (1 - ramp(t, T.wake, T.wake + 0.14));
    const risen = ramp(t, T.wake + 0.12, T.babe + 0.1) * (1 - ramp(t, T.dropped, T.universal + 0.3));
    // The socks on the line stop dead when it comes back, with a gap between them that lets it see.
    const pace = paced(Math.min(t, T.back - 0.1), T.opens);
    stood(owner, T.back, feet);
    const phase = Math.atan2(feet.z - eye.z, feet.x - eye.x) - HANGING.spin(paced(T.back - 0.1, T.opens)) + Math.PI / HANGING.pairs;
    washing.show(linesFor(owner), hang(t), { room: light.copy(air).multiplyScalar(0.5), day: tint.setRGB(1, 0.62, 0.34).multiplyScalar(dawn * 0.35), from: sunlit, glow: lit > 0 ? 0.3 * lit : risen * 0.2 }, soft);
    const unseen = t >= T.back && hidden(washing.sheets, eye, stood(owner, T.back, feet));
    // It is a moment behind them, so somebody quick can stay out of it.
    stood(owner, unseen ? T.back : t - 0.22, feet);
    aim.set(feet.x - eye.x, feet.y + 1.15 - eye.y, feet.z - eye.z);
    const away = Math.max(1, Math.hypot(aim.x, aim.z));
    const off = sweep(t, unseen) / away;
    aim.set(aim.x + aim.z * off, aim.y, aim.z - aim.x * off).normalize();
    const stare = unseen ? 0 : ramp(t, T.back, T.back + 0.3);
    // The pool of light is as wide wherever they are, so it is always something they could step out of.
    const half = THREE.MathUtils.clamp(Math.atan(mix(3.1, 1.9, stare) / away), 0.07, 0.5);
    if (lit > 0) beam.show({ place, aim, half, power: lit * mix(640, 800, stare), fog: lit * mix(0.11, 0.17, stare), time: t, feet: owner.at, friends: owner.friends, sheets: washing.sheets, color: ember, pace, phase });
    else beam.show({ place: EYES.length, aim: aim.set(1, -0.08, 0.2), half: 1.5, power: risen * 9, fog: 0, time: t, feet: owner.at, friends: owner.friends, sheets: washing.sheets, color: amber, flood: 1 });
    to.set(owner.at.x - eye.x, owner.at.y + 1.2 - eye.y, owner.at.z - eye.z).normalize();
    if (lit > 0) from.copy(aim);
    const caught = lit > 0 ? lit * (1 - ramp(Math.acos(Math.min(1, to.dot(from))), half * 0.2, half * 0.9)) * (hidden(washing.sheets, eye, owner.at) ? 0.1 : 1) : 0;

    const heading = lit > 0 ? Math.atan2(aim.x, aim.z) : Math.atan2(owner.at.x - eye.x, owner.at.z - eye.z);
    const lift = bellAt(bellFor(owner, t), eye.x, eye.z);
    const tip = tipFor(owner);
    Object.assign(cargo.rest, { pace, phase, tip }).eye.copy(eye);
    Object.assign(cargo.rest.spot, spot);
    rotary.group.visible = t > T.dark + 0.22;
    hero.group.visible = card.group.visible = true;
    rotary.show({
      at: eye,
      heading,
      pace,
      phase,
      time: t,
      fallen: lands,
      glow: light
        .copy(ember)
        .multiplyScalar(1.3 * lit)
        .lerp(tint.setRGB(0.5, 0.62, 0.7), dawn),
    });
    rotary.group.position.y = lift;
    const shame = ramp(t, T.babe, T.ending);
    hero.show({
      x: eye.x - Math.sin(heading) * 0.2,
      z: eye.z - Math.cos(heading) * 0.2,
      y: LID + lift,
      heading,
      gaze: { yaw: 0.5 * shame, pitch: mix(-aim.y * 0.9, 0.2, dawn), roll: 0.1 * shame },
      lid: mix(0.02, 1, dawn),
      eyes: eyes.copy(white).multiplyScalar(0.8),
      scan: Math.sin(t * 4.1) * (1 - stare),
      red: lit,
      blush: shame,
    });
    hero.lens.mesh.position.copy(eye);
    hero.lens.uniforms.power.value = lit * mix(0.7, 2.7, caught);
    hero.lens.uniforms.size.value.set(mix(1.6, 5, caught), mix(0.5, 1.7, caught));
    hero.lens.uniforms.streak.value = 1.4;

    screens.show(t, 1, (screen) => {
      const far = screen.at.distanceTo(from.copy(owner.at)) * 0.022;
      if (t > T.open && screen.desk < 0) return { page: PAGE.off, age: 0 };
      if (cashAt > far) return { page: PAGE.cash, age: cashAt - far, gain: 1.15 };
      if (t > T.wake) return { page: PAGE.socks, age: 0.05 + t - T.wake - far * 0.3, gain: 0.85 };
      return { page: PAGE.skynet, age: t - T.woke - far, gain: mix(1.1, 0.13, ramp(t, T.woke + 0.35, T.folding)) };
    });

    // The night shift turns as one on "up" to look at them.
    const turned = ramp(t, T.up, T.up + 0.14);
    lookAt.copy(owner.eye);
    if (lands > 0) lookAt.lerp(to.set(spot.x, 1.8, spot.z), ramp(lands, 0.05, 0.25));
    eyes
      .copy(red)
      .multiplyScalar(2.6 / DIM)
      .lerp(white, dawn);
    shift.show(eyes, (body, i) => {
      const lag = i * 0.013;
      const gaze: Gaze = gazeAt(body, lookAt);
      const k = ramp(t, T.up + lag, T.up + 0.12 + lag);
      return {
        gaze: { yaw: gaze.yaw * k, pitch: mix(0.28, gaze.pitch, k) },
        lid: turned,
        bob: (lands > 0 ? Math.max(0, Math.sin(Math.min(1, (lands - lag) / 0.34) * Math.PI)) * 0.14 : 0) + bellAt(bellFor(owner, t), body.elements[12], body.elements[14]),
      };
    });

    haunt(t, kick, owner, { place: eye, lit, caught }, dawn, turned);
    socks.mesh.visible = t > T.folding && t < T.universal + 3;
    if (socks.mesh.visible)
      for (let i = 0; i < PAIRS; i++) {
        const { x, y, z, heading: way, stride, fold, tumble, lean } = marcher(i, t, owner, solids, pair);
        const hop = lands > 0 ? Math.max(0, Math.sin(Math.min(1, lands / 0.42) * Math.PI)) * 0.5 : 0;
        const under = Math.abs((x - spot.x) * Math.sin(spot.yaw) + (z - spot.z) * Math.cos(spot.yaw)) < 0.25 && Math.hypot(x - spot.x, z - spot.z) < CARD.width / 2 ? ramp(lands, -0.02, 0.03) : 0;
        socks.place(i, x, y + hop * (1 - under), z, way, stride || 0.5, fold, 1.3, tumble - lean * 0.5, under);
      }
    card.show(lands, spot, light.setRGB(1, 0.93, 0.84).multiplyScalar(mix(0.9, 1.15, ramp(cashAt, 0, 0.5))), bellAt(bellFor(owner, t), spot.x, spot.z), t < T.open ? owner.eye : null, leaning(tip, t));

    const gold = ramp(t, T.open, T.bar9);
    money.group.visible = cashAt > 0;
    if (money.group.visible) {
      wade(owner, t);
      cargo.count(gold);
      money.show(t, DEEP * ramp(t, T.high - 0.1, T.most - 0.8) * (1 - ramp(t, T.sinks + 0.2, T.bar9)), bellFor(owner, t));
    }
    if (t > DOWN) cargo.sail(t, owner.at);
    const opening = clamp01((t - T.open) / (T.bar9 - 0.05 - T.open));
    box.show(set, opening, mix(1.7, 1, ramp(t, T.open, T.open + 1)), light.setRGB(1, 0.94, 0.86));

    let n = 0;
    const lamp = (at: THREE.Vector3, toward: THREE.Vector3, reach: number, color: THREE.Color, power: number) => {
      if (n >= spots.length || power <= 0) return;
      const s = spots[n++];
      s.at.copy(at);
      s.toward.copy(toward);
      s.color.copy(color);
      s.reach = reach;
      s.power = power;
    };
    lamp(haunted.at, haunted.facing, 4.2, spoken.color, spoken.power * 1.6);
    for (const screen of screens.list) {
      const on = t < T.wake ? ramp(t, T.woke + 0.05, T.woke + 0.3) * mix(0.5, 0.05, ramp(t, T.woke + 0.35, T.folding)) : cashAt > 0 ? ramp(cashAt, 0, 0.3) * 2 : 0.6;
      lamp(screen.at, screen.facing, screen.desk < 0 ? 7 : 3.6, t < T.wake ? red : light.set(cashAt > 0 ? '#46d28c' : '#ffca8a'), on);
    }
    for (const [i, z] of [-9, -3, 3, 9].entries()) {
      lamps[i].at.set(-16.5, 2.6, z);
      lamps[i].reach = 34;
      lamps[i].color.setRGB(1, 0.5, 0.2);
      lamps[i].power = dawn * mix(2.1, 1, ramp(t, T.dropped, T.universal));
    }
    if (rows === 0) set.light(spots.slice(0, n), lamps);

    grade.bloom = mix(0.5, 0.42, dawn);
    // The house lights were already down for the count, and what the breakers take is the last of them.
    grade.film = rows === 0 ? 0 : 1;
    grade.exposure = rows === 0 ? 1 + (soft ? 0 : Math.exp(-Math.abs(lands) * 14) * 0.12) : DARK;
    grade.split = soft || lands < 0 ? 0 : 5 * Math.exp(-9 * lands);
    grade.tint.setRGB(1, mix(1, 0.94, dawn), mix(1, 0.86, dawn));
    if (rows !== 0) grade.hands.setScalar(0.55 * DARK);
    else
      grade.hands
        .setRGB(0.1, 0.11, 0.16)
        .lerp(tint.setRGB(1.5, 0.16, 0.1), caught)
        .lerp(tint.setRGB(1, 0.86, 0.72), dawn)
        .lerp(tint.copy(spoken.color).multiplyScalar(0.9), 0.75 * Math.min(1, spoken.power) * spoken.near * (1 - dawn));
  }

  /** Where each friend tends to be as the washing comes down: metres on towards the eye, and to the right of that. */
  const COVER = [
    [2.4, 1.7],
    [2.4, -1.9],
    [1, 2.6],
    [0.8, -2.8],
  ] as const;
  const behind: Place[] = Array.from({ length: 4 }, () => ({ at: new THREE.Vector3(), yaw: 0, settled: 0, pose: 'hold' }));

  function topple(owner: Owner, time: number, way: 1 | -1) {
    owner.deeds.note('tip', time, owner.at, undefined, way);
    host.sound('squeak', 0.5);
  }
  /** From further than they need to walk, if they are looking at it. */
  function shoveable({ time }: Cue, owner: Owner): 1 | -1 | null {
    if (time < T.dropped + 0.55 || time > T.drops - 0.2 || tipFor(owner)) return null;
    const spot = cardFor(owner);
    const [dx, dz] = [spot.x - owner.at.x, spot.z - owner.at.z];
    return dx * -Math.sin(owner.yaw) + dz * -Math.cos(owner.yaw) > 0.8 * Math.hypot(dx, dz) ? pushed(spot, owner.at.x, owner.at.z, 6.5) : null;
  }

  /** The pair a kick would reach. */
  function within(cue: Cue, owner: Owner): number | null {
    if (cue.time < T.socks || cue.time > T.universal + 2) return null;
    let best: number | null = null;
    let least = 1.9;
    for (let i = 0; i < PAIRS; i++) {
      marcher(i, cue.time, owner, solids, pair);
      const [dx, dz] = [pair.x - owner.at.x, pair.z - owner.at.z];
      const away = Math.hypot(dx, dz);
      if (away > least || pair.tumble || dx * -Math.sin(owner.yaw) + dz * -Math.cos(owner.yaw) < away * 0.5) continue;
      least = away;
      best = i;
    }
    return best;
  }

  return {
    id: 'wake',
    // Face into the room to warm both the card and the sky through the torn roof.
    preview: { time: T.dropped, yaw: Math.PI / 2 },
    scene,
    look: grade,
    // Up against the jukebox and facing it, as somebody who has just put the record on is. The curve rises under them, so somebody who skips to the middle of it starts at the top.
    spawn: ({ time }) => ({ at: new THREE.Vector3(JUKEBOX.x - 1.3, curve(time), JUKEBOX.z), yaw: -Math.PI / 2 }),
    focus({ time }, out, owner) {
      if (time < T.dropped - 0.3) return out.copy(EYES[0]);
      const tip = tipFor(owner);
      const { x, z } = cardFor(owner);
      // Friends keep out of the way of whatever this is, so it stays on the card until it has been read or pushed over.
      return out.set(x, 1.8, z).lerp(to.set(0, 2, 0), Math.max(ramp(time, T.universal + 0.6, T.high + 1), tip ? ramp(time, tip.time, tip.time + 0.8) : 0));
    },
    venue({ time }, owner) {
      if (time < T.opens) return dark;
      bellFor(owner, time);
      return furnished(time < T.open ? indoors : { ...raft, ground: time < T.drops ? adrift : bare, gravity: mix(1, ADRIFT, ramp(time, T.open + 0.3, T.free)) }, owner, time);
    },
    squad({ time }, owner) {
      const settled = ramp(time, T.folding + 0.15, T.back - 0.5) * (1 - ramp(time, T.wake, T.wake + 0.6));
      if (settled <= 0) return null;
      const hung = linesFor(owner);
      if (!hung.length) return null;
      const eye = EYES[eyeFor(owner)];
      const [cx, cz] = [from.x, from.z];
      const off = Math.hypot(eye.x - cx, eye.z - cz);
      const [ux, uz] = [(eye.x - cx) / off, (eye.z - cz) / off];
      // Two can stand behind each. The nearest sheet is the owner's, until there is nowhere else.
      const free = hung.flatMap((sheet) => [-0.42, 0.42].map((along) => ({ x: sheet.x - ux * 0.6 - uz * along, z: sheet.z - uz * 0.6 + ux * along, spare: Math.hypot(sheet.x - cx, sheet.z - cz) > 2.4 ? 0 : 5 })));
      for (const [i, seat] of behind.entries()) {
        const [on, side] = COVER[i];
        const [x, z] = [cx + ux * on - uz * side, cz + uz * on + ux * side];
        const cost = (spot: (typeof free)[number]) => Math.hypot(spot.x - x, spot.z - z) + spot.spare;
        const spot = free.reduce((a, b) => (cost(b) < cost(a) ? b : a), free[0]);
        if (free.length > 1) free.splice(free.indexOf(spot), 1);
        seat.at.set(spot.x, 0, spot.z);
        seat.yaw = Math.atan2(-ux, -uz);
        // They make room for an owner who comes to hide in the same place.
        // Nobody who hides has their name over them, least of all in front of what they hide from.
        seat.named = 1 - Math.min(1, settled * 4);
        seat.settled = settled * ramp(Math.hypot(owner.at.x - spot.x, owner.at.z - spot.z), 1.6, 3.2);
      }
      return behind;
    },
    play({ time }, owner) {
      const { deeds, body, at } = owner;
      // The bass throws them back off the jukebox, or its screen would be all they saw of this.
      if (time >= T.up && time < T.up + 0.2 && !deeds.last('kicked')) {
        const [dx, dz] = [at.x - JUKEBOX.x, at.z - JUKEBOX.z];
        const away = Math.max(0.3, Math.hypot(dx, dz));
        deeds.note('kicked', time, at);
        if (away < 2.6 && body.grounded) {
          const [x, z] = [Math.min(-0.75, dx / away), dz / away];
          const long = Math.hypot(x, z);
          body.lob(to.set(JUKEBOX.x + (x / long) * 3.9, 0, JUKEBOX.z + (z / long) * 3.9), 0.2);
          body.shake(0.5);
          host.sound('bump', 1);
        }
      }
      if (time >= T.dropped && time < T.dropped + 0.5 && !deeds.last('card')) {
        const spot = cardFor(owner);
        deeds.note('card', time, at);
        // The floor jumps, and the nearer they are the further it throws them: nobody is left with their nose on it.
        const { front } = beside(spot, at.x, at.z);
        const away = Math.max(0.6, Math.hypot(at.x - spot.x, at.z - spot.z));
        const throws = 2.2 + 2.9 * Math.max(0, 5.4 - Math.abs(front));
        const [ox, oz] = away > 1.5 ? [(at.x - spot.x) / away, (at.z - spot.z) / away] : [Math.sin(spot.yaw), Math.cos(spot.yaw)];
        if (body.grounded) body.launch(ox * throws, 3.4, oz * throws);
        body.shake(1);
        host.sound('dropped', 1);
      }
      const tip = tipFor(owner);
      if (!tip && time > T.dropped + 0.55 && time < T.drops - 0.2) {
        const way = pushed(cardFor(owner), at.x, at.z);
        if (way) topple(owner, time, way);
      }
      if (fallen(tip, time) && !deeds.last('slam')) {
        const { x, z, yaw } = cardFor(owner);
        // Where its far edge comes down.
        to.set(x - Math.sin(yaw) * 2.4 * tip.way, 0, z - Math.cos(yaw) * 2.4 * tip.way);
        deeds.note('slam', time, to, undefined, 9);
        if (body.grounded) body.launch(0, 1.9, 0);
        body.shake(0.7);
        host.sound('dropped', 0.7);
      }
      if (time >= T.free && !deeds.last('free')) {
        deeds.note('free', time, at);
        if (body.grounded) body.launch(0, 2.6, 0);
        host.sound('opened', 1);
      }
    },
    press(cue, owner) {
      const i = within(cue, owner);
      if (i === null) {
        const way = shoveable(cue, owner);
        if (way) topple(owner, cue.time, way);
        return way !== null;
      }
      marcher(i, cue.time, owner, solids, pair);
      owner.deeds.note('kick', cue.time, to.set(pair.x, pair.y, pair.z), from.set(-Math.sin(owner.yaw), 0, -Math.cos(owner.yaw)), 1, String(i));
      host.sound('thud', 0.35);
      host.sound('squeak', 0.7);
      return true;
    },
    prompt(cue, owner) {
      if (cue.time > T.socks - 0.3 && cue.time < T.back && !hidden(washing.sheets, EYES[eyeFor(owner)], owner.at)) return 'Hide behind the washing';
      if (cue.time > T.back && within(cue, owner) !== null) return 'Click to kick';
      return shoveable(cue, owner) ? PUSH : null;
    },
    update(cue, owner) {
      seen();
      set.begin();
      set.guard(() => pose(cue, owner));
    },
    drawn: () => set.end(),
    dispose() {
      set.dispose();
      beam.dispose();
      box.dispose();
      release(guests);
      back();
    },
  };
};
