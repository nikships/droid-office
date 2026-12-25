import * as THREE from 'three';
import type { Handle, Spot } from '../../concert/act';
import { colourful } from '../../concert/crowd/crowd';
import type { Owner } from '../../concert/owner';
import type { Venue } from '../../concert/venue';
import { GRAVITY } from '../../../player';
import { costume, Troupe } from '../../whitepill/monuments/troupe';
import { openQuarry } from '../../whitepill/monuments/materials';
import { look, type MakeAct } from '../act';
import { buildSkyline } from '../city/towers';
import { STRANGERS, unorange } from '../crowd';
import type { Touch } from '../performer';
import { type Cue, ramp } from '../score';
import { ANCHOR, buildArc, START, T, WATER } from '../swing/arc';
import { bankAt, buildBank, buildCanopy } from '../swing/bank';
import { buildCanal, WAKES } from '../swing/canal';
import { buildDrops, type Skim } from '../swing/drops';
import { buildFace } from '../swing/face';
import { AIR, buildDusk, SUNSET } from '../swing/dusk';
import { AIRTIME, leapt, lift, pumped, seatAt, sway } from '../swing/ride';
import { buildRiders, RIDERS } from '../swing/riders';
import { buildRopes, type Hung, SEAT } from '../swing/ropes';
import { buildTries } from '../swing/tries';
import { pointedAt, touching } from '../wire/stand';
import { breathe } from '../../concert/turns';

const FRIENDS = 4;
const OWN = RIDERS + FRIENDS;
const LEADER = OWN + 1;
/** Friends swing two abreast of the owner and two just ahead: metres across and along, and seconds behind. */
const ABREAST = [
  [3.6, 0.8, 0.03],
  [-3.6, -0.4, 0.05],
  [3.9, -7.4, 0.1],
  [-4, -8.6, 0.08],
] as const;
/** The headliner rides backwards in front of them, to see their face, and once, down at the water, right beside them with a hand out. */
const AHEAD = { x: 1.7, early: 0.085, size: 1.25 } as const;
const BESIDE = { x: 1.24, early: 0.009, from: T.water - 0.5, until: T.water + 0.62 } as const;
/** A hand held up this long before the headliner's gets there still meets it. */
const OFFERS = BESIDE.until - 1.34;
const beside = (time: number) => ramp(time, BESIDE.from, BESIDE.from + 0.36) * (1 - ramp(time, BESIDE.until - 0.42, BESIDE.until));
const early = (time: number) => THREE.MathUtils.lerp(AHEAD.early, BESIDE.early, beside(time));
/** Where the two hands meet, from the owner's eyes. */
const MEET = new THREE.Vector3(0.27, -0.09, -0.78);
/** Everything that falls at the end falls at this many metres a second squared. */
const PULL = 42;
/** Somebody who comes in faster than this, in metres a second, is stood on the cloud over so many seconds, behind the white. */
const CAUGHT = { speed: 9, over: 0.5 } as const;
/** The last moment to let go of the ropes, before they let go by themselves. */
const LETS_GO = T.silence + 0.4;
/** Metres above the seat that hands take hold of the ropes. */
const HANDS = 1.2;
/** How deep a foot has to go to leave a wake. */
const WET = WATER + 0.62;
const { lerp } = THREE.MathUtils;
const DUSK_HANDS = new THREE.Color(0.86, 0.66, 0.72);

export const happy: MakeAct = async (kit) => {
  const { host, performer, soft } = kit;
  const scene = new THREE.Scene();
  await host.warm(() => buildDusk(host.renderer).dispose());
  const dusk = buildDusk(host.renderer);
  const arc = buildArc(soft);
  const bank = await buildBank();
  await breathe();
  const canopy = buildCanopy(bank.texture, ANCHOR.y, ANCHOR.z - 8);
  await breathe();
  const face = buildFace(bank.texture);
  const canal = buildCanal(dusk.sky, soft);
  const town = {
    uBeat: { value: -1 },
    uTime: { value: 0 },
    uKick: { value: 0 },
    uTown: { value: 1 },
    uStars: { value: 0 },
    uDusk: { value: 1 },
    uAir: { value: AIR.air },
    uHigh: { value: AIR.high },
    uWake: { value: 0 },
  };
  await breathe();
  const skyline = buildSkyline(town);
  await breathe();
  const quarry = openQuarry(host.renderer);
  const people = new Troupe(RIDERS, await costume(), quarry);
  const colors = [...host.workers.map(({ color }) => unorange(color)).filter(colourful), ...STRANGERS];
  const riders = buildRiders(people, arc, colors, soft);
  await breathe();
  const ropes = buildRopes(LEADER + 1, dusk.sky);
  await breathe();
  const drops = buildDrops(dusk.sky, arc, soft);
  const tries = await buildTries(dusk.sky);
  canal.unmirrored([drops.mesh, tries.line, canopy]);
  const above = new THREE.HemisphereLight('#a7a4f2', '#ffa06a', 2.7);
  // What the owner sees of anybody is the side away from the sun.
  const behind = new THREE.DirectionalLight('#b9a8ff', 1.3);
  behind.position.set(0.4, 0.5, 1).multiplyScalar(100);
  const sun = new THREE.DirectionalLight('#ff9656', 2.6);
  sun.position.copy(SUNSET).multiplyScalar(100);
  scene.add(dusk.dome, bank.mesh, face, canopy, canal.group, skyline.mesh, people.mesh, ropes.ropes, ropes.seats, drops.mesh, tries.line, above, behind, sun);
  const grade = look({ exposure: 1, bloom: 0.75, bloomThreshold: 0.95, vignette: 0.22, saturation: 1.1 });

  const spot = new THREE.Vector3();
  const there = new THREE.Vector3();
  const drift = new THREE.Vector3();
  const touch: Touch[] = [
    { hand: 'left', at: new THREE.Vector3(), amount: 0, grip: 1 },
    { hand: 'right', at: new THREE.Vector3(), amount: 0, grip: 1 },
  ];
  const venue: Venue = { ground: bankAt };
  const top = arc.at(T.help, new THREE.Vector3());
  const hung = (): Hung => ({ at: new THREE.Vector3(), top: new THREE.Vector3(), size: 1, slack: 0, loose: 0 });
  const own = hung();
  const other = hung();

  /** When the lowest part of the path goes through the water, and how fast. Nobody touches it who asked for less motion. */
  const wet = (() => {
    let [from, until] = [Infinity, -Infinity];
    for (let time = T.happy; time < T.silence; time += 1 / 240)
      if (arc.at(time, spot).y < WET) {
        from = Math.min(from, time);
        until = Math.max(until, time);
      }
    if (until < from) return null;
    const z = arc.at(from, spot).z;
    return { from, until, z, speed: (z - arc.at(until, spot).z) / (until - from) };
  })();
  const skimsOf = ({ deeds }: Owner): Skim[] => {
    if (!wet) return [];
    const across = sway(deeds, wet.from, soft);
    const along = (x: number, z: number, late: number): Skim => ({ x, from: wet.from + late, until: wet.until + late, z: wet.z + z, speed: wet.speed });
    return [along(across, 0, 0), along(BESIDE.x + across, 0, -early(wet.from)), ...ABREAST.map(([x, z, late]) => along(x + across * 0.8, z, late))];
  };

  const slapping = (time: number) => time > BESIDE.from + 0.12 && time < BESIDE.until - 0.1;
  const slap = ({ deeds, eye, ahead, body }: Owner, time: number) => {
    deeds.note('five', time, spot.copy(eye).add(MEET), ahead);
    host.sound('pop', 1);
    host.sound('chime', 0.9);
    body.shake(0.35);
  };
  const riding = (time: number) => time >= T.scoop && time < T.help;
  const seated = ({ deeds }: Owner) => deeds.log.find(({ kind }) => kind === 'seat');
  const airborne = ({ deeds }: Owner, time: number) => time - (deeds.last('leap')?.time ?? -Infinity) < AIRTIME;
  const hang = (out: Hung, feet: THREE.Vector3, across: number, along: number, size: number, time: number, loose: number) => {
    out.at.set(feet.x, feet.y - 0.02, feet.z - SEAT.ahead * size);
    out.top.set(across, ANCHOR.y, ANCHOR.z + along);
    // However the ropes lean, they go through the hands of somebody standing up straight.
    out.at.z -= ((out.top.z - out.at.z) / (out.top.y - out.at.y)) * HANDS * 0.85 * size;
    out.size = size;
    out.slack = ramp(time, T.silence - 0.15, T.silence + 0.7);
    out.loose = loose;
    out.pulse = undefined;
    return out;
  };
  /** Let go of with whatever way the ride had on it, they stop rising exactly when everything starts to fall. */
  const crests = (deeds: Owner['deeds']) => {
    const height = (time: number) => seatAt(arc, deeds, time, soft, spot).y + leapt(deeds, time, soft);
    return Math.max(0.02, (height(T.help) - height(T.help - 0.02)) / 0.02 / (T.falls - T.help) / GRAVITY);
  };
  const fallen = (time: number) => (PULL / 2) * Math.max(0, time - T.falls) ** 2;
  /** Where a friend has their feet. They go where the owner's weight takes the ride, only not quite as far. */
  const friendAt = (i: number, owner: Owner, time: number, out: THREE.Vector3) => {
    const [x, z, late] = ABREAST[i];
    arc.at(time - late, out);
    // The seat comes down out of the cloud for them.
    const comes = 1 - ramp(time, T.scoop - 0.25, T.scoop + 0.2);
    return out.set(x + 0.8 * sway(owner.deeds, time - late, soft), out.y + 0.9 * lift(owner.deeds, time, soft) + 34 * comes * comes, out.z + z);
  };

  return {
    id: 'happy',
    scene,
    look: grade,
    spawn: ({ time }) => ({ at: time < T.scoop ? new THREE.Vector3(START.x, bankAt(START.x, START.z), START.z) : arc.at(time, new THREE.Vector3()), yaw: 0 }),
    arrive: () => ({ at: new THREE.Vector3(START.x, bankAt(START.x, START.z), START.z) }),
    focus({ time }, out, owner) {
      const stand = tries.standOf(owner, time);
      out.set(stand.x, bankAt(START.x, START.z) + 1.9, stand.z);
      if (time < T.scoop) return out;
      // Down the avenue, then up between the towers with them, then all of it from above.
      out.lerp(there.set(0, 34, -300), ramp(time, T.scoop, T.drop));
      out.lerp(there.set(-30, 52, -420), ramp(time, T.water, T.silence));
      return out.lerp(there.set(-4, 0, -262), ramp(time, T.falls, T.end));
    },
    wide: ({ time }) => (time < T.scoop ? 5 : 0),
    squad({ time }, owner) {
      if (time < T.scoop - 0.2) return null;
      const settled = ramp(time, T.scoop - 0.1, T.scoop + 0.32);
      const loose = ramp(time, T.silence + 0.2, T.help);
      return ABREAST.map(([x], i): Spot => {
        const at = friendAt(i, owner, time, new THREE.Vector3());
        at.y += loose * (0.35 + 0.25 * Math.sin(time * 1.3 + i * 2)) - fallen(time);
        return { at, yaw: loose * -Math.sign(x) * -1.1, settled, pose: loose > 0.5 ? 'fly' : 'hold' };
      });
    },
    venue({ time }, owner) {
      if (time < T.scoop) return Object.assign(venue, { mode: 'walk', gravity: 0.72, drift: undefined, bounds: { x: START.x, z: START.z, radius: 8 }, pace: 1, lens: 64, edge: 'stop', footing: 'soft', ground: bankAt } as const);
      if (time < T.help) return Object.assign(venue, { mode: 'fly', gravity: 1, drift: undefined, bounds: { x: 0, z: top.z, radius: 26 }, pace: 0.5, lens: time < T.drop ? 66 : 76, footing: 'soft', ground: bankAt } as const);
      const out = owner.at.z - top.z;
      drift.set(0, 0, -0.4 * out);
      return Object.assign(venue, { mode: 'fall', gravity: time < T.falls ? crests(owner.deeds) : PULL / GRAVITY, drift, bounds: { x: 0, z: top.z, radius: 26 }, pace: 0.6, lens: 76, ground: bankAt } as const);
    },
    play({ time }, owner, dt) {
      const { deeds, body, at, velocity } = owner;
      const now = (moment: number) => time >= moment && time - dt < moment;
      if (time < T.scoop) {
        const speed = Math.hypot(velocity.x, velocity.z);
        if (!deeds.last('came')) deeds.note('came', time, at, velocity, speed);
        const came = deeds.last('came');
        if (came && came.strength > CAUGHT.speed && time - came.time < CAUGHT.over) {
          body.hold(spot.set(START.x, bankAt(START.x, START.z), START.z));
          return;
        }
        const last = deeds.last('strum');
        const where = speed > 0.8 && (!last || time - last.time > 0.14) ? touching(tries.places, owner) : null;
        if (where !== null && (!last || Math.abs(Number(last.what) - where) > 0.0025 || time - last.time > 0.5)) {
          const force = Math.min(1.3, 0.4 + speed * 0.12);
          deeds.note('strum', time, at, owner.ahead, force, String(where));
          host.sound('chime', Math.min(1, force * 0.7));
        }
        return;
      }
      if (now(T.falls)) {
        deeds.note('falls', time, at);
        host.sound('whoosh', 1);
      }
      if (!riding(time)) return;
      if (!seated(owner)) {
        deeds.note('seat', time, at);
        host.sound('spark', 0.7);
      }
      // Levers are noted when they move, so the ride can be worked out from the list of when they did.
      const step = (kind: string, value: number) => {
        const to = Math.round(value * 4) / 4;
        if (to !== (deeds.last(kind)?.strength ?? 0)) deeds.note(kind, time, at, owner.ahead, to);
      };
      if (time < T.silence) step('pump', body.wish.ahead);
      step('lean', body.wish.way.x);
      const met = deeds.last('offer');
      if (met && !deeds.last('five') && slapping(time)) slap(owner, time);
      if (body.wish.jump && time > T.drop + 0.12 && time < LETS_GO && !airborne(owner, time)) {
        deeds.note('leap', time, at);
        host.sound('jump', 1);
      }
      const leap = deeds.last('leap');
      if (leap && now(leap.time + AIRTIME)) {
        host.sound('thud', 0.6);
        host.sound('chime', 0.8);
        body.shake(0.4);
      }
      if (now(T.happy)) host.sound('whoosh', 1);
      if (wet && now(wet.from)) {
        host.sound('splash', 1);
        body.shake(0.5);
      }
      if (now(T.water + 0.35)) host.sound('whoosh', 0.7);
      seatAt(arc, deeds, time, soft, spot);
      spot.y += leapt(deeds, time, soft);
      body.hold(spot);
    },
    press({ time }, owner) {
      const { deeds, eye, ahead } = owner;
      if (time < T.scoop) {
        const where = pointedAt(tries.places, owner);
        if (where === null) return false;
        deeds.note('strum', time, owner.at, ahead, 1.5, String(where));
        host.sound('chime', 1);
        return true;
      }
      if (time > T.silence - 0.1 && time < T.falls && wet) {
        deeds.note('ping', time, spot.copy(eye).addScaledVector(ahead, 2.2), ahead);
        host.sound('chime', 0.6);
        return true;
      }
      if (time > OFFERS && time < BESIDE.until - 0.1 && !deeds.last('five')) {
        if (slapping(time)) slap(owner, time);
        else if (!deeds.last('offer')) deeds.note('offer', time, eye, ahead);
        return true;
      }
      deeds.note('call', time, eye, ahead);
      host.sound('squeak', 0.7);
      return true;
    },
    prompt({ time }, { deeds }) {
      // One after the other, each for as long as it takes to read.
      if (time < T.scoop) return null;
      if (time < OFFERS) return pumped(deeds, time) < 0.15 ? 'Hold W to swing higher' : null;
      if (time < BESIDE.until - 0.1) return deeds.last('five') || deeds.last('offer') ? null : 'Click for a high five';
      if (!deeds.last('leap')) return time < LETS_GO ? 'Space to let go' : null;
      if (time > T.silence - 0.1 && time < T.falls - 0.16 && wet && !deeds.last('ping')) return 'Click to touch the water';
      return null;
    },
    grip({ time }, owner): Handle | 'free' | 'fly' | 'fall' {
      const sat = seated(owner);
      if (time < T.scoop || !sat) return 'free';
      if (time >= T.falls || airborne(owner, time)) return 'fall';
      if (time >= T.help) return 'fly';
      if (time < sat.time + 0.16 && sat.time < T.drop) return 'free';
      seatAt(arc, owner.deeds, time, soft, spot);
      const { at, top: end } = hang(own, spot, 0, 0, 1, time, 0);
      const up = there.subVectors(end, at).normalize();
      return { grip: 'hold', upright: up.clone(), at: at.clone().addScaledVector(up, HANDS), yaw: 0, apart: SEAT.half * 2 };
    },
    update(cue: Cue, owner: Owner) {
      const { time } = cue;
      const { deeds } = owner;
      const seat = seatAt(arc, deeds, time, soft, new THREE.Vector3());
      const gone = fallen(time);
      const letGo = Math.max(0, time - T.help);

      // The owner's own swing. Its ropes are the wire itself, so there are none until it has finished turning into them.
      const pump = deeds.all('pump').findLast(({ strength }) => strength > 0.4);
      const pulsed = pump ? time - pump.time : 9;
      const five = deeds.last('five');
      const met = five ? time - five.time : 9;
      const fresh = Math.min(pulsed, met);
      const pulse = [fresh * 46, fresh < 3 ? (met < pulsed ? 0.45 : 1) * Math.exp(-fresh * 1.6) : 0] as const;
      hang(own, seat, 0, 0, 1, time, 5 * letGo * letGo).pulse = pulse;
      ropes.set(OWN, time < T.drop - 0.02 ? null : own);
      tries.update(cue, owner, own);
      const comes = time > T.scoop - 0.3;
      for (let i = 0; i < FRIENDS; i++) {
        const [x, z] = ABREAST[i];
        ropes.set(RIDERS + i, comes ? hang(other, friendAt(i, owner, time, spot), x, z, 1, time, 0) : null);
      }

      // He shows them each idea, and then takes the seat in front.
      const { group } = performer;
      scene.add(group);
      const stand = tries.standOf(owner, time);
      const takes = ramp(time, T.scoop - 0.1, T.drop - 0.05);
      const adrift = ramp(time, T.silence + 0.1, T.help);
      group.scale.setScalar(AHEAD.size);
      spot.set(stand.x + 3.4, 0, stand.z - 1.6);
      spot.y = bankAt(spot.x, spot.z);
      const near = beside(time);
      arc.at(Math.min(time + early(time), T.end), there);
      const across = lerp(AHEAD.x, BESIDE.x, near);
      there.x += across + lerp(0.85, 1, near) * sway(deeds, time, soft);
      there.y += 0.95 * lift(deeds, time, soft);
      // Ahead by a few metres while there is no speed to be ahead by.
      there.z -= (4.6 * (1 - ramp(time, T.happy, T.water)) + 5.4 * ramp(time, T.water + 0.4, T.silence)) * (1 - near);
      const place = hang(other, there, across, -4 * (1 - near), AHEAD.size, time, 0);
      place.pulse = met < 3 ? pulse : undefined;
      ropes.set(LEADER, comes ? place : null);
      group.position.lerpVectors(spot, there, takes);
      group.position.y += 5 * takes * (1 - takes) + adrift * (0.5 + 0.2 * Math.sin(time * 1.1)) - gone;
      const facing = Math.atan2(owner.eye.x - group.position.x, owner.eye.z - group.position.z);
      group.rotation.set(0, facing, soft ? 0 : 0.5 * adrift * Math.sin((time - T.silence) * 0.9), 'YXZ');
      group.updateMatrixWorld(true);
      const holds = ramp(time, T.drop - 0.25, T.drop) * (1 - adrift);
      const up = spot.subVectors(place.top, place.at).normalize();
      for (const [i, side] of [1, -1].entries()) {
        touch[i].amount = holds;
        touch[i].at.copy(place.at).addScaledVector(up, 1.5 * AHEAD.size);
        // He faces the other way, so his left is on the owner's right.
        touch[i].at.x += side * SEAT.half * AHEAD.size;
        // The hand nearest the owner comes out to meet theirs, and flies up when they have.
        touch[i].grip = 1;
        if (side > 0 || near <= 0) continue;
        const out = near * (1 - ramp(met, 0.45, 0.8));
        there.copy(owner.eye).add(MEET);
        there.y += 0.5 * Math.sin(Math.min(met / 0.45, 1) * Math.PI) * Number(met < 0.45);
        touch[i].at.lerp(there, out);
        touch[i].grip = 1 - out;
      }
      performer.update(cue, {
        move: time < T.scoop ? 'present' : 'float',
        was: 'present',
        blend: takes,
        energy: 0.8,
        gaze: owner.eye,
        sun: 0.7,
        night: 0.25,
        room: 0.8,
        touch,
      });

      riders.update(cue, owner, deeds.last('call')?.time ?? -Infinity, lift(deeds, time, soft), (i, at) => ropes.set(i, at));
      ropes.commit(time);

      const skims = skimsOf(owner);
      drops.update(cue, owner, skims, lift(deeds, time, soft), five);
      canal.uniforms.uTime.value = time;
      for (let i = 0; i < WAKES; i++) {
        const skim = skims[i];
        // When they would have gone by z = 0 at the same speed.
        canal.uniforms.uWakes.value[i].set(skim?.x ?? 0, skim ? skim.from + skim.z / skim.speed : 0, skim?.speed ?? 1, skim ? (i ? 0.7 : 1) : 0);
      }
      town.uTime.value = time;
      town.uWake.value = time - T.trophy + 1.7;
      town.uKick.value = cue.kick;

      const trod = deeds.log.filter(({ kind, time: when }) => (kind === 'land' || kind === 'jump') && when < T.scoop).slice(-4);
      bank.uniforms.uTrod.value.forEach((slot, i) => {
        const deed = trod[i];
        if (deed) slot.set(deed.at.x, deed.at.z, time - deed.time, deed.kind === 'land' ? Math.min(1.4, 0.35 + deed.strength * 0.08) : 0.4);
        else slot.set(0, 0, 9, 0);
      });
      bank.uniforms.uGlow.value.set(stand.x, bankAt(stand.x, stand.z) + 1.2, stand.z, 0.35 * (1 - takes));
      grade.hands.copy(DUSK_HANDS).multiplyScalar(lerp(1, 0.8, ramp(time, T.happy, T.water)));
    },
    dispose() {
      for (const part of [dusk, canal, ropes, drops, tries, people, quarry]) part.dispose();
      for (const mesh of [bank.mesh, face, canopy, skyline.mesh]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      face.dispose();
      canopy.dispose();
      bank.texture.dispose();
      scene.clear();
    },
  };
};
