import * as THREE from 'three';
import { leadOf } from '../../../sound/concert/kinds';
import type { Spot } from '../../concert/act';
import { bearing, footprint, lately, type Owner } from '../../concert/owner';
import { look, release, type MakeAct } from '../act';
import { feet } from '../hill/feet';
import { heightAt } from '../hill/shape';
import { breathe } from '../../concert/turns';
import { buildAlive } from '../render/alive';
import { unfinishedArms } from '../render/arms';
import { buildCountry } from '../render/country';
import { BROW, Course, type Detail, DOUBLINGS, floorAt, FOLD, FOOT, leadingAt, LIFT, LIGHT, lightAt, newDetail, spread, STOP } from '../render/course';
import { buildField } from '../render/field';
import { buildFold } from '../render/fold';
import { ITSELF, unfinished } from '../render/hero';
import { awayAt, DARK, LAYERS, lightAt as lightLeft, moments } from '../render/recede';
import { buildSun } from '../render/sun';
import type { Touch } from '../performer';
import { cueAt, ramp, timeOfBeat, type Cue } from '../score';

/** Friends wait until there is ground of another colour to stand on. */
const GREEN = DOUBLINGS[0] + 0.7;
const LAST = DOUBLINGS[7];
/** Corners of the crowd are snapped to a grid this wide at each level. */
const COARSE = [0.2, 0.2, 0.13, 0.085, 0.05, 0.022] as const;
const SHOVED = 0.42;
/** Where they fly on the way up: how far round from the headliner, in radians to the right, how far off and how high. */
const WINGS = [
  [0.66, 5, 0.5],
  [-0.64, 5.4, -0.3],
  [1, 4.4, -0.7],
  [-1.04, 4.6, 0.9],
] as const;

export const render: MakeAct = async ({ host, performer, crowd, hill }) => {
  hill.useShadows(host.renderer);
  const world = new THREE.Scene();
  const field = buildField();
  await breathe();
  const country = await buildCountry(hill, field);
  const alive = await buildAlive(country.light, field);
  await breathe();
  const rough = unfinished(performer.group, country.light);
  await breathe();
  const arms = unfinishedArms();
  const sun = buildSun();
  const course = new Course();
  const fold = await buildFold(host);
  const grade = look();
  world.add(country.group, alive.group, rough.group, sun.group, fold.group, arms.linked);
  const [ground, grass, heaven] = hill.group.children;

  const near = new THREE.Vector3();
  const gust = new THREE.Vector3();
  const toSun = new THREE.Vector3();
  const seen = footprint();
  const { light } = country;

  /** From the last beat on, it is always the instant it stopped. */
  const held = (cue: Cue): Cue => (cue.time < STOP ? cue : { ...cueAt(STOP), kick: 0 });
  const stopped = footprint();
  const plain = newDetail();
  const black = new THREE.Color(0);
  const wings = WINGS.map((): Spot => ({ at: new THREE.Vector3(), yaw: 0, settled: 0, pose: 'fly' }));
  const shoved = ({ time }: Cue, { deeds }: Owner) => deeds.log.some((deed) => (deed.kind === 'shove' || deed.kind === 'shut') && time >= deed.time && time - deed.time < SHOVED);

  /** Come on! And once the sun is up: look at that! */
  function calling({ time, beat }: Cue): Touch[] {
    const { hero } = course;
    const amount = hero.turned * (1 - hero.leap);
    if (amount <= 0) return [];
    const [s, c] = [Math.sin(hero.yaw), Math.cos(hero.yaw)];
    const reach = (hand: 'left' | 'right', out: number, up: number, ahead: number, more: Partial<Touch>): Touch => {
      const x = hand === 'left' ? out : -out;
      return { hand, at: new THREE.Vector3(hero.at.x + c * x + s * ahead, hero.at.y + up, hero.at.z - s * x + c * ahead), amount, ...more };
    };
    if (time > LIGHT) {
      const sway = 0.08 * Math.sin(beat * Math.PI);
      return [reach('left', 0.62 + sway, 1.78, 0.12, { palm: 1 }), reach('right', 0.62 - sway, 1.78, 0.12, { palm: 1 })];
    }
    // Out with an open hand, and back in with a closed one, on every beat.
    const pull = 0.5 - 0.5 * Math.cos((beat % 1) * Math.PI * 2);
    return [reach('right', 0.2, 1.2 + 0.24 * pull, 0.62 - 0.3 * pull, { palm: 1, grip: 0.75 * pull })];
  }

  /** Everything there is on the hill, at one instant. `then` is the moment its day has got to. */
  function pose(cue: Cue, owner: Owner, detail: Detail, then: number, layer: number) {
    const { time } = cue;
    const { hero } = course;
    field.update(host.renderer, detail);
    world.add(hill.group, crowd.group, performer.group);
    ground.visible = grass.visible = heaven.visible = false;
    world.fog = detail.level >= 5 ? hill.fog : null;
    country.show(detail.level, detail.since);
    alive.show(time, detail.level, detail.from, owner.at.y);

    // The day only gets going once the sun is loaded.
    const lit = ramp(then, LIGHT + 0.25, LIGHT + 0.9);
    hill.update(cue, {
      hour: 0.1 + 0.13 * ramp(then, LIGHT + 0.2, LIGHT + 1.1) + 0.22 * ramp(then, LAST, LAST + 1.1),
      wind: 0.9,
      clouds: 0.62,
      shadow: detail.level >= 5 ? { at: owner.at, reach: 38 } : undefined,
      feet: detail.level >= 7 ? feet(cue, owner, heightAt) : undefined,
      // The wall of light drives a wind before it.
      kick: detail.level >= 7 && !layer ? { from: gust.set(detail.from.x, 0, detail.from.y), beats: (time - LAST) / (timeOfBeat(1) - timeOfBeat(0)), strength: 1 } : undefined,
    });
    light.glowColor.value.multiplyScalar(lit);
    light.sunColor.value.multiplyScalar(0.62 + 0.38 * lit);
    toSun.copy(hill.sun.position).sub(hill.sun.target.position).normalize();
    sun.update(then, cue.beat, course, owner, toSun, field.uniforms.sunBar.value);
    // From the brow it would fill the picture, so there it is on the horizon.
    sun.group.position.set(0, layer ? 5 : 0, layer ? -70 : 0);
    if (layer) field.uniforms.sunBar.value.z -= 70;

    const level = layer ? detail.level : course.levelAt(hero.at.x, hero.at.z);
    const itself = level >= ITSELF;
    performer.group.position.copy(hero.at);
    if (layer) performer.group.position.y = floorAt(level, hero.at.x, hero.at.z);
    performer.group.position.y += hero.hop;
    performer.group.rotation.set(0, hero.yaw, 0);
    performer.group.visible = itself;
    rough.group.visible = !itself;
    rough.show(level);
    performer.update(
      { ...cue, time: timeOfBeat(hero.steps) },
      {
        ...(hero.leap > 0 ? { move: 'jump', was: 'run', blend: hero.leap } : { move: 'run', was: 'idle', blend: hero.running }),
        energy: 1,
        sing: false,
        gaze: owner.eye,
        touch: calling(cue),
        night: 0,
        storm: 0,
        room: 0.5 + 0.35 * lit,
        glow: 0.12,
        sun: lit,
      },
    );

    // The crowd comes up behind, wherever the owner is on the way.
    near.set(0, 0, 0);
    lately(time, 0.7, (moment, weight) => void near.addScaledVector((owner.trail.seen(moment, seen) ?? owner).at, weight));
    near.z -= 13;
    crowd.update(cue, {
      shape: 'field',
      // The far audience stands all round. Nobody is to be between the owner and the brow.
      sea: 0,
      present: ramp(then, DOUBLINGS[2] - 0.2, DOUBLINGS[4]),
      hype: 0.4,
      glow: 0,
      clear: 19,
      center: near.setY(0),
      coarse: COARSE[layer ? detail.level : Math.min(detail.level + 1, 6)] ?? 0,
      front: { radius: detail.since > 0 ? spread(detail.since) + 13 : 0, width: 3.5, glow: 1, coarse: COARSE[detail.level] ?? 0 },
      daylight: 1,
      run: { amount: 1 - ramp(time, STOP - 0.1, STOP), heading: Math.PI },
      owner,
    });
    return lit;
  }

  let now: Cue | null = null;
  let whose: Owner | null = null;
  let drawing = false;
  const hidden: THREE.Object3D[] = [];
  const hide = (node: THREE.Object3D) => {
    if (!node.visible) return;
    node.visible = false;
    hidden.push(node);
  };
  const back = () => {
    for (const node of hidden) node.visible = true;
    hidden.length = 0;
  };
  /** What the owner sees of themselves is nearer than any window. Everybody else is in the picture. */
  const guests = () => world.children.filter((node) => ![country.group, alive.group, rough.group, sun.group, fold.group, hill.group, crowd.group, performer.group].includes(node as THREE.Group));

  // The owner's friends are only in the scene while it is drawn, and so is the camera, so this is where the pictures are taken.
  world.onBeforeRender = (renderer, _scene, camera) => {
    if (drawing || !now || !whose || !fold.group.visible) return;
    const cue = held(now);
    const owner = whose;
    drawing = true;
    fold.show(now, owner, camera as THREE.PerspectiveCamera, renderer, (layer, through) => {
      const { y } = through.position;
      if (layer) {
        plain.level = LAYERS[layer];
        pose(cue, owner, plain, moments[layer], layer);
        // On that ground they would have stood higher, or lower.
        through.position.y += floorAt(plain.level, owner.at.x, owner.at.z) - course.groundAt(owner.at.x, owner.at.z);
        through.updateMatrixWorld();
      }
      hide(fold.group);
      for (const guest of guests()) for (const node of guest.children) if (node.getObjectByName('self')) hide(node);
      renderer.render(world, through);
      back();
      through.position.y = y;
      through.updateMatrixWorld();
    });
    for (const node of world.children) if (node !== fold.group && !guests().includes(node)) hide(node);
    for (const guest of guests()) for (const node of guest.children) if (!node.getObjectByName('self')) hide(node);
    world.fog = null;
    world.background = black;
    drawing = false;
  };
  world.onAfterRender = () => {
    if (drawing) return;
    back();
    world.background = null;
  };

  return {
    id: 'render',
    scene: world,
    look: grade,
    spawn: () => ({ at: FOOT.clone().setY(course.floor(FOOT.x, FOOT.z)), yaw: 0 }),
    arrive: () => ({ at: FOOT.clone().setY(course.floor(FOOT.x, FOOT.z)) }),
    venue: (cue, owner) => course.venue(cue, owner),
    focus(cue, out, owner) {
      out.set(FOOT.x, heightAt(0, 0), BROW - 8);
      if (cue.time < DOUBLINGS[0]) return out;
      const { at, hop } = course.at(held(cue), owner).hero;
      near.copy(at).setY(at.y + hop + 1.2);
      // Between it and the way ahead, and as near as it is, or the way ahead would have all of it.
      const { x, z } = owner.at;
      const far = Math.min(1, Math.hypot(near.x - x, near.z - z) / (Math.hypot(out.x - x, out.z - z) || 1));
      return out.set(x + (out.x - x) * far, near.y, z + (out.z - z) * far).lerp(near, leadingAt(cue.time));
    },
    squad(cue, owner) {
      if (cue.time < GREEN) return 'away';
      if (cue.time < LIFT.at) return null;
      // Everything is about to stop for good with whoever is in front of the headliner still there.
      const { at: star } = course.at(held(cue), owner).hero;
      const show = bearing(owner.at, star);
      for (const [i, spot] of wings.entries()) {
        const [round, away, high] = WINGS[i];
        const [x, z] = [owner.at.x - Math.sin(show - round) * away, owner.at.z - Math.cos(show - round) * away];
        spot.at.set(x, Math.max(owner.at.y + high, course.groundAt(x, z) + 0.4), z);
        spot.yaw = show - 0.5 * round;
        spot.settled = ramp(cue.time, LIFT.at, LIFT.at + 0.55);
        // Once the picture folds up they are in it, and a name would hang in the dark by itself.
        spot.named = 1 - ramp(cue.time, FOLD.close, FOLD.close + 0.25);
      }
      return wings;
    },
    grip: (cue, owner) => (shoved(cue, owner) ? 'push' : null),
    // They leave the two of them room to run in.
    wide: () => 11,
    instant: held,
    prompt({ time }, { deeds }) {
      if (time > DOUBLINGS[1] && time < DOUBLINGS[4] && !deeds.last('shove')) return 'Click to finish the ground ahead with both hands';
      return time > FOLD.close && time < FOLD.windows && !deeds.last('shut') ? 'Click to push the windows away' : null;
    },
    play({ time }, owner, dt) {
      const now = (moment: number) => time >= moment && time - dt < moment;
      for (const [i, moment] of DOUBLINGS.entries()) if (moment !== LIGHT && now(moment)) host.sound('pass', 0.6 + 0.05 * i);
      if (now(LIGHT - leadOf('dazzle'))) host.sound('dazzle', 1);
      if (now(STOP)) host.sound('rundown', 1);
      // Everything stops, their own feet and whatever jump they were in the middle of.
      if (time >= STOP) owner.body.hold(owner.trail.seen(STOP, stopped)?.at ?? owner.at);
      if (time >= LIFT.at && time < STOP - 0.5 && !owner.deeds.last('lift')) {
        const { velocity } = owner.body;
        owner.deeds.note('lift', time, owner.at);
        owner.body.launch(velocity.x, LIFT.speed, velocity.z);
        host.sound('launch');
      }
      // The first real step on real grass.
      if (time > LAST + 0.15 && time < STOP && owner.grounded && !owner.deeds.last('grass')) {
        owner.deeds.note('grass', time, owner.at);
        host.sound('rustle');
      }
      const taken = time > DOUBLINGS[0] && time < LIGHT ? lightAt(owner) : -1;
      if (taken < 0) return;
      owner.deeds.note('light', time, owner.at, owner.ahead, 1, `${taken}`);
      host.sound('coin');
    },
    press({ time }, owner) {
      if (time < DOUBLINGS[0]) return false;
      if (time < STOP) owner.deeds.note('shove', time, owner.at, owner.ahead);
      else if (time > FOLD.close) owner.deeds.note('shut', time, owner.at, owner.ahead);
      if (time < STOP || (time > FOLD.close && time < DARK.shuts)) host.sound('whoosh', 0.8);
      return true;
    },
    update(live, owner) {
      now = live;
      whose = owner;
      const cue = held(live);
      const { detail } = course.at(cue, owner);
      const lit = pose(cue, owner, detail, cue.time, 0);

      // One step a bar, however far ahead the ground at their feet is.
      grade.handsOf = arms.at(detail.level + Math.min(1, detail.since / 0.2));
      const step = detail.since > 0 ? Math.exp(-detail.since * 6) : 0;
      const away = live.time < FOLD.close ? 0 : awayAt(live.time, owner);
      const left = lightLeft(live.time, away);
      grade.bloom = 0.35 + 0.25 * lit;
      grade.vignette = 0.2 * lit * left;
      grade.grain = 0.03 * lit * left;
      // What the show's film does to a colour is undone for as long as there is only one, so it is the very one the desk's picture ended on.
      const graded = ramp(live.time, DOUBLINGS[0], DOUBLINGS[0] + 0.5);
      grade.saturation = 1 + 0.1 * graded;
      grade.exposure = 1.103 - 0.103 * graded + 0.12 * step;
      grade.split = 3 * step;
      // Out there the windows are the only lamp. Whoever is left in the dark can still just make out their own hands.
      grade.hands.setRGB(0.1 + 0.9 * left, 0.13 + 0.87 * left, 0.22 + 0.78 * left);
      fold.group.visible = live.time >= FOLD.close;
      if (!fold.group.visible) fold.forget();
    },
    drawn() {
      ground.visible = heaven.visible = grass.visible = performer.group.visible = true;
    },
    dispose() {
      fold.dispose();
      world.remove(crowd.group, performer.group, hill.group);
      const shared = new Set<unknown>(country.shared);
      performer.group.traverse((node) => void (node instanceof THREE.Mesh && shared.add(node.geometry)));
      release(world, shared);
      field.dispose();
    },
  };
};
