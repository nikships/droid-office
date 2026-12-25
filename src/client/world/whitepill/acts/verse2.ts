import * as THREE from 'three';
import type { Spot } from '../../concert/act';
import { footprint, type Owner } from '../../concert/owner';
import { breathe } from '../../concert/turns';
import { clear, type Venue } from '../../concert/venue';
import { PaintBox } from '../abundance/paint';
import { look, PALETTE, release, type MakeAct } from '../act';
import { BED, BOUNCY, bounceAt, caught, CONTACT, ground, keep, mattress, PUMP, sinks, slid, slide, SLIDE, WINDOW, type Bounce, thrownOut } from '../gifts/bed/shape';
import { buildBed } from '../gifts/bed/build';
import { buildCastle } from '../gifts/castle/build';
import { buildCoronation } from '../gifts/castle/coronation';
import { RITE } from '../gifts/castle/rite';
import { covered } from '../gifts/castle/shadow';
import { buildRide } from '../gifts/ride/build';
import { buildSchool } from '../gifts/school/build';
import { buildStand } from '../gifts/stand/build';
import { deskAt, flown, furniture, HIPS, jolt, knobAt, lampAt, NOWHERE, onStand, PERCHES, SPOT, STAND, strayed, THROUGH, thrownFrom } from '../gifts/stand/shape';
import { buildPeople } from '../gifts/people';
import { built, CASTLE, floorAt, knocks, masonry, paving, risen, ROOF, TOP } from '../gifts/castle/shape';
import { beside, boarded, carAt, frame, kerb, roadAt, ROAD, travel } from '../gifts/ride/shape';
import { CAR } from '../gifts/ride/car';
import { BEAT, CALLED, CLOCK, ON } from '../gifts/times';
import { ease } from '../monuments/motion';
import type { Cue } from '../score';
import { clamp01, mix } from '../stage/kit';

const { sin, cos, max, min, exp } = Math;
const UP = new THREE.Vector3(0, 1, 0);
/** Where each friend kneels, as an angle from the middle of the owner's view and metres from them. */
const KNEELING = [
  [0.24, 5.3],
  [-0.24, 5.4],
  [0.6, 5],
  [-0.6, 5.1],
] as const;
const clampTo = (x: number, most: number) => max(-most, min(most, x));

export const verse2: MakeAct = async (kit) => {
  const { colony, host, soft } = kit;
  const scene = new THREE.Scene();
  scene.fog = colony.fog;
  colony.useShadows(host.renderer);
  const grade = look({ bloom: 0.42, bloomThreshold: 1.15, saturation: 1.1 });

  const box = new PaintBox(host.renderer);
  const props = await box.model('abundance-castle');
  const coats = [...host.workers.map((w) => w.color), PALETTE.poppy, PALETTE.sky, PALETTE.wheat, PALETTE.mint, PALETTE.white].map((color) => new THREE.Color(color).toArray());
  const people = buildPeople(box, props, 340);
  await breathe();
  const castle = buildCastle(box, props, coats, soft);
  await breathe();
  const coronation = buildCoronation(box, kit.performer);
  await breathe();
  const ride = await buildRide(box, coats, soft);
  await breathe();
  const school = await buildSchool(box, props, coats);
  await breathe();
  const bedroom = await buildBed(box, props, coats);
  await breathe();
  const stand = await buildStand(box);
  scene.add(people.group, castle.group, coronation.group, ride.group, school.group, bedroom.group, stand.group);

  const inside = (time: number) => time < ON.aboard;
  const riding = (time: number) => time >= ON.aboard && time < ON.eject;
  const [spot, way, across, onward, from, leaving] = Array.from({ length: 6 }, () => new THREE.Vector3());
  const road = frame();
  const print = footprint();
  const bounce: Bounce = { high: 0, air: 0, down: 0, n: 0 };
  const seats: Spot[] = Array.from({ length: 4 }, () => ({ at: new THREE.Vector3(), yaw: 0 }));

  /** Where the friends ride: two in front of the car and two behind it, in cars of their own. */
  const guard = (i: number, time: number, owner: Owner, out: THREE.Vector3) => {
    roadAt(travel(time) + (i < 2 ? 2.4 : -3), boarded(owner) ?? kerb(owner), road);
    return out
      .copy(road.at)
      .addScaledVector(road.right, (i % 2 ? 1 : -1) * (i < 2 ? 3.6 : 3))
      .addScaledVector(road.up, 0.24);
  };
  /** Whether the lamp is on and its cord is by their hand. */
  const within = (time: number, owner: Owner) => {
    const desk = time > ON.table + 0.1 ? deskAt(owner, time) : null;
    return desk !== null && lampAt(owner, time).lit && knobAt(desk, spot).distanceTo(owner.eye) < 2.3;
  };

  const base: Venue = { ground: () => 0, near: 0.08 };
  /** Where the friends go down on one knee: in front of the owner as the crown lands, and clear of whatever has gone up there. */
  const kneels = (time: number, owner: Owner) => {
    const seen = owner.trail.seen(min(time, RITE.on + 0.05), print);
    if (!seen) return null;
    const { at, yaw } = seen;
    const there = ease(time, RITE.on - 0.4, 0.5) * (1 - ease(time, RITE.rises - 0.05, 0.4)) * (1 - ease(Math.hypot(owner.at.x - at.x, owner.at.z - at.z), 4, 2));
    if (there <= 0) return null;
    const now = floorAt(owner, time, soft);
    const level = risen(time, soft);
    const walls: Venue = { ground: () => level, solids: masonry(built(owner, time), level, time, time > CALLED ? clearOfRoad(owner) : null) };
    for (const [i, [round, away]] of KNEELING.entries()) {
      // Up against the wall there is only room to either side of them.
      let angle = yaw + round;
      const out = (way: number) => Math.hypot(at.x - sin(way) * away, at.z - cos(way) * away) > CASTLE.radius - 2.4;
      for (let n = 0; n < 12 && out(angle); n++) angle += 0.2 * Math.sign(round);
      const { x, z } = clear(walls, at.x - sin(angle) * away, at.z - cos(angle) * away, level, 1.5, 1.6);
      seats[i].at.set(x, paving(now, x, z), z);
      Object.assign(seats[i], { yaw: Math.atan2(x - at.x, z - at.z), pose: 'kneel', settled: there, tip: ease(time, RITE.on + 0.05, 0.3) * (1 - ease(time, ON.vassal, 0.25)) });
    }
    return seats;
  };
  const clearOfRoad = (owner: Owner) => {
    const start = boarded(owner) ?? kerb(owner);
    return (x: number, z: number) => beside(start, x, z);
  };

  return {
    id: 'verse2',
    scene,
    look: grade,
    spawn({ time }) {
      if (inside(time)) return { at: new THREE.Vector3(0, risen(time, soft), 0), yaw: 0 };
      if (riding(time)) return { at: roadAt(travel(time), { x: 0, z: 0 }, road).at.clone().addScaledVector(road.up, CAR.floor), yaw: Math.atan2(-road.ahead.x, -road.ahead.z) };
      if (time < ON.off) return { at: slide.at(slid(time), new THREE.Vector3()), yaw: 0 };
      if (time > ON.throws[3]) return { at: time < ON.table ? flown(NOWHERE, SPOT, time, new THREE.Vector3()) : SPOT.clone(), yaw: 0 };
      return { at: new THREE.Vector3(BED.x, BED.top + 0.25 + bounceAt(time, 0, 1, bounce).high, BED.z + 12), yaw: 0 };
    },
    // They come flying and have room to dive before landing on the grass.
    arrive: () => ({ at: new THREE.Vector3(0, 4.4, 0), yaw: 0 }),
    leaves: ({ time }, { at, velocity }) => leaving.copy(at).addScaledVector(velocity, max(0, ON.end - time)),
    venue({ time }, owner) {
      Object.assign(base, { solids: undefined, bounds: undefined, keep: undefined, impact: undefined, slick: 0, bounce: 0, gravity: 1, jump: 1, footing: 'grass', edge: 'stop' });
      if (inside(time)) {
        const floor = floorAt(owner, time, soft);
        base.ground = (x, z) => paving(floor, x, z);
        base.solids = masonry(built(owner, time), risen(time, soft), time, time > CALLED ? clearOfRoad(owner) : null);
        base.bounds = { x: 0, z: 0, radius: CASTLE.radius - 1.4 };
        base.footing = time > ON.courses[0] ? 'floor' : 'grass';
        base.gravity = mix(0.22, 1, ease(time, ON.start, 0.8));
        return base;
      }
      if (riding(time)) {
        base.ground = () => -Infinity;
        base.edge = 'fall';
        return base;
      }
      const bed = mattress(owner, time);
      if (time >= ON.throws[3]) {
        base.ground = (x, z, y) => (onStand(x, z) && y > STAND.top - 1 ? STAND.top : ground(bed, x, z, y));
        base.footing = 'floor';
        const desk = deskAt(owner, time);
        if (time < ON.table || !desk) return base;
        base.bounds = { x: STAND.x, z: STAND.z, radius: 6.7 };
        base.solids = furniture(desk);
        return base;
      }
      base.ground = (x, z, y) => ground(bed, x, z, y);
      base.keep = time > ON.throws[0] - CONTACT ? keep : undefined;
      base.edge = 'fall';
      const over = time >= ON.off;
      base.slick = over ? 0 : 1;
      base.footing = over ? 'soft' : 'floor';
      const held = caught(owner, time);
      if (over && !held) {
        base.impact = (at, speed, left) => {
          const { deeds, body } = owner;
          const flop = deeds.last('flop');
          const fresh = flop && flop.time > (deeds.last('sink')?.time ?? 0);
          deeds.note('sink', time - left, at, owner.ahead, speed, fresh ? 'flop' : body.wish.jump ? 'pump' : undefined);
          bed.sinks = sinks(owner);
        };
      }
      base.jump = held || !over ? 0 : 1;
      if (over && sinks(owner).length) base.gravity = owner.deeds.last('sink')?.what === 'pump' ? BOUNCY * PUMP : BOUNCY;
      return base;
    },
    focus({ time }, out, owner) {
      if (time < ON.drive) {
        out.set(0, risen(time, soft) + 4, -CASTLE.radius);
        const face = coronation.face(owner, time, spot);
        return face ? out.lerp(face, ease(time, RITE.comes, 0.5)) : out;
      }
      if (time < ON.aboard) return out.copy(carAt(owner, time, risen(time, soft)).at).setY(TOP + 1.4);
      if (riding(time)) {
        roadAt(min(ROAD.length + 4, travel(time) + 26), boarded(owner) ?? { x: 0, z: 0 }, road);
        return out.copy(road.at).setY(road.at.y + 2);
      }
      const desk = deskAt(owner, time);
      // The face of whoever clocks in for them.
      if (desk) return out.copy(desk.at).setY(desk.at.y + 1.45);
      if (time > ON.throws[3]) return out.copy(SPOT).setY(SPOT.y + 3);
      if (time < ON.throws[0]) return out.set(BED.x, BED.top + 7, BED.z - BED.half);
      return out.set(BED.x, BED.top + 4, BED.z - 24);
    },
    play(cue, owner, dt) {
      const { time } = cue;
      const { body, deeds, at } = owner;
      const now = (when: number) => time >= when && time - dt < when;
      if (inside(time)) {
        for (const beat of ON.courses)
          if (now(beat)) {
            host.sound('course', 0.9);
            body.shake(0.25);
          }
        const near = (one: { x: number; z: number }) => clamp01(9 / (6 + Math.hypot(one.x - at.x, one.z - at.z)));
        for (const tower of built(owner, time).towers) if (now(tower.since + ROOF.lands)) host.sound('stone', 0.7 * near(tower));
        for (const one of knocks(owner, time)) if (now(one.time + ROOF.off)) host.sound('stone', near(one));
        if (now(RITE.comes + 0.1)) {
          host.sound('whoosh', 1);
          body.shake(0.4);
        }
        const landed = coronation.landed(owner, time);
        if (landed > RITE.comes && now(landed)) {
          host.sound('thud', 1);
          body.shake(0.6);
        }
        if (now(ON.crown)) {
          host.sound('heavy', 0.9);
          host.sound('chime', 0.9);
          body.shake(0.5);
        }
        if (now(RITE.rises)) host.sound('whoosh', 1);
        return;
      }
      if (!deeds.last('aboard')) {
        const { x, z } = kerb(owner);
        deeds.note('aboard', time, new THREE.Vector3(x, TOP, z), owner.ahead);
      }
      if (riding(time)) {
        const { wish } = body;
        // Where they were in the car a frame ago, in the car's own metres.
        const was = carAt(owner, time - dt, TOP);
        spot.subVectors(at, was.at);
        const [aside, along] = [spot.dot(was.right), spot.dot(was.ahead)];
        const car = carAt(owner, time, TOP);
        if (wish.hop && time - (deeds.last('hop')?.time ?? 0) > 0.7) deeds.note('hop', time, at);
        const soon = 1 - exp(-6 * dt);
        const on = time - ON.aboard > 0.6;
        const side = mix(on ? aside : 0, wish.right * CAR.lean, soon);
        const fore = mix(on ? along : CAR.seat, CAR.seat + wish.ahead * 0.35, soon);
        const hop = time - (deeds.last('hop')?.time ?? -9);
        const float = 0.45 * sin(Math.PI * clamp01((time - ON.leap) / (ON.lands - ON.leap)));
        // In over the door, and not through it.
        const over = 0.85 * sin(Math.PI * clamp01((time - ON.aboard) / 0.55));
        const high = CAR.floor + over + float + max(0, 5.6 * hop - 9 * hop * hop);
        body.hold(spot.copy(car.at).addScaledVector(car.right, side).addScaledVector(car.ahead, fore).addScaledVector(car.up, high));
        if (now(ON.lands)) {
          body.shake(0.8);
          host.sound('suspension', 1);
        }
        return;
      }
      if (now(ON.eject)) {
        deeds.note('eject', time, at);
        body.lob(WINDOW, 1.2);
        host.sound('bounce', 1);
        return;
      }
      const eject = deeds.last('eject');
      if (time < ON.slide && eject) {
        body.hold(thrownOut(eject.at, time, spot));
        return;
      }
      if (time >= ON.slide && time < ON.off) {
        const along = slid(time);
        slide.way(along, way);
        across.crossVectors(way, UP).normalize();
        slide.at(along, spot);
        // Up the side of it by leaning, and by the bends.
        slide.way(min(slide.length, along + 3), onward);
        const bend = -onward.dot(across) * 1.6;
        const aside = time - ON.slide > 0.4 ? THREE.MathUtils.clamp(across.dot(from.subVectors(at, spot)), -1.4, 1.4) : 0;
        const side = mix(aside, clampTo(body.wish.right * 1.1 + bend, 1.3), 1 - exp(-5 * dt));
        spot.addScaledVector(across, side);
        spot.y += SLIDE.deep * (Math.abs(side) / (SLIDE.wide / 2)) ** 3;
        body.hold(spot);
        return;
      }
      if (now(ON.off)) {
        // Off the end of it as fast as they came, and down on the bed when everybody else is.
        const flight = ON.throws[0] - CONTACT - time;
        slide.way(slide.length, way);
        const fast = 12.5 / flight;
        body.lob(spot.set(way.x * 4, BED.top + 0.1, at.z - fast * flight), 0.3);
        host.sound('whoosh', 1);
        return;
      }
      if (time < ON.off) return;
      if (time >= ON.throws[3]) {
        if (now(ON.throws[3])) {
          deeds.note('away', time, at);
          flown(at, SPOT, time + 0.02, spot)
            .sub(flown(at, SPOT, time, from))
            .divideScalar(0.02);
          body.launch(spot.x, min(spot.y, 40), spot.z);
          host.sound('bounce', 1);
          return;
        }
        if (time > CLOCK && time < ON.cord && strayed(owner, time)) deeds.note('clock', time, at, owner.ahead, owner.yaw);
        if (now(THROUGH)) host.sound('rustle', 1);
        if (time < ON.table) {
          const start = thrownFrom(owner);
          // As far to one side as they steer, and back in time for the hole in the lampshade.
          flown(start, SPOT, time - dt, from);
          flown(start, SPOT, time, spot);
          const free = 3 * (1 - ease(time, THROUGH - 0.7, 0.5));
          const soon = 1 - exp(-4 * dt);
          const [x, z] = [mix(clampTo(at.x - from.x, 3), body.wish.way.x * free, soon), mix(clampTo(at.z - from.z, 3), body.wish.way.z * free, soon)];
          body.hold(spot.set(spot.x + x, spot.y, spot.z + z));
          return;
        }
        const down = body.cues.find(({ kind }) => kind === 'land');
        if (down) {
          deeds.note('stamp', time, at, owner.ahead, down.strength);
          host.sound('thud', clamp01(down.strength / 16));
          body.shake(down.strength / 34);
        }
        if (now(ON.punch)) {
          host.sound('click', 1);
          host.sound('chime', 0.7);
        }
        const { claps } = lampAt(owner, time);
        if (claps !== null && (now(claps) || (claps === ON.cord && now(claps - BEAT / 2)))) host.sound('cord', 1);
        return;
      }
      const landed = body.cues.find(({ kind }) => kind === 'land');
      if (landed) host.sound('bounce', clamp01(landed.strength / 12));
      const { velocity } = owner;
      const kick = sinks(owner).at(-1)?.kick;
      if (kick && now(kick.time)) {
        body.launch(velocity.x, kick.speed, velocity.z);
      }
    },
    press({ time }, owner) {
      if (within(time, owner)) {
        owner.deeds.note('cord', time, owner.at);
        host.sound('click', 1);
        return true;
      }
      if (time < ON.off || time >= ON.throws[3] || owner.grounded) return false;
      owner.deeds.note('flop', time, owner.at, owner.ahead);
      return true;
    },
    prompt: ({ time }, owner) => (!owner.deeds.last('cord') && within(time, owner) ? 'Click to pull the cord' : null),
    grip({ time }, owner) {
      if (riding(time) && time > ON.aboard + 0.2) {
        const car = carAt(owner, time, TOP);
        return { grip: 'hold', at: spot.copy(owner.at).addScaledVector(car.up, 1.02).addScaledVector(car.ahead, 0.45), yaw: Math.atan2(-car.ahead.x, -car.ahead.z), apart: 0.5 };
      }
      const pull = owner.deeds.last('cord');
      const desk = pull && time - pull.time < 0.4 ? deskAt(owner, time) : null;
      if (desk) return { grip: 'hold', at: knobAt(desk, spot), yaw: owner.yaw, hand: 'right', works: true };
      const flop = owner.deeds.last('flop');
      return flop && flop.time > (owner.deeds.last('sink')?.time ?? 0) ? 'fall' : null;
    },
    self({ time }) {
      if (time > ON.slide && time < ON.off) return { pose: 'sit', dust: false };
      return time >= ON.off && time < ON.table ? { dust: false } : null;
    },
    squad({ time }, owner) {
      if (time < ON.aboard - 0.2) return kneels(time, owner);
      if (time < ON.eject) {
        for (const [i, seat] of seats.entries()) {
          guard(i, time, owner, seat.at);
          Object.assign(seat, { yaw: Math.atan2(-road.ahead.x, -road.ahead.z), pose: 'sit', tip: undefined, settled: ease(time, ON.aboard - 0.2, 0.7) });
        }
        return seats;
      }
      if (time >= ON.throws[3]) {
        const start = thrownFrom(owner);
        return seats.map((seat, i) => {
          const { at, sits } = PERCHES[i];
          from.set(start.x + (i % 2 ? 1 : -1) * (4 + i * 0.4), start.y, start.z - 3.4 + i * 1.6);
          flown(from, at, time, seat.at, 0.07 * i);
          const down = time > ON.table + 0.07 * i;
          seat.at.y += down ? 0.5 * jolt(owner, time, 0.09) : 0;
          seat.yaw = Math.atan2(at.x - SPOT.x, at.z - SPOT.z);
          seat.pose = down && sits ? 'sit' : 'stand';
          seat.settled = 1;
          return seat;
        });
      }
      const bed = mattress(owner, time);
      return seats.map((seat, i) => {
        // The owner's way out of the car and down the slide, one after the other, and then beside them on the bed.
        const theirs = time - 0.5 - 0.24 * i;
        const over = ease(theirs, ON.off, 0.5);
        const side = i % 2 ? 1 : -1;
        seat.at.set(owner.at.x + side * (4 + i * 0.4), 0, owner.at.z - 3.4 + i * 1.6);
        keep(seat.at);
        bounceAt(time, 0.03 * i, 0.9 - 0.06 * i, bounce);
        seat.at.y = ground(bed, seat.at.x, seat.at.z, 0) + bounce.high;
        seat.yaw = 0;
        seat.settled = 1;
        seat.pose = over < 0.5 ? 'sit' : 'stand';
        if (over < 1) {
          if (theirs < ON.slide) thrownOut(guard(i, ON.eject, owner, from), theirs, spot);
          else slide.at(slid(theirs), spot).y -= HIPS;
          seat.at.lerpVectors(spot, onward.copy(seat.at), over);
        }
        return seat;
      });
    },
    update(cue: Cue, owner) {
      const { time } = cue;
      if (colony.group.parent !== scene) scene.add(colony.group);
      const evening = ease(time, ON.being - 0.4, 2.6);
      colony.update(cue, {
        day: mix(1, 0.3, evening),
        gold: mix(0.1, 1, evening),
        wind: 0.5,
        haze: 0.6,
        path: 0,
        clear: [
          { x: 0, z: 0, radius: 31 },
          { x: 0, z: BED.z, radius: 44 },
        ],
        shadow: { x: owner.at.x, z: owner.at.z, y: owner.at.y, reach: 40 },
      });
      people.begin(cue, owner);
      castle.show(cue, owner, people);
      coronation.show(cue, owner, scene, risen(time, soft), colony.sun);
      ride.show(cue, owner, risen(time, soft), people);
      school.show(cue, owner, people);
      bedroom.show(cue, owner, people);
      stand.show(cue, owner);
      people.end();
      const dark = ease(time, lampAt(owner, time).gone, 0.1);
      grade.exposure = mix(0.9 - 0.34 * covered(time), 0.045, dark);
      grade.hands.setScalar(mix(1, 0.2, dark));
    },
    dispose() {
      colony.group.removeFromParent();
      coronation.dispose();
      ride.dispose();
      stand.dispose();
      release(scene);
      box.dispose();
    },
  };
};
