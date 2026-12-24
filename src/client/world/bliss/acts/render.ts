import * as THREE from 'three';
import { lens, look, release, type MakeAct } from '../act';
import { heightAt } from '../hill/shape';
import { unfinished } from '../render/hero';
import { buildLand, matter, type Made } from '../render/land';
import { buildLine } from '../render/line';
import { facing, pace, runningAt, STOP } from '../render/pace';
import { buildScreen } from '../render/screen';
import { beatAt, ramp, timeOfBeat, type Cue } from '../score';
import { breathe } from '../../concert/turns';

const FROM = 69;

type Stage = {
  /** Beats into the act. */
  at: number;
  rows?: number;
  colors?: number;
  made: Made;
  bands: number;
  /** Grid the clouds are snapped to. Below 0 there are none. */
  cloud: number;
  /** Grid the bodies are snapped to. */
  body: number;
  flat: number;
  shaded: number;
  /** How hard the world jumps when it arrives. */
  jolt: number;
};
// Everything doubles, and lands on a beat.
const STAGES: readonly Stage[] = [
  { at: -9, rows: 1, colors: 1, made: 'facets', bands: 1, cloud: -1, body: 0.1, flat: 1, shaded: 0, jolt: 0 },
  { at: 1, rows: 2, colors: 4, made: 'facets', bands: 1, cloud: -1, body: 0.1, flat: 1, shaded: 0, jolt: 0 },
  { at: 2, rows: 4, colors: 4, made: 'facets', bands: 1, cloud: -1, body: 0.1, flat: 1, shaded: 0, jolt: 0 },
  { at: 3, rows: 8, colors: 4, made: 'facets', bands: 1, cloud: -1, body: 0.1, flat: 1, shaded: 0, jolt: 0 },
  { at: 4, rows: 16, colors: 4, made: 'smallFacets', bands: 1, cloud: 0, body: 0.1, flat: 1, shaded: 0, jolt: 0 },
  { at: 6, rows: 32, colors: 4, made: 'smallFacets', bands: 1, cloud: 0, body: 0.05, flat: 1, shaded: 0, jolt: 0 },
  { at: 8, rows: 64, colors: 16, made: 'smallFacets', bands: 64, cloud: 0, body: 0, flat: 0, shaded: 1, jolt: 0 },
  { at: 10, rows: 128, colors: 16, made: 'form', bands: 64, cloud: 0, body: 0, flat: 0, shaded: 1, jolt: 0 },
  { at: 12, made: 'blocks', bands: 5, cloud: 34, body: 0.115, flat: 1, shaded: 1, jolt: 1.7 },
  { at: 14, made: 'smallBlocks', bands: 9, cloud: 18, body: 0.08, flat: 1, shaded: 1, jolt: 0.9 },
  { at: 16, made: 'facets', bands: 14, cloud: 12, body: 0.055, flat: 1, shaded: 1, jolt: 1.4 },
  { at: 18, made: 'smallFacets', bands: 24, cloud: 6, body: 0.03, flat: 1, shaded: 1, jolt: 0.8 },
  { at: 20, made: 'form', bands: 64, cloud: 0, body: 0, flat: 0, shaded: 1, jolt: 1 },
  { at: 24, made: 'lawn', bands: 0, cloud: 0, body: 0, flat: 0, shaded: 1, jolt: 0 },
  { at: 28, made: 'none', bands: 0, cloud: 0, body: 0, flat: 0, shaded: 1, jolt: 0 },
];

/** Two bars each: behind, running at us, alongside, and behind again for the brow. */
const SHOTS = [
  { at: -9, view: 'behind' },
  { at: 8, view: 'front' },
  { at: 16, view: 'side' },
  { at: 24, view: 'behind' },
] as const;

export const render: MakeAct = async ({ host, performer, crowd, hill, soft }) => {
  hill.useShadows(host.renderer);
  const world = new THREE.Scene();
  const m = matter();
  const land = await buildLand(m);
  await breathe();
  const line = buildLine(m);
  await breathe();
  const rough = unfinished(performer.group, m);
  const screen = buildScreen(() => world);
  const grade = look();
  const soften = new THREE.HemisphereLight('#eaf4ff', '#6f8f4a', 0);
  world.add(soften, land.group, line.mesh, rough.group, screen.curtain);
  const [ground, grass, heaven] = hill.group.children;

  const hero = new THREE.Vector3();
  const around = new THREE.Vector3();
  const lane = new THREE.Vector3();
  const spot = new THREE.Vector3();
  /** Where he is when the grass comes up around him. */
  const planted = new THREE.Vector3();
  pace(28, planted);
  const seen = { at: new THREE.Vector2(), reach: new THREE.Vector2() };
  const heading = Math.PI;
  let pixels = true;
  const local = (cue: Cue) => cue.beat - (FROM - 1) * 4;
  const stageAt = (beat: number) => STAGES.findLast(({ at }) => beat >= at - 1e-4) ?? STAGES[0];
  const shotAt = (beat: number) => SHOTS.findLast(({ at }) => beat >= at - 1e-4) ?? SHOTS[0];
  const sinceStage = (beat: number) => Math.max(0, timeOfBeat((FROM - 1) * 4 + beat) - timeOfBeat((FROM - 1) * 4 + Math.max(0, stageAt(beat).at)));
  /** How far out from the headliner the new detail has got: slowly through the crowd, then away over the country. */
  const frontAt = (beat: number) => {
    const s = sinceStage(beat);
    return beat < 12 - 1e-4 || beat >= 24 - 1e-4 ? 1e4 : 2.4 + 20 * s + 50 * s * s + 300 * Math.max(0, s - 0.7) ** 2;
  };

  const doneBy = (beat: number) => 0.965 * Math.min(1, Math.max(0, beat) / STOP) ** 0.92;
  /** From the last beat on, it is always the instant it stopped. */
  const held = (cue: Cue): Cue => {
    const over = local(cue) - STOP;
    if (over <= 0) return cue;
    const time = timeOfBeat((FROM - 1) * 4 + STOP);
    return { ...cue, time, beat: beatAt(time), bar: cue.bar - over / 4, kick: 0 };
  };

  return {
    id: 'render',
    get scene() {
      return pixels ? screen.scene : world;
    },
    look: grade,
    update(live) {
      const cue = held(live);
      const beat = local(cue);
      const stage = stageAt(beat);
      const since = sinceStage(beat);
      const { view } = shotAt(beat);
      const front = frontAt(beat);
      const before = STAGES[STAGES.indexOf(stage) - 1] ?? stage;
      const calm = soft || cue.soft;
      const real = beat >= 24 - 1e-4;
      pixels = !!stage.rows;
      const { width, height } = host.remaster.sizes().render;
      screen.resize(width / height);

      world.add(hill.group, crowd.group, performer.group);
      world.fog = real ? hill.fog : null;
      const steps = pace(beat, hero);

      const hour = real ? 0.24 + 0.2 * ramp(beat, 24, 30) : 0.7;
      hill.update(cue, {
        hour,
        wind: 0.9,
        clouds: 0.55,
        grown: 1,
        touches: beat >= 28 ? [{ at: planted, radius: 1.6, age: timeOfBeat(cue.beat) - timeOfBeat((FROM - 1) * 4 + 28) }] : [],
        shadow: stage.made === 'lawn' ? { at: hero, reach: 34 } : undefined,
      });
      soften.intensity = real ? (beat < 28 ? 1.1 : 2.4) : 2.6;
      heaven.visible = real;
      ground.visible = grass.visible = beat >= 28 - 1e-4;

      const sweeping = front < 1e3 && !pixels;
      land.show(stage.made, stage.bands, stage.cloud, sweeping && !before.rows ? before.made : undefined);
      m.uFront.value = sweeping ? front : 1e4;
      screen.curtain.visible = sweeping && !!before.rows;
      screen.curtain.position.copy(hero);
      screen.curtain.scale.set(front, 4000, front);
      m.uFlat.value = stage.flat;
      m.uShaded.value = stage.shaded;
      m.uSince.value = since;
      m.uJolt.value = calm ? stage.jolt * 0.25 : stage.jolt;
      m.uHere.value.copy(hero);
      m.uSun.value.copy(hill.sun.position).sub(hill.sun.target.position).normalize();
      if (!real) m.uSun.value.set(view === 'behind' ? -0.52 : 0.6, 0.62, view === 'front' ? -0.6 : 0.5).normalize();
      m.uSunColor.value.setRGB(1.5, 1.36, 1.02);
      m.uFill.value.setRGB(0.3, 0.42, 0.62);
      m.uAir.value.setRGB(0.42, 0.68, 0.98);
      line.update(doneBy(beat), pixels ? 0 : 1);

      const racing = { ...cue, time: timeOfBeat(steps) };
      performer.group.position.copy(hero);
      facing(beat, performer.group.rotation, spot, around);
      performer.group.scale.setScalar(1);
      performer.update(racing, { move: 'run', was: 'walk', blend: runningAt(beat), energy: 1, sing: false, night: 0, storm: 0, room: real ? 0.75 : 1, glow: real ? 0.12 : 0, sun: 1 });
      rough.group.visible = !real;
      performer.group.visible = real;
      rough.snap.value = stage.body;

      around.copy(hero).setY(0);
      lane.copy(hero).setY(hero.y + 1.4);
      if (view === 'behind') lane.z -= 26;
      else if (view === 'front') lane.z += 9;
      else lane.x -= 2;
      crowd.update(cue, {
        shape: 'ring',
        present: 0.4,
        hype: 0.3,
        glow: 0,
        clear: 3,
        center: around,
        sea: 0,
        coarse: stage.body,
        daylight: 1,
        // Blocks need no detail, and the grass takes the rest.
        detail: beat >= 28 ? 0.85 : stage.body > 0.04 ? 0.6 : view === 'behind' ? 1 : 0.8,
        run: { amount: 1, heading },
        lane: { to: lane, radius: view === 'behind' ? 4.5 : 3.6, wide: view === 'behind' ? 1.2 : 2.8 },
        front: { radius: pixels ? 1e3 : front, width: 3.5, glow: view === 'behind' ? 0 : pixels ? 0.6 : 1, coarse: before.rows ? stage.body : before.body },
      });

      const flash = calm ? 0 : Math.exp(-since * 7) * (stage.at % 4 === 0 && stage.at > 0 ? 1 : 0.4);
      grade.exposure = 1 + 0.42 * flash;
      grade.film = pixels ? 0.25 : 1;
      grade.bloom = pixels ? 0.25 : 0.5;
      grade.vignette = pixels ? 0 : 0.2;
      grade.grain = pixels ? 0 : 0.03;
      grade.saturation = 1.1;
      grade.split = calm ? 0 : 5 * flash;
    },
    camera(live, camera) {
      const cue = held(live);
      const beat = local(cue);
      pace(beat, hero);
      const fast = ramp(beat, 8, 31);
      const { view, at: cut } = shotAt(beat);
      const k = Math.min(1, (beat - cut) / 8);
      const at = camera.position;
      if (view === 'front') {
        at.set(hero.x + 2.3 - 1.1 * k, 0, hero.z - 3.9 + 0.9 * k);
        at.y = heightAt(at.x, at.z) + 0.45;
        spot.set(hero.x + 0.35, hero.y + 1.12, hero.z);
      } else if (view === 'side') {
        at.set(hero.x + 4.5, 0, hero.z + 1.3 - 2.9 * k);
        at.y = heightAt(at.x, at.z) + 0.55;
        spot.set(hero.x, hero.y + 1.22, hero.z - 0.75);
      } else {
        at.set(hero.x + 1.5 - 0.5 * fast, 0, hero.z + 5.6 - 1.9 * fast);
        at.y = heightAt(at.x, at.z) + 1.3 - 0.75 * fast;
        spot.set(hero.x + 1.1, hero.y + 1.5 + 0.35 * fast, hero.z - 6);
      }
      const shake = soft || cue.soft ? 0 : (0.012 + 0.03 * fast) * cue.kick;
      at.y += shake * Math.sin(cue.time * 61);
      at.x += shake * Math.cos(cue.time * 53);
      camera.lookAt(spot);
      const { at: came } = stageAt(beat);
      const punch = soft || cue.soft ? 0 : 4 * Math.exp(-Math.max(0, beat - came) * 3) * +(came >= 4);
      lens(camera, (view === 'behind' ? 44 + 18 * fast : view === 'front' ? 44 : 40) - punch);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      const y = line.trace(camera);
      if (!pixels && !screen.curtain.visible) return;
      const tall = 1.1 / at.distanceTo(hero) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / 2;
      seen.reach.set((tall * 0.85) / camera.aspect, tall * 1.15);
      spot.set(hero.x, hero.y + 1.05, hero.z).project(camera);
      seen.at.set(spot.x * 0.5 + 0.5, spot.y * 0.5 + 0.5);
      const { rows = 128, colors = 16 } = stageAt(beat);
      screen.show(rows, colors, seen, { y, done: doneBy(beat) });
      if (!pixels) screen.paint(host.renderer, camera);
    },
    drawn() {
      ground.visible = heaven.visible = grass.visible = performer.group.visible = true;
    },
    dispose() {
      world.remove(crowd.group, performer.group, hill.group);
      performer.group.visible = true;
      const shared = new Set<unknown>();
      performer.group.traverse((node) => void (node instanceof THREE.Mesh && shared.add(node.geometry)));
      release(world, shared);
      screen.dispose();
    },
  };
};
