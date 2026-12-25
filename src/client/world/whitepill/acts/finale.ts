import * as THREE from 'three';
import { footprint, lately, type Owner } from '../../concert/owner';
import { whereabouts } from '../../concert/thrown';
import { breathe } from '../../concert/turns';
import { OFFICE_LENS, type Venue } from '../../concert/venue';
import { look, release, type MakeAct } from '../act';
import { buildAces } from '../flight/aces';
import { buildAir } from '../flight/air';
import { buildChart, chartAt, chartTop } from '../flight/chart';
import { afloat, courseAt, course } from '../flight/current';
import { buildFlock, CALLED, CALLS, type Called, PILLS, pillsCome } from '../flight/flock';
import { buildGlimpse, fallen, GLIMPSE } from '../flight/glimpse';
import { GIANT, leadAt, lifted, newLead, outOf } from '../flight/lead';
import { buildRings } from '../flight/rings';
import { buildTreasures, type Perch } from '../flight/treasures';
import { F } from '../flight/when';
import { measure } from '../night/palms';
import { SAID } from '../pill/rooms';
import { ramp, type Cue } from '../score';
import { coins } from '../stage/coins';
import { flock as wings } from '../stage/flock';
import { clamp01, mix, reflected } from '../stage/kit';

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
  const rings = buildRings();
  const treasures = await buildTreasures(host);
  await breathe();
  const aces = buildAces(treasures.assets, host.workers);
  await breathe();
  const air = buildAir(colony);
  await breathe();
  // The pairs that found each other, off on their own.
  const socks = wings(['#ff5a36', '#ffd23a', '#23b5e8', '#ff62a8', '#8ce65a', '#ffe9c4', '#7a5cff'], 34, 4.4);
  const income = coins(520, { inner: 7, outer: 46, rise: 88, size: 1.05 });
  await breathe();
  const glimpse = await buildGlimpse(kit);
  scene.add(flock.mesh, chart.mesh, rings.mesh, treasures.group, aces.group, air.group, socks.mesh, income.mesh, glimpse.mesh);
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
  const off = new THREE.Vector3();
  const back = new THREE.Quaternion();

  /** The headliner as it is for an owner: it comes to about where they are, and then its hands come up from far below, a little late, until they have them. */
  function fly(time: number, owner: Owner) {
    them.set(0, 0, 0);
    lately(Math.min(time, HELD), 0.8, (moment, weight) => void them.addScaledVector(owner.trail.seen(moment, print)?.at ?? owner.at, weight));
    if (time > HELD) under.copy(owner.trail.seen(HELD, print)?.at ?? owner.at);
    else under.copy(them).lerp(owner.at, ramp(time, HELD - 0.7, HELD));
    under.y -= 90 * (1 - ramp(time, F.smarter, HELD - 0.05));
    return leadAt(time, palms, them, under, facingThem(time, owner), lead);
  }
  /** Its face comes round to the way they are looking, and stays there once it has them. */
  function facingThem(time: number, owner: Owner) {
    if (time < F.smarter - 0.5) return 0;
    let [x, z] = [0, 0];
    lately(Math.min(time, HELD + 0.3), 0.9, (moment, weight) => {
      const yaw = owner.trail.seen(moment, print)?.yaw ?? owner.yaw;
      x += Math.sin(yaw) * weight;
      z += Math.cos(yaw) * weight;
    });
    return Math.atan2(x, z);
  }
  /** The floor its hands make at a point in the air. */
  function handsAt(x: number, z: number) {
    const wrists = palms.wrists(lifted(lead.time));
    off.set(x - lead.at.x, 0, z - lead.at.z).applyQuaternion(back.copy(lead.turn).invert());
    return lead.at.y + (wrists.y + palms.floor(off.x / GIANT, off.z / GIANT - wrists.z)) * GIANT;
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
    // The sun goes out along the line of it, and then there are thirty thousand small lights, and its eyes.
    const day = 1 - ramp(time, F.love + 0.15, F.still + 0.2);
    colony.update(cue, { day: 0.86 * day, gold: 1, wind: 0.8, path: 0, clouds: 0.3 * day, haze: 0.5 * day + 9 * air.inBank(time), afloat: afloat(time, world) });
    fly(time, owner);
    singer.position.copy(lead.at);
    singer.quaternion.copy(lead.turn);
    singer.scale.setScalar(GIANT);
    performer.update(cue, { move: lead.move, was: lead.was, blend: lead.blend, energy: lead.energy, gaze: owner.eye, lit: mix(0.1, 1, day) });

    const low = landAt(time, 0, 0);
    crowd.update(cue, {
      shape: 'float',
      present: 0.55,
      hype: 1,
      lights: 0.4,
      // Those who drift close in are round the owner, wherever they fly.
      center: at
        .copy(them)
        .setZ(9 * (time - F.start))
        .setY(Math.max(them.y, low + 9)),
      clear: 6,
      tube: 240,
      lane: { to: lead.head, radius: 5, wide: 34 },
      owner,
    });
    called.length = 0;
    for (const deed of owner.deeds.all('throw'))
      if (deed.thrown && time > deed.thrown.burst && time < deed.thrown.burst + CALLED.fades) called.push({ at: whereabouts(deed.thrown, deed.thrown.burst - deed.thrown.at, new THREE.Vector3()), time: deed.thrown.burst });
    for (const deed of owner.deeds.all('five')) if (time < deed.time + CALLED.fades) called.push({ at: deed.at, time: deed.time });
    called.splice(0, called.length - CALLS);
    chart.update(time, cue.kick);
    rings.update(cue, owner);
    treasures.update(cue, low, owner);
    aces.update(cue, owner, low);
    const { keyDir, keyColor, shadeColor, axisColor } = colony.air;
    flock.update({
      time,
      beat: cue.beat,
      kick: cue.kick,
      owner: owner.at,
      them,
      broke: [brokeAt(owner, 'red', time), brokeAt(owner, 'blue', time)],
      twist: -owner.at.x * 0.012,
      lead: { feet: lead.at, head: lead.head, room: 30 },
      floor: low,
      chart: chartAt(time),
      called,
      fog: colony.fog,
      sun: sun.copy(keyDir.value).applyAxisAngle(AXIS, -courseAt(time, way).roll),
      key: keyColor.value,
      shade: axisColor.value.clone().add(shadeColor.value),
      bright: mix(0.06, 1, day),
      here: 1,
    });
    const flown = ramp(time, F.socks - 0.1, F.socks + 1.6);
    socks.mesh.visible = flown > 0 && time < F.low;
    socks.mesh.position.copy(them);
    if (socks.mesh.visible) socks.update(cue, mix(-95, -34, flown) + 130 * ramp(time, F.tips, F.low), mix(12, 33, flown));
    income.update(time, PAID, PAID + 1.6);
    income.mesh.position.set(0, Math.max(low, -26), -24);
    air.update(cue, owner, low, landAt(time, owner.at.x, owner.at.z));
    glimpse.update(time, owner);
    scene.environmentIntensity = mix(0.05, 0.95, day);
    // By the time the eye is all there is, it is graded as the office is.
    const fall = fallen(time);
    grade.exposure = mix(0.95 + 0.05 * cue.kick, WAKING.exposure, fall);
    grade.film = 1 - fall;
    grade.bloom = mix(0.55, 0.4, fall);
    grade.saturation = mix(1.08, 1.03, fall);
    grade.grain = mix(0.035, 0.02, fall);
    grade.tint.setRGB(1, 1, 1).lerp(WAKING.tint, fall);
    grade.hands
      .setRGB(1, 1, 1)
      .lerp(DUSK, 1 - day)
      .lerp(WAKING.hands, fall);
  }

  /** Seconds since they broke one of the two pills. */
  const brokeAt = ({ deeds }: Owner, which: 'red' | 'blue', time: number) => {
    const deed = deeds.log.find(({ kind, what }) => kind === 'break' && what === which);
    return deed ? Math.max(0.001, time - deed.time) : 0;
  };
  /** Whether a point is in one of the two pills. */
  function inPill(which: 'red' | 'blue', time: number, owner: Owner, point: THREE.Vector3) {
    if (time < F.red - 0.4 || time > F.im) return false;
    fly(time, owner);
    const x = point.x - them.x - (which === 'red' ? -PILLS.aside : PILLS.aside);
    return Math.hypot(x, point.y - them.y - 4, point.z - them.z - pillsCome(time)) < PILLS.radius + PILLS.half * 0.5;
  }
  const venue: Venue = { ground: NOWHERE, lens: LENS, far: 4200, footing: 'floor' };
  const drift = new THREE.Vector3();
  /** How fast whatever each of them stood on last was going. */
  const rode = new WeakMap<Owner, THREE.Vector3>();
  const carries = (owner: Owner) => rode.get(owner) ?? rode.set(owner, new THREE.Vector3()).get(owner)!;
  /** What is right under their boots, or will be in a moment: something loose, or a bar of the chart. */
  function footholdOf(time: number, owner: Owner) {
    const { x, y, z } = owner.at;
    const bar = chartTop(time, x, z);
    const loose = treasures.under(time, landAt(time, 0, 0), owner, x, y, z);
    return loose && !(bar > loose.top && bar < y + 0.5) ? loose : bar < y + 0.5 && bar > -Infinity ? Object.assign(onBar, { top: bar }) : null;
  }
  const onBar: Perch = { name: 'chart', springs: 0, footing: 'glass', moves: new THREE.Vector3(), top: 0 };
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
    play(cue, owner, dt) {
      const { time } = cue;
      const { body, deeds, velocity, ahead, at: pos } = owner;
      if (time > GLIMPSE.falls && !deeds.last('fall')) {
        deeds.note('fall', time, pos);
        host.sound('whoosh', 0.8);
      }
      if (time > HELD) return;
      const ring = rings.through(cue, owner);
      if (ring !== null) {
        host.sound(ring % 4 ? 'chime' : 'whoosh', ring % 4 ? 0.3 : 0.6);
        // Whoever steers through one is thrown on by it. Nobody else is moved.
        const speed = velocity.length();
        if (speed > 6) {
          off.copy(velocity).setLength(Math.min(46, speed + 12));
          body.launch(off.x, off.y, off.z);
        }
      }
      const cloud = air.clouded(time, pos);
      if (cloud !== null && !deeds.log.some(({ kind, what, time: when }) => kind === 'cloud' && what === String(cloud) && time - when < 3)) {
        deeds.note('cloud', time, pos, undefined, 1, String(cloud));
        host.sound('splash', 0.5);
        host.sound('whoosh', 0.7);
        body.shake(0.15);
      }
      if (time > PAID + 0.2 && time < PAID + 3.4 && time - (deeds.last('coin')?.time ?? -9) > 0.17) {
        deeds.note('coin', time, pos);
        host.sound('coin', 0.35);
      }
      for (const when of air.banks) if (time > when - 0.12 && time - dt <= when - 0.12) host.sound('whoosh', 1);
      const skims = air.skims(pos, landAt(time, pos.x, pos.z));
      if (skims > 0.15 && time - (deeds.last('skim')?.time ?? -9) > 0.14) {
        deeds.note('skim', time, pos, undefined, skims);
        host.sound('rustle', 0.25 + 0.6 * skims);
      }
      for (const which of ['red', 'blue'] as const) {
        if (deeds.log.some(({ kind, what }) => kind === 'break' && what === which)) continue;
        // By going in head first, or with a pill of their own.
        const thrown = deeds.all('throw').some(({ thrown }) => thrown && time > thrown.burst && time < thrown.burst + 0.3 && inPill(which, time, owner, whereabouts(thrown, thrown.burst - thrown.at, off)));
        if (!thrown && !inPill(which, time, owner, pos)) continue;
        deeds.note('break', time, pos, ahead, 1, which);
        host.sound('shatter', 0.8);
        host.sound('whoosh', 1);
        body.shake(0.4);
      }
      const hold = footholdOf(time, owner);
      const last = deeds.log.findLast(({ kind }) => kind === 'perch' || kind === 'kick' || kind === 'off');
      const on = last?.kind === 'perch';
      if (!hold || pos.y - hold.top > 2) {
        if (on) deeds.note('off', time, pos, off.copy(carries(owner)).normalize(), carries(owner).length());
        return;
      }
      carries(owner).copy(hold.moves);
      if (body.wish.hop && pos.y - hold.top < 0.6) {
        off.copy(ahead).multiplyScalar(0.85);
        off.y = Math.max(off.y, -0.1) + 0.55;
        off.normalize();
        deeds.note('kick', time, pos, off, 17, hold.name);
        body.launch(off.x * 32 + hold.moves.x, off.y * 32 + hold.moves.y, off.z * 32 + hold.moves.z);
        host.sound('launch', 0.9);
      } else if (!(on && last.what === hold.name) && pos.y + (velocity.y - hold.moves.y) * dt * 1.5 < hold.top + 0.15) {
        deeds.note('perch', time, pos, undefined, THREE.MathUtils.clamp(hold.moves.y - velocity.y, 3, 30), hold.name);
        host.sound(hold.name === 'bed' ? 'squeak' : 'thud', 0.6);
      }
    },
    press({ time }, owner) {
      if (!aces.offered(time, owner)) return false;
      const { deeds, eye, ahead, body } = owner;
      deeds.note('five', time, off.copy(eye).addScaledVector(ahead, 0.8), ahead);
      host.sound('pop', 1);
      host.sound('chime', 0.9);
      body.shake(0.3);
      return true;
    },
    prompt(cue, owner) {
      if (aces.offered(cue.time, owner)) return 'Click for a high five';
      const last = owner.deeds.last('perch');
      if (!last || cue.time > HELD || owner.deeds.all('kick').length > 1) return null;
      const hold = footholdOf(cue.time, owner);
      return hold && owner.at.y - hold.top < 0.6 ? 'Space to kick off' : null;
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
        venue.lens = time > GLIMPSE.falls ? OFFICE_LENS : LENS;
        return venue;
      }
      venue.mode = 'fly';
      venue.lens = LENS;
      venue.keep = time < F.smarter ? (body) => outOf(lead, body) : undefined;
      venue.pace = 1.7;
      venue.bounds = undefined;
      const land = landAt(time, pos.x, pos.z);
      venue.between = [Math.max(-150, land + 1.6), 150];
      // The further out they get, the harder it draws them back, and whoever is low over the land is borne up by the air in front of it.
      const away = pos.length();
      drift.set(0, 0, 0);
      const hold = footholdOf(time, owner);
      const gap = hold ? pos.y - hold.top : Infinity;
      const kicked = owner.deeds.last('kick');
      if (hold && gap < 1.3 && !(kicked && time - kicked.time < 0.4)) {
        // Boots stay on what they are on, wherever it goes.
        drift.copy(hold.moves);
        drift.y -= owner.velocity.y - hold.moves.y < 4 ? 2 + 3 * gap : 0;
      } else {
        // Whoever slips off something keeps the way it had for a while.
        const { deeds } = owner;
        const left = deeds.last('off');
        const slips = deeds.log.findLast(({ kind }) => kind === 'perch' || kind === 'kick' || kind === 'off')?.kind === 'perch';
        const keeps = slips ? 1 : left ? Math.exp(-2.5 * (time - left.time)) : 0;
        if (slips) drift.copy(carries(owner));
        else if (left) drift.addScaledVector(left.toward, left.strength * keeps);
        if (away > EASY) drift.addScaledVector(pos, (-DRAWS * (away - EASY) * (1 - keeps)) / away);
      }
      if (!hold || gap > 1.3) air.lift(time, pos, drift);
      venue.bounce = hold?.springs;
      venue.footing = hold?.footing;
      drift.y += 14 * clamp01(1 - (pos.y - land) / 4.5);
      // Whoever the curve comes up through goes up with it, and stands on it in the end.
      const top = chartTop(time, pos.x, pos.z);
      if (top > pos.y) drift.y += Math.min(48, 7 * (top - pos.y));
      venue.ground = time > HELD - 0.8 ? handsAt : floor(hold?.top ?? -Infinity);
      venue.drift = drift;
      return venue;
    },
    dispose() {
      aces.dispose();
      glimpse.dispose();
      treasures.dispose();
      scene.remove(colony.group, singer, crowd.group);
      singer.quaternion.identity();
      env.dispose();
      release(scene);
    },
  };
};
const LENS = 68;
/** Income leaves the wheat, and keeps going up. */
const PAID = F.income - 0.15;
const NOWHERE = () => -Infinity;
/** Up onto something it is a quick step and not a jolt. */
const floor = (top: number) => (_x: number, _z: number, y: number) => Math.min(top, y + 0.14);
const AXIS = new THREE.Vector3(0, 0, 1);
const DUSK = new THREE.Color(0.32, 0.2, 0.16);
/** How the office is graded on the first frame of it. */
const WAKING = { exposure: ramp(F.end, SAID.two - 0.5, SAID.two + 0.4), tint: new THREE.Color(0.88, 0.95, 1.12), hands: new THREE.Color(0.14, 0.17, 0.27) };
