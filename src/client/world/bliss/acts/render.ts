import * as THREE from 'three';
import { footprint, lately, type Owner } from '../../concert/owner';
import { look, release, type MakeAct } from '../act';
import { heightAt } from '../hill/shape';
import { breathe } from '../../concert/turns';
import { buildCountry } from '../render/country';
import { BROW, Course, DOUBLINGS, FOOT, LIGHT, lightAt, spread, STOP } from '../render/course';
import { buildField } from '../render/field';
import { ITSELF, unfinished } from '../render/hero';
import { buildSun } from '../render/sun';
import { cueAt, ramp, timeOfBeat, type Cue } from '../score';

/** Friends wait until there is ground of another colour to stand on. */
const GREEN = DOUBLINGS[0] + 0.7;
/** Corners of the crowd are snapped to a grid this wide at each level. */
const COARSE = [0.2, 0.2, 0.13, 0.085, 0.05, 0.022] as const;
const SHOVED = 0.42;

export const render: MakeAct = async ({ host, performer, crowd, hill }) => {
  hill.useShadows(host.renderer);
  const world = new THREE.Scene();
  const field = buildField();
  await breathe();
  const country = await buildCountry(hill, field);
  await breathe();
  const rough = unfinished(performer.group, country.light);
  await breathe();
  const sun = buildSun();
  const course = new Course();
  const grade = look();
  world.add(country.group, rough.group, sun.group);
  const [ground, grass, heaven] = hill.group.children;

  const near = new THREE.Vector3();
  const toSun = new THREE.Vector3();
  const seen = footprint();
  const { light } = country;

  /** From the last beat on, it is always the instant it stopped. */
  const held = (cue: Cue): Cue => (cue.time < STOP ? cue : { ...cueAt(STOP), kick: 0 });
  const shoved = (cue: Cue, owner: Owner) => {
    const deed = owner.deeds.last('shove');
    return deed && cue.time - deed.time < SHOVED ? deed : null;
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
    prompt: ({ time }, { deeds }) => (time > DOUBLINGS[1] && time < DOUBLINGS[4] && !deeds.last('shove') ? 'Click to finish the ground ahead with both hands' : null),
    play({ time }, owner) {
      const taken = time > DOUBLINGS[0] && time < LIGHT ? lightAt(owner) : -1;
      if (taken < 0) return;
      owner.deeds.note('light', time, owner.at, owner.ahead, 1, `${taken}`);
      host.sound('coin');
    },
    press({ time }, owner) {
      if (time < DOUBLINGS[0] || time >= STOP) return false;
      owner.deeds.note('shove', time, owner.at, owner.ahead);
      host.sound('whoosh', 0.8);
      return true;
    },
    update(live, owner) {
      const cue = held(live);
      const { time } = cue;
      const { detail, hero } = course.at(cue, owner);
      field.update(host.renderer, detail);
      world.add(hill.group, crowd.group, performer.group);
      ground.visible = grass.visible = heaven.visible = false;
      world.fog = detail.level >= 5 ? hill.fog : null;
      country.show(detail.level, detail.since);

      // The day only gets going once the sun is loaded.
      const lit = ramp(time, LIGHT + 0.25, LIGHT + 0.9);
      hill.update(cue, {
        hour: 0.1 + 0.34 * ramp(time, LIGHT + 0.2, STOP - 0.2),
        wind: 0.9,
        clouds: 0.62,
        shadow: detail.level >= 5 ? { at: owner.at, reach: 38 } : undefined,
      });
      light.glowColor.value.multiplyScalar(lit);
      light.sunColor.value.multiplyScalar(0.62 + 0.38 * lit);
      toSun.copy(hill.sun.position).sub(hill.sun.target.position).normalize();
      sun.update(time, cue.beat, course, owner, toSun);

      const level = course.levelAt(hero.at.x, hero.at.z);
      const itself = level >= ITSELF;
      const running = ramp(hero.speed, 0.6, 3.4);
      performer.group.position.copy(hero.at);
      performer.group.rotation.set(0, hero.yaw, 0);
      performer.group.visible = itself;
      rough.group.visible = !itself;
      rough.show(level);
      performer.update({ ...cue, time: running > 0.02 ? timeOfBeat(hero.steps) : time }, { move: 'run', was: 'idle', blend: running, energy: 1, sing: false, night: 0, storm: 0, room: 0.5 + 0.35 * lit, glow: 0.12, sun: lit });

      // The crowd comes up behind, wherever the owner is on the way.
      near.set(0, 0, 0);
      lately(time, 0.7, (moment, weight) => void near.addScaledVector((owner.trail.seen(moment, seen) ?? owner).at, weight));
      near.z -= 13;
      const here = Math.min(detail.level + 1, 6);
      crowd.update(cue, {
        shape: 'field',
        // The far audience stands all round. Nobody is to be between the owner and the brow.
        sea: 0,
        present: ramp(time, DOUBLINGS[2] - 0.2, DOUBLINGS[4]),
        hype: 0.4,
        glow: 0,
        clear: 19,
        center: near.setY(0),
        coarse: COARSE[here] ?? 0,
        front: { radius: detail.since > 0 ? spread(detail.since) + 13 : 0, width: 3.5, glow: 1, coarse: COARSE[detail.level] ?? 0 },
        daylight: 1,
        run: { amount: 1 - ramp(time, STOP - 0.1, STOP), heading: Math.PI },
        owner,
      });

      const step = detail.since > 0 ? Math.exp(-detail.since * 6) : 0;
      grade.exposure = 1 + 0.12 * step;
      grade.film = 1;
      grade.bloom = 0.35 + 0.25 * lit;
      grade.vignette = 0.2 * lit;
      grade.grain = 0.03 * lit;
      grade.saturation = 1.1;
      grade.split = 3 * step;
    },
    drawn() {
      ground.visible = heaven.visible = grass.visible = performer.group.visible = true;
    },
    dispose() {
      world.remove(crowd.group, performer.group, hill.group);
      const shared = new Set<unknown>(country.shared);
      performer.group.traverse((node) => void (node instanceof THREE.Mesh && shared.add(node.geometry)));
      release(world, shared);
      field.dispose();
    },
  };
};
