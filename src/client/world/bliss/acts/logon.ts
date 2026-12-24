import * as THREE from 'three';
import { look, PALETTE, release, type MakeAct } from '../act';
import { droidsReady } from '../../concert/office/droids';
import { ride, type Key } from '../../concert/office/rail';
import { Screens } from '../../concert/office/screens';
import { borrowSet, type Lamp, type Spot } from '../../concert/office/set';
import { gazeAt, Shift } from '../../concert/office/shift';
import { bakeClouds, type Drift, Puffs, skyDome } from '../office/clouds';
import { Keys } from '../office/keys';
import { quiet } from '../office/quiet';
import { windows } from '../office/panes';
import { Portraits } from '../office/portraits';
import { Ring } from '../office/ring';
import { Roof, Sunfall } from '../office/roof';
import { PAGE, pages } from '../office/screens';
import { type Cue, cueAt, ramp, sung, timeOfBar, timeOfBeat } from '../score';
import { entrance } from './desktop';
import { clamp01, mix, seeded } from '../../whitepill/stage/kit';

const HELLO = 'Welcome back';
const T = {
  welcome: sung(HELLO, 'Welcome'),
  back: sung(HELLO, 'back'),
  bar1: timeOfBar(1),
  bar2: timeOfBar(2),
  bar3: timeOfBar(3),
  bar4: timeOfBar(4),
  bar5: timeOfBar(5),
} as const;
/** Six inches of headliner, standing on the home row of the owner's laptop. */
const TOY = 0.085;
const STAGE = new THREE.Vector3(13.99, 3.906, 10.2);

// Backwards up the loft stairs, in through its door, and a quarter turn onto the desk.
const GLIDE: Key[] = [
  [0, 2.5, 1.32, -0.7, -5, 1.75, -2.6, 50],
  [T.bar1, 3.1, 1.42, -0.3, -5.4, 2.15, -1.7, 52],
  [T.bar2, 6.2, 2.7, 3.2, -6, 3.5, -0.9, 57],
  [T.bar3, 7.4, 4.35, 9.2, -5, 3.2, -0.6, 58],
  [T.bar3 + 0.95, 9.1, 4.62, 12.0, 1.5, 3.6, 0.5, 54],
  [T.bar4 + 0.1, 11.8, 4.55, 11.95, 12.6, 4.1, 8.2, 46],
];
/** The beat on which `desktop` starts to mix in. From here on this is its opening shot. */
const JOIN = 14;
const HELD: Key[] = [
  [0, 3.1, 1.42, -0.3, -5.4, 2.15, -1.7, 52],
  [0, 6.4, 3.0, 4.2, -6, 3.4, -0.8, 57],
];

function drifts(): Drift[] {
  const next = seeded(41);
  return Array.from({ length: 22 }, (_, i) => ({
    x: mix(-17, 9, (i + next() * 0.8) / 22),
    y: mix(4.75, 6.1, next()),
    z: mix(-9.5, 7.2, (i * 0.618) % 1),
    size: mix(0.75, 1.9, next() ** 1.4),
    speed: mix(0.1, 0.26, next()),
    flip: next() > 0.5,
    kind: i,
  }));
}

export const logon: MakeAct = async (kit) => {
  const set = await borrowSet(kit);
  await droidsReady();
  const { scene } = set;
  const { performer } = kit;
  const maps = bakeClouds(kit.host.renderer);
  const dome = skyDome(maps);
  const roof = new Roof(dome);
  const sunfall = new Sunfall(dome);
  const ink = pages(maps);
  const outside = windows(dome);
  const puffs = new Puffs(maps, drifts());
  const ring = new Ring();
  const portraits = new Portraits(set.desks.length);
  const screens = new Screens(set, ink, true);
  const shift = new Shift(set, undefined, kit.host.workers);
  const boss = screens.list[set.desks.length];
  const keys = new Keys(set.boss, boss, performer.group);
  const hush = quiet(set);
  const guests = new THREE.Group();
  guests.add(outside, roof.group, sunfall.mesh, screens.group, shift.droids.group, portraits.group, keys.group, ring.group, puffs.mesh);

  // The chord starts beside the lens and runs to the far wall, one desk a note.
  const seats = set.desks.map((d) => new THREE.Vector3().setFromMatrixPosition(d.seat.matrixWorld));
  const lens = new THREE.Vector3(GLIDE[0][1], 0, GLIDE[0][3] - 1);
  const order = seats
    .map((_, i) => i)
    .sort((a, b) => seats[a].distanceToSquared(lens) - seats[b].distanceToSquared(lens))
    .reduce<number[]>((at, desk, n) => {
      at[desk] = n;
      return at;
    }, []);
  const strikes = seats.map((_, i) => {
    const n = order[i];
    const half = seats.length / 2;
    return n === 0 ? -0.8 : n < half ? T.welcome + n * 0.05 : T.back - 0.02 + (n - half) * 0.055;
  });
  const wakes = (x: number) => mix(T.welcome, T.back + 0.5, clamp01((12 - x) / 30));

  const eye = new THREE.Vector3();
  const over = new THREE.Vector3();
  const gaze = new THREE.Vector3();
  const air = new THREE.Color();
  const tint = new THREE.Color();
  const eyes = new THREE.Color();
  const skyTint = new THREE.Color(0.42, 0.68, 1.0);
  const landTint = new THREE.Color(0.24, 0.5, 0.06);
  const backlight = new THREE.Color(0.1, 0.42, 1.0);
  const luna = new THREE.Color(PALETTE.luna).lerp(new THREE.Color(PALETTE.haze), 0.45);
  const spots: Spot[] = screens.list.slice(0, 16).map((s) => ({ at: s.at, toward: s.facing, reach: 3.8, color: luna, power: 0 }));
  const lamps: Lamp[] = Array.from({ length: 4 }, () => ({ at: new THREE.Vector3(), reach: 8, color: new THREE.Color(), power: 0 }));
  const grade = look({ film: 0, bloom: 0.36, grain: 0.012, vignette: 0.16, saturation: 1.12 });

  function pose(cue: Cue) {
    const t = cue.time;
    set.lease.add(scene, guests, performer.group);
    hush();
    const day = ramp(t, T.back - 0.1, T.bar2 + 0.5);
    const loft = ramp(t, T.bar3 + 0.6, T.bar4);
    const spill = ramp(t, T.welcome, T.back + 0.6);

    air
      .setRGB(0.03, 0.065, 0.2)
      .lerp(tint.setRGB(0.07, 0.15, 0.4), spill)
      .lerp(tint.setRGB(0.62, 0.74, 0.92), day);
    set.mood({ overhead: mix(0.04, 0.9, day), rows: day > 0 ? undefined : 0, air, bulbs: mix(0.05, 0.5, day), glow: 0, unlit: mix(0.25, 1, day), daylight: mix(0.25, 1.5, day) + loft * 4.5 });

    dome.time.value = t;
    dome.day.value = day;
    roof.show((x, z) => t - (T.back + 0.12 + (x + 18) * 0.045 + Math.abs(z) * 0.018));
    sunfall.show(day * 1.5, -18 + (t - T.back - 0.25) / 0.045);
    puffs.show(t, eye, (d) => ramp(t, T.bar1 + 0.7 + (d.x + 18) * 0.05, T.bar1 + 2 + (d.x + 18) * 0.05));

    const running = ramp(t, T.bar1 + 0.4, T.bar1 + 0.9);
    // In from beside the lens, down the south wall, across the far end and back up the north.
    const head = 0.5 + (t - T.bar1 - 0.6) / (T.bar4 - T.bar1);
    ring.show(cue.soft ? Math.floor(head * 12) / 12 : head, running, ramp(t, T.back, T.bar2));

    // The loft screen fills the last frame, so its horizon sits behind the headliner's knees.
    ink.uniforms.soft.value = ramp(t, T.bar3 + 0.6, T.bar4 + 1.0);
    ink.uniforms.horizon.value = mix(0.42, 0.1, loft);
    screens.show(t, 1, (screen) => {
      if (screen.desk === seats.length) return { page: PAGE.hill, age: t - T.bar2, gain: 0.95 };
      if (screen.desk < 0) return { page: PAGE.hill, age: t - wakes(screen.at.x) - 0.1, gain: 0.85 };
      return { page: PAGE.welcome, age: t - strikes[screen.desk], gain: mix(1.3, 1, day) };
    });
    for (const [i, spot] of spots.entries()) {
      const since = t - (strikes[screens.list[i].desk] ?? T.back);
      spot.power = since < 0 ? 0 : (1 - Math.exp(-since * 9)) * mix(5 + 3 * Math.exp(-since * 4), 0.7, day);
    }
    // Once inside the loft, its own screen matters more than the furthest desk.
    if (loft > 0) Object.assign(spots[0], { at: boss.at, toward: boss.facing, power: loft * 2.4 });
    else Object.assign(spots[0], { at: screens.list[0].at, toward: screens.list[0].facing });

    eyes.setRGB(1.3, 1.4, 1.5);
    gaze.copy(eye);
    shift.show(eyes, (body, i) => {
      const since = t - strikes[i] - 0.12;
      const up = clamp01(since / 0.3);
      const face = gazeAt(body, gaze.set(eye.x, 6.2, eye.z));
      const k = ramp(since, 0.35, 0.8);
      return { gaze: { yaw: face.yaw * k * 0.7, pitch: mix(0.52, mix(0.05, face.pitch, k), ramp(since, 0, 0.35)) }, lid: up * (1 - Math.exp(-(((since - 0.62) / 0.05) ** 2))), bob: Math.sin(up * Math.PI) * 0.05 };
    });
    for (const [i, seat] of seats.entries()) {
      over.set(seat.x, seat.y + 1.42 + Math.sin(t * 1.7 + i) * 0.02 + cue.kick * 0.02, seat.z);
      portraits.place(i, over, eye, t - strikes[i] - 0.3);
    }

    const moon = 1 - ramp(t, T.bar1 + 0.3, T.bar2 - 0.4);
    for (const [i, block] of ring.blocks.entries()) {
      lamps[i].at.copy(block);
      lamps[i].color.setRGB(0.25, 0.6, 1);
      lamps[i].power = ramp(t, T.bar2 - 0.4, T.bar2 + 0.3) * 2.6;
      // Until the blocks run, the same three lamps are moonlight at the windows.
      if (moon > 0) {
        lamps[i].at.set(-16.4, 2.5, -9 + i * 6);
        lamps[i].color.setRGB(0.3, 0.5, 1);
        lamps[i].power = 5 * moon;
        lamps[i].reach = 16;
      } else lamps[i].reach = 8;
    }
    lamps[3].at.set(14.75, 4.75, 11.0);
    lamps[3].reach = 3.4;
    lamps[3].color.setRGB(1, 0.93, 0.82);
    lamps[3].power = ramp(t, T.bar2, T.bar3) * 5;
    set.light(spots, lamps);

    const next = entrance(cue);
    const { group } = performer;
    group.position.copy(shrunk(next.at, next.from));
    group.rotation.set(0, mix(0.12, next.yaw, ramp(cue.beat, JOIN - 2, JOIN)), 0);
    group.scale.setScalar(TOY);
    group.updateMatrixWorld(true);
    // He finds the lens, and is looking ahead again by the time the two are one.
    group.localToWorld(gaze.set(0, 1.5, 6)).lerp(eye, 1 - ramp(cue.beat, JOIN - 1, JOIN));
    performer.update(cue, { ...next.pose, gaze: t > T.bar4 && cue.beat < JOIN ? gaze : undefined, sing: cue.beat >= JOIN, sun: 1, room: 0.85, glow: 0.14 });
    keys.show({ sky: skyTint, land: landTint, horizon: ink.uniforms.horizon.value, backlight, air, guest: performer.group });

    grade.bloom = mix(0.55, 0.3, day);
  }

  /** A place on the keyboard of `desktop`, at toy size on this one. */
  const shrunk = (p: THREE.Vector3, from: THREE.Vector3) =>
    p
      .clone()
      .sub(from)
      .multiplyScalar(TOY)
      .add(STAGE)
      .setY(keys.top + (p.y - from.y) * TOY);
  /** The camera of `desktop` in the same way, so that he fills the same part of the picture in both. */
  function arrival(cue: Cue): Key {
    const { eye, target, from, fov } = entrance(cue);
    const [a, b] = [shrunk(eye, from), shrunk(target, from)];
    return [cue.time, a.x, a.y, a.z, b.x, b.y, b.z, fov];
  }
  const glide = [...GLIDE, arrival(cueAt(timeOfBeat(JOIN)))];

  function shoot(cue: Cue, camera: THREE.PerspectiveCamera) {
    const last = cue.soft ? cue.time >= T.bar4 : cue.beat >= JOIN;
    if (last) {
      const key = arrival(cue);
      ride([key, key], 0, camera, true);
    } else if (cue.soft) {
      const key = HELD[cue.time >= T.bar2 ? 1 : 0];
      ride([key, key], 0, camera, true);
    } else ride(glide, cue.time, camera);
  }

  const lookout = new THREE.PerspectiveCamera();
  return {
    id: 'logon',
    scene,
    look: grade,
    update(cue) {
      set.begin();
      set.guard(() => {
        // Pictures and clouds turn to the lens, so its place has to be known first.
        shoot(cue, lookout);
        eye.copy(lookout.position);
        pose(cue);
      });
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
