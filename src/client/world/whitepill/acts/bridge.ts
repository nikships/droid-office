import * as THREE from 'three';
import type { Handle, Spot } from '../../concert/act';
import { bearing, footprint, type Deeds, type Owner } from '../../concert/owner';
import { breathe } from '../../concert/turns';
import type { Solid, Venue } from '../../concert/venue';
import { look, release, type MakeAct } from '../act';
import { buildEndings, DECK, HATCH, LEG } from '../endings';
import { AGAIN, hangEndings, inTree, TREE } from '../endings/hanging';
import { BASE, basketAt, boosterAt, deckAt, pressure, START, swell, type Flight, type Swell } from '../endings/ride';
import { B } from '../endings/when';
import { berth, cordEnd, FLEET, floorAt, HEADLINER, NEIGHBOURS, pulled } from '../paper/aloft';
import { BASKET, buildFleet, buildOwn, risen } from '../paper/balloons';
import { lettering } from '../paper/glyphs';
import { paperLight } from '../paper/light';
import { type Anchor, FOLDS, FORM, STANDS, toWorld } from '../paper/page';
import { washi } from '../paper/washi';
import { W } from '../paper/when';
import type { Move } from '../performer';
import { envelope, ramp, type Cue } from '../score';
import { clamp01, mix, reflected } from '../stage/kit';

const REACH = { text: 'Click to reach for an ending', above: true };
const SHAKE = { text: 'Click to shake it', above: true };
/** Where the neighbours come down on the deck, from the middle of the owner's basket: right and ahead. */
const LANDS = [
  { u: -7.4, v: 1.2 },
  { u: 7.4, v: 0.8 },
] as const;
/** The feet of the booster, metres from its middle, and the room it needs while it comes down. */
const FEET = LEG.radius + Math.sin(LEG.open) * LEG.length;
const ROOM = FEET + 2.2;
/** Half the deck that can be walked, between the houses and the rails. */
const WALKED = { x: 39.2, z: 27.2 } as const;
/** How far in front of them the headliner stops, so that its hand is within reach. */
const AWAY = 0.96;
/** The palm it holds out, from its feet. They are drawn along too fast to look for it where it was drawn last. */
const PALM = new THREE.Vector3(-0.16, 1.21, 0.6);
/** What the exhaust strikes first is the deck, and this is when. */
const STRIKES = B.down - 1.15;
/** Seconds after the engine stops that something in it ticks as it cools. */
const TICKING = [0.34, 0.6, 0.79, 1.12];
const NIGHT = { lantern: new THREE.Color(1, 0.78, 0.56), blue: new THREE.Color(0.34, 0.46, 0.78), fire: new THREE.Color(2.1, 1.05, 0.5), morning: new THREE.Color(1.7, 1.25, 0.85) };

/** What the headliner does, and from when. */
const DOES: readonly (readonly [at: number, move: Move, energy: number])[] = [
  [-1e9, 'reach', 0.7],
  [B.gather - 0.2, 'raise', 0.8],
  [B.free, 'float', 0.8],
  [B.hatch, 'offer', 0.8],
];

/** Fourteen million endings, the tree they make, and the one that comes back down. The middle of the ship's deck is 0, 0, and whoever comes looks down -z. */
export const bridge: MakeAct = async (kit) => {
  const { host } = kit;
  const scene = new THREE.Scene();
  const endings = await buildEndings();
  const { landing, globes, tree } = endings;
  tree.stand(TREE.x, TREE.y, TREE.z, TREE.size);
  const hanging = hangEndings(tree.perches);
  const letters = await lettering();
  await breathe();
  const light = paperLight();
  light.uniforms.uDusk.value = 2;
  const flat = new THREE.DataTexture(new Float32Array(1), 1, 1, THREE.RedFormat, THREE.FloatType);
  flat.needsUpdate = true;
  const shared = { ...light.uniforms, tFibre: { value: await washi() }, tGlyph: { value: letters.texture } };
  await breathe();
  const own = buildOwn(shared, flat, { value: new THREE.Vector3() });
  await breathe();
  const fleet = buildFleet(shared);
  await breathe();
  const env = await reflected(host, { sky: '#1a2a55', horizon: '#6a3a34', ground: '#06080f', key: '#ffcf9a', strength: 0.9 });
  scene.environment = env.texture;
  const moon = new THREE.DirectionalLight('#8fb0ff', 0.6);
  moon.position.set(120, 150, -190);
  const flame = new THREE.PointLight('#ff9a45', 0, 14, 1.4);
  const engine = new THREE.PointLight('#ff9348', 0, 0, 1);
  const morning = new THREE.PointLight('#ffc27a', 0, 0, 1.2);
  scene.add(endings.group, own.group, fleet.mesh, moon, moon.target, flame, engine, morning);
  const singer = kit.performer.group;
  const grade = look({ bloom: 0.5, bloomThreshold: 1.1, vignette: 0.34, saturation: 1.1, grain: 0.03 });

  /** The ending that does not go out hangs on the far side of the crown, where the booster will come from. */
  const star = tree.perches.map(inTree).reduce((best, one) => (one.distanceToSquared(new THREE.Vector3(70, 230, -260)) < best.distanceToSquared(new THREE.Vector3(70, 230, -260)) ? one : best));

  /** What they pulled the cord for in the town below. It is as high up as that has made it. */
  let before: Deeds | null = null;
  const print = footprint();
  const flight: Flight = { height: 0, x: 0, z: 0, burn: 0 };
  const heave: Swell = { y: 0, pitch: 0, roll: 0 };
  const basket = new THREE.Vector3();
  const middle = new THREE.Vector3();
  const floor = new THREE.Vector3();
  const at = new THREE.Vector3();
  const to = new THREE.Vector3();
  const hand = new THREE.Vector3();
  const cordAt = new THREE.Vector3();

  const pulls = ({ deeds }: Owner) => [...(before?.all('flame') ?? []), ...deeds.all('flame')];
  /** The floor of their basket. Whatever a pull on the cord wins them is gone again by the time they are over the ship. */
  function floorOf(time: number, owner: Owner, out: THREE.Vector3) {
    basketAt(time, out);
    const all = pulls(owner);
    if (all.length) out.y += (floorAt(time, all) - floorAt(time, [])) * (1 - ramp(time, B.start + 1, B.free));
    return out;
  }
  /** The basket of a balloon beside theirs: the neighbours', which come down too, and the headliner's, which does not. */
  function beside(i: number, time: number, out: THREE.Vector3) {
    if (time < B.start) return berth(i, time, HOME, out).setY(out.y + BASE);
    const own1 = basketAt(time, middle);
    const { u, y, v, late } = i < 2 ? NEIGHBOURS[i] : HEADLINER;
    const sway = 0.5 * (1 - ramp(time, B.free, B.set - 0.3));
    const over = y + risen(time - W.work - 0.15 - late) - risen(time - W.work - 0.15) + 0.5 * Math.sin(time * 1.3 + i * 1.7);
    if (i === 2) {
      const off = Math.max(0, time - B.free);
      return out.set(own1.x + u + sway * Math.sin(time * 0.8 + i * 2.1) + 3 * off * off, own1.y + over + 5 * off * off, own1.z - v - 2 * off * off);
    }
    const k = ramp(time, B.gather, B.set - 0.35);
    const { u: du, v: dv } = LANDS[i];
    out.set(own1.x + mix(u, du, k) + sway * Math.sin(time * 0.8 + i * 2.1), 0, own1.z - mix(v, dv, k));
    out.y = mix(own1.y + over, own1.y - 0.05, k);
    if (time > B.set) out.y = deckAt(out.x, out.z, time) + 0.05;
    // Nobody is in it any more, so up it goes again, and the engine blows it out of the way.
    const gone = Math.max(0, time - B.set - 0.9);
    return out.add(to.set(Math.sign(du) * gone * gone * 2.2, 1.9 * gone * gone, gone * gone * 1.6));
  }
  /** Which way the door will be: to wherever they stand as it comes down. */
  function doorYaw(time: number, owner: Owner) {
    if (time < B.burn) return 0;
    const step = owner.trail.seen(B.legs, print)?.at ?? owner.at;
    return Math.atan2(step.x, step.z);
  }
  /** Out in front of the open door, so many metres from the skin of the booster. */
  const doorway = (time: number, owner: Owner, off: number, out: THREE.Vector3) => {
    const yaw = doorYaw(time, owner);
    const [x, z] = [Math.sin(yaw) * (HATCH.radius + off), Math.cos(yaw) * (HATCH.radius + off)];
    return out.set(x, deckAt(x, z, time) + HATCH.sill + 0.12 + lifted(time), z);
  };
  /** In the end the booster comes off the deck too, with nothing burning. */
  const lifted = (time: number) => 1.9 * Math.max(0, time - B.hand - 0.35) ** 2;
  /** The headliner lets go of its basket on the word, goes up among them, is the one that stays, and comes back down inside it. */
  function lead(time: number, owner: Owner, out: THREE.Vector3) {
    if (time < B.hatch) {
      beside(2, Math.min(time, B.free), out).y += 0.04;
      if (time <= B.free) return out;
      const k = clamp01((time - B.free) / 2.2);
      return out.lerp(star, k * k * (3 - 2 * k)).addScaledVector(AXIS, 6 * Math.sin(k * Math.PI));
    }
    const k = ramp(time, B.hatch + 0.12, B.hand);
    doorway(time, owner, 0.4, out);
    // A step in front of them, wherever they are, and then ahead of them to the door.
    const toward = Math.atan2(owner.at.x - out.x, owner.at.z - out.z);
    to.set(owner.at.x - Math.sin(toward) * AWAY, owner.at.y + 0.06, owner.at.z - Math.cos(toward) * AWAY);
    return out.lerp(to, k * (1 - ramp(time, B.end - 0.55, B.end - 0.1))).addScaledVector(AXIS, 0.5 * Math.sin(k * Math.PI));
  }
  /** The way into the light, from where they stood when it took their hand. */
  function drawn(time: number, owner: Owner, out: THREE.Vector3) {
    const stood = owner.trail.seen(B.hand, print)?.at ?? owner.at;
    to.copy(stood);
    const k = clamp01((time - B.hand) / (B.end - B.hand));
    doorway(time, owner, mix(0.2, -1.4, ramp(time, B.end - 0.4, B.end)), out);
    const ease = k * k * (1.9 - 0.9 * k);
    return out.set(mix(to.x, out.x, ease), mix(to.y, out.y, ramp(k, 0, 0.85)) + 0.6 * Math.sin(k * Math.PI), mix(to.z, out.z, ease));
  }

  const seenFrom = new THREE.Vector3();
  const facing = [new THREE.Spherical(), new THREE.Spherical()] as const;
  const turnTo = (out: THREE.Vector3, next: THREE.Vector3, k: number, eye: THREE.Vector3) => {
    if (k <= 0) return out;
    const [a, b] = facing;
    a.setFromVector3(seenFrom.subVectors(out, eye));
    b.setFromVector3(seenFrom.subVectors(next, eye));
    a.theta += Math.atan2(Math.sin(b.theta - a.theta), Math.cos(b.theta - a.theta)) * k;
    a.phi = mix(a.phi, b.phi, k);
    a.radius = mix(a.radius, b.radius, k);
    return out.setFromSpherical(a).add(eye);
  };
  /** The light that does not go out: up in the tree, and then on its way down. */
  function beaconAt(time: number, out: THREE.Vector3) {
    boosterAt(time, flight);
    out.set(flight.x, DECK.height + flight.height + 1, flight.z);
    return out.lerp(star, 1 - ramp(time, B.ships + 0.2, B.burn));
  }

  const venue: Venue = { ground: () => 0, lens: 66, far: 9500 };
  /** Metres from the middle of the basket that somebody in it gets. It goes faster than the usual bounds draw anybody along. */
  const INSIDE = BASKET.half - 0.42;
  const moves = new THREE.Vector3();
  const boards: Solid = { x: 0, z: 0, top: 0, half: [BASKET.half, BASKET.half], moves, footing: 'floor' };
  const posts: Solid[] = [0, 1, 2, 3].map(() => ({ x: 0, z: 0, top: 0, radius: 0.55, footing: 'metal' }));
  const hull: Solid = { x: 0, z: 0, top: 0, bottom: 0, radius: 1.95, footing: 'metal' };
  const deckVenue = (time: number, owner: Owner) => {
    const settled = basketAt(B.set, floor);
    const [bx, bz] = [settled.x, settled.z];
    venue.ground = (x, z) => deckAt(x, z, time) + (Math.abs(x - bx) < BASKET.half && Math.abs(z - bz) < BASKET.half ? 0.1 : 0);
    venue.footing = 'metal';
    // Nobody is under it when it comes down: they are pressed back, and then it stands there.
    const room = ROOM * ramp(time, B.press - 0.6, B.legs) * (1 - ramp(time, B.down + 0.2, B.down + 0.7));
    venue.keep = (body) => {
      body.x = THREE.MathUtils.clamp(body.x, -WALKED.x, WALKED.x);
      body.z = THREE.MathUtils.clamp(body.z, -WALKED.z, WALKED.z);
      const r = Math.hypot(body.x, body.z);
      if (r < room) {
        const [nx, nz] = r > 0.01 ? [body.x / r, body.z / r] : [0, 1];
        body.x = nx * room;
        body.z = nz * room;
      }
    };
    const p = pressure(time);
    const r = Math.max(1, Math.hypot(owner.at.x, owner.at.z));
    // It leans on them the harder the nearer they are, and there is always enough of them left to stand up to it.
    venue.drift = p > 0 ? moves.set(owner.at.x / r, 0, owner.at.z / r).multiplyScalar((p * 34) / (r + 3)) : undefined;
    venue.solids = undefined;
    if (time < B.down - 0.05) return;
    const yaw = doorYaw(time, owner);
    for (const [k, post] of posts.entries()) {
      const a = yaw + (k / 4) * Math.PI * 2 + Math.PI / 4;
      Object.assign(post, { x: Math.sin(a) * FEET, z: Math.cos(a) * FEET });
      post.top = deckAt(post.x, post.z, time) + 0.5;
    }
    const deck = deckAt(0, 0, time);
    Object.assign(hull, { top: deck + 45, bottom: deck + 1.4 + lifted(time) });
    venue.solids = time < B.hand ? [...posts, hull] : undefined;
  };

  /** The end of the cord. There are endings to reach for up here, so unless it is pulled it is hung up out of the way. */
  function cordFor(anchor: Anchor, time: number, owner: Owner, out: THREE.Vector3) {
    const all = pulls(owner);
    const asked = pulled(time, all);
    const free = Math.max(B.start + 0.3, (all.at(-1)?.time ?? 0) + 0.6);
    cordEnd(anchor, owner.at, asked, out).y += 1.5 * ramp(time, free, free + 0.6) * (1 - asked);
    return out;
  }

  function paper(cue: Cue, owner: Owner) {
    const { time } = cue;
    const asked = pulled(time, pulls(owner));
    const going = ramp(time, B.set + 0.1, B.set + 0.9);
    const burn = Math.max(envelope(time, W.work - 0.04, W.work + 0.06, W.over, W.end + 0.6) * (0.55 + 0.25 * Math.sin(time * 23) * Math.sin(time * 37) ** 2), 1.5 * asked, mix(0.35, 0.16, going));
    // The sides fall open one bounce at a time, and the envelope, with nobody to carry, goes its own way.
    const falls = clamp01((time - B.set - 0.12) / 0.42);
    const open = falls < 1 ? falls * falls : 1 - 0.09 * Math.abs(Math.sin((time - B.set - 0.54) * 9)) * Math.exp(-(time - B.set - 0.54) * 4.5);
    const gone = Math.max(0, time - B.set - 0.1);
    const blown = Math.max(0, time - B.press + 0.1);
    const loose = at.set(-0.7 * gone * gone, 1.5 * gone * gone, 1.1 * gone * gone + 5 * blown * blown);
    const anchor: Anchor = { x: basket.x, z: basket.z, yaw: 0 };
    own.update(basket.x, basket.z, 0, { ground: basket.y, floor: basket.y, sides: Math.max(0.002, 1 - open), curl: 1, up: 1, burn, cord: cordFor(anchor, time, owner, cordAt), sung: [1, 1, 1], time, loose });
    flame.position.set(basket.x + loose.x, basket.y + 3.1 + loose.y, basket.z + loose.z);
    flame.intensity = 26 * burn;
    fleet.clear();
    const glow = (i: number) => 0.5 + 0.45 * Math.max(0, Math.sin(time * 1.9 + i * 2.1)) ** 2;
    const shrinks = 1 - ramp(time, B.gather, B.gather + 1.7);
    for (const i of [0, 1, 2]) {
      const size = i < 2 ? NEIGHBOURS[i].size * (1 - ramp(time, B.hatch - 0.4, B.hatch)) : HEADLINER.size * (1 - ramp(time, B.free + 0.4, B.free + 2));
      if (size > 0.01) fleet.put(beside(i, time, at), 0.3 * i, size, glow(i));
    }
    // All the others are lights as well by now, and go where the lights go.
    if (shrinks > 0.01)
      for (const [i, { u, v, y, size, late, turn }] of FLEET.entries())
        fleet.put(at.set(START.x + u, BASE + Math.max(0, y) + (0.55 + 0.05 * (i % 6)) * risen(time - W.work + 0.6 - late), START.z - v), turn + time * 0.06, size * shrinks, glow(i + 3) + 2.4 * (1 - shrinks));
    fleet.commit();
  }

  function giant(cue: Cue, owner: Owner) {
    const { time } = cue;
    scene.add(singer);
    lead(time, owner, singer.position);
    const shines = ramp(time, B.free + 0.7, B.free + 2);
    singer.visible = time < B.free + 2 || time > B.hatch + 0.05;
    singer.scale.setScalar(0.9 * (time < B.hatch ? 1 - 0.96 * shines : 1));
    // It leads them in backwards, and does not take its eyes off them.
    singer.rotation.set(0, bearing(singer.position, owner.at) + Math.PI, 0);
    const n = DOES.findLastIndex(([start]) => time >= start);
    const [start, move, energy] = DOES[n];
    kit.performer.update(cue, { move, was: DOES[Math.max(0, n - 1)][1], blend: ramp(time, start, start + 0.35), energy, gaze: owner.eye, sing: time < B.hand + 0.7 });
  }

  function shadows(owner: Owner, time: number) {
    landing.unshade();
    if (time < B.set) return;
    let n = 0;
    const cast = ({ x, y, z }: THREE.Vector3, size: number) => landing.shade(n++, x, y - deckAt(x, z, time), z, 1.75 * size);
    cast(owner.at, owner.size);
    for (const friend of owner.friends) if (friend.present > 0.5) cast(friend.at, friend.size);
    if (singer.visible && time > B.hatch) cast(singer.position, 0.9);
  }

  const beacon = { at: new THREE.Vector3(), power: 0, wide: 0.4 };
  function update(cue: Cue, owner: Owner) {
    const { time } = cue;
    floorOf(time, owner, basket);
    paper(cue, owner);
    giant(cue, owner);
    hand.copy(kit.performer.pill).y += 0.3;
    hanging.pose(time, owner, basket, hand);
    globes.clear();
    for (const one of hanging.globes) globes.put(one);
    globes.commit(time, cue.beat);

    boosterAt(time, flight);
    const since = time - B.down;
    const hatch = ramp(time, B.hatch, B.hatch + 0.38);
    const yaw = doorYaw(time, owner);
    const s = Math.max(0, -since);
    const low = clamp01(1 - flight.height / 46);
    beaconAt(time, beacon.at);
    beacon.power = Math.max(0.55 * ramp(time, B.free + 1.2, B.free + 2.2), 1.35 * ramp(time, B.dark, B.burn + 0.2)) * (1 - ramp(low, 0.05, 0.8)) * (1 - ramp(since, -0.02, 0.05));
    beacon.wide = mix(0.34, 0.95, ramp(time, B.dark, B.press));
    swell(time, heave);
    landing.rocket.visible = time > B.dark;
    endings.update({
      tree: {
        free: ramp(time, B.free - 0.35, B.grown + 0.1),
        path: 0,
        lift: 1 - ramp(time, B.gather, B.free + 0.75),
        glow: mix(0.05, 1, ramp(time, B.start - 1.2, B.saw + 0.4)),
        grows: true,
        out: clamp01((time - B.out) / (B.dark - B.out)),
        back: { x: 0, z: 0, radius: Math.max(0, time - B.hatch) * AGAIN },
        time,
      },
      landing: {
        height: flight.height + lifted(time),
        drift: [flight.x, flight.z],
        tilt: [-0.055 * Math.min(s, 3), -0.013 * Math.min(s, 3)],
        yaw,
        burn: flight.burn * ramp(low, 0, 0.7),
        glare: 0.62 * flight.burn * (1 - 0.8 * low),
        legs: ramp(time, B.legs - 0.4, B.legs + 0.45),
        gives: since > 0 ? 0.34 * (1 - Math.exp(-5 * since) * Math.cos(9 * since)) : 0,
        steam: time - STRIKES,
        ember: ramp(since, -0.1, 0.3) * (0.2 + 0.8 * Math.exp(-Math.max(0, since) * 1.7)),
        heat: ramp(since, -0.6, 0) * Math.exp(-Math.max(0, since) * 0.8),
        hatch,
        lamps: 1.7 * ramp(time, B.grown - 0.2, B.out + 0.5) + 1.1 * ramp(time, B.out, B.ships) * (1 - ramp(time, B.burn, B.press)),
        swell: heave,
        time,
      },
      beacon,
      shine: 0.4 * ramp(time, B.ships, B.burn - 0.3) * (1 - ramp(since, 0, 0.1)) + flight.burn + 0.55 * ramp(since, -0.05, 0.05) * Math.exp(-Math.max(0, since) * 1.7),
      dawn: 0.5 * ramp(time, B.saw, B.gather) + 1.5 * ramp(time, B.out, B.ships + 0.5) * (1 - ramp(time, B.press, B.legs)) + 0.7 * ramp(time, B.hatch, B.end),
      late: 1 - ramp(time, B.start + 0.2, B.gather),
      press: pressure(time),
    });
    shadows(owner, time);
    engine.position.set(flight.x, DECK.height + Math.max(1, flight.height - 4), flight.z);
    engine.intensity = 150 * flight.burn * mix(0.35, 1, low);
    doorway(time, owner, 1.2, morning.position).y += 1.4;
    morning.intensity = 14 * hatch;
    scene.environmentIntensity = mix(0.34, 0.5, hatch);

    const heat = flight.burn * mix(0.4, 1, low);
    grade.exposure = mix(1.12, 1, ramp(time, B.start, B.gather));
    grade.bloom = mix(0.5, 0.72, ramp(time, B.start, B.saw));
    grade.bloomThreshold = mix(1.1, 0.92, ramp(time, B.start, B.saw));
    grade.split = 2.2 * pressure(time);
    grade.hands
      .copy(NIGHT.lantern)
      .lerp(NIGHT.blue, ramp(time, B.set, B.set + 0.6))
      .lerp(NIGHT.fire, heat)
      .lerp(NIGHT.morning, hatch);
  }

  const seats: (Spot & { at: THREE.Vector3 })[] = Array.from({ length: 4 }, () => ({ at: new THREE.Vector3(), yaw: 0 }));
  const cord: Handle = { grip: 'hold', at: new THREE.Vector3(), yaw: 0, hand: 'right', upright: true, works: true };
  const holding: Handle = { grip: 'hold', at: new THREE.Vector3(), yaw: 0, apart: 0.56 };
  const taken: Handle = { grip: 'hold', at: new THREE.Vector3(), yaw: 0, hand: 'left' };
  const sight = new THREE.Vector3();
  return {
    id: 'bridge',
    scene,
    look: grade,
    update,
    spawn({ time }) {
      before = null;
      return { at: basketAt(time, new THREE.Vector3()).add(to.set(0, 0, -STANDS * 0.7)), yaw: 0 };
    },
    /** The same basket they are in. It has another world under it. */
    arrive(_cue, owner) {
      before = owner.deeds;
      const stood = owner.trail.seen(FOLDS[FORM.field].at, print);
      const anchor: Anchor = { x: stood?.at.x ?? owner.at.x, z: stood?.at.z ?? owner.at.z, yaw: stood?.yaw ?? owner.yaw };
      return { at: basketAt(B.start, new THREE.Vector3()), yaw: 0, from: { at: toWorld(anchor, 0, -STANDS, new THREE.Vector3(), floorAt(W.end, [])), yaw: anchor.yaw } };
    },
    focus({ time }, out, owner) {
      floorOf(time, owner, floor);
      const { eye } = owner;
      beside(2, Math.min(time, B.gather), out).y += 1.2;
      if (time > B.given) turnTo(out, sight.set(floor.x + 0.3, floor.y + 1.5, floor.z - 2.1), ramp(time, B.given, B.given + 0.8), eye);
      if (time > B.gather) turnTo(out, sight.set(TREE.x, 105, TREE.z), ramp(time, B.gather, B.gather + 0.9), eye);
      if (time > B.out) turnTo(out, sight.set(0, 9, 0), ramp(time, B.ships - 0.4, B.ships + 0.6), eye);
      if (time > B.dark) turnTo(out, beaconAt(time, sight), ramp(time, B.dark, B.burn), eye);
      if (time > B.legs) turnTo(out, sight.set(0, DECK.height + 9, 0), ramp(time, B.legs, B.down), eye);
      if (time > B.hatch) turnTo(out, doorway(time, owner, 0.4, sight).add(to.set(0, 1.2, 0)), ramp(time, B.hatch, B.hatch + 0.5), eye);
      return out;
    },
    wide: ({ time }) => (time > B.hatch ? 2.5 : 3),
    venue({ time }, owner) {
      if (time > B.set + 0.42) {
        deckVenue(time, owner);
        return venue;
      }
      const { x, y, z } = floorOf(time, owner, floor);
      basketAt(time + 0.01, to)
        .sub(basketAt(time - 0.01, at))
        .divideScalar(0.02);
      moves.set(to.x, 0, to.z);
      if (time < B.start) moves.set(0, 0, 0);
      Object.assign(boards, { x, z, top: y });
      venue.ground = () => y - 0.004;
      venue.solids = [boards];
      venue.footing = 'floor';
      venue.drift = undefined;
      venue.keep = (body) => {
        const [dx, dz] = [body.x - x, body.z - z];
        const r = Math.hypot(dx, dz);
        if (r <= INSIDE) return;
        body.x = x + (dx / r) * INSIDE;
        body.z = z + (dz / r) * INSIDE;
      };
      return venue;
    },
    play({ time }, owner, dt) {
      const { body } = owner;
      const now = (moment: number) => time >= moment && time - dt < moment;
      const p = pressure(time);
      if (p > 0.01) body.shake(0.1 + 0.5 * p);
      if (now(B.saw)) host.sound('chime', 0.8);
      if (now(B.given + 0.7)) host.sound('chime', 0.5);
      if (now(B.gather)) host.sound('whoosh', 0.7);
      if (now(B.set)) {
        host.sound('thud', 0.8);
        body.shake(0.35);
      }
      if (now(B.set + 0.54)) host.sound('rustle', 0.8);
      if (now(B.press)) {
        const r = Math.max(1, Math.hypot(owner.at.x, owner.at.z));
        body.shove((owner.at.x / r) * 6, (owner.at.z / r) * 6);
        host.sound('whoosh', 1);
      }
      if (now(B.legs)) host.sound('press', 0.9);
      if (now(B.down)) {
        host.sound('touchdown', 1);
        body.shake(1.1);
      }
      if (TICKING.some((after) => now(B.down + after))) host.sound('click', 0.35);
      if (now(B.hatch)) host.sound('press', 0.8);
      if (now(B.hand)) host.sound('chime', 1);
      if (time > B.hand) body.hold(drawn(time, owner, at));
    },
    press({ time }, owner) {
      if (time > B.dark) return false;
      const { deeds, ahead, eye } = owner;
      const last = deeds.last('reach');
      if (time > B.start - 0.2 && !(last && time - last.time < 0.4)) {
        hanging.pose(time, owner, floorOf(time, owner, floor), hand);
        const mine = hanging.inHand(time, owner);
        if (mine >= 0) {
          deeds.note('shake', time, eye, ahead, 1, String(mine));
          host.sound('rustle', 0.9);
          host.sound('chime', 0.5);
          return true;
        }
        const i = hanging.aimed(owner);
        if (i >= 0) {
          deeds.note('reach', time, eye, ahead, 1, String(i));
          host.sound('chime', 0.9);
          return true;
        }
      }
      const flamed = deeds.last('flame');
      if (time > B.set || (flamed && time - flamed.time < 0.35)) return time < B.set;
      deeds.note('flame', time, eye, ahead);
      host.sound('whoosh', 0.6);
      return true;
    },
    prompt({ time }, owner) {
      if (time < B.saw + 0.3 || time > B.out) return null;
      if (!owner.deeds.last('reach')) return REACH;
      return !owner.deeds.last('shake') && hanging.inHand(time, owner) >= 0 ? SHAKE : null;
    },
    grip({ time }, owner) {
      if (time > B.hand - 0.12) {
        // The hand that is held out to them, for as long as it is.
        if (time > B.end - 0.5) return 'fly';
        lead(time, owner, at);
        const yaw = bearing(owner.at, at);
        taken.at.copy(PALM).applyAxisAngle(AXIS, yaw).add(at);
        return Object.assign(taken, { yaw });
      }
      if (time > B.set + 0.1) return null;
      const { x, y, z } = floorOf(time, owner, floor);
      const reach = owner.deeds.last('reach');
      if (reach && time - reach.time < 1.2) return null;
      const flames = pulls(owner);
      const pull = flames.at(-1);
      if (pull && time - pull.time < 0.6) {
        const end = cordFor({ x, z, yaw: 0 }, time, owner, cord.at);
        cord.at.set(x + end.x, y + end.y, z + end.z);
        return Object.assign(cord, { yaw: owner.yaw });
      }
      const side = Math.round(owner.yaw / (Math.PI / 2)) * (Math.PI / 2);
      const [s, c] = [-Math.sin(side), -Math.cos(side)];
      const away = BASKET.half - ((owner.at.x - x) * s + (owner.at.z - z) * c);
      if (away > 1.15) return null;
      holding.at.set(owner.at.x + s * away, y + BASKET.high + 0.04, owner.at.z + c * away);
      holding.yaw = side;
      return holding;
    },
    squad({ time }, owner) {
      if (time > B.set + 1.3 && time < B.hand) return null;
      floorOf(time, owner, floor);
      return seats.map((seat, i) => {
        if (time >= B.hand) {
          const out = i % 2 ? 1 : -1;
          const yaw = doorYaw(time, owner);
          drawn(time - 0.12 - 0.05 * i, owner, seat.at);
          // Two of them ahead, where they are seen, until there is only room for one in the door, and two behind.
          const [side, back] = [out * (i < 2 ? 1.9 : 1.5), i < 2 ? mix(-1.5, 1.6, ramp(time, B.end - 0.85, B.end - 0.3)) : 1.2];
          seat.at.add(to.set(Math.cos(yaw) * side + Math.sin(yaw) * back, 0.3 + 0.2 * Math.sin(time * 3 + i), -Math.sin(yaw) * side + Math.cos(yaw) * back));
          return Object.assign(seat, { yaw, size: 1, pose: 'fly' as const, settled: ramp(time, B.hand, B.hand + 0.5) });
        }
        const inside = (i < 2 ? -0.42 : 0.42) * NEIGHBOURS[i % 2].size * 1.5;
        beside(i % 2, Math.min(time, B.set + 0.9), seat.at).add(to.set(inside, 0.02, 0.4));
        return Object.assign(seat, { yaw: bearing(seat.at, to.copy(floor)), size: 1, pose: 'stand' as const, settled: 1 - ramp(time, B.set + 0.45, B.set + 1.3) });
      });
    },
    leaves: (_cue, owner) => drawn(B.end, owner, new THREE.Vector3()),
    dispose() {
      scene.remove(singer);
      singer.visible = true;
      env.dispose();
      letters.dispose();
      light.dispose();
      flat.dispose();
      endings.dispose();
      scene.remove(endings.group);
      release(scene);
    },
  };
};
const AXIS = new THREE.Vector3(0, 1, 0);
/** Where the balloon was folded round them, in the metres of this place. */
const HOME: Anchor = { ...START, yaw: 0 };
