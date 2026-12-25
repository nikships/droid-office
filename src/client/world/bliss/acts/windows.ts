import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import type { Spot } from '../../concert/act';
import { bearing } from '../../concert/owner';
import type { Solid, Venue } from '../../concert/venue';
import { costume, Troupe } from '../../whitepill/monuments/troupe';
import { openQuarry } from '../../whitepill/monuments/materials';
import { colourful } from '../../concert/crowd/crowd';
import { look, type MakeAct } from '../act';
import { STRANGERS, unorange } from '../crowd';
import type { Touch } from '../hill';
import { feet } from '../hill/feet';
import type { Indoors } from '../hill/light';
import { roomLight } from '../panes';
import { buildAir } from '../panes/air';
import { buildBed, DOWN, EVERY, STOMPS, TOSS } from '../panes/bed';
import { buildConductor, DOORWAY, LYING, MOUNTS, PLACE, STAMPS, UP as RISES } from '../panes/conductor';
import { buildDust, type Puff } from '../panes/dust';
import { B, CUSHION, falling, height, LAND } from '../panes/fall';
import { buildFallen } from '../panes/fallen';
import { buildFallers } from '../panes/fallers';
import { greening } from '../panes/green';
import { buildDeadTurf, buildSeeds, PUFFS } from '../panes/ground';
import { buildHall, STAFF } from '../panes/hall';
import { buildLast, HOPS, LAST, SHUT } from '../panes/last';
import { buildMeadow } from '../panes/meadow';
import { buildMirrored } from '../panes/mirrored';
import { buildPapers } from '../panes/papers';
import { buildShaft, depths, HALL } from '../panes/shaft';
import { type Break, buildShards } from '../panes/shards';
import { buildBlade } from '../panes/touch';
import { type Cue, ramp, sung, timeOfBar } from '../score';
import { breathe } from '../../concert/turns';

const GRASS = 'Go touch the grass';
const T = {
  touch: sung(GRASS, 'touch'),
  grass: sung(GRASS, 'grass'),
  /** It has waited long enough for them, and bows by itself. */
  waits: sung(GRASS, 'grass') - 0.16,
  last: timeOfBar(25),
  /** The bar of the last window snaps shut in the dark, and then the sky goes up. */
  clears: SHUT + 0.3,
} as const;
/** How far in front of whoever has landed the blade comes up, and when. */
const BLADE = { away: 3.1, at: LAND + 0.32 } as const;
/** Friends gather round it: how far to each side, and how far beyond it. */
const ROUND = [
  [1.75, 0.35],
  [-1.75, 0.35],
  [1.35, 1.65],
  [-1.35, 1.65],
] as const;
/** Where they come down, in front of the famous hill. */
const SITE = { x: 4, z: 64 } as const;
/** The air that comes out of the last window: its strongest in metres a second, and how far off it is first felt and then full. */
const DRAUGHT = { speed: 9.5, from: 35, to: 27 } as const;
/** Steering room in the canyon, and how close to the middle the draught through the hall pulls everybody. */
const ROOM = 14;
const HALL_ROOM = { x: 11, z: 5.4 } as const;

const { lerp, clamp } = THREE.MathUtils;
const FLAT = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
const PALE = new THREE.Color('#dff2ff');
/** What comes out of the last window, and what falls on the one blade. */
const LAMPS = new THREE.Color(1.5, 1.42, 1.3);
const SPOT = new THREE.Color(2.1, 2.2, 1.6);
const DAY = new THREE.Color(1.15, 1.1, 1.05);
const HANDS = new THREE.Color(0.62, 0.68, 0.86);
const UP = new THREE.Vector3(0, 1, 0);

export const windows: MakeAct = async (kit) => {
  const { hill, host, performer, soft } = kit;
  const scene = new THREE.Scene();
  hill.useShadows(host.renderer);
  const foot = new THREE.Vector3(SITE.x, hill.heightAt(SITE.x, SITE.z), SITE.z);
  const light = depths();
  const mist = { color: light.haze.clone(), thick: 0.021 };
  const shaft = await buildShaft(foot, light, soft);
  const fallers = await buildFallers(foot, light, soft);
  const air = buildAir(light, soft);
  await breathe();
  const shards = buildShards(light);
  const turf = buildDeadTurf(foot, hill.heightAt, host.renderer, mist);
  const seeds = buildSeeds(soft ? 40 : 110);
  const blade = buildBlade();
  const quarry = openQuarry(host.renderer);
  const droid = await costume();
  const people = new Troupe(STAFF, droid, quarry);
  const colors = [...host.workers.map(({ color }) => unorange(color)).filter(colourful), ...STRANGERS];
  const hall = await buildHall(foot, light, people, colors);
  const last = await buildLast(foot, light, people);
  await breathe();
  const bed = buildBed(foot, soft);
  const conductor = buildConductor(performer, foot, hill.heightAt, bed, soft);
  const fallen = await buildFallen(foot, hill.heightAt, light, soft);
  const meadow = await buildMeadow(foot, hill.heightAt, droid, colors, quarry, fallen.stands, bed);
  const papers = buildPapers(conductor.lets, { at: new THREE.Vector3(meadow.table.x, meadow.table.top, meadow.table.z), time: meadow.all }, hill.heightAt, soft);
  await breathe();
  const mirrored = buildMirrored(droid, quarry, -28.6);
  const dust = buildDust(mist);
  const canyon = new THREE.Group();
  const glow = new THREE.HemisphereLight('#fff3df', '#5f86c4', 2.4);
  glow.position.set(0, 0.5, -1);
  canyon.add(shaft.group, fallers.group, hall.group, shards.mesh, glow);
  scene.add(canyon, air.dome, air.loose, last.group, mirrored.mesh, fallen.group, meadow.group, papers.mesh, turf.group, blade.group, blade.lamp, dust.mesh, seeds.mesh);
  // The light from the last window on everybody who stands in front of it.
  const lamps = new THREE.DirectionalLight('#fff2e0', 0);
  lamps.position.set(foot.x, foot.y + 26, foot.z - 60);
  lamps.target.position.copy(foot);
  scene.add(lamps, lamps.target);
  // As many lights as the hill brings, so nothing that is falling past needs another shader when it arrives.
  const unlit = new THREE.Group().add(new THREE.DirectionalLight('#000', 0), new THREE.HemisphereLight('#000', '#000', 0));
  scene.add(unlit);

  const grade = look({ bloom: 0.5, bloomThreshold: 1.05, vignette: 0.24, saturation: 1.12 });
  const sun = new THREE.Vector3();
  const spot = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const cued = new THREE.Vector3();
  const haze = new THREE.Color();
  const m = new THREE.Matrix4();
  const drift = new THREE.Vector3();
  const standing = (x: number, z: number) => hill.heightAt(x, z) + bed.sinks(x, z);
  const venue: Venue = { ground: standing };
  /** What stops anybody walking into the meeting, then the table it was really at, then the giant's feet. */
  const wall: Solid = { x: foot.x, z: last.z, half: [LAST.width / 2 + 0.5, 2.6], top: foot.y + LAST.height };
  const field: Solid[] = [meadow.table];
  /** The headliner on his front, and then on his feet. */
  const prone: Solid = { x: foot.x + LYING.x, z: foot.z + LYING.z, half: [3, 9], top: foot.y + 3.4 };
  const doorman: Solid = { x: foot.x + DOORWAY.x, z: last.z + DOORWAY.z, radius: 3, top: foot.y + 17 };
  const feetOf: Solid = { x: 0, z: 0, radius: 0, top: 0 };
  const giant = [feetOf];
  const tightness = (time: number) => ramp(time, B(2) + 0.25, B(4) - 0.12) * (1 - ramp(time, B(5), B(5) + 0.3));
  const keep = (at: THREE.Vector3, k: number) => {
    const x = lerp(ROOM + 1, HALL_ROOM.x, k);
    const z = lerp(ROOM + 1, HALL_ROOM.z, k);
    at.x = clamp(at.x, foot.x - x, foot.x + x);
    at.z = clamp(at.z, foot.z - z, foot.z + z);
  };
  const flying = { mode: 'fall', gravity: 1e-4, drift, bounds: { x: foot.x, z: foot.z, radius: ROOM }, lens: 70, edge: 'fall', near: 0.05 } as const;

  /** When each window that falls with them goes: on its beat, or before it if they closed it or fell into it. */
  const shutting = ({ deeds }: Owner) =>
    Array.from({ length: fallers.count }, (_, i) => {
      const deed = deeds.log.find(({ kind, what }) => (kind === 'close' || kind === 'break') && what === String(i));
      return deed && deed.time < fallers.goes(i) ? { time: deed.time, broken: deed.kind === 'break' } : { time: fallers.goes(i), broken: false };
    });
  /** The same for the ones that came down round them. */
  const emptied = ({ deeds }: Owner) => {
    const at = Array.from({ length: fallen.count }, (_, i) => fallen.goes(i));
    for (const { kind, what, time } of deeds.log) if (kind === 'empty') at[Number(what)] = Math.min(at[Number(what)], time);
    return at;
  };
  const landed = ({ deeds }: Owner) => deeds.log.find(({ kind }) => kind === 'touchdown');
  const pulled = ({ deeds }: Owner) => deeds.all('pull').map(({ time }) => time);
  /** The blade comes up in front of wherever they landed, whichever way they were looking. */
  const bladeAt = (owner: Owner, out: THREE.Vector3) => {
    const deed = landed(owner);
    out.copy(deed?.toward ?? spot.set(0, 0, -1)).setY(0);
    if (out.lengthSq() < 1e-4) out.set(0, 0, -1);
    out.setLength(BLADE.away).add(deed?.at ?? foot);
    return out.setY(hill.heightAt(out.x, out.z));
  };
  /** They touch it, or just before the word it stops waiting for them. */
  const touched = ({ deeds }: Owner) => deeds.log.find(({ kind }) => kind === 'touch')?.time ?? T.waits;

  return {
    id: 'windows',
    scene,
    look: grade,
    spawn: ({ time }) => ({
      at: spot
        .copy(foot)
        .setY(foot.y + height(time, soft))
        .clone(),
      yaw: 0,
    }),
    // The floor of the place before went a beat ago, so they are already on their way down.
    arrive: () => ({
      at: spot
        .copy(foot)
        .setY(foot.y + height(B(0), soft) + 1.4)
        .clone(),
    }),
    focus({ time }, out, owner) {
      const up = height(time, soft);
      const far = ramp(time, B(5), B(7));
      out.set(foot.x, foot.y + up + lerp(-5.5, 7, far), foot.z - lerp(12, LAST.away, far));
      // One green thing on all that ground, for as long as there is only one.
      if (landed(owner)) out.lerp(bladeAt(owner, tip).setY(foot.y + 0.5), ramp(time, BLADE.at - 0.1, BLADE.at + 0.1) * (1 - ramp(time, T.grass + 0.2, T.grass + 0.6)));
      out.y += (4 * ramp(time, MOUNTS - 0.05, HOPS[0] - 0.1) + 6 * ramp(time, HOPS[2] - 0.1, HOPS[2] + 0.25)) * (1 - ramp(time, SHUT, SHUT + 0.4));
      // At his feet they would see nothing but sky over him.
      const high = clamp(0.6 * Math.hypot(bed.at.x - owner.at.x, bed.at.z - owner.at.z), 5, 9.5);
      return out.lerp(spot.set(bed.at.x, hill.heightAt(bed.at.x, bed.at.z) + high, bed.at.z), ramp(time, SHUT, SHUT + 0.4));
    },
    wide: ({ time }) => (time < B(5) ? 0 : time < BLADE.at || time > T.grass + 0.4 ? 26 : 1.6),
    squad({ time }, owner) {
      const settled = ramp(time, BLADE.at - 0.05, BLADE.at + 0.35) * (1 - ramp(time, T.grass + 0.15, T.grass + 0.6));
      if (settled <= 0 || !landed(owner)) return null;
      const at = bladeAt(owner, tip);
      const deed = landed(owner)!.at;
      const [bx, bz] = [(at.x - deed.x) / BLADE.away, (at.z - deed.z) / BLADE.away];
      return ROUND.map(([side, beyond]): Spot => {
        const where = new THREE.Vector3(at.x - bz * side + bx * beyond, 0, at.z + bx * side + bz * beyond);
        where.y = hill.heightAt(where.x, where.z);
        return { at: where, yaw: bearing(where, at), settled };
      });
    },
    venue({ time }, owner) {
      if (time < CUSHION.at) {
        const wanted = foot.y + height(time, soft) - owner.at.y;
        drift.set(0, -falling(time, soft) + clamp(wanted * 9, -30, 30), 0);
        const k = tightness(time);
        return Object.assign(venue, flying, { solids: undefined, keep: (at: THREE.Vector3) => keep(at, k) });
      }
      bed.set(time, owner);
      const solids = time < SHUT + 0.3 ? [wall, ...(time < RISES ? [prone] : time < MOUNTS ? [doorman] : []), ...fallen.solids(time, emptied(owner), owner.at)] : time < DOWN ? field : time < meadow.flips ? [...field, ...giant] : giant;
      // Nothing stops them under him while he is up there.
      const { high } = bed.flight(time);
      Object.assign(feetOf, { x: bed.at.x, z: bed.at.z, radius: 4 * Math.max(0.01, 1 - high / 3), top: hill.heightAt(bed.at.x, bed.at.z) + 16 });
      const near = 1 - ramp(owner.at.z - last.z, DRAUGHT.to, DRAUGHT.from);
      drift.set(0, 0, DRAUGHT.speed * near * ramp(time, LAND, LAND + 0.6) * (1 - ramp(time, SHUT - 0.1, SHUT)));
      return Object.assign(venue, {
        mode: 'walk',
        gravity: 1,
        drift,
        keep: undefined,
        bounds: { x: foot.x, z: foot.z, radius: 80 },
        lens: time < SHUT ? 70 : 60,
        edge: 'stop',
        solids,
        footing: time < T.grass ? 'sand' : 'grass',
      } as const);
    },
    play(cue, owner, dt) {
      const { time } = cue;
      const { deeds, body, at, velocity } = owner;
      const now = (moment: number) => time >= moment && time - dt < moment;
      if (time < CUSHION.at) {
        if (!deeds.last('fall')) {
          // Whatever they were doing when the floor went, from here the fall itself is the one thing that pulls.
          body.launch(velocity.x, 0, velocity.z);
          deeds.note('fall', time, at);
          host.sound('falls', 1);
        }
        if (time > B(0) && !soft) body.shake(0.12 + 0.1 * ramp(time, B(0), B(2)));
        const struck = fallers.hit(at, time, shutting(owner));
        if (struck !== null) {
          deeds.note('break', time, at, owner.ahead, 1, String(struck));
          host.sound('shatter', 1);
          body.shake(0.8);
        }
        const through = fallers.through(at, time - dt, time);
        if (through !== null) {
          deeds.note('dive', time, at, owner.ahead, 1, String(through));
          host.sound('chime', 1);
          host.sound('whoosh', 0.8);
        }
        for (const beat of [4, 5])
          if (now(B(beat))) {
            host.sound('shatter', 1);
            body.shake(1.2);
          }
        return;
      }
      if (!deeds.last('caught') && time < LAND) {
        deeds.note('caught', time, at);
        body.launch(velocity.x * 0.6, -CUSHION.speed / (soft ? Math.sqrt(0.45) : 1), velocity.z * 0.6);
        body.shake(0.9);
        host.sound('whoosh', 1);
      }
      if (now(CUSHION.at)) host.sound('cushion', 1);
      if (owner.grounded && !landed(owner) && time > CUSHION.at + 0.1) {
        deeds.note('touchdown', time, at, owner.ahead);
        body.shake(1.3);
      }
      // A hand held out before the blade is up is the first thing it meets.
      if (deeds.last('offer') && !deeds.last('touch') && landed(owner) && time > BLADE.at + 0.12) {
        deeds.note('touch', time, bladeAt(owner, tip));
        host.sound('chime', 1);
        host.sound('rustle', 0.5);
      }
      const shut = emptied(owner);
      let loud = 0;
      for (let i = 0; i < fallen.count; i++) {
        const { x, z, hits } = fallen.hit(i);
        if (now(hits)) {
          const away = Math.hypot(x - at.x, z - at.z);
          loud = Math.max(loud, clamp(1.15 - away / 60, 0.25, 1));
          // Nobody is under one when it comes down.
          const out = fallen.under(i, at);
          if (out) body.shove(out[0] * 9, out[1] * 9);
        }
        if (now(shut[i]) && shut[i] === fallen.goes(i)) loud = Math.max(loud, 0.01);
      }
      if (loud > 0.1) {
        host.sound('thud', loud);
        body.shake(0.55 * loud);
      } else if (loud) host.sound('pop', 0.6);
      for (const { at: moment, hard } of STAMPS)
        if (now(moment)) {
          body.shake(hard);
          host.sound('stomp', Math.min(1, 0.5 + hard * 0.4));
        }
      const land = deeds.last('land');
      // It was noted after the last frame's turn here.
      if (land && land.strength > 7 && land.time > DOWN && time > land.time && time - land.time < dt * 1.01) {
        const hard = Math.min(1, land.strength / 14);
        body.shake(hard);
        host.sound('thud', hard);
        host.sound('rustle', 0.8 * hard);
      }
      if (now(SHUT)) host.sound('slam', 1);
      if (now(SHUT) && !soft) {
        // All the air that was in there comes out over the grass.
        const force = 9 * clamp(1.4 - (at.z - last.z) / 60, 0, 1);
        body.shove(0, force);
      }
      STOMPS.forEach((when, i) => {
        // Whoever has run in under him is blown out of the way before he is down.
        const { x, z } = bed.spots[i];
        const gap = Math.hypot(at.x - x, at.z - z);
        if (now(when)) host.sound('stomp', 1, spot.set(x, hill.heightAt(x, z), z));
        if (now(when - 0.24) && gap < 7) body.shove(((at.x - x) / (gap || 1)) * 16, ((at.z - z) / (gap || 1) || 1) * 16);
        // It rolls through under them and throws them, and whoever jumps with it goes highest.
        const since = time - bed.reaches(i, at.x, at.z);
        const low = at.y - hill.heightAt(at.x, at.z) < 1.5;
        if (i > TOSS + 1 || since < 0 || since > 0.25 || !low || deeds.log.some(({ kind, what }) => kind === 'toss' && what === String(i))) return;
        const jump = deeds.last('jump');
        const well = !!jump && time - jump.time < 0.36;
        const up = bed.throws(time, i === TOSS || well);
        deeds.note('toss', time, at, owner.ahead, up, String(i));
        body.launch(velocity.x, up, velocity.z);
        body.shake(i === TOSS || well ? 0.7 : 0.35);
        host.sound(i === TOSS || well ? 'launch' : 'bounce', well ? 1 : 0.8);
        if (well) host.sound('well', 1);
      });
      if (now(meadow.dropped)) host.sound('thud', 0.5);
      if (now(meadow.all)) {
        host.sound('launch', 1);
        host.sound('rustle', 1);
        body.shake(0.5);
      }
      if (meadow.throws.some(now)) host.sound('whoosh', 0.45);
      if (now(meadow.lands)) {
        host.sound('thud', 0.8);
        body.shake(0.35);
      }
    },
    press(cue, owner) {
      const { time } = cue;
      const { deeds, eye, ahead } = owner;
      if (time > SHUT + 0.2) {
        // They had one with them all along.
        deeds.note('hurl', time, spot.copy(eye).addScaledVector(ahead, 0.9).addScaledVector(UP, -0.25), ahead);
        host.sound('whoosh', 0.8);
        return true;
      }
      const one = time > LAND + 0.3 && time < SHUT - 0.2 ? fallen.aim(eye, ahead, time, emptied(owner)) : null;
      const wanted = time < T.waits && !deeds.last('touch') && spot.subVectors(bladeAt(owner, tip), eye).normalize().dot(ahead) > 0.8;
      if (one !== null && !wanted) {
        deeds.note('empty', time, fallen.middle(one, time, spot), ahead, 1, String(one));
        host.sound(({ shatter: 'shatter', burst: 'pop', gulp: 'pop', flush: 'splash', fold: 'rustle', tear: 'rustle', roll: 'squeak' } as const)[fallen.way(one) as 'shatter'] ?? 'thud', 1);
        host.sound('click', 0.8);
        return true;
      }
      if (time > HOPS[0] - 0.1) {
        if (time > SHUT - 0.2) return true;
        deeds.note('pull', time, owner.at, ahead);
        host.sound('thud', 0.9);
        owner.body.shake(0.4);
        return true;
      }
      if (time > LAND) {
        if (!deeds.last('touch') && !deeds.last('offer') && time < T.waits) deeds.note('offer', time, owner.at);
        return true;
      }
      const near = fallers.aim(eye, ahead, time, shutting(owner));
      if (near !== null) {
        spot.setFromMatrixPosition(fallers.pose(near, time, m));
        deeds.note('close', time, spot, ahead, 1, String(near));
        host.sound(({ shatter: 'shatter', burst: 'pop', gulp: 'pop', flush: 'splash', fold: 'rustle', tear: 'rustle', roll: 'squeak' } as const)[fallers.way(near) as 'shatter'] ?? 'thud', 1);
      } else {
        const there = shaft.aim(eye, ahead, time);
        if (!there) return true;
        deeds.note('wall', time, there, ahead);
        host.sound('thud', 0.7);
      }
      host.sound('click', 0.8);
      // Air rushes into the gap, and takes whoever made it along.
      const flat = spot.copy(ahead).setY(0).normalize();
      owner.body.shove(flat.x * 5, flat.z * 5);
      return true;
    },
    prompt({ time }, { deeds }) {
      const did = (...kinds: string[]) => deeds.log.some(({ kind }) => kinds.includes(kind));
      if (time > B(0) + 0.2 && time < B(6) && !did('close', 'wall')) return 'Click a window to close it';
      if (time > LAND && time < T.waits && !did('offer')) return 'Click to touch the grass';
      if (time > T.grass + 0.5 && time < HOPS[0] - 0.1 && !did('empty')) return 'Click a window to let somebody out';
      if (time > HOPS[0] - 0.1 && time < SHUT - 0.2 && !did('pull')) return 'Click to pull it down';
      if (time > SHUT + 0.7 && time < STOMPS[TOSS] && !did('hurl')) return 'Click to throw your laptop';
      if (time > DOWN + 0.1 && time < STOMPS[TOSS + 1] + EVERY / 2 && deeds.log.every(({ kind, time: when }) => kind !== 'jump' || when < DOWN)) return 'Jump with the wave to fly higher';
      return null;
    },
    update(cue: Cue, owner: Owner) {
      const { time } = cue;
      const { deeds, eye } = owner;
      bed.set(time, owner);
      const up = height(time, soft);
      const pulls = pulled(owner);
      const top = (when: number) => last.top(when, pulls);
      const outside = time > B(5) + 0.1;
      const shut = shutting(owner);

      const falls = time < LAND + 1.7;
      const freed = outside ? emptied(owner) : [];
      canyon.visible = falls;
      unlit.visible = !outside;
      const gone = falls ? shut.flatMap(({ time: at }, i) => (time >= at + 0.1 && time < at + 1.5 ? [{ at: new THREE.Vector3().setFromMatrixPosition(fallers.pose(i, time, m)), age: time - at - 0.1 }] : [])) : [];
      const taken = deeds.all('wall').map(({ id, at, time: when }) => ({ id, at, time: when }));
      const gusts = soft
        ? []
        : [...gone, ...taken.map(({ at, time: when }) => ({ at, age: time - when }))]
            .filter(({ age }) => age < 1.6)
            .sort((a, b) => b.age - a.age)
            .slice(-4);
      // Nobody sees the sky until the last window is shut.
      const lifted = ramp(time, T.clears, T.clears + 0.55);
      const hidden = 1 - lifted;
      air.update(cue, eye, height(B(0), soft) - up + 1.2 * Math.max(0, time - LAND), lerp(1, 0.4, ramp(time, LAND, LAND + 0.8)) * (1 - ramp(time, SHUT + 0.2, SHUT + 1.2)), lifted, gusts, 6.5 * Math.max(0, Math.min(time, SHUT) - LAND));
      if (falls) {
        shaft.update(cue, eye, taken, gusts);
        const dived = Array.from({ length: 8 }, (_, i) => deeds.log.find(({ kind, what }) => kind === 'dive' && what === String(i))?.time);
        fallers.update(cue, shut, dived, gusts);
        const breaks: Break[] = [];
        for (const deed of deeds.log) {
          if (deed.kind !== 'break') continue;
          const i = Number(deed.what);
          const where = new THREE.Vector3();
          const turn = new THREE.Quaternion();
          fallers.pose(i, deed.time, m).decompose(where, turn, spot);
          breaks.push({
            at: where,
            age: time - deed.time,
            way: new THREE.Vector3(0, -0.93 * falling(deed.time, soft), 0),
            half: fallers.half(i),
            turn,
            force: 9,
            size: 0.7,
            color: new THREE.Color(roomLight('meeting')),
            seed: deed.id * 0.37,
          });
        }
        for (const [beat, level] of [
          [0, height(B(0), soft) + 1.5],
          [4, HALL.top],
          [5, HALL.bottom],
        ] as const)
          breaks.push({
            at: new THREE.Vector3(foot.x, foot.y + level, foot.z),
            age: time - B(beat) + (beat ? 0 : 0.3),
            way: new THREE.Vector3(0, beat ? -52 : -30, 0),
            half: [15, 8],
            turn: FLAT,
            force: 11,
            size: 1.1,
            weight: beat ? 0.4 : 1.4,
            color: PALE,
            seed: beat * 0.21,
          });
        // The rest of the ceiling comes down round them.
        for (const [i, late] of [0.02, 0.42, 0.88].entries())
          breaks.push({
            at: new THREE.Vector3(foot.x, foot.y + 17, foot.z - 2),
            age: time - LAND - late,
            way: new THREE.Vector3(0, -15, 0),
            half: [15, 12],
            turn: FLAT,
            force: 3,
            size: 0.55,
            weight: 0.9,
            floor: foot.y,
            color: PALE,
            seed: 0.4 + i * 0.17,
          });
        shards.update(breaks);
        hall.update(cue, eye);
      }
      // Until the sky is out, the last window is the only light there is.
      const open = last.opening(time, pulls);
      const glows = ramp(time, B(5), LAND) * (open > 0 ? 1 : 0);
      const found = ramp(time, BLADE.at - 0.25, BLADE.at + 0.05) * (1 - ramp(time, T.grass + 0.1, T.grass + 0.9));
      if (outside) bladeAt(owner, tip);
      const indoors: Indoors = {
        dark: 0.93 * hidden,
        at: spot.set(foot.x, foot.y, last.z).clone(),
        half: LAST.width / 2,
        high: open,
        color: LAMPS.clone().multiplyScalar(glows),
        spot: found > 0 ? { at: tip.clone(), radius: 2.6, color: SPOT.clone().multiplyScalar(found) } : undefined,
      };
      const touchedAt = touched(owner);
      const sprouts = outside ? greening(tip, touchedAt, T.grass, owner.trail, time) : [];
      last.update(cue, eye, pulls, indoors, sprouts[0], fallen.lit(time, freed));
      meadow.update(cue, owner, freed);
      papers.update(time);
      fallen.group.visible = outside && time < SHUT;
      if (fallen.group.visible) fallen.update(cue, freed, gusts);
      mirrored.mesh.visible = last.group.visible && outside && time < SHUT && open > 0;
      if (mirrored.mesh.visible) mirrored.update(cue, owner, last.z);
      lamps.intensity = 2.6 * hidden * glows * clamp(open / 20, 0.15, 1);
      grade.hands.setScalar(1).lerp(HANDS, hidden * ramp(time, B(6), LAND));

      scene.add(performer.group);
      const next = shut.findIndex(({ time: at }, i) => at > time && fallers.goes(i) === at);
      conductor.update(cue, eye, next < 0 ? null : cued.setFromMatrixPosition(fallers.pose(next, time, m)), top, outside ? tip : foot);

      scene.fog = outside && hidden === 0 ? hill.fog : null;
      if (outside) {
        scene.add(hill.group);
        const touches: Touch[] = [
          { at: tip.clone(), radius: 0.3, age: time - T.grass, bright: 1.4 },
          { at: new THREE.Vector3(foot.x, 0, last.z), radius: 1, age: (time - SHUT) * 1.5, bright: 1.6 },
          ...STOMPS.flatMap((when, i) => (time < when || time > when + 2 * EVERY ? [] : [{ at: spot.set(bed.spots[i].x, 0, bed.spots[i].z).clone(), radius: 3, age: (time - when) * 2.6, bright: 1.5 }])),
          ...deeds
            .all('land')
            .filter(({ time: when }) => when > T.grass)
            .slice(-3)
            .map(({ at, time: when, strength }) => ({ at, radius: 0.5 + 0.06 * strength, age: time - when, bright: Math.min(1.6, 0.5 + 0.08 * strength) })),
        ];
        hill.update(cue, {
          hour: 1,
          wind: 0.5,
          clouds: 0.62,
          grown: time > T.last ? 1 : 0,
          sprouts,
          touches,
          stood: owner.grounded ? { at: owner.at, radius: 0.55 } : undefined,
          feet: feet(cue, owner, standing),
          basin: bed.basin,
          mound: bed.mound,
          ripple: bed.ripple,
          mist: hidden > 0 ? { color: mist.color, thick: mist.thick * hidden } : undefined,
          indoors,
          shadow: time > SHUT ? { at: spot.set(foot.x, foot.y, foot.z - 10).clone(), reach: 46 } : undefined,
        });
        sun.copy(hill.sun.position).sub(hill.sun.target.position).normalize();
        turf.update(time - LAND, sprouts, indoors);
        blade.group.position.copy(tip);
        blade.update(cue, BLADE.at, touchedAt, sun, found);
        blade.group.visible &&= time < T.last;
        const puffs = [
          ...deeds.log.filter(({ kind, time: when }) => when > T.grass + 0.4 && kind === 'land').map(({ id, at, time: when }) => ({ id, at, age: time - when })),
          ...deeds.all('hurl').flatMap((deed) => {
            const { lands } = meadow.hurled(deed, time, spot);
            return time > lands ? [{ id: deed.id, at: spot.clone(), age: time - lands }] : [];
          }),
          ...meadow.flops.map(({ id, at, time: when }) => ({ id: id + PUFFS * 100, at, age: time - when })),
        ];
        seeds.update(puffs);
        const clouds: Puff[] = [];
        for (let i = 0; i < fallen.count; i++) {
          const { x, y, z, width, yaw, hits } = fallen.hit(i);
          if (time > hits && time < hits + 2) clouds.push({ at: new THREE.Vector3(x, y, z), age: time - hits, size: 1.6 + width * 0.32, seed: i * 0.13, long: width / 2, turn: yaw });
        }
        const down = landed(owner);
        if (down) clouds.push({ at: down.at, age: time - down.time, size: 4.4, seed: 0.71 });
        if (time > SHUT - 0.03) for (let i = 0; i < 9; i++) clouds.push({ at: new THREE.Vector3(foot.x + (i - 4) * 7, foot.y + 1.5, last.z + 2), age: (time - SHUT + 0.03) * 1.9, size: 4.2, seed: 0.05 + i * 0.21, long: 4, pale: 1 });
        if (time > meadow.lands) for (const flop of [meadow.landing]) clouds.push({ at: flop, age: time - meadow.lands, size: 2.6, seed: 0.33, long: 1.5 });
        dust.update(
          clouds.sort((a, b) => b.age - a.age),
          haze.setRGB(0.42, 0.46, 0.6).lerp(DAY, lifted),
          hidden,
        );
      }
      turf.group.visible = outside && time < T.last;
      blade.group.visible &&= outside;
      seeds.mesh.visible &&= outside;
      grade.saturation = lerp(1.12, 1.16, ramp(time, T.clears, PLACE));
    },
    dispose() {
      scene.remove(hill.group, performer.group);
      for (const part of [shaft, fallers, air, shards, turf, seeds, blade, hall, last, fallen, mirrored, dust, meadow, papers, people, quarry, glow, lamps]) part.dispose();
      scene.clear();
    },
  };
};
