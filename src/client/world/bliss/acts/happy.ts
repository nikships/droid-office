import * as THREE from 'three';
import { lens, look, type MakeAct } from '../act';
import { type Cue, ramp, sung, timeOfBar } from '../score';
import { buildGrass } from '../wire/grass';
import { happiness } from '../wire/happiness';
import { type Knock, shiver, train } from '../wire/mind';
import { buildStudio } from '../wire/studio';
import { push } from '../wire/swing';

const ASK = "It looks like you're trying to be happy";
const T = {
  trophy: sung(ASK, 'looks'),
  like: sung(ASK, 'like'),
  house: sung(ASK, "you're"),
  trying: sung(ASK, 'trying'),
  chart: sung(ASK, 'to'),
  be: sung(ASK, 'be'),
  crown: sung(ASK, 'happy'),
  sigh: timeOfBar(51.25),
  swing: timeOfBar(51.75),
  silence: timeOfBar(52),
  push: timeOfBar(52.75),
  end: timeOfBar(53),
} as const;
const KNOCKS: readonly Knock[] = [49, 50, 51].flatMap((bar) => [0.25, 0.75].map((beat) => ({ at: timeOfBar(bar + beat), force: 0.4 })));

type Shot = { from: number; by: number; eye: readonly [number, number, number]; at: readonly [number, number, number]; fov: number };
const SHOTS: readonly Shot[] = [
  { from: 0, by: 0, eye: [1.5, 1.7, 6.9], at: [0, 1.34, 0], fov: 34 },
  { from: T.house - 0.25, by: T.house + 0.45, eye: [2.6, 1.9, 7.8], at: [0.1, 1.42, 0], fov: 35 },
  { from: T.chart - 0.2, by: T.chart + 0.5, eye: [-1.2, 1.7, 7.4], at: [0.1, 1.42, 0], fov: 35 },
  { from: T.crown - 0.25, by: T.crown + 0.4, eye: [-1.5, 2.7, 5.9], at: [0, 1.2, 0], fov: 34 },
  { from: T.sigh, by: T.silence, eye: [-3.1, 1.5, 8.8], at: [0.15, 1.62, 0], fov: 34 },
];
const { lerp } = THREE.MathUtils;
const mood = (paper: string, dusk: string, shadow: string) => ({ paper: new THREE.Color(paper), dusk: new THREE.Color(dusk), shadow: new THREE.Color(shadow) });
const NOON = mood('#fff8f0', '#fbd9b4', '#4a4196');
const EVENING = mood('#fccb9c', '#f58f5c', '#55306f');
/** A pendulum as long as the ropes. */
const SWAY = Math.sqrt(9.8 / 2.19);

export const happy: MakeAct = (kit) => {
  const scene = new THREE.Scene();
  // The light comes from the other side this time, and later in the day.
  const studio = buildStudio({ paper: '#fff7f0', dusk: '#ffb98a', shadow: '#43389a', warm: 1 }, { x: -0.5, z: 0.72 });
  const grass = buildGrass(studio);
  scene.add(studio.group, grass.group);
  const shapes = happiness();
  const think = train(shapes.line, [
    { to: shapes.trophy, start: T.trophy - 0.5, land: T.trophy + 0.05, from: 0.5, spread: 0.5 },
    { to: shapes.trophyGone, start: T.like + 0.02, land: T.house - 0.06, spread: 0.1, spring: 0.02 },
    { to: shapes.house, start: T.house - 0.06, land: T.house + 0.32, from: 0.45, spread: 0.5 },
    { to: shapes.houseGone, start: T.trying + 0.08, land: T.chart, spread: 0.1, spring: 0.02 },
    { to: shapes.chart, start: T.chart, land: T.chart + 0.38, from: 0.4, spread: 0.5 },
    { to: shapes.chartGone, start: T.be + 0.02, land: T.crown - 0.18, spread: 0.1, spring: 0.02 },
    { to: shapes.crown, start: T.crown - 0.18, land: T.crown + 0.22, from: 0.5, spread: 0.4 },
    { to: shapes.crownGone, start: T.sigh, land: T.sigh + 0.42, spread: 0.15, spring: 0.03 },
    { to: shapes.slack, start: T.sigh + 0.42, land: T.swing - 0.12, from: 0.5, spread: 0.3, spring: 0.02 },
    { to: shapes.sigh, start: T.swing - 0.12, land: T.swing + 0.1, spread: 0.1, spring: 0 },
    { to: shapes.swing, start: T.swing + 0.1, land: T.silence + 0.05, from: 0.5, spread: 0.3, spring: 0.03 },
  ]);

  const grade = look({ bloom: 0.4, bloomThreshold: 1.2, vignette: 0.2, saturation: 1.16, exposure: 1.16 });

  return {
    id: 'happy',
    scene,
    look: grade,
    update({ time, soft }: Cue) {
      const { pluck, glint } = shiver(KNOCKS, time, soft);
      think(studio.places, time, soft, pluck);
      studio.glint.fromArray(glint);
      const since = Math.max(0, time - T.push);
      const idle = 0.035 * ramp(time, T.silence + 0.2, T.silence + 0.9) * Math.sin((time - T.silence) * SWAY) * (1 - ramp(since, 0, 0.3));
      const angle = idle - (soft ? 0.25 : 0.78) * Math.sin(SWAY * since) * Math.exp(-0.12 * since);
      if (time > T.silence + 0.2) push(studio.places, shapes.swing, angle);
      // The afternoon goes while it is trying things on.
      const late = ramp(time, T.house, T.silence);
      const { uPaper, uDusk, uShadow, uFall, uSunset } = studio.uniforms;
      uPaper.value.lerpColors(NOON.paper, EVENING.paper, late);
      uDusk.value.lerpColors(NOON.dusk, EVENING.dusk, late);
      uShadow.value.lerpColors(NOON.shadow, EVENING.shadow, late);
      uSunset.value.setRGB(0.5 * late, 0.09 * late, 0.02 * late);
      uFall.value.set(lerp(-0.42, -1.25, late), lerp(0.66, 0.8, late));
      const speed = since > 0 ? -Math.cos(SWAY * since) * Math.exp(-0.12 * since) : 0;
      grass.update(since > 0 ? 0.3 + 4.6 * (1 - Math.exp(-3.4 * since)) : 0, soft ? 0 : speed * 0.5, soft ? 0 : time);
      studio.light(kit.host.renderer);
    },
    camera({ time, soft }, camera) {
      let i = 0;
      while (i < SHOTS.length - 1 && time >= SHOTS[i + 1].from) i++;
      const b = SHOTS[i];
      const a = SHOTS[Math.max(0, i - 1)];
      const k = i === 0 ? 1 : ramp(time, b.from, b.by);
      const mix = (key: 'eye' | 'at', axis: 0 | 1 | 2) => lerp(a[key][axis], b[key][axis], k);
      const drift = soft ? 0 : 0.1 * (time - T.trophy);
      camera.position.set(mix('eye', 0) + drift * 0.5, mix('eye', 1), mix('eye', 2) - drift * 0.6);
      camera.lookAt(mix('at', 0), mix('at', 1), mix('at', 2));
      lens(camera, lerp(a.fov, b.fov, k));
    },
    dispose() {
      grass.dispose();
      studio.dispose();
      scene.clear();
    },
  };
};
