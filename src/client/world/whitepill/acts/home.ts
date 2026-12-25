import * as THREE from 'three';
import { shade } from '../../concert/lobby';
import { flare } from '../../concert/office/light';
import type { Lamp } from '../../concert/office/set';
import { footprint, type Owner, wrap } from '../../concert/owner';
import { look, type MakeAct, release, unculled } from '../act';
import { Chase } from '../pill/chase';
import { Crew } from '../pill/crew';
import { carryPill, hangs, HOME, openHome, shelf, T } from '../pill/home';
import { NAME } from '../pill/keepsake';
import { type Cue, ramp } from '../score';
import { mix } from '../stage/kit';

const WARM = new THREE.Color(1, 0.9, 0.74);
/** Radians a second under which somebody has made up their mind where to look, and the longest anybody waits for that. */
const SETTLED = 0.5;
const PATIENCE = 0.7;

/**
 * Their own office, with the house lights still down. Whoever is at a desk turns round to them. When the last note is
 * gone the nearest come over on their chairs, to wherever the owner is looking, and the pill they all came out of is the
 * lamp. Then it goes to its place on the jukebox, everybody goes back to work, and the room is theirs again.
 */
export const home: MakeAct = async (kit) => {
  const { host } = kit;
  const { set, table, pill, stand, ways } = await openHome(kit);
  const crew = new Crew(set, table, !host.office || !host.workers.length);
  const laid = shelf(set);
  const shine = flare('#fff1d6');
  const guests = new THREE.Group();
  guests.add(pill, shine.mesh);
  if (crew.lent) guests.add(crew.lent.group);
  const seen = unculled(host, guests);
  const skin = pill.children.map((node) => (node as THREE.Mesh<THREE.BufferGeometry, THREE.MeshToonMaterial>).material);
  const grade = look({ film: 0, bloom: 0, bloomThreshold: 0.75, saturation: 1, vignette: 0, grain: 0 });
  const parts = ways.through(HOME, host, () => set.venue);
  const at = new THREE.Vector3();
  const lamp: Lamp = { at, reach: 7.5, color: WARM, power: 0 };
  const step = footprint();
  const to = new THREE.Vector3();
  const thrown = new THREE.Color();

  const chase = new Chase();
  const pose = ({ time }: Pick<Cue, 'time'>, owner: Owner) => {
    const { deeds } = owner;
    const called = deeds.last('called');
    chase.follow(Math.min(time, T.leaves), owner, called);
    return carryPill(pill, time, stand, called, chase, deeds.last('nudge'), laid);
  };
  const turning = ({ yaw, trail }: Owner, time: number) => {
    const before = trail.when(time - 0.12, step);
    return before ? Math.abs(wrap(yaw - before.yaw)) / 0.12 : 0;
  };
  return {
    ...parts,
    id: 'home',
    scene: set.scene,
    look: grade,
    // Not all the way to the jukebox: whoever came over is still in front of them.
    focus({ time }, out, owner) {
      const until = Math.min(time, T.leaves);
      const called = owner.deeds.last('called');
      chase.follow(until, owner, called);
      hangs(until, stand, called, chase, out);
      return out;
    },
    play(cue, owner, dt) {
      parts.play(cue, owner, dt);
      const { time } = cue;
      const { deeds } = owner;
      const once = (what: string, when: number, sound: () => void) => {
        if (time < when || time > when + 0.3 || deeds.last(what)) return;
        deeds.note(what, time, owner.at);
        sound();
      };
      once('turned', T.seen + 0.1, () => host.sound('creak', 0.7, stand.pill));
      if (time > T.calls && !deeds.last('called') && (turning(owner, time) < SETTLED || time > T.calls + PATIENCE)) {
        deeds.note('called', time, owner.at, owner.ahead);
        host.sound('whoosh', 0.5);
      }
      const called = deeds.last('called');
      if (called && time < T.back - 1.1 && !deeds.last('round')) {
        pose(cue, owner);
        if (crew.missed(time, owner, called, chase, pill.position)) {
          deeds.note('round', time, owner.at, owner.ahead);
          host.sound('whoosh', 0.5);
        }
      }
      if (called) for (const n of [0, 1, 2]) once(`hello ${n}`, called.time + 1.25 + 0.16 * n, () => host.sound('greeted', 1));
      once('left', T.leaves, () => host.sound('whoosh', 0.7));
      once('lies', T.lands, () => host.sound('chime', 0.8));
    },
    press(cue, owner) {
      const { time } = cue;
      pose(cue, owner);
      const away = to.subVectors(pill.position, owner.eye).length();
      if (time < T.white || time > T.leaves - 1.1 || away > 2.6 || to.dot(owner.ahead) < 0.9 * away) return true;
      owner.deeds.note('nudge', time, pill.position, undefined, to.y * owner.ahead.y > 0 ? 1 : -1);
      host.sound('click', 0.6);
      host.sound('chime', 0.8);
      return true;
    },
    prompt: () => null,
    update(cue, owner) {
      const { time } = cue;
      const { eye, deeds } = owner;
      const own = ramp(time, T.leaves + 0.6, T.over - 0.6);
      set.begin();
      set.guard(() => {
        const { lease } = set;
        seen();
        lease.add(set.scene, guests);
        // They may have one from the last time, and this one's place is taken as the song ends.
        const kept = laid.jukebox.getObjectByName(NAME);
        if (kept) lease.hide(kept);
        const flown = pose(cue, owner);
        pill.visible = time > T.white;
        const struck = deeds.last('nudge');
        const rings = struck ? Math.exp(-3.4 * (time - struck.time)) : 0;
        const comes = ramp(time, T.seen - 0.3, T.seen + 0.5);
        const glows = comes * (1 - ramp(time, T.lands - 0.1, T.over - 0.1));
        // The one on the jukebox is made of the same.
        for (const material of skin) lease.set(material, 'emissiveIntensity', 1 + (1.1 + 0.5 * rings) * glows);
        const { power, size, streak } = shine.uniforms;
        shine.mesh.visible = pill.visible && glows > 0;
        shine.mesh.position.copy(pill.position);
        power.value = (0.5 + 1.6 * rings + 1.1 * Math.sin(Math.PI * flown)) * glows;
        size.value.setScalar(mix(0.62, 0.95, rings));
        streak.value = 0.2 + Math.sin(Math.PI * flown);

        set.mood({ overhead: 0.32, bulbs: 0.5, glow: 0.85, unlit: 0.75, daylight: 0.4, thrown: 0.8 }, Math.max(own, 1 - comes));
        // Until it is white again its light comes out of the glass they were in.
        if (time < T.white) at.copy(stand.pill);
        else at.copy(pill.position);
        lamp.power = (2.5 + 1.6 * rings) * glows;
        set.lit(lamp);
        grade.bloom = 0.45 * glows;
        grade.vignette = 0.3 * comes * (1 - own);
        const near = 1 / (1 + 0.8 * eye.distanceToSquared(at));
        grade.hands.setScalar(shade(host.office?.sky.lightAt(eye) ?? 0.4) * mix(0.55, 1, Math.max(own, 1 - comes))).add(thrown.copy(WARM).multiplyScalar(near * lamp.power * 0.28));
        crew.show(time, owner, deeds.last('called'), {
          seen: T.seen,
          leave: T.back,
          over: T.over,
          cheer: struck?.time ?? -99,
          chase,
          pill: pill.position,
          drawn: ramp(time, T.leaves, T.leaves + 0.25) * (1 - ramp(time, T.lands + 0.15, T.lands + 0.5)),
        });
      });
    },
    drawn() {
      set.end();
      crew.drawn();
    },
    dispose() {
      set.dispose();
      release(guests);
    },
  };
};
