import * as THREE from 'three';
import type { Spot } from '../../concert/act';
import { bearing, footprint, type Owner, wrap } from '../../concert/owner';
import type { Solid, Venue } from '../../concert/venue';
import { mix } from '../../whitepill/stage/kit';
import { look, type MakeAct, release } from '../act';
import { buildClock } from '../desk/clock';
import { buildHung, SINK } from '../desk/copies';
import { costar, ELBOW, faceAt, LEAN, PERCH, pulled, struck, taken, THROWN, tread } from '../desk/costar';
import { buildLitter } from '../desk/litter';
import { boxed, haulFrom, told } from '../desk/drag';
import { BED, BOTTOM, cornered, flatAt, lidAt, MARK, markAt, paperAt, PEN_IN, SCREEN, SOLIDS, STALL, STUCK } from '../desk/ground';
import { BIN, BOARD, capAt, CAPS, KEY_SINK, KEY_TOP, LAMP, MONITOR, SPACE, toOffice, TURNED } from '../desk/place';
import { amid, ASLEEP, gait, GONE, headFor, onMouse, reins, RIDEABLE, ridden, rider, skier, swept, trodden, TURNS } from '../desk/ride';
import { buildPane, type Held, paneAt, SENT } from '../desk/pane';
import { openRoom } from '../desk/room';
import { openStage, WELCOME } from '../desk/stage';
import { dropped, nightAt, rewind, floor as stand, type Tale, tale, was } from '../desk/tale';
import { T } from '../desk/times';
import { friendly, presses, sunk, typed } from '../desk/typing';
import { BLOWS, flight, nearness, padFor, ripple, upstairs } from '../desk/visit';
import { buildBasket } from '../ex/basket';
import { buildKey } from '../ex/keys';
import { buildNight } from '../ex/night';
import { buildRocket } from '../ex/rocket';
import { buildRoof, LEDGE } from '../ex/roof';
import { buildSmoke } from '../ex/smoke';
import { inTheShade, shadeOf } from '../ex/wire';
import { ALONE, buildGrab, hanging } from '../office/arrow';
import { HEADED } from '../office/lift';
import { type Cue, cueAt, ramp } from '../score';
import { breathe } from '../../concert/turns';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const { clamp } = THREE.MathUtils;
const toDesk = toOffice.clone().invert();
/** What a key of the top row is worth: the further along, the higher it throws. The last few reach the top of the monitor. */
const THROWS = CAPS.filter(({ row }) => row === 0).map((_, i) => 8 + i * 1.15);
/** What a jump off the space bar is worth against one off the desk, more each time it is made without a rest. */
const BOUNCES = [1.8, 2.2, 2.6] as const;
/** Seconds the arrow keeps hold of whoever it has set down, so that they stand where they were put and do not skid on over the keys. */
const SET_DOWN = 0.12;
/** Off beyond the rocket from whoever it was near, over the walls and under nothing. */
const HEART = { at: v(0, 17, -24), size: 8.5 } as const;
/** The box round the two of them. */
const BOTH = { ...ALONE, right: ELBOW + 0.62, ahead: 0.9, behind: 0.9, tall: 2.5 } as const;
const THROWN_KEY = 0.17;
/** Seconds the calm way off the monitor takes. */
const GLIDES = 1.15;

/** Seconds it takes to read what the desk asks for, and a little over. */
const READ = 1.25;

/** Where the friends of somebody who stands still are, round from where that owner looks. */
const FLANKS = [1.05, -1.05, 1.75, -1.75];

export const desktop: MakeAct = async (kit) => {
  const { host, performer, ex } = kit;
  const stage = await openStage(kit);
  const room = await openRoom(kit);
  await breathe();
  const hung = await buildHung();
  await breathe();
  const night = buildNight();
  await breathe();
  const roof = await buildRoof(night);
  await breathe();
  const rocket = buildRocket();
  await breathe();
  const smoke = buildSmoke(night, { pad: v(0, 0, 0), heart: HEART.at, size: HEART.size, facing: v(0, -0.5, 1).normalize() });
  const shade = shadeOf(v(BIN.x, BED.y, BIN.z), BED.scale);
  // Nothing lies on the two keys, and nothing is more than ankle deep where feet go.
  const basket = await buildBasket((x, z, size) => {
    const [wx, wz] = [BIN.x + x * BED.scale, BIN.z + z * BED.scale];
    const round = size * BED.scale;
    let top = Infinity;
    if (Math.hypot(wx - PEN_IN.x, wz - PEN_IN.z) < PEN_IN.radius + round + 0.35) top = paperAt(wx, wz) + 0.22;
    for (const { at, half } of THROWN) if (Math.abs(wx - at.x) < half[0] + round && Math.abs(wz - at.z) < half[1] + round) top = Math.min(top, BOTTOM.y);
    return (top - BED.y) / BED.scale;
  }, shade);
  await breathe();
  const litter = buildLitter(basket);
  const grab = buildGrab(kit);
  await breathe();
  const pane = buildPane();
  const clock = buildClock();
  const keys = [buildKey('Ctrl', 19), buildKey('Z', 13)];
  for (const skin of keys.flatMap(({ skins }) => skins)) inTheShade(skin, shade);
  const scene = new THREE.Scene();

  const sun = new THREE.DirectionalLight('#fff3dc', 2.4);
  sun.position.set(-16, 46, 14);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 24, bottom: -24, near: 1, far: 110 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.05;
  sun.shadow.radius = 3;
  const sky = new THREE.HemisphereLight('#cfe4ff', '#8a6a4c', 1.1);
  // A light costs every pixel whether it is on or not, so the lamp, the rocket and the bin take turns with one, and the mouse and the laptops with another.
  const lit = new THREE.PointLight('#ffce8a', 0, 70, 1.4);
  const BULB = v(LAMP.x - 2.25 * LAMP.scale, 5.2 * LAMP.scale, LAMP.z + 1.1 * LAMP.scale);
  const DEPTHS = v(BIN.x + 3, BIN.rim + 3.2, BIN.z + 12);
  const small = roof.glow;
  const screen = new THREE.PointLight('#7db8ff', 0, 40, 1.2);
  screen.position.set(MONITOR.x, 6.4, MONITOR.z + 7.5);

  const pad = new THREE.Group();
  pad.add(rocket.group);
  const plume = new THREE.Group();
  plume.add(smoke.mesh);
  roof.group.position.copy(PERCH.at);
  roof.group.rotation.y = Math.PI + PERCH.yaw;
  roof.group.updateMatrixWorld(true);
  const laptops = roof.group.localToWorld(small.position.clone());
  // After everything solid, or the most costly picture here is painted under all of it.
  night.dome.renderOrder = 10;
  basket.group.position.set(BIN.x, BED.y, BIN.z);
  basket.group.scale.setScalar(BED.scale);
  for (const [i, { group }] of keys.entries()) {
    group.position.copy(THROWN[i].at).y -= 8.4 * THROWN_KEY - 0.1;
    group.scale.setScalar(THROWN_KEY);
    // Their legends the right way up for whoever is dropped between the bin's middle and them.
    group.rotation.set(LEAN, Math.PI / 2 + 0.1 - 0.26 * i, 0.05 - 0.09 * i, 'YXZ');
    scene.add(group);
  }
  scene.add(room.group, night.dome, roof.group, pad, plume, basket.group, litter.group, grab.group, hung.group, pane.group, clock.group, sun, sun.target, sky, lit, screen, small);
  const grade = look({ film: 0, bloom: 0.36, grain: 0.012, vignette: 0.16, saturation: 1.12 });

  const [spot, away, eye] = [v(0, 0, 0), v(0, 0, 0), v(0, 0, 0)];
  const pair = v(PERCH.at.x, PERCH.at.y + 1, PERCH.at.z);
  const print = footprint();
  const held: Held = { at: v(0, 0, 0), yaw: 0, half: new THREE.Vector2() };
  const downs = new Float32Array(CAPS.length);
  const lights = new Float32Array(CAPS.length);
  const landing = v(0, 0, 0);
  const [bed, p] = [v(0, 0, 0), v(0, 0, 0)];
  /** Whoever dances opposite them at the end. */
  const partner = v(MARK.x, MARK.y + 1, MARK.z - 2.5);

  /** How far down every key is and how brightly it is lit, by whoever is on it. */
  function keyboard(cue: Cue, owner: Owner, story: Tale) {
    downs.fill(0);
    lights.fill(0);
    const put = (key: number, down: number, lit: number) => {
      downs[key] = Math.abs(down) > Math.abs(downs[key]) ? down : downs[key];
      lights[key] = Math.max(lights[key], lit);
    };
    for (const press of presses(owner, story)) put(press.key, sunk(press), press.up < 0 ? 1.15 : 1.15 * Math.exp(-1.5 * press.up));
    const his = tread(story, cue, owner);
    if (his) put(his.key, his.down, 1.2 * Math.exp(-2.2 * his.age));
    for (const deed of owner.deeds.log) {
      if (deed.kind !== 'friend') continue;
      const age = story.age(deed);
      if (age >= 0 && age < 1.5) put(friendly(deed.what), sunk({ key: 0, down: age, up: age - 0.22, force: 1 }), 0.8 * Math.exp(-2 * age));
    }
    // The mouse gallops straight across them, and the rocket shakes the lot.
    if (story.t > T.rides && story.t < T.leaps) {
      const now = gait(story.t, cue.soft);
      onMouse(now, 0, 0, 0, spot);
      const [s, c] = [Math.sin(now.yaw), Math.cos(now.yaw)];
      for (const [i, { x, z }] of CAPS.entries()) {
        const [dx, dz] = [x - spot.x, z - spot.z];
        const [side, along] = [dx * c - dz * s, dx * s + dz * c];
        if (Math.abs(side) < 1.6 && along < 3.4 && along > -13) put(i, along > -3.4 ? 1 : 0, along > -3.4 ? 1.2 : 1.2 * Math.exp((along + 3.4) / 3));
      }
    }
  }

  /** The top of the monitor has a kerb while there is something to see from it: feet stop there and a jump goes over. */
  const kerb = { x: SCREEN.x, z: SCREEN.z - 0.5, radius: SCREEN.half![0] - 0.75 };
  const standing: Solid = { x: 0, z: 0, radius: 0, top: 6.6 };
  /** The mouse is in nobody's way but while it sleeps: when it runs it takes them with it. */
  const asleep = [...SOLIDS, ASLEEP];
  const visited = [...SOLIDS, standing];
  const onDesk = (x: number, z: number, y: number) => {
    const lid = lidAt(x, z);
    if (Number.isFinite(lid) && y > lid - 0.6) return lid;
    const ground = flatAt(x, z);
    const key = ground === KEY_TOP ? capAt(x, z) : -1;
    return key < 0 ? ground : KEY_TOP - KEY_SINK * downs[key];
  };
  const venue: Venue & { solids: readonly Solid[] } = { ground: onDesk, solids: SOLIDS, near: 0.05, far: 4000 };
  const inBin = (story: Tale) => story.t >= T.binned && !story.undone;
  /** How far down the two keys in the bin are: right down on their words, and a little under whoever stands there before that. */
  const down = [0, 0];
  const inThere = (x: number, z: number) => {
    const paper = paperAt(x, z);
    return Math.max(faceAt(0, x, z, paper) - 0.3 * down[0], faceAt(1, x, z, paper) - 0.3 * down[1], paper);
  };
  /** The key in the bin under somebody's feet, or -1. */
  const onKey = ({ x, y, z }: THREE.Vector3) => (y > paperAt(x, z) + 1.6 ? -1 : [0, 1].findIndex((i) => faceAt(i, x, z, -1e3) > -900));

  const once = (owner: Owner, kind: string, time: number, at = owner.at, strength = 1) => {
    if (owner.deeds.last(kind)) return false;
    owner.deeds.note(kind, time, at, owner.ahead, strength);
    return true;
  };

  return {
    id: 'desktop',
    scene,
    look: grade,
    spawn({ time }) {
      const at = time >= T.home ? MARK.clone() : told(time, v(0, 0, 0));
      return { at };
    },
    // The same spot on the same desk, seen by somebody it has become a landscape to.
    arrive: (_, owner) => ({ at: owner.at.clone().applyMatrix4(toDesk), yaw: owner.yaw - TURNED, from: { at: owner.at.clone(), yaw: owner.yaw } }),
    focus(cue, out, owner) {
      const { time } = cue;
      if (time >= SENT.off) return out.copy(paneAt(time, owner, held).at);
      if (time >= T.home || time < T.wakes) return out.copy(partner);
      if (time >= T.binned && time < T.undo) return out.copy(BOTH_KEYS);
      // All of the way there, and all of the way back out of it.
      if (time >= T.back) {
        return out.lerpVectors(BOTH_KEYS, MOUTH, time < T.binned ? 1 : ramp(owner.at.y, BOTTOM.y + 1.5, BIN.rim + 4));
      }
      if (time < T.roof) {
        headFor(owner);
        const now = gait(time, cue.soft);
        if (!rider(owner, tale(cue, owner))) return onMouse(now, 0, 0.3, 0.4, out);
        // Out one way and back the other, and to be looked at from it, what is skiing behind and then what is over the
        // headliner's shoulder: both are down the same end of the desk, so nobody has to turn right round after it.
        if (time < TURNS) return out.set(now.at.x + 8, now.at.y + 0.6, now.at.z);
        // The only daylight left as the lamp goes out is in the headliner's head.
        return onMouse(now, 0, 0.35, 5, out).lerp(onMouse(now, 0.1, 1.02, 0.02, spot), ramp(time, T.dark - 0.35, T.dark));
      }
      if (time < T.touch - 1.2) return out.copy(pair);
      padFor(owner, landing);
      out.copy(landing).y += 3.4;
      out.lerp(pair, 0.35 * (1 - ramp(time, T.boards, T.lifts)));
      if (time < T.lifts) return out;
      plume.position.copy(landing);
      plume.updateMatrixWorld(true);
      return out.lerp(plume.localToWorld(eye.copy(HEART.at)), ramp(time, T.lifts, T.heart));
    },
    wide: ({ time }) => (time > T.roof && time < T.back ? 10 : time > T.wakes ? 6 : 3),
    venue(cue, owner) {
      headFor(owner);
      const story = tale(cue, owner);
      const deep = inBin(story);
      keyboard(cue, owner, story);
      const stood = deep ? onKey(owner.at) : -1;
      for (const i of [0, 1]) down[i] = Math.max(struck(i, story.time), stood === i && owner.grounded ? 0.3 : 0);
      venue.ground = deep ? inThere : onDesk;
      venue.footing = deep && stood < 0 ? 'soft' : 'floor';
      venue.bounds = deep && !story.undoing ? PEN_IN : undefined;
      const { at } = owner;
      const watching = (story.undone ? cue.time > SENT.opens : story.t > T.roof && story.t < T.drags) && upstairs(at) && at.y < lidAt(at.x, at.z) + 0.5;
      if (watching) venue.bounds = kerb;
      venue.jump = 1;
      if (!deep && at.y < KEY_TOP + 0.1 && capAt(at.x, at.z) === SPACE) {
        const again = owner.deeds.log.filter(({ kind, time, at: from }) => kind === 'jump' && cue.time - time < 4 && capAt(from.x, from.z) === SPACE).length;
        venue.jump = BOUNCES[Math.min(again, 2)];
      }
      const { height } = flight(story.t);
      const landed = !story.undone && story.t > T.touch - 0.4 && height < 3;
      if (landed) {
        padFor(owner, landing);
        Object.assign(standing, { x: landing.x, z: landing.z, radius: 1.25 * ramp(story.t, T.touch - 0.4, T.touch), top: landing.y + 6.6 });
      }
      const abed = (story.undone || story.t < T.wakes) && !amid(ASLEEP, at);
      venue.solids = deep ? (story.undoing ? NOTHING : STICKING) : landed ? visited : abed ? asleep : SOLIDS;
      return venue;
    },
    play(cue, owner) {
      const { time } = cue;
      const { body, deeds, at } = owner;
      headFor(owner);
      const story = tale(cue, owner);
      if (story.undoing) {
        if (once(owner, 'ctrl', time, THROWN[0].at)) {
          host.sound('bigkey', 0.85);
          body.shake(0.4);
        }
        if (time > T.z && once(owner, 'z', time, THROWN[1].at)) {
          host.sound('bigkey', 1);
          host.sound('launch', 0.8);
          body.shake(0.9);
        }
        if (time > T.z && once(owner, 'undo', time)) host.sound('undone', 1);
        body.hold(rewind(owner, time, spot));
        return;
      }
      if (time >= SENT.off && once(owner, 'sent', time)) {
        host.sound('pop', 1);
        host.sound('whoosh', 1);
      }
      if (story.undone && once(owner, 'home', time)) {
        host.sound('chime', 1);
        host.sound('pop', 1);
        // They last stood in the bin. The next place is hung level with that, and has to be level with the desk.
        body.safe.copy(stand(owner, story, spot)).y = 0;
        if (dropped(owner, story) && !cue.soft) {
          body.lob(stand(owner, story, spot), 0.32);
          return;
        }
      }
      if (cue.soft && story.undone && time < T.home + GLIDES && dropped(owner, story)) {
        // Nobody is thrown who has asked for calm: they float down into the dancing instead.
        const k = (time - T.home) / GLIDES;
        stand(owner, story, away);
        was(owner, story.kept, spot);
        const from = spot.y;
        spot.lerp(away, k * k * (3 - 2 * k)).y = mix(from, away.y, k ** 2.4);
        body.hold(spot);
        return;
      }
      if (time >= T.drags && time < T.binned) {
        if (once(owner, 'taken', time)) host.sound('whoosh', 1);
        if (time > T.drops && once(owner, 'dropped', time)) host.sound('jump', 0.6);
        body.hold(haulFrom(taken(owner)).at(time, spot));
        return;
      }
      if (inBin(story)) {
        if (once(owner, 'binned', time)) {
          host.sound('rustle', 1);
          host.sound('thud', 0.6);
          body.shake(0.7);
        }
        const kick = litter.kicked(owner, story);
        if (kick) {
          deeds.note('kick', time, kick.at, kick.way, kick.force, String(kick.ball));
          host.sound('rustle', 0.7);
        }
        const key = body.grounded ? onKey(at) : -1;
        const last = deeds.log.findLast(({ kind }) => kind === 'trodden');
        if (String(key) !== (last?.what ?? '-1')) {
          deeds.note('trodden', time, at, undefined, 1, String(key));
          if (key >= 0) host.sound('key', 0.8);
        }
        return;
      }
      if (time > T.draws && time < T.drags && once(owner, 'boxed', time)) host.sound('click', 0.8);

      const mark = time < T.lands + SET_DOWN && markAt(at);
      if (mark) {
        if (once(owner, 'set', time, mark.at)) {
          host.sound('land', 1);
          body.shake(0.3);
        }
        body.hold(mark.at);
        return;
      }

      const mounted = rider(owner, story);
      if (mounted && time >= T.roof) {
        // It stops dead, and they do not.
        deeds.note('dismount', time, at);
        body.lob(STALL, 0.7);
        body.shake(0.5);
        return;
      }
      if (mounted && body.wish.hop && time - mounted.time > 0.5) {
        deeds.note('dismount', time, at);
        const run = owner.velocity;
        body.launch(run.x * 0.7, 9, run.z * 0.7);
        return;
      }
      if (mounted) {
        body.hold(ridden(mounted.at, mounted.time, time, cue.soft, spot));
        return;
      }
      const left = deeds.last('dismount');
      if (time < T.leaps && !(left && time - left.time < 1.2) && swept(at, time, cue.soft)) {
        deeds.note('mount', time, at);
        host.sound('thud', 0.7);
        host.sound('whoosh', 0.8);
        return;
      }

      if (!story.undone)
        for (const [i, { at: when, force, lift }] of BLOWS.entries()) {
          if (time < when || time > when + 0.3 || !once(owner, `blow${i}`, when)) continue;
          padFor(owner, landing);
          away.copy(at).sub(landing).setY(0);
          const gap = away.length();
          away.divideScalar(Math.max(gap, 0.01));
          const near = nearness(gap);
          // Up there they rock on their heels: there is nothing behind them to land on.
          const back = upstairs(at) ? 0.25 : 1;
          host.sound(i ? 'launch' : 'thud', 1);
          host.sound('shatter', 0.35);
          body.shake(2.6 * near);
          if (lift) body.launch(away.x * force * near * back, lift * near, away.z * force * near * back);
          else body.shove(away.x * force * near * back, away.z * force * near * back);
        }

      const key = body.grounded && at.y < KEY_TOP + 0.05 && at.y > KEY_TOP - KEY_SINK - 0.1 ? capAt(at.x, at.z) : -1;
      const last = deeds.log.findLast(({ kind }) => kind === 'key' || kind === 'lift');
      const on = last?.kind === 'key' ? Number(last.what) : -1;
      const landed = deeds.last('land');
      const fresh = landed && time - landed.time < 0.06 && !(last && last.time > landed.time);
      if (key >= 0 && (key !== on || fresh)) {
        deeds.note('key', time, at, owner.ahead, fresh ? Math.min(2, landed.strength / 6) : 0.6, String(key));
        host.sound('key', fresh ? 1 : 0.6);
        const run = owner.velocity;
        if (CAPS[key].row === 0) {
          // The top row is springs.
          const up = THROWS[key];
          body.launch(run.x * 0.6 + (MONITOR.x - at.x) * 0.12, up, up > 17 ? -3.1 : run.z * 0.4);
        }
      } else if (key < 0 && on >= 0) {
        deeds.note('lift', time, at);
        const jump = deeds.last('jump');
        if (on === SPACE && jump && time - jump.time < 0.1) host.sound('bounce', 1);
      }
      if (key === SPACE) {
        // It gives less every time, until it is asked: a jump they are holding goes first.
        const up = landed && time - landed.time > 0.02 && time - landed.time < 0.08 ? 0.7 * landed.strength : 0;
        if (up > 2) {
          const { x, z } = owner.velocity;
          body.launch(x * 0.7, up, z * 0.7);
          host.sound('bounce', Math.min(1, up / 8));
        }
      }
      for (const [i, friend] of owner.friends.entries()) {
        const under = friend.present > 0.6 && Math.abs(friend.at.y - KEY_TOP) < 0.12 ? capAt(friend.at.x, friend.at.z) : -1;
        const trod = deeds.log.findLast(({ kind, what }) => (kind === 'friend' || kind === 'friendless') && what?.startsWith(`${i}:`));
        if (under >= 0 ? !(trod?.kind === 'friend' && friendly(trod.what) === under) : trod?.kind === 'friend') deeds.note(under >= 0 ? 'friend' : 'friendless', time, friend.at, undefined, 0.5, `${i}:${under}`);
      }
    },
    press(cue, owner) {
      const { time } = cue;
      headFor(owner);
      if (rider(owner, tale(cue, owner))) return false;
      if (time < RIDEABLE[0] || time > T.leaps) return false;
      onMouse(gait(time, cue.soft), 0, 0.3, 0, spot);
      if (spot.distanceTo(owner.at) > 16) return false;
      owner.deeds.note('mount', time, owner.at);
      host.sound('whoosh', 0.9);
      return true;
    },
    prompt(cue, owner) {
      const { time } = cue;
      headFor(owner);
      const mounted = rider(owner, tale(cue, owner));
      if (mounted) return mounted.time < T.leaps - 0.3 - READ && time < T.leaps - 0.3 ? 'Space to jump off' : null;
      if (time < RIDEABLE[0] || time > T.leaps) return null;
      // Whoever gets off it or comes near it later than this has no time left to read about it.
      const late = T.leaps - READ;
      if ((owner.deeds.last('dismount')?.time ?? 0) > late) return null;
      const near = (when: number) => onMouse(gait(when, cue.soft), 0, 0.3, 0, spot).distanceTo(was(owner, when, away)) < 16;
      return near(time) && (time < late || near(late)) ? 'Click to rope the mouse' : null;
    },
    grip(cue, owner) {
      const { time } = cue;
      headFor(owner);
      if (time > T.drags && time < T.drops) return hanging(owner.at, 1, pulled(owner, time));
      return rider(owner, tale(cue, owner)) ? reins(owner.at, gait(time, cue.soft)) : null;
    },
    squad(cue, owner) {
      headFor(owner);
      const story = tale(cue, owner);
      const { t } = story;
      const spots: (Spot | null)[] = [];
      const { into, places } = cornered(owner.at);
      const along = () => (into > 0 ? places.map((at) => ({ at, yaw: bearing(at, owner.at), settled: into })) : null);
      // What there is to see is behind some of them now. Whoever has not turned to it still sees past their friends.
      const beside = into ? 0 : ramp(t, T.wakes - 0.3, T.wakes) * (1 - ramp(was(owner, T.wakes - 0.3, spot).distanceTo(was(owner, Math.min(t, T.rides), p)), 0.4, 1.4));
      const flank = (i: number) => {
        was(owner, Math.min(t, T.rides), spot);
        const yaw = owner.yaw + FLANKS[i];
        const [x, z] = [spot.x - Math.sin(yaw) * 2.7, spot.z - Math.cos(yaw) * 2.7];
        const y = onDesk(x, z, spot.y);
        return Math.abs(y - spot.y) < 2 ? v(x, y, z) : null;
      };
      if (!story.undone && beside > 0 && t < T.dark && !rider(owner, story))
        return FLANKS.map((_, i) => {
          const at = flank(i);
          return at && { at, yaw: bearing(at, owner.at), settled: beside * (1 - ramp(t, T.rides + 0.4, T.rides + 1)) };
        });
      if (story.undone || t < T.rides) return along();
      const above = upstairs(was(owner, Math.min(t, T.back), spot));
      const flies = above ? T.back : T.drags - 0.1;
      if (t > flies) {
        // Whatever has hold of the owner has hold of them too, one behind the other, there and back.
        const lands = ramp(t, T.binned, T.binned + 0.35);
        const haul = haulFrom(taken(owner));
        for (let i = 0; i < 4; i++) {
          const late = Math.max(T.drags - 0.1, t - 0.06 - 0.15 * (i + 1));
          const at = (late < T.drags ? was(owner, Math.min(t, late), v(0, 0, 0)) : haul.at(Math.min(late, T.binned), v(0, 0, 0))).clone();
          const round = [2.5, 3.9, 0.6, 5.6][i];
          haul.along(t, away);
          bed.set(BIN.x + Math.sin(round) * 3.3, 0, BIN.z + Math.cos(round) * 3.3).setY(0);
          bed.y = paperAt(bed.x, bed.z);
          // Behind them, by turns on either side, where they are not in the way of what there is to see.
          const [side, back] = [i % 2 ? 1.25 : -1.25, 1.1 + 0.5 * i];
          at.x += -away.z * side - away.x * back;
          at.z += away.x * side - away.z * back;
          if (above && t < T.drags) {
            // Off the tank as it folds up, and round the back of whoever is about to have a box drawn in front of them.
            const k = ramp(t, T.back + 0.05 * i, T.drags - 0.25 + 0.05 * i);
            const wide = Math.sin(Math.PI * k);
            roof.group.localToWorld(p.copy(LEDGE[i].at));
            at.lerp(p, 1 - k).y += 2.2 * wide;
            at.x += 2.5 * wide;
            at.z -= 4 * wide;
          }
          at.lerp(bed, lands);
          spots.push({
            at,
            yaw: lands > 0.5 ? bearing(at, owner.at) : bearing(at, haul.at(T.drops, spot)),
            settled: above ? 1 : ramp(t, T.drags - 0.1, T.drags + 0.25),
            pose: lands > 0.9 ? 'stand' : 'fly',
          });
        }
        return spots;
      }
      if (rider(owner, story)) {
        // They have the end of its tail, and are pulled along behind on their feet.
        for (let i = 0; i < 4; i++) {
          const at = v(0, 0, 0);
          const yaw = skier(i, t, cue.soft, at) + Math.PI;
          const behind = ramp(t, T.rides + 0.15 + 0.08 * i, T.rides + 0.6 + 0.08 * i);
          const from = beside > 0 && behind < 1 ? flank(i) : null;
          if (from) at.lerp(from, 1 - behind);
          spots.push({ yaw, at, settled: Math.max(behind, from ? beside : 0), pose: 'hold' });
        }
        return spots;
      }
      if (t > T.roof && above) {
        // There is hardly room for two on top of the monitor. They sit along the edge of the water tank and watch from there.
        for (const [i, { at, faces }] of LEDGE.entries()) {
          const climbs = T.roof + 0.25 + 0.12 * i;
          spots.push({ at: roof.group.localToWorld(at.clone()), yaw: roof.group.rotation.y + faces + Math.PI, settled: ramp(t, climbs, climbs + 0.6), pose: 'sit' });
        }
        return spots;
      }
      return along();
    },
    leaves({ time }, { at, velocity, grounded }) {
      // Somebody in the air is on their way down from the monitor, and the next floor is level with what they land on.
      const out = velocity
        .clone()
        .multiplyScalar(0.8 * Math.max(0, SENT.over - time))
        .add(at);
      out.y = grounded ? at.y : Math.max(0, onDesk(out.x, out.z, at.y));
      return out;
    },
    gate({ time }, owner, _, gate) {
      paneAt(time, owner, held);
      gate.at.copy(held.at);
      gate.half.copy(held.half);
      gate.normal.set(Math.sin(held.yaw), 0, Math.cos(held.yaw));
      // It has two sides till it is in front of them: whoever is behind the screen it comes off has not been through it.
      if (time < SENT.near && gate.normal.dot(eye.copy(owner.eye).sub(held.at)) < 0) gate.normal.negate();
      gate.glow.set('#bfe0ff').multiplyScalar(0.8);
      gate.width = 0.05;
      if (time < SENT.off) gate.half.setScalar(0);
    },
    update(cue, owner) {
      const { soft } = cue;
      headFor(owner);
      const story = tale(cue, owner);
      const { t, time, undone, undoing } = story;
      const told0 = undoing ? { ...cueAt(t, soft), voice: cue.voice } : cue;
      scene.add(performer.group, ex.group, stage.group);
      stage.group.position.set(0, 0, 0);
      stage.group.scale.setScalar(1);
      stage.group.rotation.y = 0;
      stage.group.visible = true;
      stage.mouse.glow.visible = false;
      const dark = nightAt(story);
      const day = 1 - dark;
      const lamp = 1 - ramp(t, T.dark - 0.02, T.dark + 0.02) * (undone ? 0 : 1);

      // The room round the desk, and the light in it.
      room.uniforms.night.value = dark;
      room.uniforms.day.value = day;
      room.uniforms.time.value = t;
      const { height, speed, thrust } = flight(t);
      const comes = !undone && t > T.touch - 1.35 && height < 500;
      const near = comes ? Math.exp(-height / 26) : 0;
      // Run backwards it is over their shoulder and four times as quick: no more than a flicker.
      const flash = comes ? thrust * near * (soft ? 0.35 : undoing ? 0.25 : 1) : 0;
      room.uniforms.flash.value.setRGB(1.5, 1.05, 0.7).multiplyScalar(flash * 0.7);
      night.dome.visible = dark > 0.01;
      room.heaven.visible = dark < 1;
      const scroll = Math.floor(told0.beat * 2) + ramp(told0.beat * 2 - Math.floor(told0.beat * 2), 0, 0.45);
      night.uniforms.uScroll.value = soft ? told0.beat : scroll;
      night.uniforms.uSkyGain.value = 1.4 + 0.25 * told0.mid;
      night.uniforms.uFlash.value.setRGB(0.1, 0.12, 0.2).multiplyScalar(flash * 0.4);
      sun.color.setRGB(mix(0.5, 1, day), mix(0.68, 0.93, day), mix(1, 0.8, day));
      // They arrive in the light of the office, and the sun comes up on them as they leave the space bar.
      const risen = undone ? 1 : ramp(t, T.lands, T.lands + 0.55);
      sun.intensity = mix(0.85, mix(ARRIVING.sun, 2.15, risen), day);
      sky.intensity = mix(0.3, mix(ARRIVING.sky, 0.95, risen), day);
      lit.color.set('#ffce8a');
      lit.decay = 1.4;
      lit.position.copy(BULB);
      lit.intensity = 105 * lamp * mix(1, 0.7, day) * risen;
      screen.intensity = mix(16 * risen, 70 + 20 * told0.kick, dark);
      scene.environment = room.mirrors[dark > 0.5 ? 1 : 0];
      scene.environmentIntensity = mix(1.1, mix(ARRIVING.air, 0.8, risen), day);
      stage.reflect(room.mirrors[dark > 0.5 ? 1 : 0], mix(1.5, mix(WELCOME, 1, risen), day));
      grade.bloom = mix(0.3, 0.5, dark);
      grade.hands.setRGB(mix(0.34, 1, day), mix(0.46, 1, day), mix(0.8, 1, day)).lerp(WARM, Math.min(1, flash * 0.8));

      // What is on the desk.
      stage.rise(() => 1);
      stage.lid.glow(mix(0.5, 1.5 + 0.35 * told0.kick, dark));
      hung.show(cue, owner, story);
      keyboard(told0, owner, story);
      const hit = (x: number, z: number) => (comes && !undone ? ripple(t, Math.hypot(x - landing.x, z - landing.z)) : 0);
      if (comes || t > T.touch) padFor(owner, landing);
      const wave = undone ? time - T.home : -1;
      const middle = undone ? stand(owner, story, away) : away;
      stage.keyboard.press((_, i) => {
        const { x, z, row } = CAPS[i];
        const beat = row === 0 && t < T.dark ? 0.16 : 0;
        const ring = wave >= 0 && wave < 2 ? Math.exp(-(((Math.hypot(x - middle.x, z - middle.z) - wave * 22) / 1.6) ** 2)) : 0;
        const asleep = 0.1 + 0.22 * told0.kick;
        const danced = undone ? hung.trodden[i] : 0;
        return [Math.max(downs[i], (danced * SINK) / KEY_SINK) + 0.8 * hit(x, z), Math.max(lights[i], beat, ring, 0.9 * danced, dark * asleep, 0.9 * Math.abs(hit(x, z)))];
      });
      stage.monitor.show(typed(owner, story).line.trimStart().slice(-9), told0.beat, time >= SENT.off);
      pane.show(time, owner);

      // The mouse, and its tail in somebody's hands.
      const [tail0, tail1] = [v(0, 0, 0), v(0, 0, 0)];
      const him = costar(cue, owner, story, { near: tail0, far: tail1 });
      const { group } = performer;
      partner.copy(him.at).y += 1.1;
      group.position.copy(him.at);
      group.rotation.copy(him.turn);
      group.scale.setScalar(1);
      group.updateMatrixWorld(true);
      group.localToWorld(tail0.set(0.03, 1.02, 0.52));
      group.localToWorld(tail1.set(-0.03, 0.99, 0.36));
      performer.update(him.cue, him.act);
      if (!undone && t > T.dark && t < T.roof + 0.6) {
        lit.color.set('#d6ebff');
        lit.position.copy(performer.globe.center);
        lit.intensity = 7 * (1 - ramp(t, T.roof + 0.1, T.roof + 0.6));
      }
      const idle = undone || t < T.wakes;
      if (undone) {
        const left = gait(story.kept, soft);
        stage.sleep(0, { at: left.at, yaw: wrap(left.yaw) }, ramp(time, T.home, T.home + 0.45));
      } else if (idle) stage.sleep();
      else {
        const now = gait(t, soft);
        stage.mouse.pose({ ...now, at: spot.copy(now.at).divideScalar(BOARD.scale) });
        stage.van.visible = t < GONE;
        small.color.set('#ff2010');
        onMouse(now, 0, 0.09, 0.4, small.position);
        small.intensity = 14 * now.fury;
        const nose = stage.mouse.nose;
        if (t < T.rides) {
          const slack = v(0, 0, 0).lerpVectors(nose, tail0, 0.5);
          slack.y = Math.max(KEY_TOP + 0.2, slack.y - 0.35);
          stage.tail.through([nose, slack, tail0, tail1, v(3.2, KEY_TOP + 0.4, 2.7), v(2.2, KEY_TOP + 0.15, 1.2), v(4.2, KEY_TOP + 0.15, -0.6), v(5.2, 0.2, -3.4), v(3.6, 0.15, -9), v(1, 0.15, -10.6)]);
        } else if (t < T.roof) {
          const back = (far: number, up: number) => {
            const at = v(0, 0, 0);
            trodden(t, far, 0.5 * Math.sin(t * 11 - far) * Math.min(1, far * 0.2), at);
            at.y += up;
            return at;
          };
          const held: THREE.Vector3[] = [];
          if (rider(owner, story)) {
            const { at: mid, yaw } = reins(owner.at, now);
            for (const side of [-0.19, 0.19]) held.push(v(mid.x + Math.cos(yaw) * side, mid.y, mid.z - Math.sin(yaw) * side));
          }
          const towed: THREE.Vector3[] = [];
          if (held.length)
            for (let i = 0; i < owner.friends.length; i++) {
              const at = v(0, 0, 0);
              const yaw = skier(i, t, soft, at);
              towed.push(at.add(p.set(Math.sin(yaw) * 0.42, 1.0, Math.cos(yaw) * 0.42)));
            }
          stage.tail.through(
            [
              nose,
              onMouse(now, 0.05, 0.42, 1.0, v(0, 0, 0)),
              tail0,
              tail1,
              ...held,
              onMouse(now, 0.62, 0.3, -0.5, v(0, 0, 0)),
              ...(towed.length ? [...towed, back(TAIL - 1.5, 0.3), back(TAIL, 0.15)] : [back(4.4, 1), back(7, 0.4), back(10.5, 0.2), back(TAIL, 0.1)]),
            ],
            held.length ? [owner.eye, ...towed] : undefined,
          );
        } else {
          // Over the back of the desk after it, to the plug it never came out of.
          const low = Math.max(nose.y, -9);
          stage.tail.through([v(nose.x, low, Math.max(nose.z, -14)), v(nose.x + 0.8, Math.max(low + 0.6, 0.5), Math.max(nose.z - 0.8, -12.6)), v(nose.x + 1.7, 0.2, -11.3), v(2.4, 0.15, -10.9), v(1, 0.15, -10.6)]);
        }
      }

      // The two of them on the monitor, with their machines.
      roof.group.visible = !undone && t > T.roof - 0.1 && t < T.draws + 0.3;
      const sprung = ramp(t, T.roof - 0.1, T.roof + 0.35) * (1 - ramp(t, T.back, T.draws));
      roof.group.scale.set(1, Math.max(0.001, sprung), 1);
      roof.screen.uType.value = (told0.beat * 0.5) % 1;
      if (t > T.roof || idle) {
        small.color.set('#a8e4ff');
        small.position.copy(laptops);
        small.intensity = roof.group.visible ? 2.2 * sprung : 0;
      }

      // Him, who came and took it.
      pad.visible = comes;
      if (comes) {
        pad.position.copy(landing);
        const facing = was(owner, Math.min(t, T.touch), eye);
        pad.rotation.y = Math.atan2(facing.x - landing.x, facing.z - landing.z);
        const down = t - T.touch;
        rocket.update({
          height,
          speed,
          door: ramp(t, T.touch + 0.14, T.touch + 0.34) * (1 - ramp(t, T.boards + 0.16, T.boards + 0.32)),
          thrust,
          squash: 1 - (soft ? 0.04 : 0.15) * Math.exp(-Math.max(0, down) * 7) * Math.cos(down * 17) * Number(down >= 0),
          time: t,
        });
        lit.color.set('#ffd9b0');
        lit.position.copy(landing).y += Math.max(1.4, height);
        lit.intensity = thrust * (160 + 3 * Math.min(height, 40) ** 1.7) * (undoing ? 0.1 : soft ? 0.5 : 1);
      }
      plume.visible = !undone && t > T.touch - 0.12 && t < T.drags + 1;
      if (plume.visible) {
        plume.position.copy(landing);
        was(owner, Math.min(t, T.lifts), eye);
        plume.rotation.y = Math.atan2(eye.x - landing.x, eye.z - landing.z);
        plume.updateMatrixWorld(true);
        const camera = plume.worldToLocal(eye.copy(owner.eye));
        const jet = v(0, Math.max(0.2, Math.min(height, 400)), 0);
        if (t < T.touch + 0.6) smoke.update({ age: Math.max(0, t - T.touch + 0.12) * 0.7, heart: 0, loose: 0, jet: v(0, 0.6, 0), power: thrust, camera, time: t });
        else smoke.update({ age: t - T.lifts, heart: ramp(t, T.heart - 0.36, T.heart), loose: Math.max(0, t - T.loose), jet, power: thrust * Math.exp(-(t - T.lifts) * 0.4), camera, time: t });
      }

      // The arrow: letting go, in love, gone, and back.
      ex.studio.sky.set('#a9d2ff').lerp(NIGHT, dark);
      ex.studio.ground.set('#6b5a48').lerp(NIGHT, dark * 0.8);
      ex.studio.key.set('#ffffff').multiplyScalar(mix(0.55, 1.5, day));
      ex.studio.glow.set('#5f8fd8').multiplyScalar(mix(0.4, 0.25, day));
      grab.group.visible = false;
      if (undone) {
        ex.group.position.set(MONITOR.x + 2.4, 15.4 + (soft ? 0 : 0.5 * Math.sin(cue.beat * Math.PI)), MONITOR.z - 2);
        ex.group.scale.setScalar(4);
        ex.update(cue, { mood: 'dance', energy: 1 });
      } else if (t < T.lands + 1.2) {
        const from = owner.trail.when(HEADED, print)?.at;
        const gone = t - T.lands;
        grab.show(cue, { at: owner.at, size: 1, toward: from ? bearing(from, owner.deeds.last('set')?.at ?? owner.at) : 0, drawn: 1, held: 1, away: 0, light: 1 - ramp(gone, 0, 0.22), gone: 26 * Math.max(0, gone - 0.04) ** 1.5 });
        ex.group.visible = gone < 1;
      } else if (t > T.roof + 0.2 && t < T.boards + 0.2) {
        const come = ramp(t, T.roof + 0.2, T.roof + 0.75);
        const seat = v(0, 0, 0).copy(PERCH.at).add(PERCH.ex);
        const hop = clamp((t - T.touch - 0.1) / (T.boards + 0.02 - T.touch), 0, 1);
        pad.updateMatrixWorld(true);
        const door = hop > 0 ? rocket.doorway(v(0, 0, 0)) : seat;
        const f = (hop * 2) % 1;
        ex.group.position.copy(seat).lerp(door, hop).y += hop > 0 && hop < 1 ? Math.sin(Math.PI * f) * 1.6 : 9 * (1 - come);
        ex.group.scale.setScalar(1.9 * (1 - 0.8 * ramp(t, T.boards + 0.02, T.boards + 0.16)));
        ex.group.rotation.set(0, PERCH.yaw + Math.PI * (1 - come) * 2, hop > 0 ? -0.8 : -0.6);
        const looks = ramp(t, T.looks, T.looks + 0.4);
        ex.update(told0, { mood: hop > 0 || looks > 0.5 ? 'hover' : 'swoon', was: 'swoon', blend: hop > 0 ? 1 : looks, energy: 0.55 });
      } else if (t > T.back - 0.1 && t < T.drops + 0.9) {
        was(owner, Math.min(t, T.drags), spot);
        const at = t < T.drags ? spot.clone() : haulFrom(taken(owner)).at(Math.min(t, T.drops), v(0, 0, 0));
        const loose = Math.max(0, t - T.drops);
        grab.show(told0, {
          at,
          size: 1,
          room: BOTH,
          front: 3.5,
          toward: pulled(owner, t),
          drawn: boxed(t),
          held: ramp(t, T.drawn, T.drags + 0.1),
          tow: { much: ramp(t, T.drawn - 0.1, T.drags + 0.2), to: MOUTH },
          away: 14 * (1 - ramp(t, T.back - 0.1, T.draws)) ** 2,
          light: 1 - ramp(loose, 0, 0.12),
          gone: 14 * loose ** 1.3,
        });
      } else ex.group.visible = false;

      // The bin, with the two keys somebody threw away in it.
      const deep = !undone && t > T.back;
      basket.group.visible = true;
      litter.show(cue, owner, story);
      shade.uCast.value = deep ? ramp(t, T.back, T.draws) : 0;
      if (deep) {
        lit.color.set('#ffdcae');
        // It swings, and the shadow of the wire goes to and fro over everything in there.
        lit.position.copy(DEPTHS).x += (soft ? 0.5 : 1.6) * Math.sin((t - T.binned) * 2.1);
        shade.uLamp.value.copy(lit.position);
        // Off to one side of the way in, and with a long reach, or it would burn whoever goes past it.
        lit.decay = 1;
        lit.intensity = 80 * ramp(t, T.back, T.draws);
      }
      for (const [i, { group: key, plastic }] of keys.entries()) {
        const since = time - (i ? T.z : T.control);
        key.visible = !undone;
        key.position.copy(THROWN[i].at).y -= 8.4 * THROWN_KEY - 0.1 + 0.3 * down[i];
        const waiting = ramp(t, T.binned, T.binned + 0.3) * 0.35 * (0.5 + 0.5 * Math.sin(told0.beat * Math.PI * 2));
        plastic.emissiveIntensity = deep ? 0.05 + waiting + (since > 0 ? 0.7 * Math.exp(-3 * since) : 0) : 0.03;
      }
      clock.show(dark, t - T.dark, told0.kick);
      grade.split = 0;
    },
    dispose() {
      clock.dispose();
      grab.dispose();
      hung.dispose();
      litter.dispose();
      for (const group of [stage.group, room.group]) group.removeFromParent();
      release(scene);
      room.dispose();
      stage.dispose();
    },
  };
};
const NOTHING: readonly Solid[] = [];
const STICKING: readonly Solid[] = [STUCK];
/** Over the two of them, about as high as whoever jumps on them. */
const BOTH_KEYS = v(0, 0, 0)
  .lerpVectors(THROWN[0].at, THROWN[1].at, 0.5)
  .setY(BOTTOM.y + 1.7);
/** The middle of the bin's rim. */
const MOUTH = v(BIN.x, BIN.rim, BIN.z);
/** What the sun, the sky and the room give in the frame that has to look like the office. */
const ARRIVING = { sun: 0.12, sky: 0.2, air: 0.6 } as const;
/** How far behind the mouse the end of its tail comes along. */
const TAIL = 15;
const WARM = new THREE.Color(1.5, 1.1, 0.75);
const NIGHT = new THREE.Color('#24469c');
