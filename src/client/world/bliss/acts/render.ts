import * as THREE from 'three';
import { footprint, lately, type Owner } from '../../concert/owner';
import { look, release, type MakeAct } from '../act';
import { heightAt } from '../hill/shape';
import { breathe } from '../../concert/turns';
import { buildAlive } from '../render/alive';
import { buildCountry } from '../render/country';
import { BROW, Course, type Detail, DOUBLINGS, floorAt, FOLD, FOOT, LIGHT, lightAt, newDetail, spread, STOP } from '../render/course';
import { buildField } from '../render/field';
import { buildFold } from '../render/fold';
import { ITSELF, unfinished } from '../render/hero';
import { awayAt, DARK, LAYERS, lightAt as lightLeft, moments } from '../render/recede';
import { buildSun } from '../render/sun';
import { cueAt, ramp, timeOfBeat, type Cue } from '../score';

/** Friends wait until there is ground of another colour to stand on. */
const GREEN = DOUBLINGS[0] + 0.7;
const LAST = DOUBLINGS[7];
/** Corners of the crowd are snapped to a grid this wide at each level. */
const COARSE = [0.2, 0.2, 0.13, 0.085, 0.05, 0.022] as const;
const SHOVED = 0.42;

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
  const sun = buildSun();
  const course = new Course();
  const fold = await buildFold(host);
  const grade = look();
  world.add(country.group, alive.group, rough.group, sun.group, fold.group);
  const [ground, grass, heaven] = hill.group.children;

  const near = new THREE.Vector3();
  const toSun = new THREE.Vector3();
  const seen = footprint();
  const { light } = country;

  /** From the last beat on, it is always the instant it stopped. */
  const held = (cue: Cue): Cue => (cue.time < STOP ? cue : { ...cueAt(STOP), kick: 0 });
  const stopped = footprint();
  const plain = newDetail();
  const black = new THREE.Color(0);
  const shoved = ({ time }: Cue, { deeds }: Owner) => deeds.log.some((deed) => (deed.kind === 'shove' || deed.kind === 'shut') && time >= deed.time && time - deed.time < SHOVED);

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
    });
    light.glowColor.value.multiplyScalar(lit);
    light.sunColor.value.multiplyScalar(0.62 + 0.38 * lit);
    toSun.copy(hill.sun.position).sub(hill.sun.target.position).normalize();
    sun.update(then, cue.beat, course, owner, toSun);
    // From the brow it would fill the picture, so there it is on the horizon.
    sun.group.position.set(0, layer ? 5 : 0, layer ? -70 : 0);

    const level = layer ? detail.level : course.levelAt(hero.at.x, hero.at.z);
    const itself = level >= ITSELF;
    const running = ramp(hero.speed, 0.6, 3.4);
    performer.group.position.copy(hero.at);
    if (layer) performer.group.position.y = floorAt(level, hero.at.x, hero.at.z);
    performer.group.rotation.set(0, hero.yaw, 0);
    performer.group.visible = itself;
    rough.group.visible = !itself;
    rough.show(level);
    performer.update({ ...cue, time: running > 0.02 ? timeOfBeat(hero.steps) : time }, { move: 'run', was: 'idle', blend: running, energy: 1, sing: false, night: 0, storm: 0, room: 0.5 + 0.35 * lit, glow: 0.12, sun: lit });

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
    focus: (cue, out, owner) => (cue.time < DOUBLINGS[0] ? out.set(FOOT.x, heightAt(0, 0), BROW - 8) : out.copy(course.at(held(cue), owner).hero.at).setY(course.hero.at.y + 1.2)),
    squad: ({ time }) => (time < GREEN ? 'away' : null),
    grip: (cue, owner) => (shoved(cue, owner) ? 'push' : null),
    // They leave the two of them room to run in.
    wide: () => 11,
    instant: held,
    prompt({ time }, { deeds }) {
      if (time > DOUBLINGS[1] && time < DOUBLINGS[4] && !deeds.last('shove')) return 'Click to finish the ground ahead with both hands';
      return time > FOLD.all && time < FOLD.windows && !deeds.last('shut') ? 'Click to push the windows away' : null;
    },
    play({ time }, owner) {
      // Everything stops, their own feet and whatever jump they were in the middle of.
      if (time >= STOP) owner.body.hold(owner.trail.seen(STOP, stopped)?.at ?? owner.at);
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

      const step = detail.since > 0 ? Math.exp(-detail.since * 6) : 0;
      const away = live.time < FOLD.close ? 0 : awayAt(live.time, owner);
      const left = lightLeft(live.time, away);
      grade.exposure = 1 + 0.12 * step;
      grade.bloom = 0.35 + 0.25 * lit;
      grade.vignette = 0.2 * lit * left;
      grade.grain = 0.03 * lit * left;
      grade.saturation = 1.1;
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
