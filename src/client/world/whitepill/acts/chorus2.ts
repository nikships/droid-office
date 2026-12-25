import * as THREE from 'three';
import type { Handle, Spot } from '../../concert/act';
import type { Owner } from '../../concert/owner';
import type { Venue } from '../../concert/venue';
import { breathe } from '../../concert/turns';
import { look, PALETTE, release, type MakeAct } from '../act';
import { heaveAt, type Heave } from '../colony/heave';
import { buildAudience, WORDS } from '../night/audience';
import { buildBlast } from '../night/blast';
import { buildChoice, CLACK, OFFERED } from '../night/choice';
import { measure } from '../night/palms';
import { buildShells } from '../night/shells';
import { height, LETTERS, T, topOf, TURNED } from '../night/shot';
import { stroller } from '../night/stroll';
import { buildTurn } from '../night/turn';
import { buildWalk, HANDED, type Lamp } from '../night/walk';
import { answers } from '../pyro/answer';
import { beatAt, envelope, ramp, timeOfBeat, type Cue } from '../score';
import { clamp01, mix, pop, reflected } from '../stage/kit';
import { buildOverhead } from '../stage/overhead';

const LIFT = { text: 'Click to lift the light', above: true };
const STEER = { text: 'W A S D to steer', above: true };
const DANCE = { text: 'Space to dance', above: true };
/** Against its own size: standing up out of the field, and then with its arms over its head. */
const GIANT = 36;
const TALLEST = 44;
/** Metres from the middle of the field that they can wander in the dark. */
const WANDER = 26;
/** Metres over the wheat that they are when the last place lets go of them, and how fast they sink into it from the top. */
const ABOVE = 2.5;
const SINKS = 3.6;
/** How fast the bang runs out over the field. */
const SPREAD = 330;
/** The heart: metres in front of the hands while the headliner looks at it with them, over them, and from its middle to either side. Then as it closes round them. */
const HEART = { away: 165, up: 30, size: 84, near: 62, close: 46 };
const UP = new THREE.Vector3(0, 1, 0);
/** The page with the night on it begins to turn. */
const TURNS = timeOfBeat(beatAt(T.end) - 2);

/** Shells burst twice a beat round them while they fall, and once a beat round its hands. */
const SHELLS = Array.from({ length: 60 }, (_, i) => timeOfBeat(Math.ceil(beatAt(T.drop) * 2) / 2 + i / 2)).filter((time, i) => time > T.drop + 0.25 && (time < T.still - 0.2 || i % 2 === 0) && time < T.end + 0.5);

/** Alone in the dark with one lantern, then all at once two hundred metres over it. */
export const chorus2: MakeAct = async (kit) => {
  const { soft, host } = kit;
  const scene = new THREE.Scene();
  const env = await reflected(host, { sky: '#101a3c', horizon: '#3a2f63', ground: '#1a1428', key: '#b9cdf5', strength: 0.35 });
  scene.environment = env.texture;
  scene.fog = kit.colony.fog;
  const pixels = () => host.plateHeight;
  const audience = await buildAudience(soft);
  await breathe();
  const blast = buildBlast(soft);
  const overhead = await buildOverhead(soft ? 4000 : 9000, host.workers.length ? host.workers.map(({ color }) => color) : [PALETTE.poppy, PALETTE.sky, PALETTE.wheat]);
  await breathe();
  const shells = buildShells(soft, kit.colony.noise);
  const lamp = new THREE.PointLight('#ffb765', 0, 14, 1.7);
  const page = buildTurn();
  const choice = buildChoice();
  scene.add(page.group, shells.group, audience.points, blast.group, overhead.points, lamp, choice.group);
  await breathe();
  const palms = measure(kit.performer);
  const singer = kit.performer.group;
  const grade = look({ bloom: 0.7, bloomThreshold: 1.05, vignette: 0.42, saturation: 1.1 });

  const { middle, at: stroll } = stroller();
  const gaze = new THREE.Vector3();
  const to = new THREE.Vector3();
  const heave = { x: 0, z: 0, width: 7, rings: [{ radius: 0, height: 0 }] } satisfies Heave;
  const lights: Lamp[] = Array.from({ length: 3 }, () => ({ at: new THREE.Vector3(), color: new THREE.Color(), reach: 1 }));
  const lit = LETTERS.map(() => -1);
  const flash = new THREE.Color();
  const burst = new THREE.Color();
  const venue: Venue = { ground: () => 0, lens: 62 };
  const bounds = { x: 0, z: 0, radius: WANDER };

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

  /** From in front of its chest to over its head: high enough to look over it at the heart, but for the once that it wants to see them close. */
  const lifted = (time: number) => {
    const level = 0.45 * ramp(time, T.love - 0.3, T.still) - 0.27 * envelope(time, T.still + 0.7, T.still + 1.4, T.still + 1.7, T.lift + 0.4);
    return mix(level, 1, ramp(time, T.lift, T.held));
  };
  const giant = { x: 0, y: 0, z: 0, yaw: 0, scale: 1, raised: 0, middle: { x: 0, z: 0 } };
  /** The headliner once it has stood up: always with its hands under them, and still from the moment they land. */
  function stands(time: number, owner: Owner) {
    const { yaw } = fired(owner);
    const landed = caught(owner);
    const at = landed && time > landed.time ? landed.time : time;
    stroll(at, owner, 0.3);
    const lift = ramp(time, T.lift, T.held);
    const raised = lifted(time);
    const scale = mix(1, GIANT, pop(clamp01((time - T.pill + 0.1) / 1.9))) + (TALLEST - GIANT) * lift;
    const wrists = palms.wrists(raised);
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
    return Object.assign(giant, { yaw, scale, raised });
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

  await breathe();
  const walk = buildWalk(kit, lights, lamp, land);
  scene.add(walk.group);
  const heartAt = new THREE.Vector3();
  /** Far enough off to see all of it over the headliner's head, until the hands go up. Then it comes, until it is all there is to see. */
  const comes = (time: number) => ramp(time, T.lift + 0.3, T.held + 0.2);
  function heart(time: number, owner: Owner, near = comes(time)) {
    const { yaw, middle: under } = stands(time, owner);
    const top = kit.colony.height(giant.x, giant.z) + palms.wrists(1).y * TALLEST;
    const off = mix(HEART.away, HEART.near, near);
    return heartAt.set(under.x - Math.sin(yaw) * off, mix(palms.wrists(0).y * GIANT + HEART.up, top + 6, near), under.z - Math.cos(yaw) * off);
  }

  function sky(cue: Cue, owner: Owner) {
    const { time } = cue;
    const { foot, from, yaw } = fired(owner);
    const reached = Math.max(0, (time - T.kick - 0.12) * SPREAD);
    for (const [i, at] of LETTERS.entries()) lit[i] = time - at;
    audience.update(
      time,
      cue.beat,
      {
        from,
        yaw,
        reached,
        lit,
        risen: ramp(time, T.love - 0.35, T.still + 1),
        heart: { at: heart(time, owner), size: mix(HEART.size, HEART.close, comes(time)) * (1 + (soft ? 0.01 : 0.05) * cue.kick) },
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
    choice.update(time, owner, yaw, pixels());
    blast.update(time, foot, height(time, soft), time < T.drop ? speed : 0.55 * speed * (caught(owner) ? 0 : 1), flash, pixels());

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
    page.group.visible = time > TURNS;
    scene.add(kit.colony.group, singer);
    heaved(time, owner);
    for (const thing of [kit.crowd.group, kit.pyro.group])
      if (out) scene.add(thing);
      else thing.removeFromParent();
    walk.group.visible = !out;
    if (out) sky(cue, owner);
    else {
      audience.points.visible = blast.group.visible = shells.group.visible = choice.group.visible = false;
      walk.update(cue, owner, pixels());
    }
    const { from, yaw, foot } = fired(owner);
    const clap = walk.claps.findLast((at) => at <= time) ?? -9;
    const rise = ramp(time, T.kick, T.kick + 1);
    // All there is to see by goes from the sky to a lantern, from the lantern to nothing, and then to thirty thousand hands.
    const moon = out
      ? 0.05 + 0.15 * ramp(time, LETTERS[0], T.pill) + 0.22 * ramp(time, T.drop, T.love)
      : mix(mix(0.36, 0.17, ramp(time, T.wake - 0.5, T.dropped)), 0.07, ramp(time, HANDED, T.income)) * (1 - 0.6 * ramp(time, T.charge, T.kick - 0.2));
    overhead.update(cue.beat, ramp(time, T.drop - 0.3, T.love), pixels(), soft);
    kit.colony.update(cue, {
      day: 0,
      gold: 0.4,
      moon,
      wind: 0.22 + 0.2 * rise,
      path: 0,
      ripple: out
        ? { x: foot.x, z: foot.z, radius: 150 * (time - T.kick), strength: 1 - ramp(time, T.kick + 1, T.kick + 2) }
        : { x: owner.at.x, z: owner.at.z, radius: 0.5 + 15 * (time - clap), strength: 0.9 * Math.exp(-2.2 * (time - clap)) },
      heave,
      lamps: lights,
      drawn: { mask: audience.mask, from, yaw, half: [WORDS.half, WORDS.middle, WORDS.up], reveal: out ? ramp(time, TURNED, T.pill) : 0 },
    });
    scene.environmentIntensity = 0.03 + 1.1 * moon;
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
        answers: answers(owner, cue),
      });
      kit.crowd.update(cue, { shape: 'ring', present: ramp(time, T.kick, T.kick + 1.2), hype: 0.9, lights: 0.2 + 0.4 * ramp(time, T.love, T.lift), clear: 58, owner });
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
        return walk.focus(time, owner, out);
      }
      const { from, yaw } = fired(owner);
      if (time < T.drop) {
        const down = mix(-0.05, WORDS.middle, ramp(time, T.kick + 0.8, T.im));
        return out.set(-Math.sin(yaw) * 200, Math.tan(down) * 200, -Math.cos(yaw) * 200).add(from);
      }
      const { x, y, z, scale } = stands(time, owner);
      out.set(x, y + 1.55 * scale, z);
      return out.lerp(heart(time, owner, 0), 0.45 * ramp(time, T.love, T.lift) + 0.55 * ramp(time, T.lift, T.held));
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
        walk.play(cue, owner, dt);
        return;
      }
      if (now(T.kick)) {
        deeds.note('fired', time, at);
        walk.walks(time, owner);
        deeds.note('left', time, walk.spot);
        host.sound('cannon', 1);
        body.shake(1.4);
      }
      if (time < T.im + 0.19) {
        // They still steer, and the shot goes straight up whatever they do.
        const { way } = body.wish;
        const { foot } = fired(owner);
        body.hold(to.set(at.x + way.x * 9 * dt, foot.y + height(time, soft), at.z + way.z * 9 * dt));
      }
      if (now(TURNED)) deeds.note('turned', time, to.set(at.x, fired(owner).foot.y + topOf(soft), at.z), owner.ahead, owner.yaw);
      if (now(T.drop)) {
        host.sound('whoosh', 1);
        deeds.note('opened', time, owner.eye);
      }
      if (now(T.white) || now(T.pill)) host.sound('mown', 1);
      if (OFFERED.some(now)) host.sound('pop', 1);
      if (now(CLACK)) {
        host.sound('kicked', 0.8);
        body.shake(0.6);
      }
      if (now(TURNS)) host.sound('rustle', 1);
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
    gate: (_cue, { eye, yaw }, progress, gate) => page.turn(eye, yaw, progress, gate),
    press(cue, owner) {
      const { time } = cue;
      if (time < T.kick) return walk.press(cue, owner);
      const took = choice.press(time, owner, fired(owner).yaw);
      if (took) host.sound('chime', 1, took);
      return !!took;
    },
    prompt(cue, owner) {
      const { time } = cue;
      const offer = choice.prompt(time, owner);
      if (offer) return offer;
      const { deeds } = owner;
      if (time > HANDED + 0.3 && time < T.outcome && !deeds.last('lift')) return LIFT;
      if (time > T.start + 0.8 && time < T.wake && !deeds.last('step')) return 'W A S D to walk';
      if (time > T.drop && time < T.love && !caught(owner)) return STEER;
      return time > T.still + 0.8 && time < T.lift + 1 ? DANCE : null;
    },
    grip: (cue, owner): Handle | 'fly' | null => choice.grip(cue.time, owner, fired(owner).yaw) ?? (cue.time > T.im && cue.time < T.drop ? 'fly' : walk.handle(cue.time, owner)),
    dispose() {
      scene.remove(kit.colony.group, singer, kit.crowd.group, kit.pyro.group);
      env.dispose();
      audience.mask.dispose();
      release(scene);
    },
  };
};
