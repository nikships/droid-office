import * as THREE from 'three';
import type { Host } from '../../concert/act';
import { footprint, type Owner } from '../../concert/owner';
import { clamp01 } from '../../whitepill/stage/kit';
import type { Ex } from '../ex';
import { liftAt, type Mound } from '../hill/shape';
import type { Performance, Performer, Touch } from '../performer';
import { ramp, timeOfBar, timeOfBeat, type Cue } from '../score';
import { buildSeedling } from '../toys/seedling';
import { buildClods } from './clods';
import { bearing, heeded, homeward, SETTLED, type Heeded } from './heed';
import { land, on, STAGE, START, T } from './way';

/** Times its own size, the headliner is a hundred metres tall. */
export const GIANT = 56;
/** How far it leans over behind the crest, and where that has the middle of its globe from its feet, in its own sizes. */
const BOW = 0.45;
const REACH = new THREE.Vector3(0.06, 0.24, 0.97);
/** The same for the globe of `bow`, and for what its hands set down on the ground halfway to `plant`. */
const FOLDED = { up: 0.39, on: 0.84 };
const LAID = 0.74;
const HALFWAY = 0.5;
/** Metres from the owner to the middle of its globe once it is down in front of them. */
const NEAR = 37;
/** Metres ahead of them at which the little hill is set down, and at which the big one has its middle. */
const SET = 29;
const MIDDLE = 5;
/** How far it still slides on its knees once it is down. */
const SLIDE = 34;
/** How wide the new hill is, and how high over the sea its top. */
const WIDE = 56;
export const TOP = 25;
/** The little hill as it leaves the globe and as it touches the grass, times its own size. */
const [CARRIED, SMALL] = [0.42, 0.36];
/** Seconds the ground takes to come up. Any faster and it throws whoever is on it. */
export const GROWS = 3.1;
/** Up off the crest, down on its knees, both hands round the hill, and the hill out of the glass. */
const LEAPS = T.down + 0.12;
const LANDS = timeOfBeat(4 * 85 + 2);
const HOLDS = T.kneel - 0.02;
const LIFTS = T.kneel + 0.1;
/** When it straightens up again, and how long that takes. */
const UP = T.plant + 0.8;
const RISES = 1.9;
const BAR = timeOfBar(2) - timeOfBar(1);
/** How fast each of its stomps throws whoever stands on the meadow: up to their chest, over their head, and higher than a house. */
const THROWN = [6.8, 9, 12] as const;
/** Beside the giant, over the hill. */
const EX = on(54, -106, GIANT * 1.42);
/** On its knees behind the crest it has its chin on the brow: metres from the owner, to the right of where they look, and over the grass there. */
const FAR = 66;
const ASIDE = 16;
const CHIN = 12.7;
/** Where its hand comes down from there, back towards the middle and nearer to them, and how far that is lifted first, and out to its side. */
const SLAP = [-17.5, 4] as const;
const LIFTED = 25;
const OUT = 9;
/** Metres from the middle of its globe within which nobody flies while it is down with them. */
const ROUND = 20;
/** Metres it bounds over the crowd on its way round to whoever has turned away, and on its way down to them. */
const BOUND = 24;
const LEAP = 20;

/** The headliner behind the hill, and what it comes down to do, wherever the owner looks. */
export function buildPlanting(scene: THREE.Scene, performer: Performer, ex: Ex) {
  const seedling = buildSeedling();
  const group = new THREE.Group();
  const blows = [...T.stomps.slice(1), LANDS];
  const clods = buildClods(blows);
  group.add(seedling.hill, seedling.glass, seedling.clouds, clods.group);
  // Every place shares the one headliner, so its globe is only gone while this one draws.
  const globe = performer.group.getObjectByName('globe');
  let hollow = false;
  scene.onBeforeRender = () => {
    if (globe && hollow) globe.visible = false;
  };
  scene.onAfterRender = () => {
    if (globe) globe.visible = true;
  };

  const seen = footprint();
  const where = (owner: Owner | undefined, time: number, out: THREE.Vector3) => out.copy(owner?.trail.seen(time, seen)?.at ?? START);
  const vectors = (count: number) => Array.from({ length: count }, () => new THREE.Vector3());
  const [toward, spot, way, gaze, bowed, base, low, laid, brow, set, stood, knees] = vectors(12);
  const turn = new THREE.Quaternion();
  const struck = blows.map(() => new THREE.Vector3());
  const state = (): Heeded => ({ x: 0, z: 0, turn: 0, lag: 0 });
  const [now, then] = [state(), state()];
  /** Where they are and look, as far as it has caught up with them. Asked for several times a frame, and worked out once. */
  const known = { owner: undefined as Owner | undefined, time: Number.NaN, steps: -1 };
  const heed = (owner: Owner | undefined, time: number) => {
    const steps = owner?.trail.steps.length ?? 0;
    if (known.owner === owner && known.time === time && known.steps === steps) return now;
    Object.assign(known, { owner, time, steps });
    const planted = time > T.plant ? owner?.deeds.last('planted') : undefined;
    if (!planted) return heeded(owner, Math.min(time, SETTLED), now);
    // Nothing changes any more, and what it has done says it all.
    const { at, toward: to } = planted;
    const [x, z] = [at.x - to.x * SET, at.z - to.z * SET];
    return Object.assign(now, { x, z, turn: Math.atan2(-to.x, -to.z) - homeward(x, z), lag: 0 });
  };
  const palms: Touch[] = (['left', 'right'] as const).map((hand) => ({ hand, at: new THREE.Vector3(), amount: 0, grip: 0.35 }));
  /** Where the little hill touches the grass. */
  const landing = (owner: Owner) => {
    const at = heed(owner, T.plant);
    bearing(at, toward);
    set.set(at.x, 0, at.z).addScaledVector(toward, SET);
    return set.setY(land(set.x, set.z));
  };
  const mound: Mound = { at: { x: 0, z: 0 }, radius: WIDE, high: 0 };
  /** How far it is down behind the crest, and then right in front of them. */
  const leaning = (time: number) => ramp(time, T.stomps[0] + 0.15, T.stomps[1] - 0.25) * (1 - ramp(time, T.kneel, T.plant));
  const kneeling = (time: number) => ramp(time, LEAPS, LANDS) * (1 - ramp(time, UP, UP + RISES));
  /** How far the little hill has come from its globe to the ground. It is heavy, and takes a moment to come loose. */
  const carried = (time: number) => ramp(time, LIFTS, T.plant) ** 1.4;
  /** Behind the crest for whoever looks there, and as far off on the side they do look. */
  const stands = (at: Heeded, out: THREE.Vector3) => {
    out
      .copy(STAGE)
      .sub(spot.set(at.x, 0, at.z))
      .setY(0)
      .applyAxisAngle(Y, at.turn);
    out.x += at.x;
    out.z += at.z;
    return at.turn ? out.setY(THREE.MathUtils.lerp(STAGE.y, land(out.x, out.z), ramp(Math.abs(at.turn), 0, 0.5))) : out.setY(STAGE.y);
  };
  /** Over the brow. */
  const far = (at: Heeded, out: THREE.Vector3) => {
    bearing(at, toward);
    // On the crest it leaves room for the hand and the slide. Anywhere else both have it to themselves.
    const aside = ASIDE * (1 - 0.6 * ramp(Math.abs(at.turn), 0.2, 0.9));
    out.set(at.x + toward.x * FAR - toward.z * aside, 0, at.z + toward.z * FAR + toward.x * aside);
    return out.setY(land(out.x, out.z) + CHIN);
  };
  /** Where the hand comes down in front of that. */
  const slapped = (at: Heeded, out: THREE.Vector3) => {
    far(at, out);
    way.set(at.x - out.x, 0, at.z - out.z).normalize();
    out.x += way.z * SLAP[0] + way.x * SLAP[1];
    out.z += -way.x * SLAP[0] + way.z * SLAP[1];
    return out.setY(land(out.x, out.z));
  };
  /** The same for one of its blows. */
  const slap = (owner: Owner, time: number, out: THREE.Vector3) => {
    const deed = owner.deeds.last(`stomp-${T.stomps.indexOf(time)}`);
    return deed ? out.copy(deed.at) : slapped(heeded(owner, time, then), out);
  };
  /** Where its feet are while it is down with them. */
  const kneels = (at: Heeded, time: number, out: THREE.Vector3) => {
    bearing(at, toward);
    const off = THREE.MathUtils.lerp(NEAR + FOLDED.on * GIANT, SET + LAID * GIANT, carried(time)) + SLIDE * (1 - ramp(time, LANDS - 0.3, HOLDS));
    out.set(at.x + toward.x * off, 0, at.z + toward.z * off);
    const [x, z] = [at.x + toward.x * SET, at.z + toward.z * SET];
    // Its hands have to get to the ground, so where that falls away behind them it goes down with it.
    return out.setY(Math.min(land(x, z), land(out.x, out.z)) - 2);
  };
  const head = new THREE.Sphere();

  return {
    group,
    landing,
    slap,
    /** Its face while that is down with them, for whatever has to keep clear of it. */
    head,
    /** Where it kneels, and how much room it needs of whoever stands there, 0 to 1. */
    knees,
    room: (time: number, owner: Owner) => Math.max(kneeling(time), leaning(time) * ramp(Math.abs(heed(owner, time).turn), 0.25, 0.8)),
    /** What everybody on the meadow stares at, from the moment it leans in until it is back on its feet. */
    marvel({ time }: Cue) {
      const amount = Math.max(leaning(time), kneeling(time));
      return amount > 0 ? { at: head.center, amount } : undefined;
    },
    /** Says where all that is at this moment. */
    look({ time }: Cue, owner: Owner) {
      const at = heed(owner, time);
      const [lean, down] = [leaning(time), kneeling(time)];
      head.radius = ROUND * Math.max(lean, down);
      const center = stands(at, head.center);
      center.y += 0.75 * GIANT;
      center.lerp(far(at, bowed), lean);
      kneels(at, time, knees);
      const up = THREE.MathUtils.lerp(FOLDED.up, 0.58, carried(time));
      center.lerp(
        bowed
          .copy(knees)
          .addScaledVector(toward, -THREE.MathUtils.lerp(FOLDED.on, 0.72, carried(time)) * GIANT)
          .setY(knees.y + up * GIANT),
        down,
      );
    },
    /** What there is to see: its face, and then what it has in its hands, all the way to the ground. */
    focus({ time }: Cue, owner: Owner, out: THREE.Vector3) {
      const k = carried(time) * (1 - ramp(time, UP, UP + RISES));
      out.copy(head.center);
      return k > 0 ? out.lerp(landing(owner).setY(set.y + 7), 0.8 * k) : out;
    },
    /** The hill that comes up under the owner, or undefined before it does. Without an owner, under somebody who has only just come. */
    mound(cue: Cue, owner?: Owner): Mound | undefined {
      if (cue.time <= T.plant) return undefined;
      where(owner, T.plant, spot).addScaledVector(bearing(heed(owner, cue.time), toward), MIDDLE);
      mound.at.x = spot.x;
      mound.at.z = spot.z;
      mound.high = Math.max(13, TOP - land(spot.x, spot.z)) * ramp(cue.time, T.plant, T.plant + GROWS);
      return mound;
    },
    play(cue: Cue, owner: Owner, host: Host) {
      for (const [kind, time, strong] of [['knees', LANDS, 0.45], ['planted', T.plant, 0.8], ...T.stomps.map((time, i) => [`stomp-${i}`, time, 0.35 + 0.15 * i] as const)] as const) {
        if (cue.time < time || cue.time > time + 0.3 || owner.deeds.last(kind)) continue;
        const stomps = kind.startsWith('stomp');
        const at = kind === 'knees' ? kneels(heed(owner, LANDS), LANDS, base) : stomps ? slapped(heed(owner, time), base) : landing(owner);
        owner.deeds.note(kind, cue.time, at, toward);
        owner.body.shake(strong);
        host.sound(stomps ? 'stomp' : 'planted', stomps ? 1 : 0.4 + 0.75 * strong);
        // Only off the grass: nobody is shaken off a stair, a cloud or a net.
        const { x, y, z } = owner.at;
        if (!stomps || !owner.grounded || owner.body.riding || y > land(x, z) + 0.8) continue;
        owner.body.launch(owner.velocity.x, THROWN[Number(kind.slice(6))], owner.velocity.z);
      }
    },
    update(cue: Cue, owner: Owner) {
      const { time } = cue;
      const at = heed(owner, time);
      const [lean, down, moved] = [leaning(time), kneeling(time), carried(time)];
      // First it leans over the crest to whoever is there, wherever that puts its feet.
      far(at, brow);
      const turned = Math.atan2(at.x - brow.x, at.z - brow.z);
      const yaw = Math.atan2(-toward.x, -toward.z);
      stands(at, stood);
      base.copy(stood).lerp(spot.copy(REACH).multiplyScalar(-GIANT).applyAxisAngle(Y, turned).add(brow), lean);
      const { group: body } = performer;
      body.scale.setScalar(GIANT);
      body.rotation.set(BOW * lean * (1 - down), yaw + Math.atan2(Math.sin(turned - yaw), Math.cos(turned - yaw)) * lean * (1 - down), 0, 'YXZ');
      // Then it leaps, and comes down on its knees right in front of them.
      kneels(at, time, low);
      body.position.lerpVectors(base, low, down);
      body.position.y += BOUND * ramp(at.lag, 0.2, 1.3) * (1 - down) + LEAP * 4 * down * (1 - down);

      const taken = ramp(time, T.plant + 0.1, T.plant + 1.1);
      landing(owner);
      bearing(at, toward);
      // It has the hill in the middle of its globe until it takes that out.
      bowed
        .copy(low)
        .addScaledVector(toward, -FOLDED.on * GIANT)
        .setY(low.y + (FOLDED.up - 0.1) * GIANT);
      const size = GIANT * THREE.MathUtils.lerp(CARRIED, SMALL, moved);
      const hill = seedling.hill.position;
      // Out towards them first, clear of the glass, and then down.
      hill.lerpVectors(bowed, set, moved).addScaledVector(toward, -5 * Math.sin(moved * Math.PI));
      const grown = time > T.plant ? liftAt(mound, set.x, set.z) : 0;
      hill.y = THREE.MathUtils.lerp(bowed.y, set.y, moved) + grown - size * (0.05 * moved + 0.3 * taken);
      const spread = size * (1 + 1.3 * taken);
      seedling.hill.visible = time > LANDS && taken < 1;
      seedling.hill.scale.set(spread, size * (1 - 0.55 * taken + 0.16 * Math.sin(clamp01((time - T.plant) / 0.3) * Math.PI)), spread);
      // It lies as the ground lies.
      const slope = (x: number, z: number) => (land(set.x - x, set.z - z) - land(set.x + x, set.z + z)) / 12;
      seedling.hill.quaternion.setFromUnitVectors(Y, spot.set(slope(6, 0) * moved, 1, slope(0, 6) * moved).normalize()).multiply(turn.setFromAxisAngle(Y, yaw));

      // One hand on either side of it, under its edge. Once it stands they come up over its shoulders and press it down.
      const press = ramp(time, T.plant + 0.02, T.plant + 0.35);
      const wide = THREE.MathUtils.lerp(size * 0.5 + 0.02 * GIANT, 0.26 * size, press);
      const high = THREE.MathUtils.lerp(-0.1 * size + 0.05 * GIANT * moved, 0.34 * size * (1 - 0.8 * taken), press);
      const front = 0.24 * size * (1 - press);
      const holds = ramp(time, LANDS + 0.15, HOLDS) * (1 - ramp(time, UP - 0.1, UP + 0.6));
      // They come in from in front of the glass.
      const short = 12 * (1 - ramp(time, LANDS + 0.4, HOLDS));
      for (const [i, side] of [-1, 1].entries()) {
        palms[i].at.set(hill.x + toward.z * side * (wide + short) - toward.x * (front + short), hill.y + high, hill.z - toward.x * side * (wide + short) - toward.z * (front + short));
        palms[i].amount = holds;
        palms[i].grip = 0.3 * (1 - press);
      }
      // Until then one hand is on the hill, and comes up off it for the next blow.
      const lies = ramp(time, T.stomps[0] + 0.4, T.stomps[1] - 0.5) * (1 - ramp(time, T.down, LANDS - 0.3));
      if (lies > 0) {
        slapped(at, laid);
        for (const blow of T.stomps.slice(1)) {
          const lifted = ramp(time, blow - 1.05, blow - 0.35) * (1 - clamp01((time - blow + 0.24) / 0.24) ** 2);
          laid.y += LIFTED * lifted;
          laid.x -= OUT * lifted * Math.cos(turned);
          laid.z += OUT * lifted * Math.sin(turned);
        }
        palms[1].at.copy(laid);
        palms[1].amount = lies;
      }
      for (const [i, blow] of blows.entries()) {
        if (time < blow) continue;
        if (blow === LANDS) struck[i].copy(owner.deeds.last('knees')?.at ?? low);
        else slap(owner, blow, struck[i]);
      }
      clods.update(time, struck);

      gaze.copy(owner.eye);
      const energy = 1 - THREE.MathUtils.lerp(0.4 * lean, 0.8, down);
      const performance: Performance = { move: 'stomp', was: 'groove', blend: ramp(time, T.dance - BAR, T.dance - 0.6 * BAR) };
      if (time >= UP) Object.assign(performance, { was: 'plant', blend: ramp(time, UP, UP + RISES * 0.8) });
      else if (time >= LIFTS) Object.assign(performance, { move: 'plant', was: 'bow', blend: HALFWAY * moved + (1 - HALFWAY) * ramp(time, T.plant + 0.45, UP) });
      else if (time >= LEAPS) Object.assign(performance, { move: 'bow', was: 'kneel', blend: down });
      else if (lean > 0) Object.assign(performance, { move: 'kneel', was: 'stomp', blend: lean });
      performer.update(cue, { ...performance, energy, sun: 1, gaze, touch: palms });

      const open = ramp(time, LANDS + 0.1, HOLDS - 0.2) * (1 - ramp(time, UP + 0.3, UP + 1.2));
      hollow = open > 0.001;
      const round = performer.globe.radius * GIANT;
      seedling.glass.visible = hollow;
      seedling.glass.position.copy(performer.globe.center);
      seedling.glass.quaternion.copy(body.quaternion);
      seedling.glass.scale.setScalar(round);
      seedling.open(open);
      if (hollow && time < T.plant) seedling.hill.visible = true;
      else if (!hollow) seedling.hill.visible = false;
      seedling.clouds.position.copy(performer.globe.center);
      seedling.clouds.scale.setScalar(round * 0.8);
      seedling.free(time - LANDS - 0.35);

      ex.group.scale.setScalar(GIANT * 1.15);
      ex.group.position.copy(EX);
      ex.group.rotation.set(0, -0.35, 0);
      ex.update(cue, { mood: 'swoon', was: 'dance', blend: down, energy: 1 });
    },
    dispose() {
      if (globe) globe.visible = true;
      performer.group.rotation.order = 'XYZ';
      seedling.dispose();
      clods.dispose();
    },
  };
}
const Y = new THREE.Vector3(0, 1, 0);
