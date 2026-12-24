import * as THREE from 'three';
import type { Spot } from '../../concert/act';
import { wrap, type Owner } from '../../concert/owner';
import type { Venue } from '../../concert/venue';
import { PaintBox } from '../abundance/paint';
import { look, PALETTE, release, type MakeAct } from '../act';
import { BED, BOUNCY, bounceAt, caught, CONTACT, GRAVITY, ground, keep, mattress, PUMP, sinks, slid, slide, SLIDE, SPEEDS, WINDOW, type Bounce, thrownOut } from '../gifts/bed/shape';
import { buildBed } from '../gifts/bed/build';
import { buildCastle } from '../gifts/castle/build';
import { buildRide } from '../gifts/ride/build';
import { buildSchool } from '../gifts/school/build';
import { buildPeople } from '../gifts/people';
import { built, CASTLE, floorAt, knocks, masonry, paving, risen, ROOF, TOP } from '../gifts/castle/shape';
import { beside, boarded, carAt, frame, kerb, roadAt, ROAD, travel } from '../gifts/ride/shape';
import { CAR } from '../gifts/ride/car';
import { CALLED, CLOCK, ON } from '../gifts/times';
import { ease } from '../monuments/motion';
import type { Cue } from '../score';
import { clamp01, mix } from '../stage/kit';

const { sin, max, min, exp, sqrt } = Math;
const UP = new THREE.Vector3(0, 1, 0);
const clampTo = (x: number, most: number) => max(-most, min(most, x));

/** Metres from the owner to the table with the clock. */
const FROM_CLOCK = 4.1;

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
  const castle = buildCastle(box, props, coats, soft);
  const ride = await buildRide(box, coats, soft);
  const school = await buildSchool(box, props, coats);
  const bedroom = await buildBed(box, props, coats);
  scene.add(people.group, castle.group, ride.group, school.group, bedroom.group);

  const inside = (time: number) => time < ON.aboard;
  const riding = (time: number) => time >= ON.aboard && time < ON.eject;
  const [spot, way, across, onward, from, leaving] = Array.from({ length: 6 }, () => new THREE.Vector3());
  const road = frame();
  const bounce: Bounce = { high: 0, air: 0, down: 0, n: 0 };
  const seats: Spot[] = Array.from({ length: 4 }, () => ({ at: new THREE.Vector3(), yaw: 0 }));

  /** The clock comes up in front of them, and round to wherever they turn. */
  const clock = { at: new THREE.Vector3(), yaw: 0 };
  const clockFor = (time: number, { deeds, at }: Owner) => {
    if (time < CLOCK) return null;
    const turns = deeds.all('clock');
    const [last, before] = [turns.at(-1), turns.at(-2)];
    const yaw = last?.strength ?? 0;
    const old = before?.strength ?? yaw;
    const round = ease(time, last?.time ?? 0, 0.8);
    clock.yaw = old + wrap(yaw - old) * round;
    // Near their eye line, and most of the way to where they look if that is up or down.
    const tilt = mix((before ?? last)?.toward.y ?? 0, last?.toward.y ?? 0, round);
    const down = THREE.MathUtils.clamp(0.8 * Math.asin(clampTo(tilt, 1)), -1.05, 0.3);
    const away = FROM_CLOCK * Math.cos(down);
    clock.at.set(at.x - sin(clock.yaw) * away, at.y - 0.5 + FROM_CLOCK * sin(down), at.z - Math.cos(clock.yaw) * away);
    return clock;
  };

  const base: Venue = { ground: () => 0, near: 0.08 };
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
      return { at: new THREE.Vector3(BED.x, BED.top + 0.25 + bounceAt(time, 0, 1, bounce).high, BED.z + 12), yaw: 0 };
    },
    // They come flying, and may still turn down after the two places are joined. This far up, nobody comes out under the grass.
    arrive: () => ({ at: new THREE.Vector3(0, 4.4, 0), yaw: 0 }),
    leaves: ({ time }, { at, velocity }) => leaving.copy(at).addScaledVector(velocity, max(0, ON.end - time)),
    venue({ time }, owner) {
      Object.assign(base, { solids: undefined, bounds: undefined, keep: undefined, slick: 0, bounce: 0, gravity: 1, jump: 1, footing: 'grass', edge: 'stop' });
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
      base.ground = (x, z, y) => ground(bed, x, z, y);
      base.keep = time > ON.throws[0] - CONTACT ? keep : undefined;
      base.edge = 'fall';
      const over = time >= ON.off;
      base.slick = over ? 0 : 1;
      base.footing = over ? 'soft' : 'floor';
      const held = caught(owner, time);
      base.jump = held || !over ? 0 : 1;
      if (time > ON.throws[3] && over && !held && owner.velocity.y < 1.2) base.gravity = 0.06;
      else if (over && sinks(owner).length) base.gravity = owner.deeds.last('sink')?.what === 'pump' ? BOUNCY * PUMP : BOUNCY;
      return base;
    },
    focus({ time }, out, owner) {
      if (time < ON.drive) return out.set(0, risen(time, soft) + 4, -CASTLE.radius);
      if (time < ON.aboard) return out.copy(carAt(owner, time, risen(time, soft)).at).setY(TOP + 1.4);
      if (riding(time)) {
        roadAt(min(ROAD.length + 4, travel(time) + 26), boarded(owner) ?? { x: 0, z: 0 }, road);
        return out.copy(road.at).setY(road.at.y + 2);
      }
      const table = clockFor(time, owner);
      // The face of whoever clocks in for them.
      if (table) return out.copy(table.at).setY(table.at.y + 1.6);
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
            host.sound('thud', 0.8);
            body.shake(0.25);
          }
        const near = (one: { x: number; z: number }) => clamp01(9 / (6 + Math.hypot(one.x - at.x, one.z - at.z)));
        for (const tower of built(owner, time).towers) if (now(tower.since + ROOF.lands)) host.sound('thud', 0.7 * near(tower));
        for (const one of knocks(owner, time)) if (now(one.time + ROOF.off)) host.sound('thud', near(one));
        if (now(ON.crown)) host.sound('chime', 0.9);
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
          host.sound('thud', 1);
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
      const facing = deeds.last('clock');
      if (time > CLOCK && time < ON.cord && (!facing || (time - facing.time > 0.8 && (Math.abs(wrap(owner.yaw - facing.strength)) > 0.55 || Math.abs(owner.ahead.y - facing.toward.y) > 0.3))))
        deeds.note('clock', time, at, owner.ahead, owner.yaw);
      const sink = caught(owner, time);
      const landed = body.cues.find(({ kind }) => kind === 'land');
      if (landed && !sink) {
        const flop = deeds.last('flop');
        const fresh = flop && flop.time > (deeds.last('sink')?.time ?? 0);
        deeds.note('sink', time - dt, at, owner.ahead, landed.strength, fresh ? 'flop' : body.wish.jump ? 'pump' : undefined);
        host.sound('bounce', clamp01(landed.strength / 12));
        return;
      }
      const { velocity } = owner;
      const kick = sinks(owner).at(-1)?.kick;
      if (kick && now(kick.time)) {
        body.launch(velocity.x, kick.speed, velocity.z);
      } else if (now(ON.throws[3]) && velocity.y < SPEEDS[3]) {
        // The last one is for everybody, wherever they are.
        const left = max(3, 23 - (at.y - BED.top));
        body.launch(velocity.x, sqrt(2 * GRAVITY * left), velocity.z);
      }
    },
    press({ time }, owner) {
      if (time < ON.off || owner.grounded) return false;
      owner.deeds.note('flop', time, owner.at, owner.ahead);
      return true;
    },
    grip({ time }, owner) {
      if (riding(time) && time > ON.aboard + 0.2) {
        const car = carAt(owner, time, TOP);
        return { grip: 'hold', at: spot.copy(owner.at).addScaledVector(car.up, 1.02).addScaledVector(car.ahead, 0.45), yaw: Math.atan2(-car.ahead.x, -car.ahead.z), apart: 0.5 };
      }
      const flop = owner.deeds.last('flop');
      return flop && flop.time > (owner.deeds.last('sink')?.time ?? 0) ? 'fall' : null;
    },
    squad({ time }, owner) {
      if (time < ON.aboard - 0.2) return null;
      if (time < ON.eject + 0.3) {
        const start = boarded(owner) ?? kerb(owner);
        return seats.map((seat, i) => {
          const side = i % 2 ? 1 : -1;
          roadAt(travel(time) + (i < 2 ? 2.4 : -3), start, road);
          seat.at
            .copy(road.at)
            .addScaledVector(road.right, side * (i < 2 ? 3.6 : 3))
            .addScaledVector(road.up, 0.24);
          seat.yaw = Math.atan2(-road.ahead.x, -road.ahead.z);
          seat.pose = 'sit';
          seat.settled = ease(time, ON.aboard - 0.2, 0.7) * (1 - ease(time, ON.eject, 0.3));
          return seat;
        });
      }
      if (time < ON.off + 0.2) {
        // Down after the owner, one behind the other.
        const along = slide.nearest(owner.at, true);
        return seats.map((seat, i) => {
          slide.at(max(0, along - 2.8 * (i + 1)), seat.at);
          slide.way(max(0, along - 2.8 * (i + 1)), spot);
          seat.yaw = Math.atan2(-spot.x, -spot.z);
          seat.pose = 'sit';
          seat.settled = 1;
          return seat;
        });
      }
      const bed = mattress(owner, time);
      return seats.map((seat, i) => {
        const side = i % 2 ? 1 : -1;
        seat.at.set(owner.at.x + side * (4 + i * 0.4), 0, owner.at.z - 3.4 + i * 1.6);
        keep(seat.at);
        bounceAt(time, 0.03 * i, 0.9 - 0.06 * i, bounce);
        seat.at.y = ground(bed, seat.at.x, seat.at.z, 0) + bounce.high;
        seat.yaw = 0;
        seat.pose = 'stand';
        seat.settled = 1;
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
      ride.show(cue, owner, risen(time, soft), people);
      school.show(cue, owner, people);
      bedroom.show(cue, owner, people, soft, clockFor(time, owner));
      people.end();
      grade.exposure = mix(0.9, 0.045, ease(time, ON.cord, 0.1));
      grade.hands.setScalar(mix(1, 0.2, ease(time, ON.cord, 0.1)));
    },
    dispose() {
      colony.group.removeFromParent();
      ride.dispose();
      bedroom.dispose();
      release(scene);
      box.dispose();
    },
  };
};
