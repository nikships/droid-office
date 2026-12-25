import * as THREE from 'three';
import { breathe } from '../../concert/turns';
import { paintInTurns } from '../../concert/paint';
import { LOFT } from '../../../../shared/layout';
import { droidsReady } from '../../concert/office/droids';
import { Screens } from '../../concert/office/screens';
import { borrowSet, type Lamp, type OfficeSet, type Spot } from '../../concert/office/set';
import { gazeAt, Shift } from '../../concert/office/shift';
import { clamp01, mix, seeded } from '../../whitepill/stage/kit';
import { type Kit, PALETTE, release } from '../act';
import { type Cue, ramp, sung, timeOfBar } from '../score';
import { shared } from '../shared';
import { bakeClouds, type Drift, Puffs, skyDome } from './clouds';
import { windows } from './panes';
import { Portraits } from './portraits';
import { quiet } from './quiet';
import { Ring } from './ring';
import { Roof, Sunfall } from './roof';
import { PAGE, pages } from './screens';
import { RUSH } from './steps';

const HELLO = 'Welcome back';
export const HOUR = { welcome: sung(HELLO, 'Welcome'), back: sung(HELLO, 'back'), bar1: timeOfBar(1), bar2: timeOfBar(2), bar3: timeOfBar(3), bar4: timeOfBar(4) } as const;
/** Seconds the louvres take to open one metre further out. */
const OPENING = 0.034;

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

/** The lid of the owner's loft, the bar of light under it and the glass round it, wherever the office keeps them. */
function lidOf(set: OfficeSet) {
  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  const top = LOFT.y + LOFT.height;
  let lid: THREE.Mesh | undefined;
  const away: THREE.Object3D[] = [];
  set.room.updateMatrixWorld(true);
  set.room.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    box.setFromObject(node);
    if (box.min.x < LOFT.minX - 0.3 || box.min.z < LOFT.minZ - 0.3 || box.min.y < LOFT.y - 0.01) return;
    box.getSize(size);
    if (!lid && size.x > 8 && size.z > 4 && size.y < 0.4 && Math.abs(box.min.y - top) < 0.02) lid = node;
    else if (box.min.y > top - 0.8 && box.max.y < top + 0.05 && size.y < 0.7 && size.x > 1.2) away.push(node);
    else if (size.x > 8 && node.material instanceof THREE.Material && node.material.transparent) away.push(node);
  });
  return { lid, away };
}

/** The screen of the jukebox, which most people are looking at as the show begins. */
function jukebox(set: OfficeSet) {
  const found: THREE.Mesh<THREE.PlaneGeometry>[] = [];
  set.room.traverse((node) => {
    const it = node.userData.interact as { kind?: string } | undefined;
    if (it?.kind === 'jukebox') for (const child of node.children) if (child instanceof THREE.Mesh && child.geometry instanceof THREE.PlaneGeometry) found.push(child);
  });
  return found;
}

/** What the owner has set off by standing where they stand. */
type Woken = {
  /** Where the first light ran from. */
  from: THREE.Vector3;
  /** Whom everybody looks at. */
  eye: THREE.Vector3;
  /** How much whatever stands at a point is being shaken, 0 to 1. */
  stir(x: number, z: number): number;
};

async function build(kit: Kit) {
  const set = await borrowSet(kit);
  await droidsReady();
  await breathe();
  const maps = await paintInTurns(kit.host.renderer, bakeClouds);
  const dome = skyDome(maps);
  const roof = new Roof(dome);
  const sunfall = new Sunfall(dome);
  const ink = pages(maps);
  const outside = windows(dome);
  const puffs = new Puffs(maps, drifts());
  const ring = new Ring();
  const portraits = new Portraits(set.desks.length);
  await breathe();
  const screens = new Screens(set, ink, false, jukebox(set));
  await breathe();
  const shift = new Shift(set, undefined, kit.host.workers);
  await breathe();
  const hush = quiet(set);
  const { lid, away } = lidOf(set);
  const cover = lid ? new THREE.Mesh(lid.geometry, lid.material) : new THREE.Mesh();
  if (lid) lid.matrixWorld.decompose(cover.position, cover.quaternion, cover.scale);
  const shut = cover.position.z;
  const guests = new THREE.Group();
  guests.add(outside, roof.group, sunfall.mesh, screens.group, shift.droids.group, portraits.group, ring.group, puffs.mesh, cover);
  const seats = set.desks.map((d) => new THREE.Vector3().setFromMatrixPosition(d.seat.matrixWorld));

  const over = new THREE.Vector3();
  const gaze = new THREE.Vector3();
  const air = new THREE.Color();
  const tint = new THREE.Color();
  const eyes = new THREE.Color(1.3, 1.4, 1.5);
  const luna = new THREE.Color(PALETTE.luna).lerp(new THREE.Color(PALETTE.haze), 0.45);
  const spots: Spot[] = screens.list.slice(0, 16).map((s) => ({ at: s.at, toward: s.facing, reach: 3.8, color: luna, power: 0 }));
  const lamps: Lamp[] = Array.from({ length: 4 }, () => ({ at: new THREE.Vector3(), reach: 8, color: new THREE.Color(), power: 0 }));

  /** Everything between an office asleep and an office with the sky let in, at one moment of the song. `foot` lights whatever they last trod on. */
  function show(cue: Cue, { from, eye, stir }: Woken, foot?: Lamp) {
    const t = cue.time;
    set.lease.add(set.scene, guests);
    hush();
    const day = ramp(t, HOUR.back - 0.1, HOUR.bar2 + 0.5);
    const spill = ramp(t, HOUR.welcome, HOUR.back + 0.6);
    const reach = (x: number, z: number) => Math.hypot(x - from.x, z - from.z);

    air
      .setRGB(0.03, 0.065, 0.2)
      .lerp(tint.setRGB(0.07, 0.15, 0.4), spill)
      .lerp(tint.setRGB(0.62, 0.74, 0.92), day);
    set.mood({ overhead: mix(0.04, 0.9, day), rows: day > 0 ? undefined : 0, air, bulbs: mix(0.05, 0.5, day), glow: 0, unlit: mix(0.25, 1, day), daylight: mix(0.25, 1.5, day) });

    dome.time.value = t;
    dome.day.value = day;
    const opened = (x: number, z: number) => t - (HOUR.back + 0.05 + reach(x, z) * OPENING);
    roof.show(opened);
    sunfall.show(day * 1.5, from, (t - HOUR.back - 0.15) / OPENING);
    // The lid of the loft slides off with the louvres over it.
    const lidded = opened((LOFT.minX + LOFT.maxX) / 2, LOFT.minZ);
    const slid = ramp(lidded, 0, 0.9);
    cover.visible = !!lid && lidded > 0 && slid < 1;
    cover.position.z = shut + slid * 6.2;
    if (lid && lidded > 0) set.lease.hide(lid);
    if (lidded > 0.1) for (const part of away) set.lease.hide(part);
    puffs.show(t, eye, (d) => ramp(t, HOUR.bar1 + 0.7 + (d.x + 18) * 0.05, HOUR.bar1 + 2 + (d.x + 18) * 0.05));

    const running = ramp(t, HOUR.bar1 + 0.4, HOUR.bar1 + 0.9);
    const head = 0.5 + (t - HOUR.bar1 - 0.6) / (HOUR.bar4 - HOUR.bar1);
    ring.show(cue.soft ? Math.floor(head * 12) / 12 : head, running, ramp(t, HOUR.back, HOUR.bar2));

    const woke = seats.map((seat) => HOUR.welcome + reach(seat.x, seat.z) / RUSH);
    ink.uniforms.horizon.value = 0.42;
    screens.show(t, 1, (screen) => {
      if (screen.desk === -2) return { page: PAGE.welcome, age: t - HOUR.welcome, gain: mix(1.3, 1, day) };
      const age = t - (woke[screen.desk] ?? HOUR.welcome + reach(screen.at.x, screen.at.z) / RUSH);
      return screen.desk < 0 ? { page: PAGE.hill, age: age - 0.1, gain: 0.85 } : { page: PAGE.welcome, age, gain: mix(1.3, 1, day) };
    });
    for (const [i, spot] of spots.entries()) {
      const since = t - (woke[screens.list[i].desk] ?? HOUR.back);
      spot.power = since < 0 ? 0 : (1 - Math.exp(-since * 9)) * mix(5 + 3 * Math.exp(-since * 4), 0.7, day);
    }

    shift.show(eyes, (body, i) => {
      const since = t - woke[i] - 0.12;
      const up = clamp01(since / 0.3);
      const face = gazeAt(body, gaze.copy(eye));
      const k = ramp(since, 0.35, 0.8);
      const shaken = stir(seats[i].x, seats[i].z);
      return {
        gaze: { yaw: face.yaw * k * 0.8, pitch: mix(0.52, mix(0.05, face.pitch, k), ramp(since, 0, 0.35)) },
        lid: up * (1 - Math.exp(-(((since - 0.62) / 0.05) ** 2))),
        bob: Math.sin(up * Math.PI) * 0.05 + shaken * 0.16,
      };
    });
    for (const [i, seat] of seats.entries()) {
      over.set(seat.x, seat.y + 1.42 + Math.sin(t * 1.7 + i) * 0.02 + 0.3 * stir(seat.x, seat.z), seat.z);
      portraits.place(i, over, eye, t - woke[i] - 0.3);
    }

    const moon = 1 - ramp(t, HOUR.bar1 + 0.3, HOUR.bar2 - 0.4);
    for (const [i, block] of ring.blocks.entries()) {
      lamps[i].at.copy(block);
      lamps[i].color.setRGB(0.25, 0.6, 1);
      lamps[i].power = ramp(t, HOUR.bar2 - 0.4, HOUR.bar2 + 0.3) * 2.6;
      // Until the blocks run, the same three lamps are moonlight at the windows.
      if (moon > 0) {
        lamps[i].at.set(-16.4, 2.5, -9 + i * 6);
        lamps[i].color.setRGB(0.3, 0.5, 1);
        lamps[i].power = 5 * moon;
        lamps[i].reach = 16;
      } else lamps[i].reach = 8;
    }
    if (foot) lamps[3] = foot;
    set.light(spots, foot ? lamps : lamps.slice(0, 3));
    return day;
  }

  /** The same room at three in the morning, with only its machines awake. */
  function night(time: number) {
    set.lease.add(set.scene, guests);
    hush();
    set.mood({ overhead: 0.03, rows: 0, air: air.setRGB(0.05, 0.1, 0.32), bulbs: 0.04, glow: 0, unlit: 0.16, daylight: 0.22 });
    dome.day.value = 0;
    dome.time.value = time;
    roof.show(() => 9);
    sunfall.show(0, over, 0);
    cover.visible = ring.group.visible = false;
    if (lid) set.lease.hide(lid);
    for (const part of away) set.lease.hide(part);
    puffs.show(time, over, () => 0);
    screens.show(time, 1, (screen, i) => ({ page: screen.desk === -1 ? PAGE.hill : PAGE.welcome, age: i % 3 ? 9 : -1, gain: 0.5 }));
    for (const spot of spots) spot.power = 2.4;
    shift.show(eyes, () => ({ gaze: { yaw: 0, pitch: 0.5 }, lid: 0.02 }));
    for (const [i, seat] of seats.entries()) portraits.place(i, over.copy(seat), over, -1);
    for (let i = 0; i < 3; i++) {
      lamps[i].at.set(-10 + i * 11, 6.2, -4 + i * 5);
      lamps[i].color.setRGB(0.32, 0.5, 1);
      lamps[i].power = 3.4;
      lamps[i].reach = 14;
    }
    set.light(spots, lamps.slice(0, 3));
  }

  return {
    set,
    dome,
    show,
    night,
    dispose() {
      set.dispose();
      maps.dispose();
      // The lid's geometry and paint are the office's own.
      cover.removeFromParent();
      release(guests);
    },
  };
}
export type Morning = Awaited<ReturnType<typeof build>>;

/** One morning a show: the owner walks through it, and then sees it round their desk. */
export const openMorning = shared(build);
