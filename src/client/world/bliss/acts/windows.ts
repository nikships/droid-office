import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import type { Solid, Venue } from '../../concert/venue';
import { costume, Troupe } from '../../whitepill/monuments/troupe';
import { openQuarry } from '../../whitepill/monuments/materials';
import { colourful } from '../../concert/crowd/crowd';
import { look, type MakeAct } from '../act';
import { STRANGERS, unorange } from '../crowd';
import type { Touch } from '../hill';
import { roomLight } from '../panes';
import { buildAir } from '../panes/air';
import { buildConductor, DOWN, PLACE, STAMPS } from '../panes/conductor';
import { B, CUSHION, falling, height, LAND } from '../panes/fall';
import { buildFallers } from '../panes/fallers';
import { greening } from '../panes/green';
import { buildDeadTurf, buildSeeds, PUFFS } from '../panes/ground';
import { buildHall } from '../panes/hall';
import { buildLast, HOPS, LAST, SHUT } from '../panes/last';
import { buildMeadow } from '../panes/meadow';
import { buildShaft, depths, HALL } from '../panes/shaft';
import { type Break, buildShards } from '../panes/shards';
import { buildBlade } from '../panes/touch';
import { type Cue, ramp, sung, timeOfBar } from '../score';

const GRASS = 'Go touch the grass';
const T = {
  touch: sung(GRASS, 'touch'),
  the: sung(GRASS, 'the'),
  grass: sung(GRASS, 'grass'),
  last: timeOfBar(25),
  /** The sky comes out as the bar of the last window snaps shut. */
  clears: SHUT + 0.12,
} as const;
/** How far in front of whoever has landed the blade comes up, and when. */
const BLADE = { away: 3.1, at: LAND + 0.32 } as const;
/** Where they come down, in front of the famous hill. */
const SITE = { x: 4, z: 64 } as const;
/** Steering room in the canyon, and how close to the middle the draught through the hall pulls everybody. */
const ROOM = 14;
const HALL_ROOM = { x: 11, z: 5.4 } as const;

const { lerp, clamp } = THREE.MathUtils;
const FLAT = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
const PALE = new THREE.Color('#dff2ff');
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
  const shards = buildShards(light);
  const turf = buildDeadTurf(foot, hill.heightAt, host.renderer, mist);
  const seeds = buildSeeds(soft ? 40 : 110);
  const blade = buildBlade();
  const quarry = openQuarry(host.renderer);
  const people = new Troupe(48, await costume(), quarry);
  const colors = [...host.workers.map(({ color }) => unorange(color)).filter(colourful), ...STRANGERS];
  const hall = await buildHall(foot, light, people, colors);
  const last = await buildLast(foot, light, people);
  const meadow = await buildMeadow(foot, hill.heightAt, people, colors, quarry.sky);
  const conductor = buildConductor(performer, foot, hill.heightAt, soft);
  const canyon = new THREE.Group();
  const glow = new THREE.HemisphereLight('#fff3df', '#5f86c4', 2.4);
  glow.position.set(0, 0.5, -1);
  canyon.add(shaft.group, fallers.group, hall.group, shards.mesh, glow);
  scene.add(canyon, air.dome, air.loose, last.group, meadow.group, turf.group, blade.group, seeds.mesh);

  const grade = look({ bloom: 0.5, bloomThreshold: 1.05, vignette: 0.24, saturation: 1.12 });
  const sun = new THREE.Vector3();
  const spot = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const cued = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const drift = new THREE.Vector3();
  const venue: Venue = { ground: hill.heightAt };
  /** What stops anybody walking into the meeting, then the table it was really at, then the giant's feet. */
  const wall: Solid[] = [{ x: foot.x, z: last.z, half: [LAST.width / 2 + 0.5, 2.2], top: foot.y + LAST.height }];
  const field: Solid[] = [meadow.table];
  const giant: Solid[] = [...field, { x: conductor.rest.x, z: conductor.rest.z, radius: 4.2, top: conductor.rest.y + 17 }];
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
  /** They touch it, or on the word it stops waiting for them. */
  const touched = ({ deeds }: Owner) => deeds.log.find(({ kind }) => kind === 'touch')?.time ?? T.the;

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
      const grass = ramp(time, B(7), LAND);
      out.set(foot.x, foot.y + up + lerp(-5.5, 2, far), foot.z - lerp(12, 32, far));
      out.lerp(spot.set(foot.x, foot.y + 1.6, foot.z - 14), grass * (1 - ramp(time, T.last - 0.8, T.last)));
      // One green thing on all that ground, for as long as there is only one.
      if (landed(owner)) out.lerp(bladeAt(owner, tip).setY(foot.y + 0.4), 0.75 * ramp(time, BLADE.at, BLADE.at + 0.4) * (1 - ramp(time, T.grass, T.grass + 0.7)));
      return out.lerp(spot.set(foot.x + 1, foot.y + 5, foot.z - 40), ramp(time, SHUT, SHUT + 0.5));
    },
    venue({ time }, owner) {
      if (time < CUSHION.at) {
        const wanted = foot.y + height(time, soft) - owner.at.y;
        drift.set(0, -falling(time, soft) + clamp(wanted * 9, -30, 30), 0);
        const k = tightness(time);
        return Object.assign(venue, flying, { solids: undefined, keep: (at: THREE.Vector3) => keep(at, k) });
      }
      const solids = time < SHUT + 0.3 ? wall : time < DOWN ? field : giant;
      return Object.assign(venue, { mode: 'walk', gravity: 1, drift: undefined, keep: undefined, bounds: { x: foot.x, z: foot.z, radius: 80 }, lens: 60, edge: 'stop', solids, footing: time < T.grass ? 'sand' : 'grass' } as const);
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
          host.sound('whoosh', 1);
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
      if (owner.grounded && !landed(owner) && time > CUSHION.at + 0.1) {
        deeds.note('touchdown', time, at, owner.ahead);
        body.shake(1.3);
      }
      for (const { at: moment, hard } of STAMPS)
        if (now(moment)) {
          body.shake(hard);
          host.sound('thud', Math.min(1, 0.5 + hard * 0.4));
        }
      if (now(SHUT) && !soft) {
        // All the air that was in there comes out over the grass.
        const force = 9 * clamp(1.4 - (at.z - last.z) / 60, 0, 1);
        body.shove(0, force);
      }
      if (now(DOWN) && owner.grounded && !soft) body.launch(0, 4.2, 0);
      if (now(meadow.dropped)) host.sound('thud', 0.5);
      if (now(meadow.all)) host.sound('rustle', 1);
    },
    press(cue, owner) {
      const { time } = cue;
      const { deeds, eye, ahead } = owner;
      if (time > SHUT + 0.2) {
        // A handful of whatever is nearest, blown wherever they look.
        deeds.note('blow', time, spot.copy(eye).addScaledVector(ahead, 1.6).addScaledVector(UP, -0.5), ahead);
        host.sound('rustle', 0.8);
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
        if (time < BLADE.at || deeds.last('touch') || time > T.the) return true;
        deeds.note('touch', time, bladeAt(owner, tip));
        host.sound('chime', 1);
        host.sound('rustle', 0.5);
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
      if (time > BLADE.at + 0.2 && time < T.the - 0.1 && !did('touch')) return 'Click to touch the grass';
      if (time > HOPS[0] && time < SHUT - 0.3 && !did('pull')) return 'Click to pull it down';
      return null;
    },
    update(cue: Cue, owner: Owner) {
      const { time } = cue;
      const { deeds, eye } = owner;
      const up = height(time, soft);
      const pulls = pulled(owner);
      const top = (when: number) => last.top(when, pulls);
      const outside = time > B(5) + 0.1;
      const shut = shutting(owner);

      const falls = time < LAND + 1.7;
      canyon.visible = falls;
      const gone = falls ? shut.flatMap(({ time: at }, i) => (time >= at + 0.1 && time < at + 1.5 ? [{ at: new THREE.Vector3().setFromMatrixPosition(fallers.pose(i, time, m)), age: time - at - 0.1 }] : [])) : [];
      const taken = deeds.all('wall').map(({ id, at, time: when }) => ({ id, at, time: when }));
      const gusts = soft
        ? []
        : [...gone, ...taken.map(({ at, time: when }) => ({ at, age: time - when }))]
            .filter(({ age }) => age < 1.6)
            .sort((a, b) => b.age - a.age)
            .slice(-4);
      // Nobody sees the sky until the last window is shut.
      const hidden = 1 - ramp(time, T.clears, T.clears + 0.5);
      air.update(cue, eye, height(B(0), soft) - up, 1 - ramp(time, LAND, LAND + 0.8), hidden, gusts);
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
        shards.update(breaks);
        hall.update(cue, eye);
      }
      last.update(cue, eye, pulls);
      meadow.update(cue, owner);

      scene.add(performer.group);
      const next = shut.findIndex(({ time: at }, i) => at > time && fallers.goes(i) === at);
      conductor.update(cue, eye, next < 0 ? null : cued.setFromMatrixPosition(fallers.pose(next, time, m)), top);

      scene.fog = outside && hidden === 0 ? hill.fog : null;
      if (outside) {
        scene.add(hill.group);
        bladeAt(owner, tip);
        const touchedAt = touched(owner);
        const sprouts = greening(tip, touchedAt, T.grass, owner.trail, time);
        const touches: Touch[] = [
          { at: tip.clone(), radius: 0.3, age: time - T.grass, bright: 1.4 },
          { at: new THREE.Vector3(foot.x, 0, last.z), radius: 1, age: (time - SHUT) * 1.5, bright: 1.6 },
          { at: conductor.rest, radius: 3, age: (time - DOWN) * 1.7, bright: 1.5 },
          ...deeds
            .all('land')
            .filter(({ time: when }) => when > T.grass)
            .slice(-4)
            .map(({ at, time: when, strength }) => ({ at, radius: 0.5, age: time - when, bright: Math.min(1.6, 0.5 + 0.08 * strength) })),
        ];
        const sees = time > T.clears;
        hill.update(cue, {
          hour: 1,
          wind: 0.5,
          clouds: 0.62,
          grown: time > T.last ? 1 : 0,
          sprouts,
          touches,
          stood: owner.grounded ? { at: owner.at, radius: 0.55 } : undefined,
          mist: hidden > 0 ? { color: mist.color, thick: mist.thick * hidden } : undefined,
          shadow: sees ? { at: spot.set(foot.x, foot.y, foot.z - 10).clone(), reach: 46 } : undefined,
        });
        sun.copy(hill.sun.position).sub(hill.sun.target.position).normalize();
        turf.update(time - LAND, sprouts);
        blade.group.position.copy(tip);
        blade.update(cue, BLADE.at, touchedAt, sun);
        blade.group.visible &&= time < T.last;
        const puffs = [
          ...deeds.log.filter(({ kind, time: when }) => when > T.grass + 0.4 && (kind === 'land' || kind === 'blow')).map(({ id, at, time: when }) => ({ id, at, age: time - when })),
          ...meadow.flops.map(({ id, at, time: when }) => ({ id: id + PUFFS * 100, at, age: time - when })),
        ];
        seeds.update(puffs);
      }
      turf.group.visible = outside && time < T.last;
      blade.group.visible &&= outside;
      seeds.mesh.visible &&= outside;
      grade.saturation = lerp(1.12, 1.16, ramp(time, T.clears, PLACE));
    },
    dispose() {
      scene.remove(hill.group, performer.group);
      for (const part of [shaft, fallers, air, shards, turf, seeds, blade, hall, last, meadow, people, quarry, glow]) part.dispose();
      scene.clear();
    },
  };
};
