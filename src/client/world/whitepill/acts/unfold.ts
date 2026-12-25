import * as THREE from 'three';
import { FLOOR, JUKEBOX } from '../../../../shared/layout';
import type { Spot as Berth } from '../../concert/act';
import type { Owner } from '../../concert/owner';
import { borrowSet, type Lamp, type Spot } from '../../concert/office/set';
import { Shift } from '../../concert/office/shift';
import { footprint } from '../../concert/owner';
import { breathe } from '../../concert/turns';
import type { Venue } from '../../concert/venue';
import { look, type MakeAct, release, unculled } from '../act';
import { buildFigurehead, HAULS } from '../colony/figurehead';
import { buildFlotilla, FLEET_CREW } from '../colony/flotilla';
import { buildPlough, pressure } from '../colony/plough';
import { buildRush } from '../colony/rush';
import { buildSplash } from '../colony/splash';
import { buildSpray, SOIL } from '../colony/spray';
import { TITLE_SHOWS, titleAt, titlePill, titleShade } from '../colony/title';
import { aboard, ADRIFT, daylight, digs, drenched, heightAt, LAKE, ploughed, reach, ROAD, sailed, shine, skidded, skidOf, skims, SKIPS, SPINS, STOPPED, STRAIGHT, swung, touched, wave } from '../colony/voyage';
import { buildWonders, FALLS, WHALE_SHOWS, WHALE_SIZE, whaleAt, whaleEye } from '../colony/wonders';
import { AWAY, blown, borrowCargo, LEAVES } from '../office/cargo';
import { isJukebox, onBoard, onDeck, SILL } from '../office/places';
import { Islands } from '../office/islands';
import { BREAK, broken, ISLANDS } from '../office/plan';
import { walls } from '../office/shell';
import { Wavers } from '../office/wavers';
import { ramp, timeOfBar, TITLE } from '../score';
import { clamp01, mix } from '../stage/kit';

const BAR = { sets: timeOfBar(9), clear: timeOfBar(11), dive: timeOfBar(12), skims: timeOfBar(14), quiet: timeOfBar(15), ploughs: timeOfBar(15.75) } as const;

/** When there is something new to look at. */
const SIGHTS = { river: timeOfBar(10.15), whale: timeOfBar(10.9), through: timeOfBar(12.6), lake: timeOfBar(13.1) } as const;
const PILL = { radius: 33, length: 206 } as const;
/** Where the headliner stands: right up in the bow, their back to the way they are going. */
const BOW = new THREE.Vector3(-15.6, 0, 0);
/** How fast each touch of the water throws whoever is standing, in metres a second. */
const HOPS = [3.4, 2.5, 1.5, 2.2] as const;
/** How long the wind takes to put somebody back who went over the side. */
const CAUGHT = 1.7;
/** How far below the floor is too far to climb back from. Nobody may be under it when it closes. */
const sunk = (time: number) => mix(-2.4, -0.3, ramp(time, BREAK.joins - 0.9, BREAK.joins - 0.1));
/** Two of somebody else's crew stand on each piece that is not ours. */
const STRAYS = ISLANDS.flatMap(({ piece, stray }, i) => (stray === undefined ? [] : [-1, 1].map((side) => ({ i, x: piece.x + side * 0.9, z: piece.z + side * 0.5 }))));
const UP = new THREE.Vector3(0, 1, 0);
/** The furthest the bank of earth moves anybody in a frame, in metres. */
const LED = 0.15;
/** Metres outside the edge of the deck, negative on it. */
const over = ({ x, z }: THREE.Vector3) => Math.max(FLOOR.minX - x, x - FLOOR.maxX, FLOOR.minZ - z, z - FLOOR.maxZ);

export const unfold: MakeAct = async (kit) => {
  const { soft, host, colony, performer } = kit;
  const set = await borrowSet(kit);
  const { scene } = set;
  const gone = walls(set);
  const { cargo, back } = await borrowCargo(kit, set);
  const shift = new Shift(set, undefined, host.workers);
  const guests = new THREE.Group();
  const spray = buildSpray(colony.noise);
  const soil = buildSpray(colony.noise, SOIL);
  const splash = buildSplash(colony.noise);
  const fleet = await buildFlotilla();
  await breathe();
  const islands = await Islands.make(set, gone, cargo.beyond.texture, colony.noise);
  const crew = await Wavers.make(
    host.renderer,
    set.desks.length + STRAYS.length + FLEET_CREW,
    host.workers.map((w) => w.color),
  );
  const wonders = await buildWonders(colony.air);
  await breathe();
  const rush = buildRush();
  const plough = buildPlough(colony.air);
  const figurehead = buildFigurehead(performer, BOW);
  await breathe();
  const pill = titlePill(TITLE, PILL.radius, PILL.length);
  const shade = titleShade(PILL.radius, PILL.length);
  const title = { ahead: 0, y: 0, roll: 0 };
  /** What stands in the colony and not on the deck. */
  const ashore = new THREE.Group();
  ashore.matrixAutoUpdate = false;
  ashore.add(pill.mesh, shade, wonders.group, plough.group, splash.foam);
  guests.add(shift.droids.group, spray.group, splash.aboard, soil.group, fleet.group, islands.group, crew.mesh, rush.group, ashore);
  const seen = unculled(host, guests, cargo.group);
  // The office has its own lights, and a different number of them would mean compiling every one of its materials again.
  const lamps: THREE.Object3D[] = [];
  colony.group.traverse((node) => {
    if (node instanceof THREE.Light) lamps.push(node);
  });

  const ship = new THREE.Matrix4();
  /** From the deck's metres to the whale's own. */
  const whale = new THREE.Matrix4();
  const palm = new THREE.Vector3();
  const touch = new THREE.Matrix4();
  const onWhale = (time: number) => whale.copy(whaleAt(time, whale).invert()).multiply(aboard(time, soft, ship));
  const swims = (time: number) => time > WHALE_SHOWS.from && time < WHALE_SHOWS.to;
  const afloat = new THREE.Matrix4();
  const light = new THREE.Color();
  const to = new THREE.Vector3();
  const sunward = new THREE.Vector3();
  const eyes = new THREE.Color(1, 1.12, 1.2);
  const glow: Lamp[] = Array.from({ length: 4 }, (_, i) => ({ at: new THREE.Vector3(-16.5, 2.6, [-9, -3, 3, 9][i]), reach: 34, color: new THREE.Color(1, 0.5, 0.2), power: 1 }));
  const spots: Spot[] = Array.from({ length: 16 }, () => ({ at: new THREE.Vector3(), toward: new THREE.Vector3(), reach: 4, color: new THREE.Color(), power: 0 }));
  const settled = new THREE.Color(1, 0.94, 0.86);
  const plain = new THREE.Color(1, 1, 1);
  const grade = look({ film: 0, bloom: 0.42, grain: 0.02, vignette: 0.25 });

  // Not the yard round the office either, or the bow would be a step down to it.
  const solids = (set.venue.solids ?? []).filter(onBoard);
  const cleared = solids.filter((solid) => !isJukebox(solid));
  /** Whoever put the record on stands facing the jukebox, and everything worth seeing is behind it. */
  const jukebox: THREE.Object3D[] = [];
  set.room.traverse((node) => {
    if ((node.userData.interact as { kind?: string } | undefined)?.kind === 'jukebox') jukebox.push(node);
  });
  const [heels, turned, blew] = [new THREE.Vector3(JUKEBOX.x + JUKEBOX.depth / 2, 0, JUKEBOX.z), new THREE.Euler(), new THREE.Matrix4()];
  /** It rocks on its heels, tips over backwards and goes. */
  const goes = (since: number) => {
    const t = Math.max(0, since);
    const rocks = 0.07 * Math.sin(since * 21) * ramp(since, -0.55, -0.05) * (1 - ramp(since, 0, 0.3));
    blew.makeRotationFromEuler(turned.set(0.22 * t * t, 0.3 * t * t, -Math.abs(rocks) - 0.42 * t ** 1.6));
    return blew.setPosition(blown(since, sight).add(heels)).multiply(touch.makeTranslation(-heels.x, 0, -heels.z));
  };
  const deck = (x: number, z: number) => (onDeck(x, z) ? 0 : -Infinity);
  const landed = (x: number, z: number) => (onDeck(x, z) ? 0 : ROAD);
  const raft: Venue = { ...set.venue, ground: deck, solids, near: 0.06, far: 3600 };
  /** The floor's pieces, wherever they are at the moment asked about. Cracks start at the headliner's feet. */
  let sailing = Number.NaN;
  const sail = (time: number) => {
    if (time === sailing) return;
    sailing = time;
    islands.sail(time, soft, BOW, swung);
  };
  const wind = new THREE.Vector3();
  const grabbed = footprint();
  /** Edges towards the stern for friends to hold on to: the ends of the desks and the back of the sofa. */
  const ends = solids.flatMap(({ x, z, half, top }) => {
    if (!half || top < 0.5 || top > 0.9) return [];
    return (half[1] > 1.5 ? [-0.7, 0, 0.7] : [0]).map((share) => ({ x: x + half[0], z: z + share * half[1], top }));
  });
  const berths: Berth[] = Array.from({ length: 4 }, () => ({ at: new THREE.Vector3(), yaw: Math.PI / 2, pose: 'cling', settled: 0 }));
  /** The earth that piles up against the bow pushes them back from it, or they would have it in their eyes. */
  const behind = (at: THREE.Vector3, bank: number, round: number) => {
    if (over(at) > SILL + 0.7) return;
    const inset = (lead: number) => mix(-SILL, 1.5, bank * ramp(lead, 0.35, 0.8));
    const [ahead, aside] = [Math.cos(round), Math.sin(round)];
    // Whoever drifts back in over an edge that has turned to the front is some way outside it, and is not put back in one go.
    const led = (from: number, low: number, high: number) => from + THREE.MathUtils.clamp(THREE.MathUtils.clamp(from, low, high) - from, -LED, LED);
    at.x = led(at.x, FLOOR.minX + inset(ahead), FLOOR.maxX - inset(-ahead));
    at.z = led(at.z, FLOOR.minZ + inset(aside), FLOOR.maxZ - inset(-aside));
  };
  const adrift: Venue = { ...raft, ground: () => -Infinity };
  const weight = (time: number) => mix(ADRIFT, 1, ramp(time, BAR.ploughs, STOPPED)) * mix(1, 0.45, ramp(time, BAR.dive, BAR.dive + 0.8) * (1 - ramp(time, BAR.skims - 0.5, BAR.skims)));

  const latest = (deeds: Owner['deeds'], kind: string) => deeds.last(kind)?.time ?? -1;
  /** Whether they are in the air by a jump of their own. */
  const leapt = (deeds: Owner['deeds']) => latest(deeds, 'jump') > Math.max(latest(deeds, 'land'), latest(deeds, 'overboard'));
  /** The fall they are being brought back from. */
  const lifted = (time: number, deeds: Owner['deeds']) => {
    const lost = deeds.last('overboard');
    return lost && time - lost.time < lost.strength ? lost : null;
  };
  const [seenFrom, sight, facing] = [new THREE.Vector3(), new THREE.Vector3(), [new THREE.Spherical(), new THREE.Spherical()] as const];
  /** Turns from one thing to another the way a head does, and not along the line between them, which may go through the owner. */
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
  /** What there is to see on the way: the headliner, the river that goes up, the whale's eye as it comes alongside, the river as they go through it, and the lake. */
  const sights = (time: number, at: THREE.Vector3, eye: THREE.Vector3, out: THREE.Vector3) => {
    const deck = afloat.copy(aboard(time, soft, ship)).invert();
    figurehead.face(time, at, STRAIGHT, out);
    // Right up beside them there is more to see over the bow.
    turnTo(out, sight.set(-90, 4, 0), (1 - ramp(Math.hypot(at.x - BOW.x, at.z - BOW.z), 2.5, 6)) * (1 - ramp(time, HAULS.jumps, HAULS.comes)), eye);
    const river = (up: number) => sight.set(FALLS.x, heightAt(time) + up, FALLS.z).applyMatrix4(deck);
    turnTo(out, river(-6), ramp(time, SIGHTS.river, SIGHTS.river + 0.8), eye);
    if (time > SIGHTS.whale && time < SIGHTS.through + 1) {
      whale.copy(whaleAt(time, whale)).premultiply(deck);
      const side = Math.sign(seenFrom.copy(eye).applyMatrix4(touch.copy(whale).invert()).x) || 1;
      turnTo(out, whaleEye(side, sight).applyMatrix4(whale), ramp(time, SIGHTS.whale, SIGHTS.whale + 0.7), eye);
      turnTo(out, river(-10), ramp(time, SIGHTS.through, SIGHTS.through + 0.6), eye);
    }
    turnTo(out, figurehead.face(time, at, STRAIGHT, sight), ramp(time, SIGHTS.lake, SIGHTS.lake + 0.6), eye);
    turnTo(out, sight.set(-70, -6, 0), ramp(time, HAULS.slips, HAULS.slips + 0.4) * (1 - ramp(time, HAULS.leaps, HAULS.leaps + 0.3)), eye);
    return out;
  };

  return {
    id: 'unfold',
    scene,
    look: grade,
    spawn: () => ({ at: new THREE.Vector3(JUKEBOX.x - 1.3, 0, JUKEBOX.z), yaw: Math.PI / 2 }),
    arrive: (_cue, owner) => ({ at: owner.at.clone(), yaw: owner.yaw, from: { at: owner.at.clone(), yaw: owner.yaw } }),
    // Not the title once it is on its way over, or everybody would spin round after it.
    focus({ time }, out, owner) {
      const { at, eye, deeds } = owner;
      if (time < BAR.quiet - 0.3) sights(time, at, eye, out);
      else {
        const { ahead, y } = titleAt(time, title);
        const skid = skidOf(owner);
        out.set(-Math.max(150, ahead), y - 4, 0).applyAxisAngle(UP, -skidded(time, skid));
        turnTo(out, figurehead.face(time, at, skid, sight), ramp(time, timeOfBar(15.5), timeOfBar(15.8)), eye);
      }
      // Whoever fell in glances at where they will come down, and has the rest of the way up for the view.
      const lost = lifted(time, deeds);
      if (!lost) return out;
      const k = (time - lost.time) / lost.strength;
      sight.copy(lost.toward);
      if (broken(time)) sight.applyMatrix4(islands.under(sight.x, sight.z));
      return turnTo(out, sight, 0.45 * ramp(k, 0.35, 0.6) * (1 - ramp(k, 0.75, 1)), eye);
    },
    wide: ({ time }) => (time < BAR.quiet - 0.3 ? (time > SIGHTS.river && time < SIGHTS.lake ? 14 : 2) : mix(PILL.length, 8, ramp(time, timeOfBar(15.5), timeOfBar(16)))),
    venue({ time }, owner) {
      const { at, body, deeds } = owner;
      const gravity = weight(time);
      // Only a jump of their own takes them over an edge, and none does in the dive, where the deck throws everybody.
      const free = !body.grounded && leapt(deeds) && time < BREAK.closes;
      // Once it lies still somebody may be on their way back up from the field.
      if (!broken(time)) {
        const bank = time < STOPPED ? pressure(time) : 0;
        const round = skidded(time, skidOf(owner));
        const keep = bank > 0 && !lifted(time, deeds) ? (spot: THREE.Vector3) => behind(spot, bank, round) : undefined;
        return { ...raft, edge: free ? 'fall' : 'stop', keep, solids: [...(time < LEAVES.jukebox ? solids : cleared), ...cargo.solids(time)], ground: time < STOPPED ? deck : landed, gravity };
      }
      sail(time);
      const under = islands.solids(at, 11);
      return { ...adrift, edge: body.grounded ? 'stop' : 'fall', keep: free || body.grounded || lifted(time, deeds) ? undefined : islands.over, solids: under, gravity, drift: body.grounded ? undefined : islands.draught(at, wind) };
    },
    // It drops from under them, and they grab whatever is nearest and stream out behind it until it is on land.
    squad({ time }, owner) {
      const settled = ramp(time, BAR.dive + 0.5, BAR.dive + 1.4) * (1 - ramp(time, timeOfBar(15.1), timeOfBar(15.45)));
      if (settled <= 0 || !broken(time)) return null;
      sail(time);
      const stood = owner.trail.when(BAR.dive + 0.5, grabbed)?.at ?? owner.at;
      const free = [...ends];
      for (const [i, berth] of berths.entries()) {
        const side = i % 2 ? -1 : 1;
        const cost = (end: (typeof ends)[number]) => Math.hypot(end.x - stood.x, end.z - stood.z - side * 3.5) + (Math.hypot(end.x + 0.9 - stood.x, end.z - stood.z) < 3.4 ? 20 : 0);
        const end = free.reduce((a, b) => (cost(b) < cost(a) ? b : a));
        free.splice(free.indexOf(end), 1);
        const under = islands.under(end.x - 0.5, end.z);
        berth.at.set(end.x + 0.02, end.top + 0.03, end.z).applyMatrix4(under);
        berth.yaw = Math.PI / 2 + Math.atan2(under.elements[8], under.elements[10]);
        // Somebody who comes up to them has the place to themselves.
        // Their feet go up as the deck drops away, and come down when it hits something.
        const { since, hard } = touched(time - 0.04 * i);
        berth.tip = (soft ? 0.3 : 1) * (mix(0.85, 0.5, ramp(time, BAR.skims, BAR.quiet)) - 1.5 * hard * Math.exp(-5 * since) * ramp(since, 0, 0.09));
        berth.settled = settled * ramp(Math.hypot(owner.at.x - berth.at.x - 0.8, owner.at.z - berth.at.z), 1.8, 3);
      }
      return berths;
    },
    play({ time }, { at, ahead, eye, body, deeds, size }, dt) {
      if (time >= LEAVES.jukebox - 0.5 && time - dt < LEAVES.jukebox - 0.5) host.sound('thud', 0.4);
      if (time >= LEAVES.jukebox && time - dt < LEAVES.jukebox) host.sound('whoosh', 0.8);
      if (time >= TITLE_SHOWS.over - 0.25 && time < TITLE_SHOWS.over + 0.2 && !deeds.last('title')) {
        deeds.note('title', time, at);
        body.shake(0.45);
        host.sound('whoosh', 1);
      }
      const touch = SKIPS.findLastIndex((skip) => time >= skip.time && time < skip.time + 0.25);
      if (touch >= 0 && deeds.last('skip')?.what !== String(touch)) {
        const { hard } = SKIPS[touch];
        deeds.note('skip', time, at, undefined, hard, String(touch));
        // Everybody comes off the deck, and is back on it for the next one.
        if (body.grounded) body.launch(-1.2 * hard, HOPS[touch], 0);
        body.shake(0.9 * hard);
        host.sound('skipped', hard);
      }
      for (const lands of [HAULS.grips, HAULS.slams])
        if (time >= lands && time - dt < lands) {
          body.shake(0.6);
          host.sound('heavy', 1);
        }
      if (time >= SPINS && time < SPINS + 0.4 && !deeds.last('skid')) deeds.note('skid', time, at, ahead);
      if (time >= STOPPED && time - dt < STOPPED) {
        body.shake(0.9);
        host.sound('heavy', 1);
      }
      // Within a hand's reach of the whale, it feels it.
      if (swims(time) && time - (deeds.last('whale')?.time ?? -9) > 1.1) {
        palm
          .copy(eye)
          .setY(eye.y + 0.9 * size)
          .applyMatrix4(onWhale(time));
        const beside = Math.hypot(palm.x / WHALE_SIZE.half, palm.y / WHALE_SIZE.belly);
        if (beside < 1.02 && Math.abs(palm.z) < WHALE_SIZE.long * 0.4) {
          deeds.note('whale', time, at, palm, 1);
          host.sound('whoosh', 0.7);
        }
      }
      const parted = broken(time);
      const caught = deeds.last('overboard');
      if (caught) {
        const k = (time - caught.time) / caught.strength;
        if (k < 1) {
          sail(time);
          to.copy(caught.toward);
          if (parted) to.applyMatrix4(islands.under(to.x, to.z));
          // Keep the landing behind the bank, not the whole flight. Clamping mid-air yanks them in as they cross the edge.
          else if (time < STOPPED && pressure(time) > 0) behind(to, pressure(time), skidded(time, skidOf({ deeds })));
          // A stray can leave them eighty metres from the deck. Hold cruising speed longer without changing either end of the catch.
          const e = 1.25 * k - 0.125 * ((2 * k - 1) ** 5 + 1);
          return body.hold(to.set(mix(caught.at.x, to.x, e), mix(caught.at.y, to.y + 0.05, e) + 13 * k * (1 - k), mix(caught.at.z, to.z, e)));
        }
      }
      // Close to the end nobody may be below the road when it arrives.
      if (time > STOPPED) return;
      if (parted ? body.grounded || at.y > sunk(time) : over(at) < 0 || (at.y > (time < BAR.ploughs ? -1 : ROAD) && over(at) < 12)) return;
      sail(time);
      deeds.note('overboard', time, at, islands.haven(at, to), THREE.MathUtils.clamp(STOPPED + 0.3 - time, 0.6, CAUGHT));
      host.sound('whoosh', 0.9);
    },
    update(cue, owner) {
      const { time } = cue;
      const skid = skidOf(owner);
      const angle = skidded(time, skid);
      const { along, across } = reach(angle);
      const clear = ramp(time, BAR.sets, timeOfBar(11));
      grade.tint.lerpColors(settled, plain, clear);
      grade.hands.setRGB(1, 0.86, 0.72).lerp(plain, clear * 0.6);
      seen();
      set.begin();
      set.guard(() => {
        const { lease } = set;
        lease.add(scene, guests, cargo.group, colony.group);
        for (const node of gone) if (node.visible) lease.hide(node);
        for (const lamp of lamps) lease.hide(lamp);
        sail(time);
        const going = sailed(time);
        islands.group.visible = islands.show(time, BOW, { gone: going.gone, clouded: ramp(time, timeOfBar(9.6), timeOfBar(10.4)) * (1 - ramp(time, timeOfBar(13), timeOfBar(13.6))), wet: drenched(time), over: onWhale(time) });
        cargo.sail(time, owner.at, broken(time) ? islands.under : undefined);
        for (const node of jukebox) {
          if (time > LEAVES.jukebox + AWAY) lease.hide(node);
          else if (time > LEAVES.jukebox - 0.55) lease.carry(node, goes(time - LEAVES.jukebox));
        }
        if (scene.background) lease.set(scene, 'background', null);
        colony.update(cue, { ...daylight(time), path: 2.2, clear: [], lake: LAKE, furrow: ploughed(time, skid), heave: wave(time, soft), ripple: shine(time), afloat: afloat.copy(aboard(time, soft, ship, skid)).invert() });
        set.mood({ overhead: 0.77, rows: 0, air: light.setRGB(0.42, 0.33, 0.22), bulbs: 0.8, glow: 1, unlit: 1, daylight: 0 });
        set.light(cargo.glows(spots, broken(time) ? islands.under : undefined), glow);
        for (const [{ group, uniforms }, power, speed] of [
          [spray, skims(time), going.speed],
          [soil, digs(time), 9 + going.speed],
        ] as const) {
          group.visible = power > 0.01;
          // It comes off whatever leads.
          group.rotation.y = -angle;
          group.scale.set(along / FLOOR.maxX, 1, across / FLOOR.maxZ);
          uniforms.time.value = time;
          uniforms.speed.value = speed;
          uniforms.power.value = power * (soft ? 0.5 : 0.82 + 0.24 * cue.kick);
          uniforms.water.value = -ship.elements[13];
        }
        ashore.matrix.copy(afloat);
        ashore.matrixWorldNeedsUpdate = true;
        to.setFromMatrixPosition(ship);
        plough.update(time, cue.kick, soft, skid, palm.copy(owner.at).applyMatrix4(ship));
        wonders.update(cue, to, owner.deeds.last('whale'));
        rush.update(cue, owner.eye, going, clamp01(1 - (Math.abs(to.z - FALLS.z) - 16) / 12));
        pill.mesh.visible = time > TITLE_SHOWS.from;
        titleAt(time, title);
        pill.mesh.position.set(0, title.y, to.z - title.ahead);
        pill.mesh.rotation.set(title.roll, 0, 0.012 * Math.sin(time * 0.6));
        const { sun } = colony;
        sunward.copy(sun.position).sub(sun.target.position);
        shade.visible = pill.mesh.visible;
        shade.position.set(0, 1, pill.mesh.position.z - (sunward.z / Math.max(0.3 * sunward.length(), sunward.y)) * title.y);
        shade.material.uniforms.deck.value = to.z - shade.position.z;
        shade.material.uniforms.heading.value.set(Math.cos(angle), Math.sin(angle));
        const shaded = shade.visible ? 1 - THREE.MathUtils.smoothstep(Math.abs(shade.position.z - to.z), 22, 52) : 0;
        grade.tint.multiplyScalar(1 - 0.22 * shaded);

        lease.add(scene, performer.group);
        figurehead.show(cue, owner, skid, broken(time) ? islands.under : null);
        // The colony's sun, through the office's own lamp.
        sunward.copy(colony.sun.position).sub(colony.sun.target.position).transformDirection(afloat);
        splash.update(time, ship, sunward, soft);
        lease.copy(set.sun.position, sunward.multiplyScalar(60));
        lease.copy(set.sun.color, colony.sun.color);
        lease.set(set.sun, 'intensity', 2.4 * clear * (1 - 0.7 * shaded));
        const awake = time > BREAK.cracks;
        shift.droids.group.visible = !awake;
        crew.mesh.visible = awake;
        shift.show(eyes, () => ({ gaze: { yaw: 0, pitch: 0 }, lid: 1 }));
        if (!awake) return;
        crew.begin(cue, owner);
        // Up on their chairs as the crack reaches them.
        for (const { seat, def } of set.desks) if (!seat.children.length) crew.add(seat.matrixWorld, 0, 0, 0, BREAK.cracks + 0.1 + Math.hypot(def.x - BOW.x, def.z) * 0.03);
        if (broken(time)) for (const { i, x, z } of STRAYS) crew.add(islands.matrices[i], x, 0, z);
        fleet.update(cue, afloat, crew);
        crew.end();
      });
    },
    drawn() {
      set.end();
      performer.group.scale.setScalar(1);
    },
    dispose() {
      set.dispose();
      colony.group.removeFromParent();
      pill.press.dispose();
      release(guests, new Set([colony.noise]));
      islands.dispose();
      crew.dispose();
      fleet.dispose();
      back();
    },
  };
};
