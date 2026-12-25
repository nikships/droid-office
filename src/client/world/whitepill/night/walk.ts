import * as THREE from 'three';
import type { Handle } from '../../concert/act';
import { bearing, footprint, lately, wrap, type Owner } from '../../concert/owner';
import type { Kit } from '../act';
import type { Move } from '../performer';
import { beatAt, envelope, ramp, timeOfBeat, type Cue } from '../score';
import { clamp01, mix } from '../stage/kit';
import { FALL, ROW } from './drawings';
import { coinAt, fireflies, HANDFULS, LOOSE, PALM, RING, type Stood } from './fireflies';
import { BELOW, buildLantern, held } from './lantern';
import { T } from './shot';
import { buildSleepers } from './sleepers';
import { stroller } from './stroll';

/** The crook is in the owner's hands from here. */
export const HANDED = T.universal + 0.75;
/** Metres from the feet to the middle of a drawing or a palm full of light. */
const CHEST = 1.35;

/**
 * Where it stands, from where they are and the way they go: radians to their left and metres off. `stays` is a moment
 * from which it lets them walk away from it, or up to it.
 */
type Stop = { at: number; turn: number; off: number; stays?: number };
const STOPS: readonly Stop[] = [
  { at: T.start - 1.3, turn: -0.26, off: 12 },
  { at: T.wake - 0.1, turn: -0.27, off: 2.7 },
  { at: T.wake + 0.7, turn: -0.12, off: 2.05, stays: T.wake + 0.6 },
  { at: T.dropped + 0.35, turn: -0.12, off: 2.05, stays: T.wake + 0.6 },
  { at: T.universal, turn: -0.3, off: 1.85 },
  { at: HANDED + 0.1, turn: -0.3, off: 1.85 },
  { at: T.income + 0.45, turn: 0.08, off: 6.2, stays: T.income },
  { at: T.charge - 0.1, turn: 0.08, off: 6.2, stays: T.income },
  { at: T.charge + 1.2, turn: 0.3, off: 2.9 },
  { at: T.kick, turn: 0.3, off: 2.9 },
];
/** What it does from each moment on. */
const DOES: readonly (readonly [from: number, move: Move])[] = [
  [-Infinity, 'carry'],
  [T.wake - 0.2, 'crouch'],
  [T.ending - 0.55, 'reach'],
  [T.dropped + 0.55, 'carry'],
  [HANDED + 0.05, 'walk'],
  [T.income + 0.1, 'reach'],
  [T.most - 0.1, 'point'],
  [T.charge, 'walk'],
  [T.charge + 1, 'idle'],
];

/** [when it starts to form, which drawing, how long it takes, radians to the left of the way they go]. */
const SCRIPT: readonly (readonly [from: number, row: number, takes: number, turn: number])[] = [
  [T.start - 3, LOOSE, 0.1, 0],
  [T.start - 1.1, ROW.eye, 0.9, 0.3],
  [T.folding - 0.1, ROW.socks, 0.8, 0.36],
  [T.wake + 0.1, PALM, 0.9, 0],
  [T.ending - 0.75, ROW.end, 0.8, 0.06],
  [T.dropped - 0.2, ROW.start, 0.75, 0.06],
  [T.high - 0.15, ROW.coins, 1, 0],
  [T.most - 0.35, ROW.bell, 1.1, 0.08],
  [T.charge, RING, 0.9, 0],
];
/** Every hand clap up to the bang, which has the kick to itself. */
const CLAPS = Array.from({ length: 80 }, (_, i) => Math.ceil(beatAt(T.start)) + i)
  .filter((beat) => beat % 2 === 1)
  .map(timeOfBeat)
  .filter((time) => time > T.start && time < T.kick - 0.1);

export type Lamp = { at: THREE.Vector3; color: THREE.Color; reach: number };

/** The headliner comes out of the dark with a light, shows them what is in it, and gives it to them. */
export function buildWalk(kit: Kit, lights: readonly Lamp[], lamp: THREE.PointLight, land: (x: number, z: number) => number) {
  const { soft } = kit;
  const flies = fireflies(soft);
  const lantern = buildLantern();
  const sleepers = buildSleepers(kit.colony.height);
  const group = new THREE.Group();
  group.add(flies.points, lantern.group, sleepers.mesh);

  const print = footprint();
  const { middle, at: stroll } = stroller();
  const spot = new THREE.Vector3();
  const other = new THREE.Vector3();
  const gaze = new THREE.Vector3();
  const palm = new THREE.Vector3();
  const to = new THREE.Vector3();
  const [its, theirs, now] = [held(), held(), held()];
  const stood: [Stood, Stood] = [
    { at: new THREE.Vector3(), yaw: 0, began: 0 },
    { at: new THREE.Vector3(), yaw: 0, began: 0 },
  ];
  const home: [THREE.Vector4, THREE.Vector4] = [new THREE.Vector4(), new THREE.Vector4()];
  const waves: [THREE.Vector4, THREE.Vector4] = [new THREE.Vector4(), new THREE.Vector4()];
  const handle: Handle = { grip: 'hold', at: new THREE.Vector3(), yaw: 0, apart: 0, upright: new THREE.Vector3(), works: true };

  function stop({ turn, off, stays }: Stop, time: number, owner: Owner, out: THREE.Vector3) {
    const a = stroll(stays === undefined ? time : Math.min(time, stays), owner) + turn;
    return out.set(middle.x - Math.sin(a) * off, 0, middle.z - Math.cos(a) * off);
  }
  function standsAt(time: number, owner: Owner, out: THREE.Vector3) {
    let i = 0;
    while (i < STOPS.length - 2 && time >= STOPS[i + 1].at) i++;
    const [a, b] = [STOPS[i], STOPS[i + 1]];
    stop(a, time, owner, out);
    const k = ramp(time, a.at, b.at);
    return k > 0 ? out.lerp(stop(b, time, owner, other), k) : out;
  }
  const beside = { yaw: 0, speed: 0 };
  function walks(time: number, owner: Owner) {
    standsAt(time - 0.15, owner, spot);
    const [x, z] = [spot.x, spot.z];
    standsAt(time, owner, spot);
    const [dx, dz] = [(spot.x - x) / 0.15, (spot.z - z) / 0.15];
    spot.y = land(spot.x, spot.z);
    beside.speed = ramp(Math.hypot(dx, dz), 0.35, 1.6);
    const facing = bearing(spot, owner.at) + Math.PI;
    // It looks at them sooner than where it is going, unless it is going away.
    beside.yaw = facing + wrap(Math.atan2(dx, dz) - facing) * beside.speed * ramp(Math.hypot(dx, dz), 0.6, 2.4);
    return beside;
  }
  /** The way they were going when something began to be drawn, and where. It stands there for as long as it lasts. */
  function stand(out: Stood, i: number, owner: Owner) {
    const [began, , , turn] = SCRIPT[i];
    // Before they came down here they were in the top of a tree.
    const came = owner.deeds.last('drop')?.time ?? Number.POSITIVE_INFINITY;
    const step = owner.trail.seen(Math.min(Math.max(began, came), owner.trail.steps.at(-1)?.time ?? began), print);
    out.at.copy(step?.at ?? owner.at);
    out.at.y = land(out.at.x, out.at.z);
    out.yaw = (step?.way ?? 0) + turn;
    out.began = began;
    return out;
  }
  const scripted = (time: number) => {
    let i = 0;
    while (i < SCRIPT.length - 1 && time >= SCRIPT[i + 1][0]) i++;
    return i;
  };
  const lifted = (time: number, { deeds }: Owner) => {
    const since = time - (deeds.last('lift')?.time ?? -9);
    return envelope(since, 0, 0.16, 0.5, 1);
  };
  /** Where their own two hands have it: ahead and to the right, leaning away, a moment behind the way they turn. */
  function carried(time: number, owner: Owner) {
    let lag = 0;
    lately(time, 0.22, (then, weight) => {
      lag += weight * wrap((owner.trail.seen(then, print)?.yaw ?? owner.yaw) - owner.yaw);
    });
    const yaw = owner.yaw + lag * 0.6;
    const [ax, az] = [-Math.sin(yaw), -Math.cos(yaw)];
    const up = lifted(time, owner);
    const { size } = owner;
    theirs.hand.set(owner.eye.x + (ax * 0.44 - az * 0.2) * size, owner.eye.y - (0.31 - 0.13 * up) * size, owner.eye.z + (az * 0.44 + ax * 0.2) * size);
    const [ahead, across] = [0.46 - 0.2 * up, 0.3 + lag * 0.5];
    theirs.up.set(ax * ahead - az * across, 1, az * ahead + ax * across).normalize();
    theirs.yaw = yaw;
    return theirs;
  }
  const given = (time: number) => ramp(time, HANDED - 0.5, HANDED);
  /** When each handful of fireflies was called: one for every clap, every other step, every jump and every time they lift the light. */
  function calls(time: number, { deeds }: Owner) {
    const own = deeds.log.filter(({ kind, time: at }, i) => at < T.kick && (kind === 'jump' || kind === 'throw' || kind === 'lift' || (kind === 'step' && i % 2 === 0))).map((deed) => deed.time);
    return [...CLAPS.filter((clap) => clap <= time), ...own].sort((a, b) => a - b).slice(0, HANDFULS);
  }

  return {
    group,
    spot,
    claps: CLAPS,
    /** Has it where it stands at this moment. */
    walks,
    focus(time: number, owner: Owner, out: THREE.Vector3) {
      walks(time, owner);
      const [, row, , turn] = SCRIPT[scripted(time)];
      out.copy(spot).y += time > T.wake && time < T.dropped ? 1.15 : 1.5;
      if (row < 0 || turn === 0) return out;
      stroll(time, owner);
      const a = stand(stood[1], scripted(time), owner).yaw;
      return out.lerp(to.set(stood[1].at.x - Math.sin(a) * 3.4, spot.y + 1.9, stood[1].at.z - Math.cos(a) * 3.4), 0.42);
    },
    handle(time: number, owner: Owner): Handle | null {
      if (time < HANDED - 0.2 || time > T.kick - 0.05) return null;
      const { hand, up, yaw } = carried(time, owner);
      handle.at.copy(hand);
      (handle.upright as THREE.Vector3).copy(up);
      handle.yaw = yaw;
      return handle;
    },
    press({ time }: Cue, owner: Owner) {
      if (time < HANDED || time > T.kick - 0.6) return false;
      if (time - (owner.deeds.last('lift')?.time ?? -9) > 0.6) {
        owner.deeds.note('lift', time, owner.at);
        kit.host.sound('squeak', 0.35);
        kit.host.sound('rustle', 0.6);
      }
      return true;
    },
    play({ time }: Cue, owner: Owner, dt: number) {
      if (time >= HANDED && time - dt < HANDED) kit.host.sound('click', 0.8);
      if (time < T.high + 0.6 || time > T.most + 0.3) return;
      const began = SCRIPT.find(([, row]) => row === ROW.coins)![0];
      stand(stood[1], scripted(began), owner);
      const coin = coinAt(time - began, owner.eye.x - stood[1].at.x, owner.eye.y - 0.35 - stood[1].at.y, owner.eye.z - stood[1].at.z, 0.7);
      const last = owner.deeds.last('coin');
      if (coin < 0 || (last?.strength === coin && time - last.time < FALL.high / FALL.speed / 2)) return;
      owner.deeds.note('coin', time, owner.at, undefined, coin);
      kit.host.sound('coin', 0.5);
    },
    update(cue: Cue, owner: Owner, pixels: number) {
      const { time } = cue;
      const { yaw, speed } = walks(time, owner);
      const charge = ramp(time, T.charge, T.kick - 0.1);
      const singer = kit.performer.group;
      singer.scale.setScalar(1);
      singer.position.copy(spot);
      singer.rotation.set(0, yaw, 0);
      let n = DOES.length - 1;
      while (time < DOES[n][0]) n--;
      const [since, move] = DOES[n];
      const was = DOES[Math.max(0, n - 1)][1];
      // It looks at them, at what it has in its hand, and then up, to where they are about to be.
      gaze.copy(owner.eye);
      if (palm.lengthSq()) gaze.lerp(palm, envelope(time, T.wake + 0.5, T.wake + 0.9, T.ending - 0.9, T.ending - 0.5));
      gaze.lerp(to.copy(owner.eye).setY(owner.eye.y + 14), ramp(time, T.charge + 0.2, T.kick - 0.3));
      const striding = move === 'carry' || move === 'walk' ? 0 : ramp(speed, 0.3, 0.9);
      const standing = move === 'walk' ? 1 - ramp(speed, 0.05, 0.5) : 0;
      kit.performer.update(cue, {
        move,
        was,
        blend: clamp01((time - since) / 0.6),
        energy: move === 'carry' ? speed : 0.8,
        gaze,
        sing: true,
        over: striding ? { move: 'walk', most: striding } : { move: 'idle', most: standing },
      });

      // Upright in its hand, or standing in the ground beside it while it kneels.
      const planted = envelope(time, T.wake - 0.15, T.wake + 0.35, T.dropped + 0.5, T.dropped + 1);
      const [sx, sz] = [Math.sin(yaw), Math.cos(yaw)];
      its.hand.copy(kit.performer.pill);
      its.hand.lerp(to.set(spot.x + sx * 0.3 + sz * 0.62, spot.y + BELOW - 0.04, spot.z + sz * 0.3 - sx * 0.62), planted);
      its.up.set(sx * 0.05, 1, sz * 0.05).normalize();
      its.yaw = yaw + Math.PI;
      const k = given(time);
      carried(time, owner);
      now.hand.lerpVectors(its.hand, theirs.hand, k).y += 0.12 * Math.sin(k * Math.PI);
      now.up.lerpVectors(its.up, theirs.up, k).normalize();
      now.yaw = its.yaw + wrap(theirs.yaw - its.yaw) * k;
      const flicker = 0.9 + 0.1 * Math.sin(time * 9) * Math.sin(time * 5.3);
      const lit = (flicker + 0.35 * lifted(time, owner)) * (1 - ramp(time, T.kick - 0.55, T.kick - 0.15));
      lantern.update(now, time, lit, mix(speed, Math.min(1, Math.hypot(owner.velocity.x, owner.velocity.z) / 5) + lifted(time, owner), k));

      // Its open right hand, which has the light in it that they are shown.
      palm.copy(kit.performer.pill);
      palm.y += 0.06;
      const i = scripted(time);
      const [began, row, takes] = SCRIPT[i];
      const from = SCRIPT[Math.max(0, i - 1)][1];
      const drawn = clamp01((time - began) / takes);
      stand(stood[0], Math.max(0, i - 1), owner);
      stand(stood[1], i, owner);
      const { eye, ahead, size } = owner;
      const own = ramp(time, HANDED, HANDED + 0.8);
      for (const [n, at] of home.entries()) {
        const s = n ? 1 : -1;
        to.copy(eye).add(gaze.set(-ahead.z * 0.27 * s + ahead.x * 0.5, -0.42, ahead.x * 0.27 * s + ahead.z * 0.5).multiplyScalar(size));
        to.lerp(lantern.flame, own);
        at.set(to.x, to.y, to.z, mix(0.3, 0.26, own));
      }
      middle.copy(owner.at).setY(land(owner.at.x, owner.at.z));
      const clap = CLAPS.findLast((at) => at <= time) ?? -9;
      waves[0].set(owner.at.x, owner.at.z, 0.5 + 17 * (time - clap), 0.8 * Math.exp(-1.5 * (time - clap)));
      const did = owner.deeds.log.findLast(({ kind }) => kind === 'land' || kind === 'jump' || kind === 'throw' || kind === 'lift');
      if (did) waves[1].set(did.at.x, did.at.z, 14 * (time - did.time), Math.exp(-1.1 * (time - did.time)));
      else waves[1].setW(0);
      sleepers.update(time, owner.at, waves[1], ramp(time, T.start - 1.6, T.start - 0.8) * (1 - charge));
      const called = calls(time, owner);
      flies.update(cue, { from, to: row, k: drawn, stood }, { middle, eye, palm, home }, called, waves, 1 - charge, ramp(time, T.start - 1.6, T.start - 0.8) * (1 + 1.2 * charge), pixels);

      // The lantern, what they have gathered, and the drawing.
      const { flame } = lantern;
      lights[0].at.copy(flame);
      lights[0].reach = 11;
      lights[0].color.setRGB(1.7, 0.86, 0.32).multiplyScalar(lit);
      const gathered = Math.min(1, called.length / 14);
      lights[1].at.copy(owner.at).y += mix(1, 0.5, charge);
      lights[1].reach = mix(5, 10, charge);
      lights[1].color.setRGB(1, 0.62, 0.24).multiplyScalar(0.12 + 0.35 * gathered + 2.4 * charge);
      const a = stood[1].yaw;
      const out = row === ROW.bell ? 5 : row >= 0 && SCRIPT[i][3] ? 3 : 0;
      lights[2].at.set(stood[1].at.x - Math.sin(a) * out, stood[1].at.y + CHEST, stood[1].at.z - Math.cos(a) * out);
      if (row === PALM) lights[2].at.copy(palm);
      lights[2].reach = row === PALM ? 3 : 7;
      lights[2].color
        .copy(flies.tint(from))
        .lerp(flies.tint(row), drawn)
        .multiplyScalar(row === LOOSE ? 0 : 0.5);
      // A light as near the glass as this one would bleach the hand that holds it.
      lamp.position.copy(flame).add(
        to
          .copy(k > 0.5 ? spot : eye)
          .setY(flame.y + 0.1)
          .sub(flame)
          .setLength(0.35),
      );
      lamp.color.set('#ffb765');
      lamp.distance = 14;
      lamp.decay = 1.7;
      lamp.intensity = 0.9 * lit + 1.5 * charge;
    },
  };
}
export type Walk = ReturnType<typeof buildWalk>;
