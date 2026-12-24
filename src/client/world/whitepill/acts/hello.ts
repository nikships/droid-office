import * as THREE from 'three';
import { JUKEBOX } from '../../../../shared/layout';
import { look, release, type MakeAct } from '../act';
import { ramp, sung, timeOfBar } from '../score';
import { clamp01, mix } from '../stage/kit';
import { gazeAt, Shift } from '../../concert/office/shift';
import { castReady, Launderer } from '../office/cast';
import { slumped } from '../../concert/office/droids';
import { flare, Outside } from '../../concert/office/light';
import { ride, type Key } from '../../concert/office/rail';
import { Screens } from '../../concert/office/screens';
import { PAGE, pages } from '../office/screens';
import { borrowSet, type Lamp, type Spot } from '../../concert/office/set';
import { FlipClock, Socks, whitePill } from '../office/wardrobe';

const LINE = 'Two-fourteen';
const T = {
  dark: timeOfBar(111),
  two: sung(LINE, 'Two-fourteen'),
  awake: sung(LINE, "I'm"),
  hello: sung(LINE, 'Hello'),
  world: sung(LINE, 'world'),
  end: timeOfBar(115),
} as const;
/** The leaf falls on "-fourteen". */
const FLIP = T.two + 0.62;
/** Seconds the greeting takes to cross a metre of office. */
const WAVE = 0.058;
const CLOCK = { x: -1.36, y: 0.78, z: 3.14 } as const;
const PILL = new THREE.Vector3(JUKEBOX.x - 0.02, JUKEBOX.height + 0.17, JUKEBOX.z);

// One unhurried turn to the left, from the clock to the sleeper to the jukebox.
const PUSH: Key[] = [
  [T.dark, -2.28, 1.02, 1.86, -1.27, 0.9, 3.06, 27],
  [FLIP + 0.4, -2.33, 1.02, 1.8, -1.24, 0.9, 3.04, 28],
  [T.awake - 0.2, -2.45, 1.04, 1.62, -0.86, 0.98, 2.8, 31],
  [T.hello - 0.1, -3.1, 1.16, 1.2, 0.4, 1.1, 2.0, 40],
  [T.world, -5.7, 1.62, 0.35, 5, 1.55, 0.5, 47],
  [T.world + 1, -4.6, 1.72, 0.9, 17.5, 1.8, 2.3, 34],
  [T.end - 1.05, 2.2, 1.9, 2.7, PILL.x, PILL.y, PILL.z, 17],
  [T.end + 1.2, 6, 1.98, 3.5, PILL.x, PILL.y, PILL.z, 10.5],
];
const HOLDS = [T.dark, T.awake - 0.35, T.hello, T.world + 1.2] as const;
const HELD: Key[] = [
  [0, -2.3, 1.02, 1.84, -1.26, 0.9, 3.05, 27],
  [0, -2.5, 1.06, 1.5, -0.6, 1.0, 2.7, 33],
  [0, -5.7, 1.62, 0.35, 5, 1.55, 0.5, 47],
  [0, 5, 1.96, 3.3, PILL.x, PILL.y, PILL.z, 13],
];

// The jukebox is playing the show, and its floating notes would drift across the pill.
function findNotes(room: THREE.Object3D) {
  const found: THREE.Object3D[] = [];
  const at = new THREE.Vector3();
  room.traverse((node) => {
    if (!(node instanceof THREE.Sprite) || !node.parent) return;
    node.parent.getWorldPosition(at);
    if (Math.hypot(at.x - JUKEBOX.x, at.z - JUKEBOX.z) < 0.1) found.push(node);
  });
  return found;
}

export const hello: MakeAct = async (kit) => {
  const set = await borrowSet(kit);
  const props = await castReady();
  const { scene } = set;
  const screens = new Screens(set, pages());
  const outside = new Outside();
  const shift = new Shift(set, slumped, kit.host.workers);
  const friend = new Launderer(props);
  const clock = new FlipClock(props.Clock);
  clock.group.position.set(CLOCK.x, CLOCK.y, CLOCK.z);
  clock.group.rotation.y = Math.PI + 0.62;
  const socks = new Socks(props.Sock, 1);
  socks.place(0, CLOCK.x + 0.42, CLOCK.y, CLOCK.z + 0.02, Math.PI + 0.9, 0.5, 1, 0.62);
  const pill = whitePill();
  pill.position.copy(PILL);
  pill.rotation.y = Math.PI / 2;
  pill.scale.setScalar(0.62);
  const halo = flare('#ffd9a0');
  halo.mesh.position.copy(PILL).setX(PILL.x - 0.3);

  const notes = findNotes(set.room);
  const guests = new THREE.Group();
  guests.add(screens.group, outside.group, shift.droids.group, friend.group, clock.group, socks.mesh, pill, halo.mesh);

  const eyes = new THREE.Color();
  const air = new THREE.Color();
  const tint = new THREE.Color();
  const moon = new THREE.Color(0.42, 0.6, 1);
  const lamplight = new THREE.Color(1, 0.7, 0.4);
  const lens = new THREE.Vector3();
  const across = new THREE.Vector3();
  const spots: Spot[] = Array.from({ length: 16 }, () => ({ at: new THREE.Vector3(), toward: new THREE.Vector3(), reach: 4, color: new THREE.Color(), power: 0 }));
  const lamps: Lamp[] = [
    { at: new THREE.Vector3(0.6, 2.3, 9.5), reach: 17, color: moon, power: 0 },
    { at: new THREE.Vector3(-2.3, 1.7, 1.5), reach: 3.4, color: lamplight, power: 0 },
    { at: PILL.clone().add(new THREE.Vector3(-0.9, 0.5, 0)), reach: 6.5, color: lamplight, power: 0 },
    { at: new THREE.Vector3(6, 3.4, 1), reach: 17, color: lamplight, power: 0 },
  ];
  const grade = look({ film: 0, bloom: 0.4, grain: 0.03, vignette: 0.34, saturation: 1.02 });
  const origin = new THREE.Vector3(-0.4, 1, 3.4);

  function pose(t: number) {
    const { lease } = set;
    lease.add(scene, guests);
    for (const note of notes) lease.hide(note);
    const night = ramp(t, T.dark + 0.06, T.dark + 0.75);
    const warm = ramp(t, T.hello, T.world + 2.1);
    air
      .setRGB(0.05, 0.08, 0.18)
      .lerp(tint.setRGB(0.36, 0.23, 0.14), warm)
      .multiplyScalar(night);
    set.mood({ overhead: warm * 0.4, rows: warm > 0 ? undefined : 'moon', air, bulbs: warm * 0.5, glow: warm * 0.6, unlit: mix(0.12, 0.7, warm), daylight: 0 });
    outside.show({ night: night * 1.5, moon: 1 });

    screens.show(t, 1, (screen) => {
      // The wave leaves the clock's desk and takes a second to cross the building.
      const lag = Math.max(0, screen.at.distanceTo(origin) - 1.2) * WAVE;
      const age = t - T.hello - lag;
      return { page: PAGE.hello, age, typed: clamp01(age / 0.72) * 13, gain: screen.desk < 0 ? 1.1 : 1.25 };
    });

    clock.show(clamp01((t - FLIP) / 0.17));
    const nudge = t > FLIP + 0.17 ? Math.exp(-9 * (t - FLIP - 0.17)) * Math.sin((t - FLIP) * 60) * 0.006 : 0;
    clock.group.rotation.x = nudge;

    // The one by the clock first, then the rest of the shift.
    const open = (wakes: number) => ramp(t, wakes, wakes + 0.42) * (1 - 0.9 * Math.exp(-(((t - wakes - 0.72) / 0.06) ** 2)));
    lens.set(-2.2, 1.15, 1.3).lerp(across.set(16, 1.9, 4), ramp(t, T.world + 0.1, T.world + 0.9));
    eyes.setRGB(1.5, 1.42, 1.25);
    shift.show(eyes.multiplyScalar(1 / mix(0.12, 0.7, warm)).multiplyScalar(mix(0.8, 0.75, warm)), (body, i) => {
      const x = body.elements[12];
      const z = body.elements[14];
      const beside = Math.hypot(x + 0.4, z - 2.52) < 0.4;
      const wakes = T.awake + 0.1 + (beside ? 0 : 0.35 + (i % 5) * 0.09);
      const rise = ramp(t, wakes + 0.15, wakes + 0.95);
      const to = gazeAt(body, lens, 1.9);
      const breath = Math.sin(t * 1.6 + i) * 0.012 * (1 - rise);
      return { gaze: { yaw: mix(beside ? 1.05 : 0.5 - (i % 3) * 0.5, to.yaw, rise), pitch: mix(0.42, to.pitch * 0.6 - 0.16, rise) + breath, roll: mix(beside ? 0.34 : 0.2, 0, rise) }, lid: open(wakes) };
    });

    const up = ramp(t, T.world + 0.5, T.world + 1.2);
    friend.show({
      x: 16.1,
      z: 3.75,
      heading: -Math.PI / 2 - 0.12,
      scale: 0.95,
      gaze: { yaw: mix(0, 0.5, ramp(t, T.world + 1.5, T.world + 2.1)), pitch: mix(0.4, -0.12, up), roll: mix(0.22, 0, up) },
      lid: open(T.world + 0.45),
      eyes,
      scan: 0,
      red: 0,
      blush: 0.6 * up,
    });

    const glow = ramp(t, T.world, T.end - 0.3);
    const { glow: light } = pill.material.uniforms;
    light.value = night * mix(0.22, 0.74, glow);
    halo.uniforms.power.value = glow * 0.34;
    halo.uniforms.size.value.set(1.7, 1.2);
    halo.uniforms.streak.value = 0.2;

    let n = 0;
    for (const screen of screens.list) {
      const lag = Math.max(0, screen.at.distanceTo(origin) - 1.2) * WAVE;
      const power = ramp(t, T.hello + lag, T.hello + lag + 0.5) * 1.5;
      if (n >= spots.length || power <= 0) continue;
      const s = spots[n++];
      s.at.copy(screen.at);
      s.toward.copy(screen.facing);
      s.color.set('#ffb877');
      s.reach = screen.desk < 0 ? 7 : 3.4;
      s.power = power;
    }
    lamps[0].power = 3.4 * night * (1 - warm * 0.5);
    lamps[1].power = 1.15 * night + ramp(t, T.hello, T.world) * 0.5;
    lamps[2].power = glow * 2.2;
    lamps[3].power = warm * 1.9;
    set.light(spots.slice(0, n), lamps);

    grade.exposure = night;
    grade.tint.setRGB(mix(0.86, 1.02, warm), mix(0.95, 0.97, warm), mix(1.14, 0.88, warm));
  }
  return {
    id: 'hello',
    scene,
    look: grade,
    update(cue) {
      set.begin();
      set.guard(() => pose(cue.time));
    },
    camera: (cue, camera) =>
      set.guard(() => {
        let shot = 0;
        while (shot < HOLDS.length - 1 && cue.time >= HOLDS[shot + 1]) shot++;
        if (cue.soft) ride([HELD[shot], HELD[shot]], 0, camera, true);
        else ride(PUSH, cue.time, camera);
      }),
    drawn: () => set.end(),
    dispose() {
      set.dispose();
      release(guests);
    },
  };
};
