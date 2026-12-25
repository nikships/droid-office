import * as THREE from 'three';
import { look, release, type MakeAct } from '../act';
import { droidsReady } from '../../concert/office/droids';
import { paintInTurns } from '../../concert/paint';
import { ride, type Key } from '../../concert/office/rail';
import { Screens } from '../../concert/office/screens';
import { borrowSet, type Lamp, type Spot } from '../../concert/office/set';
import { Shift } from '../../concert/office/shift';
import { bakeClouds, skyDome } from '../office/clouds';
import { Keys } from '../office/keys';
import { quiet } from '../office/quiet';
import { windows } from '../office/panes';
import { PAGE, pages, SAFE } from '../office/screens';
import { Blade, Sunrise, TALL } from '../office/sunrise';
import { type Cue, ramp, sung, timeOfBar } from '../score';
import { clamp01, mix } from '../../whitepill/stage/kit';

const WORDS = "It's now safe";
const T = {
  bar93: timeOfBar(93),
  its: sung(WORDS, "It's"),
  computer: sung(WORDS, 'computer'),
  bar96: timeOfBar(96),
  bar99: timeOfBar(99),
} as const;
/** The closing run, in sixteenths after bar 96. The grass comes up a little with each note, and the last one is the last of the song. */
const RUN = [7, 9, 10, 11, 12, 13, 14, 15].map((n) => timeOfBar(96 + n / 16));
const LAST = RUN[RUN.length - 1];
/** Sixteenth notes over the one empty bar before the voice. */
const STEPS = 16;
/** In the gap over the space bar, where the headliner danced this morning. */
const SPROUT = new THREE.Vector3(13.98, 3.89, 10.155);

// The way in, played backwards: out of the dark room by the loft door to the owner's own desk, then round beside the keys, where the room is beyond them.
const TURN: Key[] = [
  [T.bar93 - 2, 6.6, 4.5, 8.3, -5.4, 1.9, -0.8, 54],
  [T.bar93 + 0.25, 7.5, 4.45, 9.4, -5, 2.0, -0.6, 54],
  [T.its - 0.95, 9.2, 4.68, 11.95, 5.5, 3.6, 5.5, 53],
  [T.its - 0.35, 12.7, 4.64, 12.15, 13.7, 4.5, 9.8, 45],
  [T.its + 0.12, 13.9, 4.6, 12.22, 14, 4.49, 10, 40],
  [T.computer + 0.35, 14.05, 4.57, 12.05, 14, 4.46, 10, 40],
  [T.bar96 + 0.85, 14.76, 4.17, 10.2, 13.7, 4.07, 10.2, 40],
  [T.bar99, 14.7, 4.13, 10.17, 13.7, 4.08, 10.2, 38],
  [T.bar99 + 1, 14.7, 4.13, 10.17, 13.7, 4.08, 10.2, 38],
];
const HOLDS = [0, T.its - 0.25, T.bar96] as const;
const HELD: Key[] = [
  [0, 7.3, 4.47, 9.1, -5.1, 2.0, -0.7, 54],
  [0, 14, 4.58, 12.1, 14, 4.47, 10, 40],
  [0, 14.72, 4.14, 10.18, 13.7, 4.08, 10.2, 38],
];

export const shutdown: MakeAct = async (kit) => {
  const set = await borrowSet(kit);
  await droidsReady();
  const { scene } = set;
  const maps = await paintInTurns(kit.host.renderer, bakeClouds);
  const dome = skyDome(maps);
  const outside = windows(dome);
  const sunrise = new Sunrise();
  const blade = new Blade(SPROUT);
  const ink = pages(maps);
  const screens = new Screens(set, ink, true);
  const shift = new Shift(set, undefined, kit.host.workers);
  const keys = new Keys(set.boss, screens.list[set.desks.length]);
  const hush = quiet(set);
  const guests = new THREE.Group();
  guests.add(outside, sunrise.group, screens.group, keys.group, shift.droids.group, blade.group);

  // Furthest first, so that the dark walks towards the owner's own desk.
  const boss = set.desks.length;
  const others = screens.list.map((_, i) => i).filter((i) => screens.list[i].desk !== boss);
  others.sort((a, b) => screens.list[a].at.x - screens.list[b].at.x);
  const offAt = new Map(others.map((i, n) => [i, T.bar93 + (Math.floor((n / others.length) * STEPS) / STEPS) * (timeOfBar(94) - T.bar93)]));
  const nods = set.desks.map((_, d) => offAt.get(screens.list.findIndex((s) => s.desk === d))!);

  const air = new THREE.Color();
  const tint = new THREE.Color();
  const eyes = new THREE.Color();
  const blue = new THREE.Color('#8fb8ff');
  const orange = new THREE.Color('#ff7a1c');
  const sunColor = new THREE.Color();
  const glass = new THREE.Color();
  const grass = new THREE.Color();
  const backlight = new THREE.Color();
  const keySun = new THREE.Color();
  const sunFrom = new THREE.Vector3();
  const spots: Spot[] = Array.from({ length: 16 }, () => ({ at: new THREE.Vector3(), toward: new THREE.Vector3(), reach: 3.8, color: blue, power: 0 }));
  const lamps: Lamp[] = [
    { at: new THREE.Vector3(17.2, 4.9, 10.5), reach: 7, color: new THREE.Color(), power: 0 },
    { at: new THREE.Vector3(11, 4.8, 12.4), reach: 6, color: new THREE.Color(), power: 0 },
    { at: new THREE.Vector3(-3, 2.6, 12), reach: 18, color: new THREE.Color(), power: 0 },
    { at: new THREE.Vector3(-12, 2.6, 12), reach: 18, color: new THREE.Color(), power: 0 },
  ];
  const grade = look({ film: 0, bloom: 0.4, grain: 0.012, vignette: 0.2, saturation: 1.08 });

  function pose(cue: Cue) {
    const t = cue.time;
    set.lease.add(scene, guests);
    hush();
    const up = clamp01((t - T.computer - 0.1) / (T.bar99 - 0.6 - T.computer));
    const morning = ramp(up, 0, 0.7);
    const gone = ramp(t, T.bar93, T.its);

    air
      .setRGB(0.09, 0.16, 0.4)
      .lerp(tint.setRGB(0.035, 0.06, 0.17), gone)
      .lerp(tint.setRGB(0.62, 0.42, 0.34), morning);
    set.mood({ overhead: 0.04 + 0.5 * morning, rows: 0, air, bulbs: 0.05, glow: 0, unlit: mix(0.3, 0.7, morning), daylight: 0.25 });

    sunrise.show(t, up);
    dome.time.value = t;
    dome.sunrise.value = 1;
    dome.day.value = 0.12 + 0.88 * morning;
    dome.sunAt.value.copy(sunrise.toward);
    set.lease.copy(set.sun.position, sunFrom.copy(sunrise.toward).multiplyScalar(30));
    set.lease.copy(set.sun.color, sunColor.setRGB(1, mix(0.42, 0.74, up), mix(0.16, 0.46, up)));
    set.lease.set(set.sun, 'intensity', 1.5 * morning);

    // On until its step comes, then a line, a dot and gone.
    const collapse = (since: number) => (since <= 0 ? 0 : clamp01(since / 0.09) + clamp01((since - 0.09) / 0.11) + clamp01((since - 0.26) / 0.16));
    const typed = SAFE.words.reduce((n, [, from]) => n + clamp01((t - from + 0.02) / 0.14), 0);
    // Last of all, once it has been read, this one goes too.
    const out = t - T.bar96;
    ink.uniforms.dawn.value.copy(sunColor).multiplyScalar(0.5 * morning);
    let lit = 0;
    screens.show(t, 1, (screen, i) => {
      if (screen.desk === boss) {
        const off = t - T.its + 0.62;
        return off < 0.5 ? { page: PAGE.hill, age: 9, typed: collapse(off), gain: 0.95 } : { page: PAGE.safe, age: 9, typed: out > 0 ? -collapse(out) : typed, gain: 1 };
      }
      const since = t - offAt.get(i)!;
      const off = collapse(since);
      if (screen.desk >= 0 && lit < 15) {
        const spot = spots[lit++];
        spot.at.copy(screen.at);
        spot.toward.copy(screen.facing);
        spot.color = blue;
        spot.power = 3 * Math.max(0, 1 - off / 1.5) + (since > 0 ? 3 * Math.exp(-since * 14) : 0);
      }
      return { page: off >= 3 ? PAGE.off : PAGE.hill, age: 9, typed: off, gain: 0.8 };
    });
    const own = spots[15];
    own.at.copy(screens.list[boss].at);
    own.toward.copy(screens.list[boss].facing);
    own.reach = 3;
    own.color = t < T.its - 0.35 ? blue : orange;
    own.power = t < T.its - 0.35 ? 2.4 : (0.35 + 0.9 * (typed / SAFE.words.length)) * (1 - ramp(out, 0, 0.3));
    for (const [i, lamp] of lamps.entries()) {
      lamp.color.setRGB(1, mix(0.45, 0.72, up), mix(0.18, 0.42, up));
      lamp.power = morning * [4.5, 2.6, 2.4, 2.4][i];
    }
    set.light(spots, lamps);

    eyes.setRGB(1.1, 1.2, 1.4);
    shift.show(eyes, (_, i) => {
      const nod = ramp(t, nods[i] + 0.05, nods[i] + 0.6);
      return { gaze: { yaw: 0, pitch: mix(0.05, 0.5, nod), roll: 0.12 * nod * (i % 2 ? 1 : -1) }, lid: 1 - ramp(t, nods[i], nods[i] + 0.3) * 0.97 };
    });

    // The keys mirror the hill until the screen goes, then the sentence, and their own light goes out with the rest.
    const gone_ = ramp(t, T.its - 0.62, T.its - 0.35);
    glass.setRGB(0.42, 0.68, 1).lerp(tint.setRGB(0.32, 0.075, 0.004).multiplyScalar((typed / SAFE.words.length) * (1 - ramp(out, 0, 0.3))), gone_);
    grass.setRGB(0.24, 0.5, 0.06).multiplyScalar(1 - gone_);
    backlight.setRGB(0.1, 0.42, 1).multiplyScalar(0.55 * (1 - gone_ * 0.7) * (1 - 0.8 * morning));
    const grown = 0.28 * ramp(t, T.computer + 0.9, RUN[0]) + RUN.reduce((n, at) => n + ramp(t, at - 0.02, at + 0.13), 0) * (0.72 / RUN.length);
    // It flashes on the last note, then keeps a small sun in it while the recording rings out.
    const since = t - LAST;
    const flash = cue.soft || since < 0 ? 0 : clamp01(since / 0.04) * Math.exp(-Math.max(0, since - 0.08) * 3.6);
    const glint = 0.14 * ramp(since, 0, cue.soft ? 1.5 : 0.3) + 0.08 * ramp(since, 2.4, 3.7) + 1.25 * flash;
    keys.show({ sky: glass, land: grass, horizon: 0.42, backlight, air, sun: { color: keySun.copy(sunColor).multiplyScalar(2.6 * morning), toward: sunrise.toward }, stalk: { at: SPROUT, tall: TALL * grown } });
    blade.show(grown, cue.soft ? 0 : t, sunrise.toward, morning, glint);
    grade.bloom = 0.42 + 0.22 * flash;
    grade.exposure = mix(1, 1.06, morning);
    grade.tint.setRGB(1, mix(1, 0.965, morning), mix(1, 0.9, morning));
  }

  function shoot(cue: Cue, camera: THREE.PerspectiveCamera) {
    if (!cue.soft) return ride(TURN, cue.time, camera);
    let shot = 0;
    while (shot < HOLDS.length - 1 && cue.time >= HOLDS[shot + 1]) shot++;
    ride([HELD[shot], HELD[shot]], 0, camera, true);
  }

  return {
    id: 'shutdown',
    scene,
    look: grade,
    update(cue) {
      set.begin();
      set.guard(() => pose(cue));
    },
    camera: (cue, camera) => set.guard(() => shoot(cue, camera)),
    drawn: () => set.end(),
    dispose() {
      set.dispose();
      maps.dispose();
      keys.dispose();
      release(guests);
    },
  };
};
