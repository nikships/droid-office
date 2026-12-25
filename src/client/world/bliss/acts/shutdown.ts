import * as THREE from 'three';
import { BOARDS } from '../../../../shared/layout';
import { droidsReady } from '../../concert/office/droids';
import { type Screen, Screens } from '../../concert/office/screens';
import { borrowSet, type Lamp, type Spot } from '../../concert/office/set';
import { Shift } from '../../concert/office/shift';
import { footprint, type Owner, since } from '../../concert/owner';
import { paintInTurns } from '../../concert/paint';
import { breathe } from '../../concert/turns';
import type { Venue } from '../../concert/venue';
import { getWorkerMats } from '../../character/worker-model';
import { skyUniforms } from '../../sky/shaders';
import { clamp01, mix } from '../../whitepill/stage/kit';
import { unculled } from '../../concert/act';
import { look, release, type MakeAct } from '../act';
import { bakeClouds, skyDome } from '../office/clouds';
import { Keys } from '../office/keys';
import { Mirrored } from '../office/mirrored';
import { windows } from '../office/panes';
import { quiet } from '../office/quiet';
import { PAGE, pages, SAFE } from '../office/screens';
import { Blade, RealBlade, SPROUT, TALL } from '../office/blade';
import { Sunrise } from '../office/sunrise';
import { collapse, Switches } from '../office/switches';
import { Threshold } from '../office/threshold';
import { indoors, openBalcony, wayFrom, wayIn } from '../office/way-in';
import { type Cue, ramp, sung, timeOfBar } from '../score';

const WORDS = "It's now safe";
const T = {
  home: timeOfBar(93),
  its: sung(WORDS, "It's"),
  computer: sung(WORDS, 'computer'),
  bar96: timeOfBar(96),
  /** The show's own light is out by now, and from here on the office's comes back. */
  settle: 178.6,
  /** Nothing in the room is the show's any more, except one blade of grass. */
  own: 180.8,
} as const;
/** The closing run, in sixteenths after bar 96. The grass comes up a little with each note, and the last one is the last of the song. */
const RUN = [7, 9, 10, 11, 12, 13, 14, 15].map((n) => timeOfBar(96 + n / 16));
const LAST = RUN[RUN.length - 1];
/** The empty bar before the voice, in sixteenths, and then every word that is sung. */
const NOTES = [...Array.from({ length: 12 }, (_, n) => timeOfBar(93 + (n + 4) / 16)), ...SAFE.words.map(([, from]) => from)];

/** The whole sentence is there, and how long it stays before anybody can switch it off. */
const WHOLE = T.computer + 0.14;
const READ = 2;
/** Seconds their keys have to be left alone before the way in carries them on. */
const RESTS = 0.45;
/** Seconds whoever walks in gets to see the hall before the way home is what there is to follow. */
const LOOKS = 0.8;

/** How near the grass has to be to touch it. */
const REACH = 2.9;
/** Metres a second beyond a run. */
const FAST = 8;
/** The middle of the hall, and the wall over everybody's desks that the words are on. */
const DESKS = new THREE.Vector3(-4.5, 1.4, 1);
const BOARD = new THREE.Vector3(BOARDS.pulls.x, BOARDS.pulls.y, BOARDS.pulls.z);

export const shutdown: MakeAct = async (kit) => {
  const { host } = kit;
  const set = await borrowSet(kit);
  await droidsReady();
  await breathe();
  const { scene } = set;
  const maps = await paintInTurns(host.renderer, bakeClouds);
  const dome = skyDome(maps);
  const outside = windows(dome);
  openBalcony(outside);
  outside.traverse((pane) => {
    if (pane instanceof THREE.Mesh) (pane.material as THREE.Material).transparent = true;
  });
  const sunrise = new Sunrise();
  const blade = new Blade([{ at: SPROUT, yaw: 0 }]);
  // Everybody else's comes up between the same two keys.
  const gap = set.boss.worldToLocal(SPROUT.clone());
  const spin = new THREE.Euler();
  const lawn = set.desks.map(({ laptop }) => ({ at: laptop.localToWorld(gap.clone()), yaw: spin.setFromRotationMatrix(laptop.matrixWorld, 'YXZ').y }));
  const others = new Blade(lawn);
  const real = new RealBlade();
  const threshold = new Threshold();
  await breathe();
  const ink = pages(maps);
  // What is left of the black glass at the end is seen through, before whatever glass stands in front of it.
  ink.transparent = true;
  const screens = new Screens(set, ink, true);
  for (const part of screens.group.children) part.renderOrder = -9;
  await breathe();
  const shift = new Shift(set, undefined, host.workers);
  await breathe();
  const boss = set.desks.length;
  const mirrored = new Mirrored(ink, screens.list[boss]);
  const keys = new Keys(set.boss, screens.list[boss]);
  const hush = quiet(set);
  const switches = new Switches(screens.list, boss, BOARD, NOTES, WHOLE + READ, LAST);
  const guests = new THREE.Group();
  guests.add(outside, sunrise.group, screens.group, mirrored.mesh, keys.group, shift.droids.group, blade.group, others.group, real.group, threshold.mesh);
  const seen = unculled(host, guests);
  /** Whoever was only lent to an empty desk goes the way dew does. */
  const lent = new Set<THREE.MeshToonMaterial | THREE.MeshBasicMaterial>([shift.droids.eyes]);
  for (const group of [screens.group, shift.droids.group])
    group.traverse((node) => {
      if (!(node instanceof THREE.Mesh && (node.material === shift.droids.eyes || node.material instanceof THREE.MeshToonMaterial))) return;
      lent.add(node.material);
      node.renderOrder = -10;
    });
  for (const material of lent) material.transparent = true;

  const air = new THREE.Color();
  const tint = new THREE.Color();
  const eyes = new THREE.Color();
  const blue = new THREE.Color('#8fb8ff');
  const orange = new THREE.Color('#ff7a1c');
  const outdoors = new THREE.Color(1, 0.85, 0.58);
  const sunColor = new THREE.Color();
  const glass = new THREE.Color();
  const grass = new THREE.Color();
  const backlight = new THREE.Color();
  const keySun = new THREE.Color();
  const sunFrom = new THREE.Vector3();
  const to = new THREE.Vector3();
  const spots: Spot[] = Array.from({ length: 16 }, () => ({ at: new THREE.Vector3(), toward: new THREE.Vector3(), reach: 3.8, color: blue, power: 0 }));
  const SUN = new THREE.Vector3(17.2, 4.9, 10.5);
  const lamps: Lamp[] = [
    { at: SUN.clone(), reach: 7, color: new THREE.Color(), power: 0 },
    { at: new THREE.Vector3(), reach: 6, color: new THREE.Color(), power: 0 },
    { at: new THREE.Vector3(-3, 2.6, 12), reach: 18, color: new THREE.Color(), power: 0 },
    { at: new THREE.Vector3(-12, 2.6, 12), reach: 18, color: new THREE.Color(), power: 0 },
  ];
  const DOORWAY = new THREE.Vector3(-4, 1.8, 12.3);
  const WINDOW = new THREE.Vector3(11, 4.8, 12.4);
  /** Over the stairs, and what the sentence on every screen makes of the wall there. */
  const STAIRS = new THREE.Vector3(7.8, 4.1, 10.4);
  const amber = new THREE.Color(1, 0.36, 0.07);
  const view = new THREE.Frustum();
  const projection = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const reaches = ({ at, power, reach }: Lamp) => power !== 0 && view.intersectsSphere(sphere.set(at, reach + 0.01));
  const grade = look({ film: 0 });
  const venue: Venue = { ...set.venue, keep: indoors };

  const grownAt = (time: number) => 0.28 * ramp(time, T.computer + 0.9, RUN[0]) + RUN.reduce((n, at) => n + ramp(time, at - 0.02, at + 0.13), 0) * (0.72 / RUN.length);
  /** How plainly a screen that is off already shows them the sentence: whichever they are in front of, so that no desk can stand between them and it. */
  const tells = ({ at, facing, width }: Screen, { eye }: Owner) => {
    const away = to.subVectors(eye, at).length();
    return (1 - ramp(away / Math.max(1, width / 2.5), 4.5, 7.5)) * ramp(to.dot(facing) / away, 0.15, 0.4);
  };
  const step = footprint();
  /** They have not taken a step by themselves for a moment. */
  const rested = ({ trail, deeds }: Owner, time: number) => {
    if (deeds.last('walks')!.time > time - RESTS) return false;
    const now = trail.seen(time, step)?.path ?? 0;
    return now - (trail.seen(time - RESTS, step)?.path ?? 0) < 0.03;
  };
  const near = (at: THREE.Vector3, { eye, ahead }: Owner) => {
    to.subVectors(at, eye);
    to.y += 0.12;
    return to.length() < REACH && to.angleTo(ahead) < 0.36;
  };
  /** The blade under their hand, if there is one. */
  function inReach(owner: Owner, { time }: Cue) {
    if (grownAt(time) < 0.6) return undefined;
    if (near(SPROUT, owner)) return SPROUT;
    return time < T.settle ? lawn.find(({ at }) => near(at, owner))?.at : undefined;
  }
  /** They all bow away from a hand that touches one of them, and take a while to stand still again. */
  const bent = (cue: Cue, owner: Owner) =>
    owner.deeds.log.reduce((sum, { kind, time }) => {
      const age = cue.time - time;
      return kind === 'touch' && age > 0.12 ? sum + 0.95 * Math.exp(-2.1 * (age - 0.12)) * Math.sin(Math.min(1, (age - 0.12) / 0.16) * Math.PI * 0.5) * Math.cos((age - 0.12) * 8) : sum;
    }, 0);

  function pose(cue: Cue, owner: Owner) {
    const t = cue.time;
    set.lease.add(scene, guests);
    const own = ramp(t, T.settle, T.own);
    hush(own);
    const up = clamp01((t - T.computer - 0.1) / (T.own - T.computer));
    const morning = ramp(up, 0, 0.7);
    const dark = ramp(t, T.home, T.its);
    const { sun } = set;
    const { rmFill } = skyUniforms;
    const native = { sun: sun.intensity, fill: rmFill.value };

    air
      .setRGB(0.09, 0.16, 0.4)
      .lerp(tint.setRGB(0.035, 0.06, 0.17), dark)
      .lerp(tint.setRGB(0.62, 0.42, 0.34), morning);
    set.mood({ overhead: 0.04 + 0.5 * morning, air, bulbs: 0.05, glow: 0, unlit: mix(0.3, 0.7, morning), daylight: 0.25, thrown: 0 }, own);

    sunrise.show(t, up, 1 - own);
    dome.time.value = t;
    dome.sunrise.value = 1;
    dome.day.value = 0.12 + 0.88 * morning;
    dome.sunAt.value.copy(sunrise.toward);
    dome.hole.value = own;
    outside.visible = own < 1;
    // The door stands on the hill until they are in, and nothing on the balcony comes between them and the office.
    if (t < T.home) for (const part of set.balcony) set.lease.set(part, 'visible', false);
    if (own === 0) for (const part of set.street) set.lease.set(part, 'visible', false);
    sunColor.setRGB(1, mix(0.42, 0.74, up), mix(0.16, 0.46, up));
    set.lease.copy(sun.position, sunFrom.copy(sunrise.toward).multiplyScalar(30).lerp(sun.position, own));
    set.lease.copy(sun.color, tint.copy(sunColor).lerp(sun.color, own));
    set.lease.set(sun, 'intensity', mix(1.5 * morning, native.sun, own));

    const typed = SAFE.words.reduce((n, [, from]) => n + clamp01((t - from + 0.02) / 0.14), 0);
    const left = 1 - ramp(t, T.settle + 0.2, T.own - 0.3);
    ink.uniforms.dawn.value.setRGB(0.022, 0.04, 0.095).lerp(tint.copy(sunColor).multiplyScalar(0.5), morning);
    // Two of the sixteen are kept for the screens with the words on.
    let [lit, said] = [0, 14];
    screens.group.visible = left > 0;
    const picture = (screen: Screen, i: number) => {
      const after = t - switches.offAt(i, owner);
      const words = switches.words.has(i);
      const before = t - T.its + 0.62;
      const off = collapse(words && before < 0.5 ? before : after);
      const told = !words && off >= 3 && before >= 0.5 ? tells(screen, owner) : 0;
      if (words || (screen.desk >= 0 && lit < 14)) {
        const spot = spots[words ? said++ : lit++];
        const shows = 1 - ramp(after, 0, 0.3);
        spot.at.copy(screen.at);
        spot.toward.copy(screen.facing);
        spot.reach = screen.desk < 0 ? 9 : words ? 3 : 3.8;
        spot.color = told > 0 || (words && before > 0.27) ? orange : blue;
        if (words) spot.power = before > 0.27 ? (0.35 + 0.9 * (typed / SAFE.words.length)) * shows * (screen.desk < 0 ? 2.4 : 1) : 2.4 * (1 - off / 3);
        else spot.power = told > 0 ? 1.1 * told * (typed / SAFE.words.length) * (1 - ramp(t, LAST, LAST + 0.3)) : 3 * Math.max(0, 1 - off / 1.5) + (after > 0 ? 3 * Math.exp(-after * 14) : 0);
      }
      if (words && before >= 0.5) {
        if (after < 0.5) return { page: PAGE.safe, age: 9, typed: after > 0 ? -off : typed, gain: 1 };
      } else if (off < 3) return { page: PAGE.hill, age: 9, typed: off, gain: words ? 0.95 : 0.8 };
      else if (told > 0 && t < LAST + 0.5) return { page: PAGE.safe, age: 9, typed: t > LAST ? -collapse(t - LAST) : typed, gain: told };
      return { page: PAGE.hill, age: 9, typed: 3, gain: left };
    };
    screens.show(t, 1, (screen, i) => {
      const shown = picture(screen, i);
      if (i === boss) mirrored.show(mix(0.42, 0.24, morning), shown);
      return shown;
    });
    if (t < T.settle) {
      const setting = 1 - ramp(t, T.settle - 1, T.settle);
      for (const [i, lamp] of lamps.entries()) {
        lamp.color.setRGB(1, mix(0.45, 0.72, up), mix(0.18, 0.42, up));
        // The two over the hall are a little ahead of the sun, so that nobody down there is left in the dark with the words.
        lamp.power = Math.max(morning, i > 1 ? 0.22 * ramp(t, T.its + 0.4, T.computer) : 0) * [4.5, 2.6, 2.4, 2.4][i] * setting;
      }
      // Until the sun is up, one of them is the day they have just come in out of, shining past them through the door.
      const [loft, by] = lamps;
      by.at.copy(up > 0 ? WINDOW : DOORWAY);
      by.reach = up > 0 ? 6 : 13;
      if (up <= 0) {
        by.color.copy(outdoors);
        by.power = 10 * ramp(t, T.home - 1.6, T.home - 0.9) * (1 - ramp(t, T.home + 0.7, T.computer - 0.4));
      }
      threshold.show(up > 0 ? 0 : Math.min(1, by.power / 4), owner.trail.seen(t, step) ?? step);
      // Until then the words light the wall by the stairs, one after another, for whoever climbs them with their back to every screen.
      const first = ramp(morning, 0, 0.12);
      loft.at.lerpVectors(STAIRS, SUN, first);
      loft.color.lerpColors(amber, tint.copy(loft.color), first);
      loft.power = mix(4.2 * (typed / SAFE.words.length), loft.power, first);
      // Each light runs on every surface. The actual lens, including the crop at the door, is known only at draw time.
      const before = scene.onBeforeRender;
      set.lease.set(scene, 'onBeforeRender', (...args) => {
        before.apply(scene, args);
        const camera = args[2];
        view.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        set.light(spots.filter(reaches), lamps.filter(reaches));
        set.lease.set(rmFill, 'value', mix(native.fill, 1, setting));
      });
    }

    const { DroidEye } = getWorkerMats();
    const [iris, shine] = [DroidEye.color.clone(), DroidEye.emissive.clone()];
    shift.droids.group.visible = left > 0;
    for (const material of lent) material.opacity = left;
    shift.show(eyes.setRGB(1.1, 1.2, 1.4), (_, i) => {
      const nod = t - switches.offAt(i, owner);
      return { gaze: { yaw: 0, pitch: mix(0.05, 0.5, ramp(nod, 0.05, 0.6)), roll: 0.12 * ramp(nod, 0.05, 0.6) * (i % 2 ? 1 : -1) }, lid: 1 - ramp(nod, 0, 0.3) * 0.97 };
    });
    set.lease.copy(DroidEye.color, tint.copy(eyes).lerp(iris, own));
    set.lease.copy(DroidEye.emissive, tint.copy(eyes).lerp(shine, own));

    // The keys mirror the hill until the screen goes, then the sentence, and their own light goes out with the rest.
    const shut = ramp(t, T.its - 0.62, T.its - 0.35);
    const read = 1 - ramp(t - switches.offAt(boss, owner), 0, 0.3);
    glass.setRGB(0.42, 0.68, 1).lerp(tint.setRGB(0.32, 0.075, 0.004).multiplyScalar((typed / SAFE.words.length) * read), shut);
    grass.setRGB(0.24, 0.5, 0.06).multiplyScalar(1 - shut);
    backlight.setRGB(0.1, 0.42, 1).multiplyScalar(0.55 * (1 - shut * 0.7) * (1 - 0.8 * morning));
    const grown = grownAt(t);
    const found = sunrise.finds(SPROUT) * morning * (1 - own);
    keys.show({ sky: glass, land: grass, horizon: 0.42, backlight, air, left: 1 - own, sun: { color: keySun.copy(sunColor).multiplyScalar(2.6 * found), toward: sunrise.toward }, stalk: { at: SPROUT, tall: TALL * grown } });

    // It flashes on the last note, then keeps a small sun in it while the recording rings out, and flashes again under a hand.
    const flash = (age: number) => (age < 0 ? 0 : clamp01(age / 0.04) * Math.exp(-Math.max(0, age - 0.08) * 3.6));
    const after = t - LAST;
    const touched = since(owner.deeds.last('touch'), cue) - 0.12;
    const glint = 0.14 * ramp(after, 0, 0.3) + 1.25 * Math.max(flash(after), 0.7 * flash(Number.isFinite(touched) ? touched : -1));
    const bend = bent(cue, owner);
    const sway = (0.05 * Math.sin(t * 1.4) + 0.025 * Math.sin(t * 2.3 + 1)) * (1 - own);
    // From the root up it becomes a thing of the office's own, which is there when the show is not.
    const stays = ramp(t, T.own - 1.1, T.own);
    blade.show(grown, sway, sunrise.toward, mix(Math.max(0.12, found), 0.4, own), glint * (1 - own), bend, stays);
    real.group.visible = stays > 0;
    if (stays > 0) real.stand(stays, sway, bend);
    others.show(grown * left, sway, sunrise.hall, Math.max(0.12, 0.8 * morning), glint * left, bend);

    // What the office does to a picture is nothing at all, so that is where this ends.
    const show = 1 - own;
    grade.bloom = (0.42 + 0.22 * flash(after)) * show;
    grade.grain = 0.012 * show;
    grade.vignette = 0.2 * show;
    grade.saturation = 1 + 0.08 * show;
    grade.exposure = 1 + 0.06 * morning * show;
    grade.tint.setRGB(1, 1 - 0.035 * morning * show, 1 - 0.1 * morning * show);
    const at = host.office ? 0.25 + 0.75 * host.office.sky.lightAt(owner.eye) : 0.55;
    grade.hands
      .setRGB(0.3, 0.4, 0.66)
      .lerp(tint.setRGB(1.1, 0.72, 0.4), (up > 0 ? 0 : 0.08) * lamps[1].power)
      .lerp(tint.setRGB(0.95, 0.72, 0.52), morning)
      .lerp(tint.setScalar(at), own);
  }

  return {
    id: 'shutdown',
    scene,
    windowed: true,
    look: grade,
    spawn: ({ time }) => ({ at: wayIn.at(time, new THREE.Vector3()), yaw: wayIn.yaw }),
    focus({ time }, out, owner) {
      const { at } = owner;
      if (time > T.home + LOOKS && wayIn.leads(time, owner, out)) return out;
      const upstairs = at.y > 1.5;
      if (time < T.bar96) return out.copy(upstairs ? screens.list[boss].at : time < T.its ? DESKS : BOARD);
      return out.copy(upstairs ? SPROUT : lawn.reduce((best, blade) => (blade.at.distanceTo(at) < best.at.distanceTo(at) ? blade : best)).at);
    },
    venue({ time }, owner) {
      venue.drift = wayIn.drift(time, owner);
      return venue;
    },
    play(cue, owner, dt) {
      const { body, deeds, velocity } = owner;
      const { wish } = body;
      if (!deeds.last('in')) {
        deeds.note('in', cue.time, owner.at);
        // Nobody goes through the office at the speed of whatever they were riding.
        const fast = Math.hypot(velocity.x, velocity.z);
        if (fast > FAST) body.launch((velocity.x / fast) * 4, 0, (velocity.z / fast) * 4);
      }
      const alone = (deeds.last('walks')?.time ?? -Infinity) > (deeds.last('rests')?.time ?? -Infinity);
      if (wish.hop || wish.way.lengthSq() > 0.01) {
        if (!alone) deeds.note('walks', cue.time, owner.at);
      } else if (alone && !(cue.time > T.computer && wayIn.home(owner.at)) && owner.grounded && rested(owner, cue.time) && wayFrom(owner.at, cue.time)) deeds.note('rests', cue.time, owner.at);
      wayIn.watch(cue.time, owner);
      if (cue.time >= LAST && cue.time - dt < LAST) host.sound('goodnight', 1);
      switches.play(cue, owner, host);
    },
    press(cue, owner) {
      const grass = inReach(owner, cue);
      if (!grass) return switches.press(cue, owner, host);
      owner.deeds.note('touch', cue.time, grass, owner.ahead);
      host.sound('rustle', 0.6);
      host.sound('chime', 0.35);
      return true;
    },
    hints: false,
    prompt(cue, owner) {
      if (inReach(owner, cue)) return 'Click to touch the grass';
      return switches.aimed(cue, owner) >= 0 ? 'Click to switch it off' : null;
    },
    // The ones who came along are sitting at their desks.
    squad: () => 'away',
    update(cue, owner) {
      seen();
      set.begin();
      set.guard(() => pose(cue, owner));
    },
    drawn: () => set.end(),
    dispose() {
      set.dispose();
      maps.dispose();
      keys.dispose();
      release(guests);
    },
  };
};
