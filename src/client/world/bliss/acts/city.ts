import * as THREE from 'three';
import { footprint, type Owner } from '../../concert/owner';
import type { Venue } from '../../concert/venue';
import { look, release, type MakeAct } from '../act';
import { buildHeavens } from '../city/heavens';
import { buildLast } from '../city/last';
import { buildMarket, DENTS } from '../city/market';
import { moonlit } from '../city/moonlit';
import { buildPark, PAVED } from '../city/park';
import { buildShutters, darkAt, faceSeen } from '../city/hours';
import { KERB, lawnAt, towers } from '../city/plan';
import { buildSparks } from '../city/sparks';
import { buildSkyline } from '../city/towers';
import { aboard, AVENUE, GIVES, groundAt, hopped, inPark, KNEES, type Lay, layFor, local, OVER, PALM, palmAt, palmFloor, picked, pullFor, riding, SET, solids, STREET, T, thrownTo, wading } from '../city/way';
import { ramp, type Cue } from '../score';
import { buildCanal } from '../swing/canal';
import { AIR, buildDusk } from '../swing/dusk';

/** The headliner at its full height, 150 m, head and shoulders with the towers. */
const GIANT = 150 / 1.8;
/** Its size as it lets go of the swing beside them. */
const RIDER = 1.25;
/** Where it comes down in the canal, how far in front of its knees the hand lies, and where it stops to set them down. */
const LANDS = -300;
const REACH = 42;
const NIGHT = { air: new THREE.Color(0.008, 0.022, 0.06), high: new THREE.Color(0.0015, 0.004, 0.015) };
const { lerp } = THREE.MathUtils;
/** The last lit window, and the hand that holds it, over where they were set down. */
const WINDOW = new THREE.Vector3(-20, 74, -86);
const WALKS = 4.6;
/** Where they lie in the grass, and how far from there they can stroll. */
const GRASS = { x: 0, z: -48, radius: 26 } as const;
const cameIn = footprint();
/** Their first landing. Everything in the city spreads from there. */
const landing = ({ deeds }: Owner) => deeds.log.find(({ kind }) => kind === 'land' || kind === 'bounce');

export const city: MakeAct = ({ host, performer, crowd, soft }) => {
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
    uMiddle: { value: new THREE.Vector3() },
    /** Height of the frame in pixels. */
    uTall: { value: 1000 },
    uFrom: { value: new THREE.Vector2() },
    tShut: { value: shutters.texture },
  };
  const heavens = buildHeavens(host.renderer, uniforms);
  const skyline = buildSkyline(uniforms);
  const park = buildPark(uniforms);
  const market = buildMarket(uniforms);
  const canal = buildCanal(dusk.sky, soft, PAVED - 0.1);
  canal.uniforms.uAir.value = uniforms.uAir.value;
  canal.uniforms.uHigh.value = uniforms.uHigh.value;
  // The street is level with the paving round the park here, so that nobody trips at the gate.
  canal.group.position.y = -0.5;
  canal.unmirrored([park.group, market.group, crowd.group]);
  const last = buildLast(uniforms);
  const sparks = buildSparks(uniforms);
  const shell = moonlit(performer.group);
  const street = solids();
  const sky = new THREE.HemisphereLight('#a7a4f2', '#ffa06a', 2.7);
  const galaxy = new THREE.DirectionalLight('#a9c6ff', 0);
  galaxy.position.copy(heavens.heart).multiplyScalar(100);
  const candle = new THREE.PointLight('#ffc070', 0, 260, 1.1);
  scene.add(skyline.mesh, heavens.group, park.group, market.group, canal.group, last.window, last.spark, shell.group, sparks, sky, galaxy, candle);
  const grade = look({ exposure: 1, bloom: 0.75, bloomThreshold: 0.95, vignette: 0.22, saturation: 1.1 });

  const [spot, there, palm, before, step] = Array.from({ length: 5 }, () => new THREE.Vector3());
  const rim = new THREE.Color();
  const day = { sky: new THREE.Color('#a7a4f2'), ground: new THREE.Color('#ffa06a') };
  const night = { sky: new THREE.Color(0.5, 0.66, 1), ground: new THREE.Color('#20301c') };
  const middle = new THREE.Vector3();

  const taken = ({ deeds }: Owner) => deeds.last('taken');
  /** Thrown over the gate by the headliner's step, not carried. */
  const thrown = ({ deeds }: Owner) => deeds.last('thrown');
  const lay = (owner: Owner): Lay => layFor(owner);
  /** The faces they have closed with a click. */
  const shutBy = ({ deeds }: Owner) => deeds.log.filter(({ kind }) => kind === 'shut');
  const venue: Venue = {
    ground: groundAt,
    solids: street.all,
    keep(at) {
      if (inPark(at.x, at.z)) return;
      if (at.z < -KERB) at.x = THREE.MathUtils.clamp(at.x, -AVENUE, AVENUE);
      at.z = Math.max(at.z, KNEES);
    },
  };

  /** Where the headliner stands, and how big it is. */
  const giantAt = (time: number, owner: Owner, out: THREE.Vector3) => {
    const b = local(time);
    const at = lay(owner);
    const grown = RIDER * (GIANT / RIDER) ** ramp(b, 0, 4);
    const kneels = at.z - REACH;
    const sets = SET.z - REACH;
    const walked = lerp(kneels, sets, ramp(b, 11.3, 15.8));
    const z = b < 11 ? lerp(LANDS, kneels, ramp(b, 6, 9)) : walked;
    out.set(0, STREET - 1.2, z);
    if (b < 4) {
      const k = Math.max(0, b / 4);
      // Ahead of them from the first moment, and further ahead the bigger it gets, so that all of it stays in view.
      const from = owner.trail.seen(T.start, cameIn)?.at ?? there.set(0, 79, -189);
      out.set(lerp(from.x + 1.7, 0, k), lerp(from.y - 1.5, STREET - 1.2, k * k), lerp(from.z - 7, LANDS, k ** 0.8));
    }
    return grown;
  };

  return {
    id: 'city',
    scene,
    look: grade,
    spawn({ time }) {
      if (time < T.windows) return { at: new THREE.Vector3(0, 79, -189), yaw: 0 };
      return time < T.sets ? { at: new THREE.Vector3(0, STREET, -165), yaw: 0 } : { at: new THREE.Vector3(SET.x, lawnAt(SET.x, SET.z), SET.z), yaw: 0 };
    },
    // Both places stand on the same ground, so they are simply still falling.
    arrive: (_, { at, yaw }) => ({ at: at.clone(), yaw, from: { at: at.clone(), yaw } }),
    focus(cue, out, owner) {
      const { time } = cue;
      const b = local(time);
      const size = giantAt(time, owner, out);
      out.y += lerp(1.3, 0.85, ramp(b, 1, 4)) * size;
      palmAt(time, lay(owner), soft, there);
      // The hand while it comes, and the way ahead of it while it carries them.
      out.lerp(there, ramp(b, 8, 9) * (1 - ramp(b, 11, 12)));
      return out.lerp(WINDOW, ramp(time, T.sets - 0.8, T.sets)).lerp(there.copy(heavens.heart).multiplyScalar(600), ramp(time, T.last, T.bliss));
    },
    wide: () => 12,
    venue({ time }, owner) {
      const { at, velocity, body } = owner;
      const landed = Boolean(landing(owner));
      street.soft(landed);
      palmAt(time, lay(owner), soft, palm);
      venue.ground = (x, z) => Math.max(groundAt(x, z), palmFloor(palm, time, x, z));
      venue.bounds = time > T.sets + 0.4 && inPark(at.x, at.z) ? GRASS : undefined;
      const folded = time > T.hand - 0.5;
      const flying = !owner.grounded && (thrown(owner)?.time ?? Infinity) < time;
      venue.solids = flying ? undefined : folded ? street.bare : street.all;
      venue.footing = inPark(at.x, at.z) ? 'grass' : wading(at.x, at.z) ? 'water' : 'floor';
      if (landed || time > T.windows + 0.6) {
        const lying = ramp(time, T.bliss, T.bliss + 1.2);
        return Object.assign(venue, { mode: 'walk', gravity: 1.5, bounce: 0, pace: lerp(wading(at.x, at.z) ? 0.6 : 1, 0.6, lying), jump: 1.2, lens: lerp(66, 62, lying) } as const);
      }
      const pull = pullFor({ height: at.y, speed: Math.max(0, -velocity.y), seconds: T.windows - time, run: body.wish.run, jump: body.wish.jump });
      return Object.assign(venue, { mode: 'fall', gravity: pull, bounce: GIVES.street, pace: 1, jump: 1, lens: 76 } as const);
    },
    play({ time }, owner, dt) {
      const { deeds, body, at } = owner;
      const now = (moment: number) => time >= moment && time - dt < moment;
      // The windows, a ring of towers at a time.
      const half = Math.floor(local(time) * 2);
      if (half !== Math.floor(local(time - dt) * 2) && half >= 6 && half < 26) host.sound('click', half % 2 ? 0.2 : 0.42);
      if (now(T.hand)) {
        host.sound('thud', 1);
        body.shake(0.4);
      }
      if (time >= T.lifts && time < T.sets && !taken(owner) && !thrown(owner) && !inPark(at.x, at.z)) {
        palmAt(time, lay(owner), soft, palm);
        if (picked(palm, at) && time < T.stamps) {
          deeds.note('taken', time, at);
          host.sound('launch', 0.8);
        } else if (time >= T.stamps) {
          deeds.note('thrown', time, at);
          body.lob(thrownTo(at, spot), soft ? OVER * 1.8 : OVER);
          body.shake(0.6);
        }
      }
      const up = taken(owner);
      if (!up || !riding(time)) return;
      const hop = deeds.last('hop');
      if (body.wish.hop && time - (hop?.time ?? -9) > 0.7) {
        deeds.note('hop', time, at);
        host.sound('jump', 0.8);
      }
      palmAt(time - dt, lay(owner), soft, before);
      palmAt(time, lay(owner), soft, palm);
      step.copy(body.wish.way).multiplyScalar(WALKS * (body.wish.run ? 1.6 : 1) * dt);
      body.hold(aboard(before, palm, at, step, hopped(time - (deeds.last('hop')?.time ?? -9)), spot));
    },
    press({ time }, owner) {
      const { deeds } = owner;
      if (time > T.windows && time < T.sets) {
        const face = faceSeen(all, owner.eye, owner.ahead);
        if (!face || local(time) > darkAt(face.tower, landing(owner)?.at ?? owner.at)) return false;
        const what = `${face.tower.id} ${face.side} ${face.storey}`;
        if (shutBy(owner).some((deed) => deed.what!.startsWith(what.slice(0, what.lastIndexOf(' ') + 1)))) return false;
        deeds.note('shut', time, face.at, owner.ahead, 1, what);
        host.sound('click', 1);
        host.sound('whoosh', 0.6);
        return true;
      }
      if (time < T.close - 0.3 || deeds.last('closed')) return false;
      if (time > T.last) return false;
      spot.subVectors(WINDOW, owner.eye).normalize();
      if (spot.dot(owner.ahead) < 0.86) return false;
      deeds.note('closed', time, WINDOW, owner.ahead);
      host.sound('click', 1);
      host.sound('chime', 1);
      return true;
    },
    prompt({ time }, { deeds }) {
      if (time > T.windows + 0.9 && time < T.hand && !deeds.last('shut')) return 'Click a tower to close all its windows';
      if (time > T.close - 0.2 && time < T.last - 0.1 && !deeds.last('closed')) return 'Click to close the last window';
      return null;
    },
    grip({ time }, owner) {
      if (taken(owner) && riding(time)) return 'free';
      return owner.grounded ? 'free' : 'fall';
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
      const shut = Math.min(deeds.last('closed')?.time ?? T.last, T.last);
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
      uniforms.uFlies.value = ramp(b, 15.5, 17);
      uniforms.uLoose.value = Math.max(0, time - T.sets);
      uniforms.uShoes.value = ramp(b, 12, 17);
      uniforms.uTall.value = host.remaster.sizes().render.height;
      uniforms.uMiddle.value.set(owner.at.x, 0, owner.at.z).addScaledVector(spot.copy(owner.ahead).setY(0), 7);
      sparks.visible = b > 2.9 && b < 23;
      canal.uniforms.uTime.value = time;
      // Worth drawing the place twice for only while they are over the water.
      canal.uniforms.uMirror.value = 1 - ramp(b, 1.4, 2.7);
      canal.uniforms.uDusk.value = evening;
      canal.uniforms.uLit.value = town * town;

      const near = Math.hypot(owner.at.x, owner.at.z) < KERB + 14 && owner.at.y < 25;
      park.blades.visible = park.shoes.visible = park.flies.visible = near;
      canal.group.visible = b < 21 || !near;

      const trod = deeds.log.filter(({ kind }) => kind === 'land' || kind === 'bounce').slice(-DENTS);
      market.uniforms.uDents.value.forEach((dent, i) => {
        const deed = trod[i];
        if (deed) dent.set(deed.at.x, deed.at.z, time - deed.time, Math.min(1.5, 0.2 + deed.strength * 0.05));
        else dent.set(0, 0, 9, 0);
      });
      market.uniforms.uFold.value = ramp(b, 7.6, 9);
      market.uniforms.uBulbs.value = 1 - 0.8 * ramp(b, 9, 12);

      sky.color.lerpColors(night.sky, day.sky, evening);
      sky.groundColor.lerpColors(night.ground, day.ground, evening);
      sky.intensity = lerp(0.6, 2.7, evening);
      galaxy.intensity = 0.5 * dark + 2.4 * way;

      const inGrass = b > 12;
      middle.set(0, 0, inGrass ? -40 : -182);
      crowd.update(cue, {
        shape: 'lawn',
        present: b < 3 ? 0 : 1,
        hype: 0.5 * town,
        glow: 0,
        center: middle,
        clear: 3,
        ground: inGrass ? lawnAt : 'flat',
        barefoot: inGrass ? 1 : 0,
        run: inGrass ? undefined : { amount: ramp(b, 4, 6), heading: 0 },
        lie: inGrass ? ramp(b, 17, 21) : 0,
        owner,
      });

      const { group } = performer;
      const size = giantAt(time, owner, spot);
      group.position.copy(spot);
      group.scale.setScalar(size);
      group.rotation.set(0, 0, 0);
      group.visible = shell.group.visible = true;
      palmAt(time, lay(owner), soft, palm);
      const hands = ramp(b, 8, 9.2) * (1 - ramp(b, 16.4, 17.6));
      const holds = ramp(b, 14.5, 16.2) * (1 - ramp(time, shut + 0.2, shut + 1.2));
      const down1 = ramp(b, 8.2, 9.4) * (1 - ramp(b, 11.2, 12)) + ramp(b, 14.6, 16) * (1 - ramp(b, 17, 18.4));
      const walks = ramp(b, 5.8, 6.4) * (1 - ramp(b, 8.4, 9)) + ramp(b, 11.6, 12.2) * (1 - ramp(b, 14.8, 15.6));
      const stooped = down1 >= walks;
      // Half time: at this size a step to a beat would be faster than anybody can be carried.
      const slow: Cue = { ...cue, time: T.start + (time - T.start) / 2 };
      last.window.position.copy(WINDOW).y += Math.sin((b * Math.PI) / 4);
      performer.update(walks > 0.02 && !stooped ? slow : cue, {
        move: b < 4 ? 'float' : stooped ? 'kneel' : 'walk',
        was: 'idle',
        blend: b < 4 ? 1 : Math.max(down1, walks),
        energy: 0.6,
        sing: b < 20,
        gaze: b < 14.5 ? owner.eye : last.window.position,
        night: 1 - evening,
        sun: 0.4 * evening,
        room: lerp(0.08, 0.8, evening),
        touch: [
          { hand: 'left', at: there.set(palm.x, palm.y + PALM.thick * 0.4, palm.z), amount: hands, palm: 1 },
          { hand: 'right', at: step.copy(last.window.position).add(before.set(9, -2, -3)), amount: holds, point: 0.25 },
        ],
      });
      shell.update({
        behind: spot.copy(heavens.heart).setY(0.75).setX(0.75).normalize(),
        edge: rim.setRGB(0.55, 0.85, 1.5).multiplyScalar((0.7 + 1.1 * way) * dark),
        lamp: last.window.position,
        warm: b > 14 ? 1 - out : 0,
        solid: 0.62 * dark,
        standing: b > 16,
      });

      last.window.visible = b > 14;
      last.window.scale.setScalar(15 * ramp(b, 14, 16));
      // Its room is towards them, wherever they stand.
      last.window.lookAt(owner.eye);
      last.window.rotateZ(0.04 * Math.sin((b * Math.PI) / 4));
      candle.position.copy(last.window.position).add(spot.subVectors(owner.eye, last.window.position).setLength(16));
      candle.intensity = b > 14 ? 260 * (1 - out) : 0;
      const flight = ramp(time, shut + 0.05, T.real);
      last.spark.position.copy(last.window.position).lerp(spot.copy(heavens.heart).multiplyScalar(1400), flight ** 2.2);
      last.update(1 - out, b, { size: 0.12, glow: out * 0.8 * (1 - ramp(time, T.real, T.real + 0.2)) });
      grade.hands.setRGB(lerp(0.3, 0.86, evening), lerp(0.36, 0.66, evening), lerp(0.55, 0.72, evening));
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
