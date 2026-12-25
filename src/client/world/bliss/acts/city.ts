import * as THREE from 'three';
import type { Handle, Spot } from '../../concert/act';
import { colourful } from '../../concert/crowd/crowd';
import { breathe } from '../../concert/turns';
import { footprint, type Owner } from '../../concert/owner';
import type { Venue } from '../../concert/venue';
import { look, release, type MakeAct } from '../act';
import { STRANGERS, unorange } from '../crowd';
import { carrier, giantAt, GIANT, RIM } from '../city/giant';
import { globeUniforms } from '../city/globe';
import { buildHeavens } from '../city/heavens';
import { buildShutters, darkAt, faceSeen } from '../city/hours';
import { buildLast } from '../city/last';
import { buildMarket, DENTS } from '../city/market';
import { buildMeteors, type Streak } from '../city/meteors';
import { moonlit } from '../city/moonlit';
import { buildPark, PAVED } from '../city/park';
import { KERB, lawnAt, towers } from '../city/plan';
import { buildRunners, theirs } from '../city/runners';
import { buildSparks } from '../city/sparks';
import { buildStar, caught, inHand, STAR, starAt } from '../city/star';
import { buildSkyline } from '../city/towers';
import { aboard, AVENUE, beatOf, carried, GIVES, glideAt, gliding, groundAt, hopped, inPark, KNEES, layFor, local, PALM, palmAt, palmFloor, pullFor, riding, SET, solids, STREET, T, thrownAt, wading } from '../city/way';
import { GLOBE } from '../performer/rig';
import { cueAt, ramp, type Cue } from '../score';
import { buildCanal } from '../swing/canal';
import { AIR, buildDusk } from '../swing/dusk';

const NIGHT = { air: new THREE.Color(0.008, 0.022, 0.06), high: new THREE.Color(0.0015, 0.004, 0.015) };
const { lerp } = THREE.MathUtils;
/** The roof the last lit window is picked off and put back on, and where it is held up to them, from where they stand. */
const ROOF = new THREE.Vector3(36, 70, -196);
const HELD = new THREE.Vector3(2, 1.7, -4.4);
const WALKS = 4.6;
/** A seat is as high as a chair, and there are none. */
const IN_GRASS = 0.42;
/** Where they lie in the grass, and how far from there they can stroll. */
const GRASS = { x: 0, z: -40, radius: 26 } as const;
/** Over his globe while they lie in the grass. The last one of all is for them, and is not a streak but a `STAR`. */
const METEORS: readonly Streak[] = [
  { from: [-52, 38], to: [-30, 24], at: beatOf(23.2), long: 0.5, size: 0.8 },
  { from: [19, 47], to: [-12, 24], at: beatOf(25.8), long: 0.9, size: 2.6 },
  { from: [58, 40], to: [40, 25], at: beatOf(26.6), long: 0.45, size: 0.7 },
  { from: [-14, 62], to: [-44, 44], at: beatOf(28), long: 0.5, size: 0.9 },
];
/** The town only lies down on grass that nobody ran for. Seats that fall anywhere else are put well under the street. */
const grassAt = (x: number, z: number) => (Math.hypot(x, z) < KERB - 1.5 && !theirs(x, z) ? lawnAt(x, z) : -40);
/** Their first landing. Everything in the city spreads from there. */
const landing = ({ deeds }: Owner) => deeds.log.find(({ kind }) => kind === 'land' || kind === 'bounce');
const taken = ({ deeds }: Owner) => deeds.last('taken');
/** The faces they have closed with a click. */
const shutBy = ({ deeds }: Owner) => deeds.log.filter(({ kind }) => kind === 'shut');

export const city: MakeAct = async ({ host, performer, crowd, soft }) => {
  const scene = new THREE.Scene();
  const dusk = buildDusk(host.renderer);
  const shutters = buildShutters();
  const all = towers();
  const uniforms: Record<string, THREE.IUniform> = {
    ...dusk.sky,
    uBeat: { value: 0 },
    uTime: { value: 0 },
    uKick: { value: 0 },
    /** How much of the city is lit. */
    uTown: { value: 1 },
    uStars: { value: 0 },
    uDusk: { value: 1 },
    uAir: { value: AIR.air.clone() },
    uHigh: { value: AIR.high.clone() },
    uLamps: { value: [0, 0] },
    uFlies: { value: 0 },
    uLoose: { value: 0 },
    uShoes: { value: 0 },
    /** How bright the lobbies are. */
    uDoors: { value: 1 },
    uMiddle: { value: new THREE.Vector3() },
    /** Height of the frame in pixels. */
    uTall: { value: 1000 },
    uFrom: { value: new THREE.Vector2() },
    ...globeUniforms(),
    tShut: { value: shutters.texture },
  };
  const heavens = buildHeavens(host.renderer, uniforms);
  await breathe();
  const skyline = buildSkyline(uniforms);
  await breathe();
  const park = buildPark(uniforms);
  await breathe();
  const market = buildMarket(uniforms);
  await breathe();
  const canal = buildCanal(dusk.sky, soft, PAVED - 0.1);
  canal.uniforms.uAir.value = uniforms.uAir.value;
  canal.uniforms.uHigh.value = uniforms.uHigh.value;
  canal.uniforms.uGlobe.value = uniforms.uGlobe.value;
  canal.uniforms.uDay.value = uniforms.uDay.value;
  // The street is level with the paving round the park here, so that nobody trips at the gate.
  canal.group.position.y = -0.5;
  canal.unmirrored([park.group, market.group, crowd.group]);
  await breathe();
  const last = buildLast(uniforms);
  const sparks = buildSparks(uniforms);
  const runners = buildRunners(uniforms, [...host.workers.map(({ color }) => unorange(color)).filter(colourful), ...STRANGERS]);
  const meteors = buildMeteors(METEORS);
  const star = buildStar();
  await breathe();
  const shell = moonlit(performer.group);
  const carry = carrier(performer, cueAt(T.lifts, true));
  await breathe();
  const street = solids();
  const sky = new THREE.HemisphereLight('#a7a4f2', '#ffa06a', 2.7);
  const galaxy = new THREE.DirectionalLight('#a9c6ff', 0);
  galaxy.position.copy(heavens.heart).multiplyScalar(100);
  const candle = new THREE.PointLight('#ffc070', 0, 260, 1.1);
  const daylight = new THREE.PointLight('#cfeaff', 0, 260, 1);
  scene.add(skyline.mesh, heavens.group, park.group, market.group, canal.group, last.window, last.spark, shell.group, sparks, runners.group, meteors.mesh, star.group, sky, galaxy, candle, daylight);
  const grade = look({ exposure: 1, bloom: 0.75, bloomThreshold: 0.95, vignette: 0.22, saturation: 1.1 });

  const [spot, there, palm, before, step, feet] = Array.from({ length: 6 }, () => new THREE.Vector3());
  const rim = new THREE.Color();
  const day = { sky: new THREE.Color('#a7a4f2'), ground: new THREE.Color('#ffa06a') };
  const night = { sky: new THREE.Color(0.5, 0.66, 1), ground: new THREE.Color('#20301c') };
  const middle = new THREE.Vector3();
  const held: Handle = { grip: 'hold', at: new THREE.Vector3(), yaw: 0, hand: 'right', works: true };

  let falling = false;
  const venue: Venue = {
    ground: groundAt,
    solids: street.all,
    keep(at) {
      if (inPark(at.x, at.z)) return;
      if (falling) carried(at);
      if (at.z < -KERB) at.x = THREE.MathUtils.clamp(at.x, -AVENUE, AVENUE);
      at.z = Math.max(at.z, KNEES);
    },
  };
  /** When the last window went out: by their hand, or on the word. */
  const shutAt = ({ deeds }: Owner) => Math.min(deeds.last('closed')?.time ?? T.last, T.last);
  /** The middle of the headliner's globe. */
  const face = (time: number, owner: Owner, out: THREE.Vector3) => {
    palmAt(time, layFor(owner, time), there);
    const size = giantAt(time, owner, layFor(owner, time), there, out);
    out.y += GLOBE.at.y * size;
    return size;
  };
  const stood = footprint();
  const [on, hand] = [new THREE.Vector3(), new THREE.Vector3()];
  const windowAt = (time: number, owner: Owner, out: THREE.Vector3) => {
    const b = local(time);
    const held = ramp(b, 13.4, 15.6) * (1 - ramp(b, 19.7, 22));
    // In front of wherever they stand on its hand, a moment behind them.
    const then = Math.min(time, T.flies) - 0.25;
    const lay = layFor(owner, time);
    on.copy(owner.trail.seen(then, stood)?.at ?? palmAt(then, lay, hand)).sub(palmAt(then, lay, hand));
    palmAt(time, lay, hand).add(HELD).add(on);
    hand.y = palmAt(time, lay, before).y + PALM.floor + HELD.y;
    out.lerpVectors(ROOF, hand, held);
    out.y += Math.sin((b * Math.PI) / 4) * 0.12 * held + 9 * Math.sin(Math.PI * held);
    return out;
  };
  const catches = (owner: Owner, time: number) => {
    owner.deeds.note('caught', time, starAt(time, owner, there), owner.ahead);
    host.sound('chime', 1);
    host.sound('spark', 0.7);
  };
  const spots: Spot[] = Array.from({ length: 12 }, () => ({ at: new THREE.Vector3(), yaw: 0 }));

  return {
    id: 'city',
    scene,
    look: grade,
    spawn({ time }) {
      if (time < T.windows) return { at: new THREE.Vector3(0, 79, -189), yaw: 0 };
      if (time < T.lifts) return { at: new THREE.Vector3(0, STREET, -165), yaw: 0 };
      if (time < T.flies) {
        palmAt(time, { x: 0, z: -165 }, palm);
        return { at: palm.clone().setY(palm.y + PALM.floor), yaw: 0 };
      }
      return { at: new THREE.Vector3(SET.x, lawnAt(SET.x, SET.z), SET.z), yaw: 0 };
    },
    // Both places stand on the same ground, so they are simply still falling.
    arrive: (_, { at, yaw }) => ({ at: at.clone(), yaw, from: { at: at.clone(), yaw } }),
    focus({ time }, out, owner) {
      const shut = shutAt(owner);
      const size = face(time, owner, out);
      // From its chest up to its face, once all of it no longer fits.
      out.y -= 0.6 * size * (1 - ramp(local(time), 3, 6));
      // And at the last up into the sky over it.
      out.y += 11 * ramp(local(time), 25.5, 28.5);
      return out.lerp(windowAt(time, owner, there), ramp(time, T.close - 0.4, T.close) * (1 - ramp(time, shut + 0.2, shut + 0.8)));
    },
    wide: () => 12,
    squad({ time }, owner) {
      if (!taken(owner)) return null;
      if (time < T.flies) palmAt(time, layFor(owner, time), palm);
      const flying = time >= T.flies;
      const landed = time > T.lands;
      const at = landed ? there.set(SET.x, 0, SET.z) : flying ? owner.at : palm;
      spots.forEach((friend, i) => {
        const turn = (i / 6) * Math.PI * 2 + 0.5 + (i > 5 ? 0.5 : 0);
        const wide = landed ? 4.2 + (i % 2) * 1.4 : flying ? 5.5 + (i % 3) * 1.6 : 0.8;
        const [x, z] = flying ? [Math.sin(turn) * wide, Math.cos(turn) * wide] : [Math.sin(turn) * wide * PALM.half[0], Math.cos(turn) * wide * PALM.half[1]];
        friend.at.set(at.x + x, landed ? lawnAt(at.x + x, at.z + z) - IN_GRASS : flying ? Math.max(at.y + 0.8 * Math.sin(turn * 3 + time * 2.1), lawnAt(at.x + x, at.z + z)) : at.y + PALM.floor + 0.4, at.z + z);
        friend.yaw = flying && !landed ? Math.PI : turn;
        friend.pose = landed ? 'sit' : flying ? 'fly' : 'stand';
        friend.settled = ramp(time, T.slap, T.lifts + 0.1);
      });
      return spots;
    },
    venue({ time }, owner) {
      const { at, velocity, body } = owner;
      const b = local(time);
      const landed = Boolean(landing(owner));
      street.soft(landed);
      falling = !landed && time < T.windows + 0.6;
      palmAt(time, layFor(owner, time), palm);
      venue.ground = (x, z) => Math.max(groundAt(x, z), palmFloor(palm, time, x, z));
      venue.bounds = time > T.lands && inPark(at.x, at.z) ? GRASS : undefined;
      // Nothing to bump into up here.
      venue.solids = taken(owner) ? undefined : b > 5.3 ? street.bare : street.all;
      venue.footing = inPark(at.x, at.z) ? 'grass' : wading(at.x, at.z) ? 'water' : 'floor';
      if (landed || time > T.windows + 0.6) {
        const lying = ramp(time, T.lands, T.lands + 1.2);
        return Object.assign(venue, { mode: 'walk', gravity: 1.5, bounce: 0, pace: lerp(wading(at.x, at.z) ? 0.6 : 1, 0.6, lying), jump: 1.2, lens: gliding(time) ? 74 : lerp(66, 62, lying) } as const);
      }
      const pull = pullFor({ height: at.y, speed: Math.max(0, -velocity.y), seconds: T.windows - time, run: body.wish.run, jump: body.wish.jump });
      return Object.assign(venue, { mode: 'fall', gravity: pull, bounce: GIVES.street, pace: 1, jump: 1, lens: 76 } as const);
    },
    play(cue, owner, dt) {
      const { time } = cue;
      const { deeds, body, at } = owner;
      const now = (moment: number) => time >= moment && time - dt < moment;
      const b = local(time);
      const was = local(time - dt);
      // The windows, a ring of towers at a time.
      const half = Math.floor(b * 2);
      if (half !== Math.floor(was * 2) && half >= 6 && half < 26) host.sound('click', half % 2 ? 0.2 : 0.42);
      if (b >= 4 && was < 4) {
        host.sound('surfaces', 1);
        body.shake(0.7);
      }
      for (const foot of [6, 7, 8])
        if (b >= foot && was < foot) {
          host.sound('stomp', 0.5);
          body.shake(0.3);
        }
      if (now(T.hand)) host.sound('whoosh', 0.8);
      if (now(T.slap)) {
        host.sound('slap', 1);
        body.shake(0.8);
      }
      if (time >= T.slap && time < T.flies && !taken(owner)) {
        deeds.note('taken', time, at, owner.ahead);
        host.sound('launch', 1);
      }
      if (now(T.lifts)) host.sound('bump', 0.8);
      if (time > STAR.falls && !caught(owner) && (time >= STAR.comes || (time >= STAR.near && deeds.last('wish')))) catches(owner, time);
      const up = taken(owner);
      if (!up) return;
      if (now(T.flies)) {
        deeds.note('flown', time, at);
        host.sound('whoosh', 1);
      }
      if (now(T.lands)) host.sound('rustle', 1);
      if (now(STAR.falls)) host.sound('whoosh', 0.5);
      const flown = deeds.last('flown');
      if (gliding(time) && flown) {
        // Wherever they lean they come down in the park.
        glideAt(time - dt, flown.at, before);
        glideAt(time, flown.at, spot);
        step.copy(body.wish.way).multiplyScalar(9 * (1 - ramp(time, T.lands - 0.7, T.lands)) * dt);
        const [x, z] = [THREE.MathUtils.clamp(at.x - before.x + step.x, -14, 14), THREE.MathUtils.clamp(at.z - before.z + step.z, -14, 14)];
        spot.x += x;
        spot.z += z;
        spot.y = Math.max(spot.y, groundAt(spot.x, spot.z));
        body.hold(spot);
      } else if (riding(time)) {
        const hop = deeds.last('hop');
        if (body.wish.hop && time - (hop?.time ?? -9) > 0.7) {
          deeds.note('hop', time, at);
          host.sound('jump', 0.8);
        }
        palmAt(time - dt, layFor(owner, time - dt), before);
        palmAt(time, layFor(owner, time), palm);
        step.copy(body.wish.way).multiplyScalar(WALKS * (body.wish.run ? 1.6 : 1) * dt);
        body.hold(aboard(before, palm, at, step, hopped(time - (deeds.last('hop')?.time ?? -9)), spot));
      } else if (time < T.lifts) body.hold(thrownAt(time, up.at, palmAt(time, layFor(owner, time), palm), cue.soft, spot));
    },
    press({ time }, owner) {
      const { deeds } = owner;
      if (time > STAR.falls - 0.3) {
        if (time >= STAR.near && !caught(owner)) catches(owner, time);
        else if (!deeds.last('wish')) deeds.note('wish', time, owner.eye, owner.ahead);
        return true;
      }
      if (time > T.close - 0.4 && time < T.last && !deeds.last('closed')) {
        windowAt(time, owner, there);
        spot.subVectors(there, owner.eye).normalize();
        if (spot.dot(owner.ahead) > 0.86) {
          deeds.note('closed', time, there, owner.ahead);
          host.sound('click', 1);
          host.sound('chime', 1);
          return true;
        }
      }
      if (time < T.windows || time > T.close) return false;
      const seen = faceSeen(all, owner.eye, owner.ahead);
      if (!seen || local(time) > darkAt(seen.tower, landing(owner)?.at ?? owner.at)) return false;
      const what = `${seen.tower.id} ${seen.side}`;
      if (shutBy(owner).some((deed) => deed.what!.startsWith(`${what} `))) return false;
      deeds.note('shut', time, seen.at, owner.ahead, 1, `${what} ${seen.storey}`);
      host.sound('click', 1);
      host.sound('whoosh', 0.6);
      return true;
    },
    prompt({ time }, { deeds }) {
      if (time > T.windows + 0.9 && time < T.hand && !deeds.last('shut')) return 'Click a tower to close all its windows';
      if (time > T.close - 0.3 && time < T.last - 0.1 && !deeds.last('closed')) return 'Click to close the last window';
      if (time > STAR.falls && time < STAR.comes && !deeds.last('wish') && !deeds.last('caught')) return 'Click to catch the star';
      return null;
    },
    grip({ time }, owner) {
      const star = caught(owner);
      if (star && time > star.time) {
        inHand(owner, time, held.at).y -= 0.05;
        held.yaw = owner.yaw;
        return held;
      }
      if (!taken(owner) || time < T.lifts) return owner.grounded && !taken(owner) ? 'free' : 'fall';
      return gliding(time) ? 'fly' : 'free';
    },
    update(cue: Cue, owner: Owner) {
      const { time } = cue;
      const b = local(time);
      const { deeds } = owner;
      scene.add(crowd.group, performer.group);
      const town = 1 - ramp(b, 3, 13.5);
      const dark = 1 - town;
      const evening = 1 - ramp(b, 4, 12.5);
      const closed = shutBy(owner);
      shutters.update(closed, local);
      const from = landing(owner)?.at ?? owner.at;
      uniforms.uFrom.value.set(from.x, from.z);
      // Every face they close buys them some more stars.
      const bought = 0.3 * (1 - closed.reduce((left, { time: at }) => left * (1 - 0.3 * ramp(time, at + 0.3, at + 1.6)), 1));
      const shut = shutAt(owner);
      const out = ramp(time, shut, shut + 0.12);
      const way = ramp(time, shut + 0.25, shut + 1.3);
      uniforms.uBeat.value = b;
      uniforms.uTime.value = time;
      uniforms.uKick.value = cue.kick;
      uniforms.uTown.value = town * town;
      uniforms.uDusk.value = evening;
      uniforms.uStars.value = Math.min(1.25, 0.45 * dark ** 1.6 + bought + 0.8 * way);
      uniforms.uAir.value.copy(AIR.air).lerp(NIGHT.air, 1 - evening);
      uniforms.uHigh.value.copy(AIR.high).lerp(NIGHT.high, 1 - evening);
      uniforms.uLamps.value[0] = ramp(b, 8, 11) * (1 - 0.75 * way);
      uniforms.uLamps.value[1] = ramp(b, 11.5, 13) * (1 - way);
      uniforms.uFlies.value = ramp(b, 21, 24);
      uniforms.uLoose.value = Math.max(0, time - T.lands);
      uniforms.uShoes.value = ramp(b, 12, 20);
      uniforms.uTall.value = host.plateHeight;
      uniforms.uMiddle.value.set(owner.at.x, 0, owner.at.z).addScaledVector(spot.copy(owner.ahead).setY(0), 7);
      sparks.visible = b > 2.9 && b < 23;
      canal.uniforms.uTime.value = time;
      // Worth drawing the place twice for only while they are over the water.
      canal.uniforms.uMirror.value = 1 - ramp(b, 1.4, 2.7);
      canal.uniforms.uDusk.value = evening;
      canal.uniforms.uLit.value = town * town;

      const near = Math.hypot(owner.at.x, owner.at.z) < KERB + 14 && owner.at.y < 30;
      park.blades.visible = park.shoes.visible = park.flies.visible = near;

      const trod = deeds.log.filter(({ kind }) => kind === 'land' || kind === 'bounce').slice(-DENTS);
      market.uniforms.uDents.value.forEach((dent, i) => {
        const deed = trod[i];
        if (deed) dent.set(deed.at.x, deed.at.z, time - deed.time, Math.min(1.5, 0.2 + deed.strength * 0.05));
        else dent.set(0, 0, 9, 0);
      });
      palmAt(time, layFor(owner, time), palm);
      market.uniforms.uSlap.value.set(palm.x, palm.z, time < T.slap ? 9 : time - T.slap);
      market.uniforms.uFold.value = ramp(b, 5, 7.4);
      market.uniforms.uBulbs.value = 1 - 0.8 * ramp(b, 9, 12);

      sky.color.lerpColors(night.sky, day.sky, evening);
      sky.groundColor.lerpColors(night.ground, day.ground, evening);
      sky.intensity = lerp(0.6, 2.7, evening);
      galaxy.intensity = 0.5 * dark + 2.4 * way;

      uniforms.uDoors.value = 1 - 0.85 * ramp(b, 12.5, 14.5);
      // Out of every door, down both quays and into the grass. The rest of the town comes in from the other sides.
      runners.update(time, owner, b > 1, time > T.slap - 0.15 && b < 13 ? palm : null);
      middle.set(SET.x, 0, SET.z);
      crowd.update(cue, {
        shape: 'lawn',
        present: b < 10.5 ? 0 : 1,
        hype: 0,
        glow: 0,
        center: middle,
        clear: 6,
        // Nobody sits up between them and it.
        lane: b > 23 ? { to: performer.globe.center, radius: 2.2, wide: 3 } : undefined,
        ground: grassAt,
        barefoot: 1,
        stroll: { from: 60, arrived: ramp(b, 9, 24) },
        lie: ramp(b, 19, 25),
        owner,
      });

      const { group } = performer;
      palmAt(time, layFor(owner, time), palm);
      const size = giantAt(time, owner, layFor(owner, time), palm, feet);
      group.position.copy(feet);
      group.scale.setScalar(size);
      const holds = ramp(b, 8.9, 9.7) * (1 - ramp(b, 19.9, 21));
      // Its right shoulder comes forward with the hand, or it could not reach that far.
      group.rotation.set(0, 0.5 * holds, 0);
      group.visible = shell.group.visible = true;
      windowAt(time, owner, last.window.position);
      const picks = ramp(b, 12.6, 13.6) * (1 - ramp(b, 21.8, 23));
      const rests = ramp(b, 23.8, 25.6);
      const steps = ramp(b, 5.6, 6.2) * (1 - ramp(b, 8.4, 9.2)) + ramp(b, 20.4, 21) * (1 - ramp(b, 24, 25));
      carry(
        cue,
        {
          move: b < 4.8 ? 'idle' : 'walk',
          was: b < 4.8 ? 'float' : 'idle',
          blend: b < 4.8 ? ramp(b, 3.6, 4.8) : steps,
          energy: 0.6,
          sing: b < 24.6,
          gaze: owner.eye,
          night: way,
          sun: 0.45 * (1 - way),
          room: lerp(0.08, 0.8, evening),
          touch: [
            { hand: 'left', at: there.copy(last.window.position).add(before.set(2.1, -1.2, -1.6)), amount: picks, point: 0.25 },
            { hand: 'left', at: step.set(RIM.x, RIM.y, RIM.z), amount: rests },
            { hand: 'right', at: spot.set(-RIM.x, RIM.y, RIM.z), amount: rests },
          ],
        },
        palm,
        holds,
      );
      shell.update({
        behind: spot.copy(heavens.heart).setY(0.75).setX(0.75).normalize(),
        edge: rim.setRGB(0.55, 0.85, 1.5).multiplyScalar((0.7 + 1.1 * way) * dark),
        lamp: last.window.position,
        warm: b > 13.4 ? 1 - out : 0,
        solid: 0.62 * dark,
        standing: false,
      });
      // Its day until the last window is shut, and moonlight after.
      const shines = ramp(b, 4.5, 9);
      uniforms.uGlobe.value.set(...performer.globe.center.toArray(), GLOBE.radius * size);
      uniforms.uDay.value.setRGB(lerp(0.8, 0.2, way), lerp(0.95, 0.32, way), lerp(1.1, 0.62, way)).multiplyScalar(shines);
      daylight.position.copy(performer.globe.center).add(spot.subVectors(owner.eye, performer.globe.center).setLength(0.3 * GIANT));
      daylight.intensity = 22 * (1 - way) * ramp(b, 5, 9);

      last.window.visible = b > 12;
      // Its room is towards them, wherever they stand.
      last.window.lookAt(spot.copy(owner.eye).setY(lerp(last.window.position.y, owner.eye.y, 0.3)));
      last.window.rotateZ(0.04 * Math.sin((b * Math.PI) / 4));
      candle.position.copy(last.window.position).add(spot.subVectors(owner.eye, last.window.position).setLength(2.6));
      candle.intensity = 9 * (1 - out) * ramp(b, 13.4, 15);
      const flight = ramp(time, shut + 0.05, T.real);
      last.spark.position.copy(last.window.position).lerp(spot.copy(heavens.heart).multiplyScalar(1400), flight ** 2.2);
      last.update({ beat: b, time, shut: time - shut, size: 0.12, glow: out * 0.8 * (1 - ramp(time, T.real, T.real + 0.2)) });
      meteors.update(time);
      grade.hands.setRGB(lerp(0.3, 0.86, evening), lerp(0.36, 0.66, evening), lerp(0.55, 0.72, evening));

      const comes = ramp(time, STAR.falls + 0.35, STAR.floats);
      star.update({
        time,
        from: STAR.falls,
        until: Infinity,
        path: (when, out) => starAt(when, owner, out),
        shine: 1,
        size: lerp(9, 0.5, ramp(time, STAR.falls, STAR.floats) ** 0.35),
        tall: host.plateHeight,
        ground: groundAt(owner.at.x, owner.at.z),
      });
      const flares = caught(owner) ? Math.exp(-5 * Math.max(0, time - caught(owner)!.time)) : 0;
      uniforms.uStar.value.set(...star.at.toArray(), time < STAR.falls ? 0 : 3.2 * (0.3 + 0.7 * comes) * (1 + 0.9 * flares));
      if (time >= STAR.falls) {
        candle.position.copy(star.at);
        candle.intensity = 7 * comes * (1 + 0.6 * flares);
      }
      grade.hands.lerp(rim.setRGB(2, 1.2, 0.55), comes * (0.75 + 0.25 * flares));
    },
    // The next place swells out of it.
    gate({ time }, owner, progress, gate) {
      starAt(time, owner, gate.at);
      gate.glow.setRGB(1, 0.5, 0.15).multiplyScalar(1.7 * (1 - progress ** 2));
      gate.width = 0.025 + 0.045 * Math.min(6, gate.radius);
    },
    dispose() {
      scene.remove(crowd.group, performer.group);
      performer.group.visible = true;
      heavens.dispose();
      dusk.dispose();
      shutters.texture.dispose();
      canal.dispose();
      release(scene);
    },
  };
};
