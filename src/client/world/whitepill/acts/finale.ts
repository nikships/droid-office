import * as THREE from 'three';
import { footprint, lately, type Owner } from '../../concert/owner';
import { whereabouts } from '../../concert/thrown';
import { breathe } from '../../concert/turns';
import type { Venue } from '../../concert/venue';
import { look, release, type MakeAct } from '../act';
import { buildChart, chartAt, chartTop } from '../flight/chart';
import { afloat, courseAt, course } from '../flight/current';
import { buildFlock, CALLED, CALLS, type Called } from '../flight/flock';
import { GIANT, leadAt, newLead, outOf } from '../flight/lead';
import { F } from '../flight/when';
import { measure } from '../night/palms';
import { ramp, type Cue } from '../score';
import { clamp01, reflected } from '../stage/kit';

/** Metres from the middle of the current that nobody minds, and how hard it draws them back in past that. */
const EASY = 62;
const DRAWS = 0.55;
/** When its hands have them. */
const HELD = F.love - 0.2;
/** How far they get from the middle of its hands, in metres. */
const PALM = 6.5;

/** The hook, everything. Weightless down the middle of the colony with everybody and all there has been. The current is at rest and the world goes by. */
export const finale: MakeAct = async (kit) => {
  const { host, colony, performer, crowd } = kit;
  const scene = new THREE.Scene();
  const env = await reflected(host, { sky: '#6fb6e2', horizon: '#ffe0a8', ground: '#c47a30', key: '#fff3dc' });
  scene.environment = env.texture;
  const flock = await buildFlock(host.workers);
  await breathe();
  const palms = measure(performer);
  await breathe();
  const chart = buildChart();
  scene.add(flock.mesh, chart.mesh);
  const singer = performer.group;
  const grade = look({ bloom: 0.55, bloomThreshold: 1, vignette: 0.3 });

  const lead = newLead();
  const print = footprint();
  const way = course();
  const world = new THREE.Matrix4();
  const them = new THREE.Vector3();
  const under = new THREE.Vector3();
  const at = new THREE.Vector3();
  const sun = new THREE.Vector3();

  /** The headliner as it is for an owner: it comes to about where they are, and then its hands come up from far below, a little late, until they have them. */
  function fly(time: number, owner: Owner) {
    them.set(0, 0, 0);
    if (time > F.im - 0.4) lately(Math.min(time, HELD), 0.7, (moment, weight) => void them.addScaledVector(owner.trail.seen(moment, print)?.at ?? owner.at, weight));
    if (time > HELD) under.copy(owner.trail.seen(HELD, print)?.at ?? owner.at);
    else under.copy(them).lerp(owner.at, ramp(time, HELD - 0.7, HELD));
    under.y -= 90 * (1 - ramp(time, F.smarter, HELD - 0.05));
    return leadAt(time, palms, them, under, lead);
  }
  /** The floor its hands make at a point in the air. */
  function handsAt(x: number, z: number) {
    const wrists = palms.wrists(0);
    return lead.at.y + (wrists.y + palms.floor((x - lead.at.x) / GIANT, (z - lead.at.z) / GIANT - wrists.z)) * GIANT;
  }
  /** Height of the land over the middle of the current, straight under a point, while it is anywhere near. */
  function landAt(time: number, x: number, z: number) {
    const { x: cx, y: cy, z: cz, roll } = courseAt(time, way);
    return cy > 130 || roll !== 0 ? -120 : colony.height(x + cx, z + cz) - cy;
  }

  const called: Called[] = [];
  function update(cue: Cue, owner: Owner) {
    const { time } = cue;
    scene.add(colony.group, singer, crowd.group);
    scene.fog = colony.fog;
    colony.update(cue, { day: 0.86, gold: 1, wind: 0.8, path: 0, clouds: 0.3, haze: 0.5, afloat: afloat(time, world) });
    fly(time, owner);
    singer.position.copy(lead.at);
    singer.quaternion.copy(lead.turn);
    singer.scale.setScalar(GIANT);
    performer.update(cue, { move: lead.move, was: lead.was, blend: lead.blend, energy: lead.energy, gaze: owner.eye });

    const low = landAt(time, 0, 0);
    crowd.update(cue, {
      shape: 'float',
      present: 0.55,
      hype: 1,
      lights: 0.4,
      center: at.set(0, 2 + 40 * ramp(low, -70, -20), 9 * (time - F.start)),
      clear: 6,
      tube: 240,
      lane: { to: lead.head, radius: 5, wide: 34 },
      owner,
    });
    called.length = 0;
    for (const deed of owner.deeds.all('throw'))
      if (deed.thrown && time > deed.thrown.burst && time < deed.thrown.burst + CALLED.fades) called.push({ at: whereabouts(deed.thrown, deed.thrown.burst - deed.thrown.at, new THREE.Vector3()), time: deed.thrown.burst });
    called.splice(0, called.length - CALLS);
    chart.update(time, cue.kick);
    const { keyDir, keyColor, shadeColor, axisColor } = colony.air;
    flock.update({
      time,
      beat: cue.beat,
      kick: cue.kick,
      owner: owner.at,
      twist: -owner.at.x * 0.012,
      lead: { feet: lead.at, head: lead.head, room: 30 },
      floor: low,
      chart: chartAt(time),
      called,
      fog: colony.fog,
      sun: sun.copy(keyDir.value).applyAxisAngle(AXIS, -courseAt(time, way).roll),
      key: keyColor.value,
      shade: axisColor.value.clone().add(shadeColor.value),
      bright: 1,
      here: 1,
    });
    scene.environmentIntensity = 0.95;
    grade.exposure = 0.95 + 0.05 * cue.kick;
  }

  const venue: Venue = { ground: NOWHERE, lens: 68, far: 4200 };
  const drift = new THREE.Vector3();
  return {
    id: 'finale',
    scene,
    look: grade,
    update,
    spawn: () => ({ at: new THREE.Vector3(), yaw: 0 }),
    /** The way they went through the door is down the axis. */
    arrive(_cue, owner) {
      const { velocity } = owner;
      const yaw = Math.hypot(velocity.x, velocity.z) > 0.5 ? Math.atan2(-velocity.x, -velocity.z) : owner.yaw;
      return { at: new THREE.Vector3(), yaw: 0, from: { at: owner.at.clone().addScaledVector(velocity, 0.1), yaw } };
    },
    focus({ time }, out, owner) {
      const { head, at: soles } = fly(time, owner);
      return out.copy(head).lerp(soles, 0.2);
    },
    wide: () => 20,
    venue({ time }, owner) {
      const { at: pos } = owner;
      fly(time, owner);
      if (time > HELD) {
        venue.mode = 'walk';
        venue.keep = undefined;
        venue.ground = handsAt;
        venue.gravity = 0.45;
        venue.bounds = { x: under.x, z: under.z, radius: PALM };
        venue.drift = venue.between = undefined;
        venue.footing = 'soft';
        return venue;
      }
      venue.mode = 'fly';
      venue.keep = time < F.smarter ? (body) => outOf(lead, body) : undefined;
      venue.pace = 1.7;
      venue.bounds = undefined;
      const land = landAt(time, pos.x, pos.z);
      venue.between = [Math.max(-150, land + 1.6), 150];
      // The further out they get, the harder it draws them back, and whoever is low over the land is borne up by the air in front of it.
      const away = pos.length();
      drift.set(0, 0, 0);
      if (away > EASY) drift.addScaledVector(pos, (-DRAWS * (away - EASY)) / away);
      drift.y += 14 * clamp01(1 - (pos.y - land) / 9);
      // Whoever the curve comes up through goes up with it, and stands on it in the end.
      const top = chartTop(time, pos.x, pos.z);
      if (top > pos.y) drift.y += Math.min(48, 7 * (top - pos.y));
      venue.ground = time > HELD - 0.8 ? handsAt : top < pos.y + 0.5 ? () => top : NOWHERE;
      venue.drift = drift;
      return venue;
    },
    dispose() {
      scene.remove(colony.group, singer, crowd.group);
      singer.quaternion.identity();
      env.dispose();
      release(scene);
    },
  };
};
const NOWHERE = () => -Infinity;
const AXIS = new THREE.Vector3(0, 0, 1);
