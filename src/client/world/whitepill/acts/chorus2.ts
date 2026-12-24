import * as THREE from 'three';
import type { Handle, Spot } from '../../concert/act';
import { bearing, footprint, lately, type Owner } from '../../concert/owner';
import type { Venue } from '../../concert/venue';
import { look, PALETTE, release, type MakeAct } from '../act';
import { heaveAt, type Heave } from '../colony/heave';
import { buildAudience, WORDS } from '../night/audience';
import { buildBlast } from '../night/blast';
import { ROW } from '../night/drawings';
import { fireflies, HANDFULS, HIGH, LOOSE, RING, ROUND } from '../night/fireflies';
import { buildLantern, HUNG } from '../night/lantern';
import { measure } from '../night/palms';
import { buildShells } from '../night/shells';
import { height, T, topOf } from '../night/shot';
import { answers } from '../pyro/answer';
import { beatAt, envelope, ramp, timeOfBeat, type Cue } from '../score';
import { clamp01, mix, pop, reflections } from '../stage/kit';
import { buildOverhead } from '../stage/overhead';

/** Against its own size: standing up out of the field, and then with its arms over its head. */
const GIANT = 36;
const TALLEST = 44;
/** Metres from the middle of the field that they can wander in the dark. */
const WANDER = 26;
/** Metres over the wheat that they are when the last place lets go of them, and how fast they sink into it from the top. */
const ABOVE = 2.5;
const SINKS = 3.6;
/** Metres between the two of them, and how far to one side of the way they go it walks. The drawing keeps to the other. */
const NEAR = 2.9;
const ASIDE = 0.44;
const BEYOND = 0.3;
/** How fast the bang runs out over the field. */
const SPREAD = 330;
/** The heart: metres beyond the hands, over them, and from its middle to either side. */
const HEART = { away: 64, up: 26, size: 72, close: 38 };
const UP = new THREE.Vector3(0, 1, 0);

/** [when it starts to form, which drawing, how long it takes]. */
const SCRIPT: readonly (readonly [from: number, row: number, takes: number])[] = [
  [T.start - 2, LOOSE, 0.1],
  [T.start - 0.2, ROW.eye, 1],
  [T.folding, ROW.socks, 0.9],
  [T.wake + 0.15, ROW.end, 1],
  [T.dropped - 0.25, ROW.start, 0.9],
  [T.universal, ROW.coin, 1.1],
  [T.most - 0.25, ROW.bell, 1.3],
  [T.charge, RING, 0.9],
];
/** Every hand clap up to the bang, which has the kick to itself. */
const CLAPS = Array.from({ length: 80 }, (_, i) => Math.ceil(beatAt(T.start)) + i)
  .filter((beat) => beat % 2 === 1)
  .map(timeOfBeat)
  .filter((time) => time > T.start && time < T.kick - 0.1);

/** Shells burst twice a beat round them while they fall, and once a beat round its hands. */
const SHELLS = Array.from({ length: 60 }, (_, i) => timeOfBeat(Math.ceil(beatAt(T.drop) * 2) / 2 + i / 2)).filter((time, i) => time > T.drop + 0.25 && (time < T.still - 0.2 || i % 2 === 0) && time < T.end + 0.5);

/** It crosses in front of them at "Universal", so that no two lines are sung from the same side. 1 is on their right, -1 on their left. */
const side = (time: number) => 1 - 2 * ramp(time, T.universal - 0.5, T.universal + 1.3);
/** Metres away: out of the dark, then close for "babe", then room for the last drawing. */
const away = (time: number) => NEAR + 12 * (1 - ramp(time, T.start - 0.5, T.wake)) - 0.8 * envelope(time, T.wake - 0.6, T.wake + 0.4, T.dropped - 0.4, T.dropped + 0.6) + 0.7 * ramp(time, T.most - 0.8, T.most + 0.4);

/** Alone in the dark with one lantern, then all at once two hundred metres over it. */
export const chorus2: MakeAct = (kit) => {
  const { soft, host } = kit;
  const scene = new THREE.Scene();
  const env = reflections(host.renderer, { sky: '#101a3c', horizon: '#3a2f63', ground: '#1a1428', key: '#b9cdf5', strength: 0.35 });
  scene.environment = env.texture;
  scene.fog = kit.colony.fog;
  const pixels = () => host.remaster.sizes().render.height;
  const flies = fireflies(soft);
  const lantern = buildLantern();
  const audience = buildAudience(soft);
  const blast = buildBlast(soft);
  const overhead = buildOverhead(soft ? 4000 : 9000, host.workers.length ? host.workers.map(({ color }) => color) : [PALETTE.poppy, PALETTE.sky, PALETTE.wheat]);
  const shells = buildShells(soft, kit.colony.noise);
  const lamp = new THREE.PointLight('#ffb765', 0, 14, 1.7);
  scene.add(shells.group, flies.points, lantern.group, audience.points, blast.group, overhead.points, lamp);
  const palms = measure(kit.performer);
  const singer = kit.performer.group;
  const grade = look({ bloom: 0.7, bloomThreshold: 1.05, vignette: 0.42, saturation: 1.1 });

  const print = footprint();
  const middle = new THREE.Vector3();
  const drift = new THREE.Vector3();
  const spot = new THREE.Vector3();
  const gaze = new THREE.Vector3();
  const to = new THREE.Vector3();
  const heave = { x: 0, z: 0, width: 7, rings: [{ radius: 0, height: 0 }] } satisfies Heave;
  const lights = Array.from({ length: 3 }, () => ({ at: new THREE.Vector3(), color: new THREE.Color(), reach: 1 }));
  const hands: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
  const waves: [THREE.Vector4, THREE.Vector4] = [new THREE.Vector4(), new THREE.Vector4()];
  const flash = new THREE.Color();
  const burst = new THREE.Color();
  const venue: Venue = { ground: () => 0, lens: 62 };
  const bounds = { x: 0, z: 0, radius: WANDER };

  /** Where they have been over the last half second, evened out, and how fast they were going. A stride does not shake it. */
  function stroll(time: number, { at, trail }: Owner, over = 0.5) {
    middle.set(0, 0, 0);
    drift.set(0, 0, 0);
    let way = 0;
    lately(time, over, (then, weight, change) => {
      const step = trail.seen(then, print);
      middle.addScaledVector(step?.at ?? at, weight);
      drift.addScaledVector(step?.at ?? at, change);
      way += weight * (step?.way ?? 0);
    });
    middle.addScaledVector(drift, over / 2);
    return way;
  }
  /** The way they were going when something began to be drawn. It stands there for as long as it lasts. */
  const faced = (time: number, { trail }: Owner) => (trail.seen(time, print)?.way ?? 0) + BEYOND * Math.sign(side(time + 1));

  /** Where they were shot up from, and the top of the shot. */
  const shot = { foot: new THREE.Vector3(), from: new THREE.Vector3(), yaw: 0 };
  function fired(owner: Owner) {
    const { at } = owner.deeds.last('fired') ?? owner;
    shot.foot.set(at.x, kit.colony.height(at.x, at.z), at.z);
    shot.from.copy(shot.foot);
    shot.from.y += topOf(soft) + 1.4;
    // The words are written for whichever way they look when they stop.
    const turned = owner.deeds.last('turned');
    shot.yaw = turned?.strength ?? owner.yaw;
    if (turned) shot.from.set(turned.at.x, turned.at.y + 1.4, turned.at.z);
    return shot;
  }
  const caught = ({ deeds }: Owner) => deeds.all('land').find(({ time }) => time > T.drop + 0.3);

  const giant = { x: 0, y: 0, z: 0, yaw: 0, scale: 1, raised: 0, middle: { x: 0, z: 0 } };
  /** The headliner once it has stood up: always with its hands under them, and still from the moment they land. */
  function stands(time: number, owner: Owner) {
    const { yaw } = fired(owner);
    const landed = caught(owner);
    const at = landed && time > landed.time ? landed.time : time;
    stroll(at, owner, 0.3);
    const lift = ramp(time, T.lift, T.held);
    const scale = mix(1, GIANT, pop(clamp01((time - T.pill + 0.1) / 1.9))) + (TALLEST - GIANT) * lift;
    const wrists = palms.wrists(lift);
    const out = (wrists.z + palms.middle) * scale;
    const give = landed && time > landed.time ? 1.1 * Math.sin(Math.min(1, (time - landed.time) / 0.9) * Math.PI) * (soft ? 0.3 : 1) : 0;
    giant.middle.x = middle.x;
    giant.middle.z = middle.z;
    giant.x = middle.x - Math.sin(yaw) * out;
    giant.z = middle.z - Math.cos(yaw) * out;
    // It is left where it stood by the bang, and walks to where they will come down.
    const left = owner.deeds.last('left');
    if (left) {
      const there = ramp(time, T.kick + 0.5, T.pill);
      giant.x = mix(left.at.x, giant.x, there);
      giant.z = mix(left.at.z, giant.z, there);
    }
    giant.y = kit.colony.height(giant.x, giant.z) - give;
    return Object.assign(giant, { yaw, scale, raised: lift });
  }
  /** The floor its hands make at a point in the world. */
  function handsAt(x: number, z: number) {
    const { scale, yaw } = giant;
    const [dx, dz] = [(x - giant.x) / scale, (z - giant.z) / scale];
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    const wrists = palms.wrists(giant.raised);
    return giant.y + (wrists.y + palms.floor(dx * c - dz * s, dx * s + dz * c - wrists.z)) * scale;
  }
  function heaved(time: number, owner: Owner) {
    const { at } = time < T.kick ? owner : { at: fired(owner).foot };
    heave.x = at.x;
    heave.z = at.z;
    const [ring] = heave.rings;
    // It goes down first, as anything does that is about to jump.
    if (time < T.kick) {
      heave.width = 7;
      ring.radius = 0;
      ring.height = -(soft ? 0.3 : 0.75) * ramp(time, T.kick - 0.75, T.kick - 0.12);
    } else {
      heave.width = 26;
      ring.radius = 150 * (time - T.kick);
      // Never faster than the owner, who is on top of it.
      ring.height = Math.min((soft ? 1.5 : 6) * (1 - ramp(time, T.kick + 0.6, T.kick + 1.6)), 0.6 * height(time, soft) - (soft ? 0.3 : 0.75));
    }
    return heave;
  }
  const land = (x: number, z: number) => kit.colony.height(x, z) + heaveAt(heave, x, z);

  const beside = { yaw: 0, speed: 0 };
  /** The headliner at their own size: out of the dark to them, and then wherever they go. */
  function walks({ time }: Cue, owner: Owner) {
    const way = stroll(time, owner);
    const speed = Math.hypot(drift.x, drift.z);
    const coming = 1 - ramp(time, T.start - 0.5, T.wake);
    const a = way - ASIDE * side(time) * (1 - 0.55 * coming);
    const off = away(time);
    spot.set(middle.x - Math.sin(a) * off, 0, middle.z - Math.cos(a) * off);
    spot.y = land(spot.x, spot.z);
    const going = ramp(speed, 0.4, 2.2);
    const along = Math.atan2(drift.x, drift.z);
    const crossing = envelope(time, T.universal - 0.5, T.universal - 0.1, T.universal + 0.8, T.universal + 1.3);
    const facing = bearing(spot, owner.at) + Math.PI;
    beside.yaw = facing + Math.atan2(Math.sin(along - facing), Math.cos(along - facing)) * 0.75 * going * (1 - coming) - 0.7 * crossing;
    beside.speed = Math.max(going, coming > 0 ? 0.85 * envelope(time, T.start - 0.6, T.start, T.wake - 0.5, T.wake + 0.1) : 0, 0.6 * crossing);
    return beside;
  }
  /** When each handful of fireflies was called: one for every clap, every other step, and every jump. */
  function calls(time: number, { deeds }: Owner) {
    const own = deeds.log.filter(({ kind, time: at }, i) => at < T.kick && (kind === 'jump' || kind === 'throw' || (kind === 'step' && i % 2 === 0))).map((deed) => deed.time);
    return [...CLAPS.filter((clap) => clap <= time), ...own].sort((a, b) => a - b).slice(0, HANDFULS);
  }
  const heartAt = new THREE.Vector3();
  /** As wide as the sky behind its head. It comes to meet them as they are lifted, until they can see all of it at once. */
  function heart(time: number, owner: Owner) {
    const { yaw, middle: under } = stands(time, owner);
    const near = ramp(time, T.lift, T.held);
    const wrists = palms.wrists(1);
    const top = kit.colony.height(giant.x, giant.z) + wrists.y * TALLEST;
    const off = mix(HEART.away, 50, near);
    heartAt.set(under.x - Math.sin(yaw) * off, mix(wrists.y * GIANT + HEART.up, top + 7, near), under.z - Math.cos(yaw) * off);
    return heartAt;
  }

  function quiet(cue: Cue, owner: Owner) {
    const { time } = cue;
    const { yaw, speed } = walks(cue, owner);
    const charge = ramp(time, T.charge, T.kick - 0.1);
    singer.scale.setScalar(1);
    singer.position.copy(spot);
    singer.rotation.set(0, yaw, 0);
    // It looks at them, or at whatever has caught their eye. Before the bang it looks up, to where they are about to be.
    to.copy(spot)
      .setY(spot.y + 1.6)
      .sub(owner.eye)
      .normalize();
    gaze.copy(owner.eye).addScaledVector(owner.ahead, 9);
    gaze.lerp(owner.eye, ramp(to.dot(owner.ahead), 0.72, 0.93));
    gaze.lerp(to.copy(owner.eye).setY(owner.eye.y + 14), ramp(time, T.charge + 0.2, T.kick - 0.3));
    kit.performer.update(cue, { move: 'carry', energy: speed, gaze, sing: true });
    const lit = (0.9 + 0.1 * Math.sin(time * 9) * Math.sin(time * 5.3)) * (1 - ramp(time, T.kick - 0.55, T.kick - 0.15));
    lantern.update(kit.performer.pill, time, lit, speed, 1);

    let i = 0;
    while (i < SCRIPT.length - 1 && time >= SCRIPT[i + 1][0]) i++;
    const [began, row, takes] = SCRIPT[i];
    const [since, from] = SCRIPT[Math.max(0, i - 1)];
    const k = clamp01((time - began) / takes);
    const { eye, ahead, size } = owner;
    for (const [n, hand] of hands.entries()) {
      const side = n ? 1 : -1;
      hand.copy(eye).add(to.set(-ahead.z * 0.27 * side + ahead.x * 0.5, -0.42, ahead.x * 0.27 * side + ahead.z * 0.5).multiplyScalar(size));
    }
    stroll(time, owner, 0.9);
    middle.y = land(middle.x, middle.z);
    const clap = CLAPS.findLast((at) => at <= time) ?? -9;
    waves[0].set(owner.at.x, owner.at.z, 0.5 + 17 * (time - clap), 0.9 * Math.exp(-1.5 * (time - clap)));
    const own = owner.deeds.log.findLast(({ kind }) => kind === 'land' || kind === 'jump' || kind === 'throw');
    if (own) waves[1].set(own.at.x, own.at.z, 14 * (time - own.time), Math.exp(-1.3 * (time - own.time)));
    else waves[1].setW(0);
    flies.update(time, { from, to: row, k, faces: [faced(since, owner), faced(began, owner)] }, middle, hands, calls(time, owner), waves, 1 - charge, ramp(time, T.start - 1, T.start) * (1 + 1.2 * charge), pixels());

    // The lantern, their own fireflies, and the drawing.
    const flame = to.copy(kit.performer.pill).setY(kit.performer.pill.y - HUNG);
    lights[0].at.copy(flame);
    lights[0].reach = 13;
    lights[0].color.setRGB(1.7, 0.86, 0.32).multiplyScalar(lit);
    const gathered = Math.min(1, calls(time, owner).length / 14);
    lights[1].at.copy(owner.at).y += mix(1, 0.5, charge);
    lights[1].reach = mix(5, 10, charge);
    lights[1].color.setRGB(1, 0.62, 0.24).multiplyScalar(0.12 + 0.55 * gathered + 2.4 * charge);
    lights[2].at.copy(middle).y += HIGH;
    lights[2].reach = ROUND * 2.1;
    lights[2].color.copy(flies.tint(from)).lerp(flies.tint(row), k).multiplyScalar(0.55);
    // A light as near the glass as this one would bleach the hand that holds it.
    lamp.position.copy(flame).add(to.copy(owner.eye).sub(flame).setLength(0.35));
    lamp.color.set('#ffb765');
    lamp.distance = 14;
    lamp.decay = 1.7;
    lamp.intensity = 0.9 * lit + 1.5 * charge;
  }

  function sky(cue: Cue, owner: Owner) {
    const { time } = cue;
    const { foot, from, yaw } = fired(owner);
    const reached = Math.max(0, (time - T.kick - 0.12) * SPREAD);
    audience.update(
      time,
      cue.beat,
      {
        from,
        yaw,
        reached,
        written: ramp(time, T.im - 0.55, T.white + 0.1),
        risen: ramp(time, T.love - 0.35, T.still + 1),
        heart: { at: heart(time, owner), size: mix(HEART.size, HEART.close, ramp(time, T.lift, T.held)) * (1 + (soft ? 0.01 : 0.05) * cue.kick) },
        glow: 1,
      },
      pixels(),
    );
    flash.setRGB(1, 0.55, 0.2).multiplyScalar(2.5 * envelope(time, T.kick - 0.01, T.kick, T.kick + 0.1, T.kick + 0.9));
    const speed = Math.abs(owner.velocity.y);
    shells.update(time, owner.deeds.all('shell'), pixels());
    flash.add(burst.setRGB(0, 0, 0));
    for (let n = 0; n < 3; n++) {
      const at = shells.light(time, n, burst);
      lights[n].reach = 150;
      if (!at) {
        lights[n].color.setRGB(0, 0, 0);
        continue;
      }
      lights[n].at.copy(at);
      lights[n].color.copy(burst).multiplyScalar(1.6);
      if (n) continue;
      lamp.position.copy(at);
      lamp.color.copy(burst);
      flash.add(burst.multiplyScalar(0.8));
    }
    lamp.distance = 160;
    lamp.decay = 1;
    lamp.intensity = shells.group.visible ? 60 : 0;
    blast.update(time, foot, height(time, soft), time < T.drop ? speed : 0.55 * speed * (caught(owner) ? 0 : 1), flash, pixels());
    flies.points.visible = lantern.group.visible = false;

    const { x, y, z, scale } = stands(time, owner);
    singer.scale.setScalar(scale);
    singer.position.set(x, y, z);
    singer.rotation.set(0, yaw, 0);
    kit.performer.update(cue, { move: 'raise', was: 'cup', blend: giant.raised, energy: 0.7, gaze: owner.eye, sing: true });
    // The bang is light under the ground's own skin, running out with the ring.
    if (time < T.drop) {
      lights[0].at.copy(foot).y += 14;
      lights[0].color.copy(flash).multiplyScalar(0.45);
    }
  }

  function update(cue: Cue, owner: Owner) {
    const { time } = cue;
    const out = time >= T.kick;
    scene.add(kit.colony.group, singer);
    heaved(time, owner);
    for (const thing of [kit.crowd.group, kit.pyro.group])
      if (out) scene.add(thing);
      else thing.removeFromParent();
    lantern.group.visible = !out;
    if (out) sky(cue, owner);
    else {
      audience.points.visible = blast.group.visible = shells.group.visible = false;
      quiet(cue, owner);
    }
    const { from, yaw, foot } = fired(owner);
    const clap = CLAPS.findLast((at) => at <= time) ?? -9;
    const rise = ramp(time, T.kick, T.kick + 1);
    overhead.update(cue.beat, rise, pixels(), soft);
    kit.colony.update(cue, {
      day: 0,
      gold: 0.4,
      moon: mix(0.4, 0.62, rise),
      wind: 0.22 + 0.2 * rise,
      path: 0,
      ripple: out
        ? { x: foot.x, z: foot.z, radius: 150 * (time - T.kick), strength: 1 - ramp(time, T.kick + 1, T.kick + 2) }
        : { x: owner.at.x, z: owner.at.z, radius: 0.5 + 15 * (time - clap), strength: 0.9 * Math.exp(-2.2 * (time - clap)) },
      heave,
      lamps: lights,
      drawn: { mask: audience.mask, from, yaw, half: [WORDS.half, WORDS.middle, WORDS.up], reveal: out ? ramp(time, T.im - 0.1, T.pill) : 0 },
    });
    scene.environmentIntensity = mix(0.24, 0.6, rise);
    if (out) {
      const going = ramp(time, T.im, T.drop);
      to.set(foot.x, 52, foot.z);
      kit.pyro.update(cue, {
        beams: 0.5 * ramp(time, T.pill, T.drop),
        burst: 0.8 * going,
        since: T.drop - 0.1,
        sky: { center: to, span: 74 },
        span: 110,
        center: foot,
        colors: [PALETTE.white, PALETTE.gold, PALETTE.poppy, PALETTE.sky],
        light: 0.2,
        answers: answers(owner, cue, venue),
      });
      kit.crowd.update(cue, { shape: 'ring', present: ramp(time, T.kick, T.kick + 1.2), hype: 0.9, lights: 0.8, clear: 58, owner });
    }
    grade.exposure = mix(1.25, 1.12, rise) + 0.35 * (soft ? 0 : envelope(time, T.kick - 0.02, T.kick, T.kick + 0.04, T.kick + 0.5));
    grade.hands.setRGB(mix(0.75, 0.5, rise), mix(0.52, 0.5, rise), mix(0.42, 0.72, rise));
    grade.split = soft ? 0 : 6 * envelope(time, T.kick - 0.02, T.kick, T.kick + 0.05, T.kick + 0.5);
  }

  const seats: (Spot & { at: THREE.Vector3 })[] = Array.from({ length: 4 }, () => ({ at: new THREE.Vector3(), yaw: 0 }));
  return {
    id: 'chorus2',
    scene,
    look: grade,
    update,
    spawn: () => ({ at: new THREE.Vector3(0, kit.colony.height(0, 0), 0), yaw: 0 }),
    arrive: () => ({ at: new THREE.Vector3(0, kit.colony.height(0, 7) + ABOVE, 7), yaw: 0 }),
    focus(cue, out, owner) {
      const { time } = cue;
      if (time < T.kick) {
        heaved(time, owner);
        walks(cue, owner);
        const way = faced(time, owner);
        to.set(middle.x - Math.sin(way) * ROUND, spot.y + HIGH, middle.z - Math.cos(way) * ROUND);
        return out
          .copy(spot)
          .setY(spot.y + 1.5)
          .lerp(to, 0.35);
      }
      const { from, yaw } = fired(owner);
      if (time < T.drop) {
        const down = mix(-0.05, WORDS.middle, ramp(time, T.kick + 0.8, T.im));
        return out.set(-Math.sin(yaw) * 200, Math.tan(down) * 200, -Math.cos(yaw) * 200).add(from);
      }
      const { x, y, z, scale } = stands(time, owner);
      out.set(x, y + 1.55 * scale, z);
      return out.lerp(heart(time, owner), 0.35 * ramp(time, T.still, T.lift) + 0.65 * ramp(time, T.lift, T.held));
    },
    venue(cue, owner) {
      const { time } = cue;
      heaved(time, owner);
      venue.footing = 'grass';
      venue.edge = 'stop';
      venue.pace = 1;
      venue.gravity = 1;
      venue.bounds = bounds;
      venue.lens = 62;
      if (time < T.kick) {
        const down = owner.deeds.last('land');
        venue.mode = down ? 'walk' : 'fall';
        if (!down) venue.gravity = owner.deeds.last('drop') ? 0.02 : 1.4;
        venue.pace = down ? 0.85 : 0.4;
        venue.ground = land;
        Object.assign(bounds, { x: 0, z: 0, radius: WANDER });
        return venue;
      }
      const landed = caught(owner);
      const { middle: under } = stands(time, owner);
      venue.lens = mix(mix(62, soft ? 66 : 76, ramp(time, T.kick, T.im)), 64, ramp(time, T.drop + 1.5, T.still));
      venue.footing = 'soft';
      venue.mode = landed ? 'walk' : 'fall';
      if (landed) venue.ground = handsAt;
      else {
        // Up there nothing pulls at them. Then it all does.
        venue.gravity = time < T.drop ? 0.004 : soft ? 0.3 : 2;
        venue.ground = (x, z) => Math.max(land(x, z), handsAt(x, z));
      }
      const low = !landed && owner.at.y < handsAt(under.x, under.z) + 26;
      Object.assign(bounds, { x: under.x, z: under.z, radius: landed || low ? 0.075 * giant.scale : 400 });
      return venue;
    },
    play(cue, owner, dt) {
      const { time } = cue;
      const { body, deeds, at } = owner;
      const now = (moment: number) => time >= moment && time - dt < moment;
      if (time < T.kick) {
        // Whatever threw them up here, they come down out of it like a seed.
        if (owner.velocity.y <= 0 && !deeds.last('drop') && !deeds.last('land')) {
          deeds.note('drop', time, at);
          body.launch(owner.velocity.x * 0.4, -SINKS, owner.velocity.z * 0.4);
        }
        if (time > T.kick - 0.75) body.shake(0.35 * ramp(time, T.kick - 0.75, T.kick));
        return;
      }
      if (now(T.kick)) {
        deeds.note('fired', time, at);
        walks(cue, owner);
        deeds.note('left', time, spot);
        host.sound('launch', 1);
        host.sound('thud', 1);
        body.shake(1.4);
      }
      if (time < T.im + 0.19) {
        // They still steer, and the shot goes straight up whatever they do.
        const { way } = body.wish;
        const { foot } = fired(owner);
        body.hold(to.set(at.x + way.x * 9 * dt, foot.y + height(time, soft), at.z + way.z * 9 * dt));
      }
      if (now(T.im - 0.3)) deeds.note('turned', time, to.set(at.x, fired(owner).foot.y + topOf(soft), at.z), owner.ahead, owner.yaw);
      if (now(T.drop)) host.sound('whoosh', 1);
      const shell = SHELLS.findIndex(now);
      if (shell >= 0) {
        // Under them and to one side as they fall, so they come down past it. Every fourth is dead ahead, and they go through the middle.
        const landed = caught(owner);
        const { middle: under } = stands(time, owner);
        const a = shot.yaw + (landed ? 0.55 + 0.35 * (shell % 3) : 0.5 + 0.5 * (shell % 3)) * (shell % 2 ? 1 : -1);
        const through = !landed && shell % 4 === 3;
        const off = landed ? 46 + 9 * (shell % 3) : through ? 0 : 19;
        const deep = landed ? 6 + 7 * (shell % 4) : Math.max(owner.velocity.y * 0.62, handsAt(under.x, under.z) + 14 - at.y);
        const lie = shell * 2.4;
        const tilt = through ? 0 : 0.5 + 0.5 * Math.sin(shell * 1.7);
        deeds.note('shell', time, to.set(at.x - Math.sin(a) * off, at.y + deep, at.z - Math.cos(a) * off), gaze.set(Math.cos(lie) * Math.cos(tilt), Math.sin(tilt), Math.sin(lie) * Math.cos(tilt)), shell);
        host.sound('pop', landed ? 0.35 : 0.7);
      }
      for (const { beat } of answers(owner, cue, venue)) if (now(timeOfBeat(beat))) host.sound('pop', 0.6);
    },
    squad(cue, owner) {
      const { time } = cue;
      if (time < T.kick + 1.2) return 'away';
      const up = ramp(time, T.kick + 1.2, T.im + 0.3);
      const { x, y, z, scale, yaw } = stands(time, owner);
      const landed = caught(owner);
      return seats.map((seat, i) => {
        const side = i % 2 ? 1 : -1;
        if (landed) {
          const [sx, sz] = [side * (i < 2 ? 0.2 : 0.27), 0.01];
          seat.at.set(sx * scale, 1.4 * scale, sz * scale).applyAxisAngle(UP, yaw);
          seat.at.x += x;
          seat.at.y += y;
          seat.at.z += z;
          return Object.assign(seat, { yaw: yaw + Math.PI, size: 2.4, pose: 'stand' as const, settled: 1 });
        }
        const a = shot.yaw - side * (i < 2 ? 0.75 : 1.5);
        const away = i < 2 ? 8 : 6;
        seat.at.set(owner.at.x - Math.sin(a) * away, owner.at.y - 60 * (1 - up) + 1.2 * Math.sin(time * 1.3 + i * 2), owner.at.z - Math.cos(a) * away);
        return Object.assign(seat, { yaw: a + side * 1.2, size: 1, pose: 'fly' as const, settled: 1 });
      });
    },
    prompt(cue, { deeds }) {
      const { time } = cue;
      if (time > T.wake && time < T.most && !deeds.last('step')) return 'W to walk with it';
      if (time > T.drop && time < T.love && !caught({ deeds } as Owner)) return 'W A S D to steer';
      return time > T.still + 0.8 && time < T.lift + 1 ? 'Space to dance' : null;
    },
    grip: (cue): Handle | 'fly' | null => (cue.time > T.im && cue.time < T.drop ? 'fly' : null),
    dispose() {
      scene.remove(kit.colony.group, singer, kit.crowd.group, kit.pyro.group);
      env.dispose();
      audience.mask.dispose();
      release(scene);
    },
  };
};
