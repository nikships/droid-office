import * as THREE from 'three';
import type { Spot } from '../../concert/act';
import { bearing, type Deed, type Owner } from '../../concert/owner';
import { inFlight } from '../../concert/thrown';
import { breathe } from '../../concert/turns';
import type { Venue } from '../../concert/venue';
import { look, type MakeAct } from '../act';
import { type Cue, ramp, timeOfBar } from '../score';
import { buildInk, PLUCKS } from '../wire/ink';
import { buildPads, COLOURS, type Press, topOf } from '../wire/pads';
import { buildLitter, type Flight } from '../wire/litter';
import { BLOTS, buildPage } from '../wire/page';
import { buildPlates, dip, goes } from '../wire/plates';
import { buildRoom } from '../wire/room';
import { BUTTONS, DOOR, rail, rideAt, S, sideOf, startAt, strokes, SUN, T, THICK, tipAt, through } from '../wire/sketch';

const { clamp, lerp } = THREE.MathUtils;
const ANSWERS = ['yes', 'also'] as const;
const CHOICES = ['Yes', 'Also yes'].map((name) => ({ action: 'button', text: `Click to jump on ${name}` }));
/** Flat paper before anything is painted, and outdoors. */
const PLAIN = { paper: new THREE.Color('#f4f8fd'), dusk: new THREE.Color('#cadcf4') };
const OUTDOORS = { paper: new THREE.Color('#fbfaf2'), dusk: new THREE.Color('#d3e6ff') };
/** What the owner throws soaks into the page in these, one after the other. */
const INKS = ['#ff4f86', '#ffc400', '#3f6bff', '#18b8a8', '#a04be8', '#7ccf2a'].map((c) => new THREE.Color(c));
/** How far to either side of its way they can lean the line, and how far they can stray on a jump. */
const SWAY = 2.3;
const STRAY = 2.9;
const HOP = { long: 0.5, high: 1.5 } as const;
/** Where friends wait while the line has a look at them, to the right and behind. */
const BEHIND = [
  [1.5, 1.5],
  [-1.6, 1.4],
  [2.9, 2.2],
  [-3, 2.1],
] as const;
/** Whoever is further than this from the line when they come in, or higher, is brought down to it. */
const FAR = { away: 3.6, high: 1.2 } as const;
/** Seconds the button takes to go all the way in. */
const SINKS = 0.24;
/** Seconds of the dive on to a button. */
const DIVE = 0.8;
/** Seconds of a jump from one button to the other. */
const ACROSS = 0.5;
/** The last moment to change sides. Two beats before the bar the way out opens, and it is measured from the button they are bound for. */
const LATEST = timeOfBar(20.5) - 0.02;
/** From here on they can go for a button. It comes up under whoever jumps before it is there. */
const ASKS = LATEST - 1.24;
/** When the walls stand up, and when they are down again. */
const STANDS = [0, 0.07, 0.03, 0.05] as const;
const FLAT = timeOfBar(19.25);
/** The end of the line butts the door open on "go". */
const OPENS = T.out - 0.42;
/** Friends step off the line on to paper darts as it starts to climb, and come down beside the buttons. */
const TAKES = T.climbs - 0.35;
const LANDS = T.would - 0.1;
const STOPS = [
  [16.4, -78],
  [-16.4, -78],
  [17.6, -83],
  [-17.6, -83],
] as const;
/** How far beyond that they swing out, and how high, so that nobody comes between the owner and the sun. */
const SWING = { wide: 25, high: 9 } as const;
/** How far they can wander before the line has picked them up. */
const WALKS = { radius: 7 } as const;

const spot = new THREE.Vector3();
const way = new THREE.Vector3();
const across = new THREE.Vector3();
const point = new THREE.Vector3();
const lit = new THREE.Color();

/** The way to the right of whoever rides it, level. Where the line goes straight up it keeps to the side they face. */
const rightOf = (along: number, out: THREE.Vector3) => {
  rail.way(along, out);
  const flat = Math.hypot(out.x, out.z);
  const k = ramp(flat, 0.25, 0.6);
  return out.set(lerp(1, -out.z / Math.max(flat, 1e-6), k), 0, lerp(0, out.x / Math.max(flat, 1e-6), k)).normalize();
};
/** Where their soles are on the line. */
const stoodAt = (time: number, out: THREE.Vector3) => {
  const along = rideAt(time);
  rail.way(along, way);
  const steep = Math.max(0.6, Math.hypot(way.x, way.z));
  rail.at(along, out).y += THICK.rail / steep;
  return out;
};
/** How far they can lean it: not at all as it picks them up, or whoever was far off to one side is swung about by its first turn. */
const room = (time: number) => SWAY * ramp(time, T.on, T.on + 0.4) * (1 - 0.72 * ramp(time, T.over, T.out - 0.25) * (1 - ramp(time, T.out + 0.05, T.out + 0.3))) * (1 - 0.8 * ramp(time, T.climbs - 0.35, T.climbs + 0.1));
const hopped = (age: number) => (age < 0 || age > HOP.long ? 0 : HOP.high * Math.sin((Math.PI * age) / HOP.long));
/** It gives under them and stays a little down. Any spring in it would have them in the air when it goes all the way in. */
const pushed = (age: number) => {
  if (age < 0) return 0;
  return age < 0.1 ? 0.36 * THREE.MathUtils.smoothstep(age, 0, 0.1) : 0.26 + 0.1 * Math.exp(-6 * (age - 0.1));
};
const surface = (time: number, at: number, soft: boolean) => {
  const x = Math.max(0, time - at) / 0.4;
  return soft ? ramp(x, 0, 1) : 1 - Math.exp(-4.6 * x) * Math.cos(5.4 * x);
};

/** Their last jump off the line or from one button to the other, and when it lands. */
const leapt = ({ deeds }: Owner) => deeds.last('leap');
const landsAt = ({ time, what }: Deed) => time + Number(what!.split(' ')[1]);
const which = ({ what }: Deed) => (what!.startsWith('also') ? 1 : 0);
/** The button that goes all the way in on the beat. */
const chosen = (owner: Owner) => {
  const leap = leapt(owner);
  return leap ? which(leap) : 0;
};
/** Where friend `i` stands on the line, behind the owner. `way` is left as the line's own there. */
const inRow = (i: number, time: number) => {
  const along = rideAt(time) - (1.7 + i * 1.45);
  const at = rail.at(along, new THREE.Vector3());
  rail.way(along, way);
  at.y += THICK.rail;
  return at;
};
const UNUSED: readonly Flight[] = BEHIND.map(() => ({ at: new THREE.Vector3(0, -5000, 0), yaw: 0, bank: 0 }));
/** Friend `i` on a dart: off the line on their own side, out wide, and down on the page beside the buttons. */
const onDart =
  (soft: boolean) =>
  (i: number, time: number, owner: Owner): Flight => {
    const from = inRow(i, TAKES);
    const [x, z] = STOPS[i];
    const side = Math.sign(x);
    const swung = (k: number, out: THREE.Vector3) => {
      const [a, b, c] = [(1 - k) ** 2, 2 * k * (1 - k), k * k];
      return out.set(a * from.x + b * side * SWING.wide + c * x, a * from.y + b * SWING.high, a * from.z + b * (from.z - 12) + c * z);
    };
    const k = ramp(time, TAKES + i * 0.05, LANDS);
    const before = Math.min(k, 0.98);
    swung(before + 0.02, way).sub(swung(before, across));
    const yaw = Math.atan2(-way.x, -way.z);
    const at = swung(k, new THREE.Vector3());
    if (!soft) at.y -= 9 * Math.max(0, time - goes(Math.hypot(at.x - sideOf(chosen(owner)), at.z - BUTTONS.z), T.breaks)) ** 2;
    return { at, yaw, bank: -side * 0.6 * Math.sin(Math.PI * k) };
  };
/** The middle of a button's top when nobody is on it. */
const target = (i: number, out: THREE.Vector3) => out.set(sideOf(i), BUTTONS.high, BUTTONS.z);
const lie = (soft: boolean) => (time: number) => {
  const up = (late: number) => {
    const x = Math.max(0, time - T.room + 0.06 - late) / 0.3;
    const stands = soft ? ramp(x, 0, 1) : 1 - Math.exp(-4.2 * x) * Math.cos(4.4 * x);
    const falls = ramp(time, T.out + 0.02 + late * 0.6, FLAT + late * 0.6);
    return Math.min(1.08, stands) * (1 - falls * falls * (soft ? 1 : 1 + 0.6 * (1 - falls)));
  };
  return STANDS.map(up);
};
/** The end of the line in front of their face: how it holds its head, and three taps on the page. */
const nod = through([
  [T.taps, 0],
  [T.taps + 0.05, 1],
  [T.taps + 0.1, 0.25],
  [T.taps + 0.15, 1],
  [T.taps + 0.21, 0],
]);

export const help: MakeAct = async ({ host, soft }) => {
  const scene = new THREE.Scene();
  const dart = onDart(soft);
  const page = buildPage();
  await breathe();
  const list = strokes();
  await breathe();
  const ink = buildInk(page, list);
  await breathe();
  const walls = buildRoom(page);
  const pads = buildPads(page);
  await breathe();
  const litter = buildLitter(page);
  await breathe();
  const plates = buildPlates(page);
  scene.add(page.group, litter.group, ink.line, ink.mirrored, walls.group, walls.mirrored, pads.group, plates.mesh);
  const grade = look({ bloom: 0.34, bloomThreshold: 1.25, vignette: 0.12, saturation: 1.1, exposure: 1.12 });
  const venue: Venue = { ground: () => 0, lens: 68, near: 0.05 };
  const solids = ANSWERS.map((_, i) => ({ x: sideOf(i), z: BUTTONS.z, half: [BUTTONS.width / 2 - 0.2, BUTTONS.long / 2 - 0.2] as const, top: 0 }));
  const standing = lie(soft);
  const inks = INKS.length;

  /** Down on to the line, from wherever they were thrown in and as fast as they were going. */
  const landing = ({ at, time: from, toward, strength }: Deed, time: number, out: THREE.Vector3) => {
    const long = T.on - from;
    const k = clamp((time - from) / long, 0, 1);
    const [k2, k3] = [k * k, k * k * k];
    stoodAt(T.on, out).multiplyScalar(3 * k2 - 2 * k3);
    out.addScaledVector(at, 1 - 3 * k2 + 2 * k3).addScaledVector(toward, strength * long * (k3 - 2 * k2 + k));
    out.y = Math.max(0, out.y - 3 * long * (k3 - k2));
    return out;
  };
  /** On the line, and not on the way off it. */
  const riding = (owner: Owner, time: number) => time >= T.on && time < T.press && !leapt(owner);
  const flying = (owner: Owner, time: number) => {
    const leap = leapt(owner);
    return leap && time < landsAt(leap) ? leap : null;
  };
  const flight = (leap: Deed, time: number, out: THREE.Vector3) => {
    const k = clamp((time - leap.time) / (landsAt(leap) - leap.time), 0, 1);
    const to = target(which(leap), out);
    const long = landsAt(leap) - leap.time;
    const high = 3.2 * Math.min(1, long / DIVE) ** 2;
    out.set(lerp(leap.at.x, to.x, k), lerp(leap.at.y, to.y, k) + 4 * high * k * (1 - k), lerp(leap.at.z, to.z, k));
    // The speed they had when they changed their mind, on top of the jump's own, bends into it.
    return out.addScaledVector(leap.toward, leap.strength * long * k * (1 - k) ** 2);
  };
  const aimed = (owner: Owner) => {
    const [yes, also] = [0, 1].map((i) => target(i, spot).sub(owner.eye).normalize().dot(owner.ahead));
    return also > yes + 1e-3 ? 1 : 0;
  };
  /** How far they have leaned out of the jump they are in. */
  const leans = new THREE.Vector3();
  /** Off they go, to land on the kick if that is the next thing to happen. */
  const leap = (owner: Owner, to: number, time: number, long = DIVE) => {
    const lasts = time + long > T.press - 0.3 ? Math.max(0.2, T.press - time) : long;
    leans.set(0, 0, 0);
    return owner.deeds.note('leap', time, owner.at, new THREE.Vector3(), 0, `${ANSWERS[to]} ${lasts.toFixed(4)}`);
  };
  /** From one button to the other, or from the way to one to the way to the other. */
  const swap = (owner: Owner, time: number, dt: number) => {
    const old = leapt(owner)!;
    const to = 1 - which(old);
    if (time >= landsAt(old)) return void leap(owner, to, time, ACROSS);
    const speed = flight(old, time, new THREE.Vector3()).sub(flight(old, time - dt, point));
    const at = flight(old, time, new THREE.Vector3()).add(leans);
    speed.divideScalar(dt);
    const next = leap(owner, to, time, ACROSS);
    next.at.copy(at);
    speed.sub(
      flight(next, time + 1e-3, point)
        .sub(at)
        .divideScalar(1e-3),
    );
    next.strength = speed.length();
    next.toward.copy(speed.normalize());
  };
  const pressed = (owner: Owner, i: number, time: number): Press => {
    let down = 0;
    let lit = 0;
    for (const { kind, what, time: at } of owner.deeds.log) {
      if (kind !== 'answer' || what !== ANSWERS[i] || at > time) continue;
      down = Math.max(down, pushed(time - at));
      lit = Math.max(lit, 0.25 + 0.9 * Math.exp((at - time) * 4));
    }
    const up = surface(time, i ? T.you : T.would, soft);
    if (i !== chosen(owner)) return { up, down, lit: lit * 0.4, fallen: soft ? 0 : 9 * Math.max(0, time - goes(BUTTONS.apart, T.breaks)) ** 2 };
    const final = THREE.MathUtils.smoothstep(time, T.press - 0.02, T.press + SINKS);
    const since = Math.max(0, time - T.press);
    // It takes whoever is on it along, so it never goes faster than somebody falls.
    const gone = soft ? 0 : Math.max(0, time - T.press - SINKS * 0.8);
    return { up, down: Math.max(down, final), lit: Math.max(lit, final * (0.7 + Math.min(0.5, 7 * since * since))) * (soft ? 0.55 : 1), fallen: 3 * gone + 9 * gone * gone };
  };
  /** How far they have pulled the line out of its way, from where they stand on it. */
  const pulled = (owner: Owner, time: number, out: THREE.Vector3) => {
    const along = rideAt(time);
    stoodAt(time, point);
    const side = clamp(out.copy(owner.at).sub(point).dot(rightOf(along, across)), -SWAY, SWAY);
    return out.copy(across).multiplyScalar(side);
  };
  /** Where the end of the line is, held up to somebody's face or out in front of them. */
  const curious = (time: number, owner: Owner, out: THREE.Vector3) => {
    const greets = ramp(time, T.sees - 0.35, T.sees) * (1 - ramp(time, T.scoops, T.scoops + 0.18));
    out.set(0, 0, 0);
    if (greets > 0) {
      const { eye, ahead } = owner;
      rail.at(tipAt(time), point);
      out.copy(eye).addScaledVector(ahead, 1.5).sub(point).clampLength(0, 2.2).multiplyScalar(greets);
      const tilt = Math.sin((time - T.sees) * 13) * 0.16 * (soft ? 0.3 : 1);
      out.x += tilt * ahead.z * -1 * greets;
      out.z += tilt * ahead.x * greets;
      out.y += (0.1 * Math.sin((time - T.sees) * 8) - 0.55 * nod(time)) * greets;
      return out;
    }
    const races = ramp(time, T.on + 0.1, T.on + 0.5) * (1 - ramp(time, T.climbs - 0.5, T.climbs));
    out.set(Math.sin(time * 9.5) * 0.5, 0.25 + 0.3 * Math.sin(time * 12.3), 0).multiplyScalar(races * (soft ? 0.4 : 1));
    // It leads them up, and at the top it turns to look, hangs beside them and gets impatient on the words.
    const waits = ramp(time, T.climbs - 0.2, T.climbs + 0.25) * (1 - ramp(time, T.press, T.press + 0.2));
    if (waits > 0) {
      // It looks them in the eye, wherever they look, and gets out of the way when there is something to see.
      const points = ramp(time, T.would - 0.05, T.would + 0.22);
      const climbs = 1 - ramp(time, T.top - 0.2, T.silence);
      rail.at(tipAt(time), point);
      // To the left of what they are looking at while they go up, so that the sun stays in the picture.
      spot
        .copy(owner.ahead)
        .multiplyScalar(2.5 + 0.7 * climbs)
        .add(owner.eye)
        .sub(point);
      spot.x += 1.9 * climbs * owner.ahead.z;
      spot.z -= 1.9 * climbs * owner.ahead.x;
      spot.y += climbs * (0.12 * Math.sin((time - T.climbs) * 9) - 0.25);
      // Far enough to come round to whoever has their back to it all.
      spot.clampLength(0, 7);
      out.addScaledVector(spot, waits * (1 - points));
      out.x += waits * (Math.sin((time - T.silence) * 11) * 0.14 * (1 - points) - 1.7 * points);
      out.y -= waits * (0.9 * points + 0.1);
      for (const word of [T.would, T.you, T.like]) if (time > word) out.y -= 0.45 * waits * Math.sin(Math.min(Math.PI, (time - word) * 18));
    }
    return out;
  };

  return {
    id: 'help',
    scene,
    look: grade,
    spawn({ time }) {
      if (time < T.on) return { at: new THREE.Vector3(), yaw: 0 };
      if (time < T.press) return { at: stoodAt(time, new THREE.Vector3()), yaw: 0 };
      return { at: target(0, new THREE.Vector3()).setY(BUTTONS.high - BUTTONS.travel), yaw: 0 };
    },
    arrive: () => ({ at: new THREE.Vector3() }),
    focus({ time }, out) {
      if (time < T.sees - 0.3) return out.set(0, 1.5, -12);
      if (time < T.scoops) return rail.at(S.looks, out);
      if (time < T.room) return out.set(1, 4.5, -17);
      if (time < T.out) return out.set(0, DOOR.high / 2, DOOR.z);
      if (time < T.climbs + 0.3) return out.copy(SUN.at);
      return out.set(0, BUTTONS.high, BUTTONS.z);
    },
    wide: ({ time }) => (time < T.scoops ? 3 : time < T.climbs + 0.3 ? 9 : BUTTONS.apart + BUTTONS.width),
    squad({ time }, owner) {
      const settled = ramp(time, T.sees - 0.3, T.sees) * (1 - ramp(time, T.breaks + 0.1, T.breaks + 0.45));
      // Behind them from the first moment, and then in a row on the same line, however it bends.
      const came = owner.deeds.last('came')?.at ?? spot.set(0, 0, 0);
      const on = ramp(time, T.on - 0.15, T.on + 0.2);
      if (time < TAKES) return BEHIND.map(([x, z], i): Spot => ({ at: inRow(i, time).lerp(point.set(came.x + x, 0, came.z + z), 1 - on), yaw: Math.atan2(-way.x, -way.z) * on, settled }));
      return BEHIND.map((_, i): Spot => {
        const { at, yaw } = dart(i, time, owner);
        const lands = ramp(time, LANDS - 0.1, LANDS + 0.4);
        const turn = bearing(at, owner.at) - yaw;
        return { at, yaw: yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * lands, settled };
      });
    },
    venue({ time }, owner) {
      const pick = chosen(owner);
      const [sx, sz] = [sideOf(pick), BUTTONS.z];
      const last = owner.deeds.last('answer');
      const age = time > T.press ? time - T.press : last ? time - last.time : 99;
      const from = time > T.press || !last ? sx : last.at.x;
      // Whoever is on their button has it for ground. As a wall it would push out through its side whoever it springs up past.
      const { x: mx, half } = solids[pick];
      const aboard = leapt(owner) && !flying(owner, time);
      const top = aboard ? Math.max(0, topOf(pressed(owner, pick, time))) : 0;
      venue.ground = (x, z) => {
        if (aboard && Math.abs(x - mx) < half[0] && Math.abs(z - BUTTONS.z) < half[1]) return top;
        const away = Math.hypot(x - sx, z - sz);
        if (!soft && time > goes(away, T.breaks)) return -Infinity;
        return soft || age > 3 ? 0 : dip(Math.hypot(x - from, z - sz), age);
      };
      venue.edge = 'fall';
      venue.bounds = time < T.on ? { x: 0, z: 0, radius: WALKS.radius } : { x: 0, z: BUTTONS.z + 14, radius: 60 };
      venue.solids = undefined;
      if (time > T.would + 0.1 && (!soft || time < T.breaks + 0.05)) {
        for (const [i, solid] of solids.entries()) solid.top = Math.max(0, topOf(pressed(owner, i, time)));
        venue.solids = aboard ? [solids[1 - pick]] : solids;
      }
      // Once down they stay on it until it goes in. The next place is only as wide as its canyon, and would pull in whoever came from further out.
      venue.keep = aboard
        ? (at) => {
            at.x = clamp(at.x, mx - half[0] + 0.3, mx + half[0] - 0.3);
            at.z = clamp(at.z, BUTTONS.z - half[1] + 0.3, BUTTONS.z + half[1] - 0.3);
          }
        : undefined;
      return venue;
    },
    play(cue, owner, dt) {
      const { time } = cue;
      const { deeds, body, at } = owner;
      const now = (moment: number) => time >= moment && time - dt < moment;
      if (now(T.sees)) host.sound('squeak', 0.7);
      for (const tap of [0.05, 0.15]) if (now(T.taps + tap)) host.sound('click', 0.8);
      if (now(T.desk)) host.sound('whoosh', 0.7);
      if (now(T.room)) {
        host.sound('rustle', 1);
        host.sound('thud', 0.4);
      }
      if (now(OPENS)) {
        host.sound('bump', 1);
        host.sound('squeak', 0.5);
        body.shake(0.35);
      }
      if (now(T.out)) host.sound('splash', 0.7);
      if (now(FLAT)) {
        host.sound('thud', 0.9);
        host.sound('paper', 1);
        body.shake(0.4);
      }
      if (now(T.climbs)) host.sound('whoosh', 0.9);
      for (const [i, rises] of [T.would, T.you].entries()) if (now(rises)) host.sound('pop', 0.9 - i * 0.1);
      if (now(T.press)) {
        deeds.note('hit', time, target(chosen(owner), spot));
        host.sound('button', 1);
        body.shake(1);
      }
      if (now(T.breaks + 0.06) && !soft) host.sound('torn', 1);

      if (time < T.on) {
        const came = deeds.last('came') ?? deeds.note('came', time, at, spot.copy(owner.velocity).normalize(), owner.velocity.length());
        if (came.at.y > FAR.high || Math.hypot(came.at.x, came.at.z) > FAR.away) body.hold(landing(came, time, spot));
        return;
      }
      if (riding(owner, time)) {
        if (!deeds.last('board')) {
          deeds.note('board', time, at);
          host.sound('launch', 0.8);
          host.sound('chime', 0.8);
        }
        const hop = deeds.last('hop');
        const age = hop ? time - hop.time : Infinity;
        if (hop && age >= HOP.long && age - dt < HOP.long) {
          deeds.note('strum', time, at, owner.ahead, 1);
          host.sound('strum', 0.8);
        }
        if (body.wish.hop && age > HOP.long + 0.05) {
          if (time > ASKS) return leap(owner, aimed(owner), time);
          deeds.note('hop', time, at);
          deeds.note('strum', time, at, owner.ahead, 0.6);
          host.sound('jump', 0.8);
        }
        if (time >= T.leaps) {
          // Nobody has made up their mind, so it does what a diving board does.
          leap(owner, aimed(owner), time);
          deeds.note('flung', time, at);
          host.sound('launch', 1);
          return;
        }
        pulled(owner, time - dt, spot);
        const was = spot.dot(across);
        const side = lerp(was, body.wish.way.dot(rightOf(rideAt(time), across)) * room(time), 1 - Math.exp(-(body.wish.way.lengthSq() > 0.01 ? 5.5 : 3) * dt));
        stoodAt(time, spot).addScaledVector(across, clamp(side, -room(time), room(time)));
        spot.y += hopped(time - (deeds.last('hop')?.time ?? -9));
        body.hold(spot);
        return;
      }
      const going = leapt(owner);
      const asked = deeds.last('swap');
      if (going && time < LATEST && ((asked && asked.time > going.time) || (body.wish.hop && body.wish.way.x * (sideOf(1 - which(going)) - at.x) > 0.3))) {
        swap(owner, time, dt);
        host.sound('jump', 1);
      }
      const dive = flying(owner, time);
      if (dive) {
        // They can still lean out of it, as far as the button goes.
        leans.addScaledVector(body.wish.way, 7 * dt).clampLength(0, STRAY);
        flight(dive, time, spot).add(leans);
        // It springs up a little too far as it comes: below its top they would be pushed out through its side.
        spot.y = Math.max(spot.y, topOf(pressed(owner, which(dive), time)) + 0.03);
        body.hold(spot);
        return;
      }
      // Down on the button and nowhere else: at the speed of the jump they would be off its far side, or left in the air as it sinks.
      if (going && now(landsAt(going))) body.launch(0, -14, 0);
      if (time < T.would || time > T.press) return;
      const over = [0, 1].find((i) => Math.abs(at.x - solids[i].x) < solids[i].half[0] + 0.3 && Math.abs(at.z - BUTTONS.z) < solids[i].half[1] + 0.3);
      if (over === undefined || !owner.grounded || at.y < 1) return;
      const land = deeds.log.findLast(({ kind }) => kind === 'land');
      const last = deeds.last('answer');
      if (land && (!last || land.time > last.time) && time - land.time < 0.2) {
        deeds.note('answer', time, target(over, spot), owner.ahead, 1, ANSWERS[over]);
        host.sound('press', 1);
        host.sound('thud', 0.6);
        body.shake(0.5);
      }
    },
    press({ time }, owner) {
      if (time < ASKS || time > T.press) return time > T.press;
      const to = aimed(owner);
      if (riding(owner, time)) {
        leap(owner, to, time);
        host.sound('launch', 1);
        return true;
      }
      const on = leapt(owner);
      // On the button or still in the air: they can change their mind either way.
      if (on && to !== which(on) && time < LATEST) owner.deeds.note('swap', time, owner.at);
      return true;
    },
    prompt({ time }, owner) {
      if (time > T.on + 0.25 && time < T.out && !owner.deeds.last('hop')) return 'Lean left and right, and hop';
      if (time < ASKS || time > LATEST) return null;
      // The wire's own throw isn't an answer: they can still change their mind in mid-air.
      if (leapt(owner) && (!owner.deeds.last('flung') || owner.deeds.last('swap'))) return null;
      return CHOICES[aimed(owner)];
    },
    grip({ time }, owner) {
      if (flying(owner, time)) return 'fall';
      return riding(owner, time) ? 'fly' : 'free';
    },
    /** On the button, going down with it. */
    leaves(_, owner) {
      const to = chosen(owner);
      return target(to, new THREE.Vector3()).setY(topOf(pressed(owner, to, timeOfBar(21))));
    },
    gate(_, owner, progress, gate) {
      // It waits deep under the page until the button goes in, comes up from under that button, and is overhead a beat later.
      const struck = target(chosen(owner), spot);
      const away = Math.atan2(owner.at.x - struck.x, owner.at.z - struck.z);
      const k = Math.min(progress, 0.9999);
      const high = k < 0.25 ? -5000 : k < 0.26 ? -7 : k < 0.5 ? lerp(-7, 2, ((k - 0.26) / 0.24) ** 1.6) : -2 + (4 * k) / (1 - k);
      const tilt = 0.04 * ramp(k, 0.34, 0.42) * (1 - ramp(k, 0.5, 0.7));
      gate.normal.set(Math.sin(away) * tilt, 1, Math.cos(away) * tilt).normalize();
      gate.at.set(owner.at.x, high, owner.at.z);
      gate.glow.set('#a8f4ff').multiplyScalar(2.2 * (1 - k * k));
      gate.width = 0.25 + 1.6 * k;
    },
    update(cue: Cue, owner: Owner) {
      const { time } = cue;
      const { deeds } = owner;
      const { uniforms } = page;
      const outside = ramp(time, T.out - 0.1, T.out + 0.5);

      const presses = [0, 1].map((i) => pressed(owner, i, time));
      pads.update(presses, time);

      const tip = tipAt(time);
      const start = startAt(time);
      const { uTips, uCurious, uRider, uPlucks, uForce, uGone } = ink.uniforms;
      list.forEach(({ from, to, on }, i) => {
        const end = uTips.value[i];
        if (!i) return void end.set(tip, start, 0);
        const drawn = ramp(time, from, to);
        end.set(drawn > 0 ? drawn * ink.longs[i] : -9, 0, on === undefined ? 0 : topOf(presses[on]) - BUTTONS.high);
      });
      curious(time, owner, uCurious.value);
      const along = rideAt(time);
      const on = riding(owner, time) && owner.here;
      if (on) pulled(owner, time, spot);
      else spot.set(0, 0, 0);
      // It gives under them as they get on, on every landing, and most of all before it throws them.
      const bends = [{ at: T.on, by: 0.35 }, ...deeds.log.filter(({ kind }) => kind === 'strum').map(({ time: at }) => ({ at, by: 0.3 }))];
      let sink = 0;
      for (const { at, by } of bends) if (time > at) sink += by * Math.exp((at - time) * 7) * Math.sin(Math.min(Math.PI * 3, (time - at) * 26));
      const flung = deeds.last('flung');
      if (flung) sink -= 0.9 * Math.exp((flung.time - time) * 5) * Math.cos((time - flung.time) * 30);
      spot.y -= soft ? 0 : sink;
      uRider.value.set(spot.x, spot.y, spot.z, along);
      uGone.value.set(sideOf(chosen(owner)), BUTTONS.z, soft ? -1 : time - T.breaks);

      const plucks = [
        { time: T.on, at: rail.at(S.on, point).clone(), strength: 0.7 },
        ...deeds.log.filter(({ kind }) => kind === 'strum' || kind === 'flung'),
        { time: T.press, at: target(chosen(owner), new THREE.Vector3()).setY(0), strength: 2.6 },
      ]
        .filter(({ time: at }) => time >= at && time - at < 1.6)
        .slice(-PLUCKS);
      uPlucks.value.forEach((pluck, i) => {
        const one = plucks[i];
        uForce.value[i] = one && !soft ? one.strength : 0;
        if (one) pluck.set(one.at.x, one.at.y, one.at.z, time - one.time);
      });

      const up = standing(time);
      const x = Math.max(0, time - OPENS);
      const open = soft ? 1.9 * ramp(x, 0, 0.5) : 2 * (1 - Math.exp(-6.5 * x) * Math.cos(5 * x));
      walls.update(up, open, time);
      litter.update(time, spot.set(0, 0, owner.at.z * 0.8 - 8), time > TAKES ? BEHIND.map((_, i) => dart(i, time, owner)) : UNUSED);
      uniforms.uRoom.value.set(ramp(up[0], 0.3, 0.95), ramp(open, 0, 1.3));

      uniforms.uPaper.value.copy(PLAIN.paper).lerp(OUTDOORS.paper, outside);
      uniforms.uDusk.value.copy(PLAIN.dusk).lerp(OUTDOORS.dusk, outside);
      const shines = ramp(time, T.door - 0.1, T.door + 0.3);
      uniforms.uSunny.value.setRGB(0.95, 0.74, 0.4).multiplyScalar(shines * lerp(0.7, 0.42, ramp(time, T.out, T.top)));
      uniforms.uSky.value = 0.09 * shines + 0.95 * ramp(time, T.out - 0.05, T.top - 0.2);
      uniforms.uRidge.value = 0.6 * shines + 2.9 * ramp(time, T.out - 0.05, T.top - 0.1);
      uniforms.uWash.value.set(0, DOOR.z - 6, 5 * shines + 7 * ramp(time, OPENS, T.out) + 208 * ramp(time, T.out - 0.1, T.top + 0.1) ** 1.6, shines);
      // The light swings round from over their heads to where the sun is, and its shadows with it.
      const turn = ramp(time, T.door, T.out + 0.25);
      const day = ramp(time, T.out, T.press);
      uniforms.uFall.value.set(lerp(0.35, lerp(-0.75, 0.1, day), turn), lerp(0.3, lerp(1.35, 0.85, day), turn));
      uniforms.uShade.value.set(0, clamp(owner.at.z - 26, -84, -6), 112, 112);

      const thrown = inFlight(deeds, cue).slice(-BLOTS);
      for (let i = 0; i < BLOTS; i++) {
        const one = thrown[i];
        const blot = uniforms.uBlots.value[i];
        blot.w = 0;
        if (!one) continue;
        const hit = one.hits.find(({ on: thing, at }) => !thing && Math.abs(at.y * one.size) < 0.5);
        const lands = hit ? one.at + hit.after : one.burst;
        if (time < lands) continue;
        const { r, g, b } = INKS[one.id % inks];
        uniforms.uInks.value[i].set(r, g, b, time - lands);
        if (hit) blot.set(hit.at.x * one.size, 0, hit.at.z * one.size, 2.6 + (one.id % 3) * 0.7);
        else {
          spot.copy(one.velocity).normalize();
          blot.set(spot.x, spot.y, spot.z, -0.26);
        }
      }

      const pick = chosen(owner);
      const glow = COLOURS[pick].glow;
      const first = deeds.log.find(({ kind }) => kind === 'answer');
      const last = deeds.last('answer');
      const knock = time > T.press ? { time: T.press, x: sideOf(pick) } : last ? { time: last.time, x: last.at.x } : null;
      const since = knock ? time - knock.time : 99;
      uniforms.uPulse.value.set(knock?.x ?? 0, BUTTONS.z, since * 24, since < 3 ? 0.55 * Math.exp(-since * 1.6) * (soft ? 0.25 : 1) : 0);
      uniforms.uPulseColor.value.set(glow);
      const opened = Math.min(first?.time ?? T.press, T.press);
      const creep = Math.max(0, time - opened);
      const burst = Math.max(0, time - T.press);
      plates.update(
        time > T.would - 0.05 && !soft
          ? {
              x: sideOf(pick),
              z: BUTTONS.z,
              from: [sideOf(pick), BUTTONS.z],
              run: 9 * (1 - Math.exp(-creep * 1.9)) + burst * 90,
              bright: Math.min(1.4, creep * 5) + burst * 3,
              knocked: since,
              gone: time - T.breaks,
              glow: lit.set(glow),
            }
          : null,
      );
      const whole = soft || time < T.breaks;
      ink.mirrored.visible = whole;
      walls.mirrored.visible &&= whole;
      page.light(host.renderer);
    },
    dispose() {
      pads.dispose();
      plates.dispose();
      walls.dispose();
      litter.dispose();
      ink.dispose();
      page.dispose();
      scene.clear();
    },
  };
};
