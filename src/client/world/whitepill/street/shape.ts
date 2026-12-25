import * as THREE from 'three';
import type { Host } from '../../concert/act';
import { footprint, type Deed, type Owner } from '../../concert/owner';
import { type Aim, bowling } from '../clockout/clock';
import { DESKS } from '../clockout/office';
import { AT, drift } from '../clockout/times';
import { ease } from '../monuments/motion';
import { timeOfBar } from '../score';
import { clamp01, mix } from '../stage/kit';
import { FENCE, FINAL_WHISTLE, furnish, GOAL_AWAY, goalFor, local, type Rubble, sites, turned, world, type Frame, type Site, type StopName } from './plan';
import { COMES, faces, falls, heap, lands, LAST, lastAt, leans, reached, rowAt, STRUCK, tips, type Topple } from './row';
import { ON } from './times';

const { sin, cos, abs, min, max, hypot, exp } = Math;
export const BEAT = timeOfBar(20.25) - timeOfBar(20);

/** Leave room to roll with a falling number instead of pinning the owner against the fence. */
export const sideline = (time: number) => FENCE.x + 4 * ease(time, AT.nine, 0.8);

export const GATE = { half: 9.3, open: 3.9, tapeZ: 3.6 };
/** `perch` is the top of the plinth. The stone and the jacket are half their width and depth, and how high they reach from the plinth's foot. */
export const DIGIT = { x: -4.5, hop: 14, scale: 0.42, perch: 1.87, stone: { half: [2.8, 1.1], top: 10.5 }, jacket: { half: [5.05, 2.18], z: 0.33, from: 1.76, top: 7.27 } } as const;
export const STAIR = { days: 5, hours: 8, kept: 3, rise: 0.1875, run: 0.4, half: 4, front: 4 };
export const PARADISE = { open: 4.3, half: 21, rose: 1.2, scale: 0.52 };
export const BALL = { radius: 5, flight: 1.5, reach: 8.2, knocks: 12.5 };
export const GOAL = { half: 16, high: 14 };
/** The pitch in the goal's own metres: half its width, its far and near ends, and where the ball comes down. */
export const PITCH = { half: 21.5, back: -9, near: 75, spot: GOAL_AWAY };
/** The seats down both sides of it: each a jump above the last. */
export const TIERS = { count: 7, rise: 0.6, run: 1.25, from: 22.6, near: 67, far: 1 };
/** A stall beside the street, its front along +z, and the crates somebody can climb it by. The awning bounces. */
export const STALL = {
  half: 1.95,
  deep: 1.15,
  top: 2.75,
  crates: [
    { x: 2.75, z: 0.55, top: 0.95 },
    { x: 2.75, z: -0.5, top: 1.9 },
  ],
} as const;
/** How far in front of the owner the clock stands, and how far the desks' own middle is from the front of their floor. */
export const CLOCK_Z = -34;
export const OFFICE_Z = -18.5;
/** Where the 0 keeps goal, in the goal's own metres. The ball has all the room it needs. */
const KEEPER = -10.8;
/** How fast the wave of 'absolutely right' runs through the land. */
export const WAVE = 34;

/** When the 0 gets out from over whoever the string is about to lift. */
const CLEARS = AT.tonight - 0.4;

const TREADS = STAIR.days * STAIR.hours;

export type Kick = { time: number; from: THREE.Vector3; way: THREE.Vector3; mine: boolean };

/** Everything in the street the owner has a say in, worked out from nothing but the clock and what they have done. */
function work(owner: Owner, time: number) {
  const all = sites(owner, time);
  // The answer sweeps the street clean on its way through.
  for (const site of all) if (site.name !== 'clock') site.folds = min(site.folds, AT.absolutely + 0.5);
  const find = (name: StopName): Site | undefined => all.find((s) => s.name === name);
  const { deeds } = owner;

  const burst = deeds.last('tape');
  const tape = min(burst?.time ?? Infinity, ON.race);

  const zeroSite = find('zero');
  const hop = deeds.last('hop');
  const stood = zeroSite && world(zeroSite, new THREE.Vector3(DIGIT.x, 0, 0));
  const plinth: Frame | null = zeroSite && stood ? { x: stood.x, z: stood.z, yaw: zeroSite.yaw } : null;
  let zero: Frame | null = plinth;
  if (hop && zeroSite) zero = { x: hop.at.x, z: hop.at.z, yaw: Math.atan2(-hop.toward.x, -hop.toward.z) };

  const cup = find('cup');
  // Behind the ball as it comes down nobody can see it leave, and it has turned out for the match.
  const keeps = Boolean(cup && time > ON.world && !(hop && hop.time > ON.world));
  if (keeps) {
    const net = goalFor(cup!);
    const post = world(net, new THREE.Vector3(KEEPER, 0, 1.6));
    zero = { x: post.x, z: post.z, yaw: net.yaw };
  }
  // Where it would stand in the way of what comes next it goes down like a lift, looking straight ahead.
  const last = hop && time > CLEARS ? owner.trail.seen(CLEARS, footprint()) : null;
  // The string takes whoever hangs on it forwards as it takes them up, and it may have crept up on them.
  const above = last && hypot(hop!.at.x - last.at.x, hop!.at.z - last.at.z + 2) < 7;
  const leaves = keeps ? FINAL_WHISTLE : hop ? (above ? CLEARS : Infinity) : max(zeroSite?.folds ?? Infinity, ON.face + 0.1);
  const sunk = time < leaves ? 0 : ease(time, leaves, 0.7);
  const kicked = deeds.last('kick');
  let kick: Kick | null = null;
  if (cup && kicked) kick = { time: kicked.time, from: kicked.at, way: kicked.toward, mine: true };
  else if (cup) kick = { time: ON.math, from: new THREE.Vector3(cup.x, BALL.radius, cup.z), way: turned(cup.yaw, new THREE.Vector3(0, 0, -1)), mine: false };

  const push = deeds.last('topple');
  const topple: Topple = push ? { from: Number(push.what), time: push.time } : { from: 0, time: ON.last };

  const clock = find('clock');
  const string = deeds.last('string');
  const here = deeds.last('office')?.at ?? (clock && world(clock, new THREE.Vector3(0, 0, 9)));
  const office: Frame | null = clock && here ? { x: here.x, z: here.z, yaw: clock.yaw } : null;
  const hung = string?.at ?? here;
  const stage = hung ? { x: min(12, max(-12, hung.x)), z: hung.z - RIDE.far - RIDE.short } : null;

  const years = find('dominoes');
  let row: { tallies: ReturnType<typeof rowAt>; last: Frame; over: number[] } | null = null;
  /** The dominoes, in their own metres. Most who ask for the street have no use for them. */
  const dominoes = () => {
    if (!years) return null;
    const asked = { site: years, owner, time, spared: deeds.last('spared') };
    if (row) return row;
    const end = lastAt(asked);
    const tallies = rowAt(asked, end);
    return (row = { tallies, last: lastAt(asked, faces(asked)), over: leans(tallies, end, topple, time) });
  };

  return { all, dominoes, fittings: furnish(all), find, tape, tapeAt: burst?.at, plinth, hopped: Boolean(hop) || keeps, zero, sunk, cup, kick, topple, office, stage, string, dropped: deeds.last('let go'), bowled: deeds.last('bowled') };
}
export type Street = ReturnType<typeof work>;

let known: { owner: Owner; time: number; count: number; last: Deed | undefined; street: Street } | null = null;
/** The street for this instant. A frame asks for it many times over, and it only changes with the clock or a deed. */
export function read(owner: Owner, time: number): Street {
  const { log } = owner.deeds;
  if (known?.owner !== owner || known.time !== time || known.count !== log.length || known.last !== log.at(-1)) known = { owner, time, count: log.length, last: log.at(-1), street: work(owner, time) };
  return known.street;
}

/** How far up each tread of the stair is. The hours that leave take their own height with them. */
export function treads(time: number): number[] {
  const tops: number[] = [];
  let top = 0;
  for (let i = 0; i < TREADS; i++) {
    const day = Math.floor(i / STAIR.hours);
    const hour = i % STAIR.hours;
    const gone = hour < STAIR.kept ? 0 : ease(time, leaves(day, hour), 0.55);
    top += STAIR.rise * (1 - gone);
    tops.push(top * ease(time, ON.stair + day * BEAT - 0.12, 0.42));
  }
  return tops;
}
/** When an hour grows its wings. */
export const leaves = (day: number, hour: number) => ON.fifteen + (STAIR.hours - 1 - hour) * 0.07 + day * 0.05;

/** The ball from boot to net: it leaves the way it was kicked, and always comes round to the goal. */
export function flight(cup: Frame, kick: Kick, time: number, out: THREE.Vector3): THREE.Vector3 {
  const k = clamp01((time - kick.time) / BALL.flight);
  const net = goalFor(cup);
  const goal = world(net, new THREE.Vector3(0, BALL.radius + 1, -3));
  const mouth = world(net, new THREE.Vector3(0, BALL.radius + 8, 20));
  const a = (1 - k) ** 3;
  const b = 3 * k * (1 - k) ** 2;
  const c = 3 * k * k * (1 - k);
  const d = k ** 3;
  out
    .set(0, 0, 0)
    .addScaledVector(kick.from, a + b)
    .addScaledVector(kick.way, b * 24)
    .addScaledVector(mouth, c)
    .addScaledVector(goal, d);
  out.y += b * 9;
  // Caught by the net, it drops the last metre and settles.
  const down = time - kick.time - BALL.flight;
  if (down > 0) out.y = BALL.radius + max(0, 1 - 9 * down * down, 0.5 * sin((down - 0.33) * 9) * exp(-4 * down));
  return out;
}
/** The ball before anybody has touched it: down out of the sky on 'World', with one bounce. */
export function fallsIn(time: number): number {
  const t = time - ON.world;
  if (t < 0) return BALL.radius + 60 * (t / 0.9) ** 2;
  return BALL.radius + max(0, 5.2 * t - 11 * t * t);
}

/** When the gates of paradise start to swing. */
export const SWING = ON.father - 0.1;

/** Where the speech bubble lands, in the clock's own metres. */
export const BUBBLE = { x: 0, z: -23 };
/** Nobody is nearer to the clock than this before it lands, so all of it can be read. */
export const KEEP = BUBBLE.z + 18;
/** The ring that runs out through the land from under it. */
export function wave(clock: Frame, time: number) {
  const t = time - AT.absolutely;
  const at = world(clock, new THREE.Vector3(BUBBLE.x, 0, BUBBLE.z));
  const rings = t <= 0 || t > 4 ? [] : [0, 1, 2].map((i) => ({ radius: max(0, WAVE * (t - i * 0.16)), height: [2.4, 1.2, 0.6][i] * exp(-t * 0.8) * clamp01(t * 8) }));
  return { x: at.x, z: at.z, width: 7, rings, reach: max(0, WAVE * t) };
}

/** The owner on the clock's own floor, for whatever falls off it to miss. */
export function aimOf({ find, office }: Pick<Street, 'find' | 'office'>): Aim {
  const { x, z } = local(find('clock')!, new THREE.Vector3(office!.x, 0, office!.z));
  return { x, z: z - CLOCK_Z };
}

/** Metres from the middle of a fallen number to its rim. */
const NUMBER = 1.7;
/** The numbers on the ground, in the clock's own metres, and how fast they roll through the land. */
function rolling(street: Street, time: number, found: (at: THREE.Vector3, name: string, since: number, moves: THREE.Vector3) => void) {
  const { yaw } = street.find('clock')!;
  const aim = aimOf(street);
  bowling(time, aim, (at, name, since) => {
    bowling(time - 0.02, aim, (before, other) => {
      if (name === other) found(at.clone().setZ(at.z + CLOCK_Z), name, since, turned(yaw, at.clone().sub(before).divideScalar(0.02).setY(0)));
    });
  });
}

/** The ride to the festival: how high the string is, how far it has gone on by itself, and how far short of the stage it lets go. */
export const RIDE = { far: 78, high: 26, end: 14, short: 90 };
export function ride(time: number) {
  const t = time - AT.tonight;
  const length = AT.end - AT.tonight;
  const k = clamp01(t / length);
  const up = RIDE.high * ease(k, 0, 0.62) - (RIDE.high - RIDE.end) * ease(k, 0.68, 0.32);
  return { up, along: (RIDE.far * drift(max(0, t), 1, 1.4)) / drift(length, 1, 1.4) };
}

/** Share of the 0's plinth still above the ground. It goes with the 0, or once the ball is coming. */
export const plinthAt = ({ find }: Pick<Street, 'find'>, time: number) => {
  const at = min(ON.world, max(find('zero')?.folds ?? Infinity, ON.face + 0.1));
  return time < at ? 1 : 1 - ease(time, at, 0.7);
};

const spot = new THREE.Vector3();
/** Everything that can be stood on or walked into. */
export function rubble(street: Street, time: number, out: Rubble): Rubble {
  out.clear();
  const left = (folds: number) => (time < folds ? 1 : 1 - ease(time, folds, 0.5));
  for (const site of street.all) {
    out.stands = left(site.folds);
    if (out.stands < 0.02 && site.name !== 'cup') continue;
    out.frame = site;
    if (site.name === 'race') for (const side of [-1, 1]) out.box(side * ((GATE.half + GATE.open) / 2), 0, (GATE.half - GATE.open) / 2, 2.2, 17);
    if (site.name === 'years') {
      const tops = treads(time);
      for (const [i, top] of tops.entries()) if (top > 0.02) out.box(0, STAIR.front - (i + 0.5) * STAIR.run, STAIR.half, STAIR.run / 2, top);
    }
    if (site.name === 'paradise') {
      const up = ease(time, site.since + 0.2, 0.5);
      const swing = 1.42 * ease(time, SWING, 0.9);
      for (const side of [-1, 1]) {
        out.box(side * ((PARADISE.half + PARADISE.open) / 2), 0, (PARADISE.half - PARADISE.open) / 2, 0.9, 10 * up);
        out.box(side * (PARADISE.open - (PARADISE.open / 2) * cos(swing)), -(PARADISE.open / 2) * sin(swing), PARADISE.open / 2, 0.15, 8.5 * up, { yaw: side * swing });
      }
      for (const rose of ROSES) out.post(rose.x, rose.z, PARADISE.rose, 0.28 * up, { footing: 'soft' });
      for (const side of [-1, 1]) {
        out.post(side * 2.3, 1.92, 0.8, 0.7 * up);
        for (const z of [-13, -24, -35, -46]) out.post(side * 4.5, z * PARADISE.scale, 0.3, 4 * up);
      }
    }
    if (site.name === 'cup') {
      if (street.kick && time > ON.world - 0.05 && time < street.kick.time) out.post(0, 0, 4.4, 9.6);
      out.frame = goalFor(site);
      out.stands = left(FINAL_WHISTLE);
      for (const side of [-1, 1]) out.post(side * GOAL.half, 0, 0.45, GOAL.high);
      if (street.kick && time > street.kick.time + BALL.flight) out.post(0, -3, 3.7, 9.6);
      out.stands *= ease(time, site.since + 0.1, 0.7);
      for (const side of [-1, 1]) for (let t = 0; t < TIERS.count; t++) out.box(side * (TIERS.from + (t + 0.5) * TIERS.run), (TIERS.near + TIERS.far) / 2, TIERS.run / 2, (TIERS.near - TIERS.far) / 2, (t + 1) * TIERS.rise);
    }
    if (site.name === 'dominoes') {
      const { tallies, last, over } = street.dominoes()!;
      const hit = street.bowled && time - street.bowled.time < 1.2 && street.bowled.what?.startsWith('year') ? Number(street.bowled.what.slice(4)) : -1;
      heap(tallies, over, last, street.topple, time, hit, out);
    }
    if (site.name === 'clock' && time < AT.tonight + 0.4) {
      out.box(0, CLOCK_Z, 9, 6, 28 * ease(time, site.since, 0.75));
      if (time > AT.absolutely - 0.05 && time < AT.office - 0.3) out.box(BUBBLE.x, BUBBLE.z, 12.5, 1.5, 12.4);
      // Whoever one of them has just sent flying is out of its way, and not pushed aside by it as well.
      const hit = street.bowled && time - street.bowled.time < 1.2 ? street.bowled.what : null;
      rolling(street, time, (at, name, since, moves) => {
        if (name !== hit) out.post(at.x, at.z, NUMBER, mix(3.8, 1, ease(since, 0.7, 0.5)), { moves });
      });
    }
  }
  const { lamps, stalls } = street.fittings;
  for (const [at, isLamp] of [...lamps.map((lamp) => [lamp, true] as const), ...stalls.map((stall) => [stall, false] as const)]) {
    // They come up from the ground, so whoever is standing there is lifted and not thrown.
    out.stands = left(at.folds) * ease(time, at.since, 0.45);
    if (out.stands < 0.02) continue;
    out.frame = at;
    if (isLamp) out.post(0, 0, 0.2, 4.6, { footing: 'metal' });
    else {
      out.box(0, 0.55, STALL.half, 0.5, 1.05);
      // Going down it would come down on the head of whoever is under it.
      if (time < at.folds) out.box(0, 0, STALL.half, STALL.deep, STALL.top - 0.2, { bottom: STALL.top - 0.6, footing: 'soft' });
      for (const crate of STALL.crates) out.box(crate.x, crate.z, 0.49, 0.49, crate.top);
    }
  }
  out.stands = 1;
  const { plinth, zero, office } = street;
  if (office && time > AT.office - 0.2 && time < AT.tonight + 0.35) {
    out.frame = office;
    for (const { x, z, row } of DESKS) out.box(x, z + OFFICE_Z, 3.2, 1.7, 3.4 * ease(time, AT.office - 0.05 + 0.12 * row, 0.5));
  }
  if (plinth && zero && time > ON.zero && time < AT.tonight) {
    out.frame = plinth;
    out.stands = plinthAt(street, time);
    out.box(0, 0, 12.5 * DIGIT.scale, 8.5 * DIGIT.scale, 1.05 * DIGIT.scale);
    out.box(0, 0, 10.5 * DIGIT.scale, 6.5 * DIGIT.scale, 4.45 * DIGIT.scale);
    out.frame = zero;
    out.stands = 1 - street.sunk;
    const { stone, jacket, perch } = DIGIT;
    const down = street.hopped ? perch : 0;
    out.box(0, 0, ...stone.half, stone.top - down);
    if (time > ON.jacket) out.box(0, jacket.z, ...jacket.half, jacket.top - down, { bottom: max(0, jacket.from - down) });
  }
  return out;
}

/** The big roses, on both sides of the way in and all the way through it. */
export const ROSES = [-1, 1].flatMap((side) =>
  [
    [2.6, 9.5],
    [5.4, 7.4],
    [7.9, 10.6],
    [3.1, 5.2],
    [6.2, 3.6],
    [3, -4.6],
    [5.8, -7.4],
    [2.7, -10.2],
  ].map(([x, z], i) => ({ x: side * x, z: z + (side > 0 ? 0.9 : 0) * (i % 2 ? 1 : -1) })),
);

const flat = (v: THREE.Vector3) => v.setY(0).normalize();
/** Where friends stand on the stair: the tread, and how far to one side. */
export const LANDINGS = [
  [9, -2.7],
  [15, 2.7],
  [22, -2.3],
  [29, 2.2],
] as const;
const has = (deed: Deed | undefined, after: number) => Boolean(deed && deed.time >= after);

/** What the street does to the owner, and what they do to it, this frame. */
export function touch(owner: Owner, street: Street, time: number, sound: Host['sound']) {
  const { deeds, at, velocity, body } = owner;
  const race = street.find('race');
  if (race && time < ON.race + 0.3 && !deeds.last('tape')) {
    local(race, spot.copy(at));
    // They run through it, or it is run to them on the word.
    if (time >= ON.race || (spot.z < GATE.tapeZ && spot.z > -4 && abs(spot.x) < GATE.open)) {
      deeds.note('tape', time, at, velocity);
      sound('pop', 1);
    }
  }

  // Whenever nobody is looking at it, the 0 is somewhere else. It never makes a sound.
  if (street.zero && time > ON.face + 0.2 && time < AT.office && !(time > ON.world && time < ON.last) && !(time > COMES - 0.6 && time < ON.fallen + 0.4) && !has(deeds.last('hop'), time - 1.1)) {
    const seen = (x: number, z: number) => (x - at.x) * owner.ahead.x + (z - at.z) * owner.ahead.z > 0.25 * hypot(x - at.x, z - at.z);
    const near = hypot(street.zero.x - at.x, street.zero.z - at.z) <= DIGIT.hop + 4;
    if (street.sunk >= 1 || (!near && !seen(street.zero.x, street.zero.z))) {
      const back = owner.yaw + Math.PI + 0.5 * sin(time * 7);
      const [x, z] = [at.x - sin(back) * DIGIT.hop, at.z - cos(back) * DIGIT.hop];
      if (!seen(x, z)) deeds.note('hop', time, new THREE.Vector3(x, 0, z), new THREE.Vector3(x - at.x, 0, z - at.z).normalize());
    }
  }

  const paradise = street.find('paradise');
  if (paradise && time > ON.pope && time < paradise.folds && !has(deeds.last('bounce'), time - 0.25)) {
    local(paradise, spot.copy(at));
    if (at.y < 0.6 && velocity.y <= 0.5 && ROSES.some((rose) => hypot(rose.x - spot.x, rose.z - spot.z) < PARADISE.rose)) {
      const keep = body.soft ? 1 : 1.15;
      body.launch(velocity.x * keep, 10.5, velocity.z * keep);
      deeds.note('bounce', time, at, owner.ahead);
      sound('bounce', 1);
    }
  }

  if (velocity.y <= 0.5 && at.y > STALL.top - 0.5 && at.y < STALL.top + 0.3 && !has(deeds.last('awning'), time - 0.25)) {
    const under = street.fittings.stalls.find((stall) => {
      if (time < stall.since || time > stall.folds) return false;
      local(stall, spot.copy(at));
      return abs(spot.x) < STALL.half + 0.2 && abs(spot.z) < STALL.deep + 0.2;
    });
    if (under) {
      body.launch(velocity.x, 9.5, velocity.z);
      deeds.note('awning', time, new THREE.Vector3(under.x, 0, under.z), owner.ahead);
      sound('bounce', 1);
    }
  }

  // It comes down hard enough to put whoever is under it back to where they can see all of it.
  if (street.cup && time > ON.world && time < ON.world + 0.4 && !deeds.all('thump').some((deed) => deed.what === 'ball')) {
    const away = hypot(at.x - street.cup.x, at.z - street.cup.z);
    deeds.note('thump', time, at, owner.ahead, 1, 'ball');
    sound('thud', 1);
    body.shake(0.7);
    if (away < BALL.knocks) {
      const out = flat(spot.set(at.x - street.cup.x, 0, at.z - street.cup.z)).multiplyScalar(min(15, max(3, (BALL.knocks - away) * 2)));
      body.launch(out.x, 4.2, out.z);
    }
  }

  const stair = street.find('years');
  if (stair && time > ON.stair && time < stair.folds) {
    local(stair, spot.copy(at));
    const i = Math.floor((STAIR.front - spot.z) / STAIR.run);
    const top = treads(time)[i] ?? 0;
    const last = deeds.last('tread');
    if (top > 0.02 && abs(spot.x) < STAIR.half && abs(at.y - top) < 0.25 && last?.what !== String(i) && !has(last, time - 0.12)) {
      deeds.note('tread', time, at, owner.ahead, 1, String(i));
      sound('chime', 0.5);
    }
  }

  if (street.cup && time > ON.world && time < ON.math && !deeds.last('kick')) {
    const to = flat(spot.set(street.cup.x - at.x, 0, street.cup.z - at.z)).clone();
    const away = hypot(street.cup.x - at.x, street.cup.z - at.z);
    // Anybody going at it kicks it, before it can fill their eyes.
    if (away < BALL.reach && max(velocity.dot(to), body.wish.way.dot(to) * 3) > 1.2) boot(owner, street, time, sound);
  }

  tumbling(owner, street, time, sound);

  const clock = street.find('clock');
  if (clock && time > AT.office - 0.35 && time < AT.nine && !deeds.last('office')) deeds.note('office', time, at, owner.ahead);
  if (clock && street.office && time < AT.tonight)
    rolling(street, time, (number, name, since, moves) => {
      // Somebody in the way of one goes over like a pin, on along with it and off to their own side.
      const pace = moves.length();
      world(clock, number);
      const away = flat(new THREE.Vector3().subVectors(at, number));
      if (pace > 7 && at.y < 3 && hypot(number.x - at.x, number.z - at.z) < NUMBER + 0.4 + pace / 50 && deeds.last('bowled')?.what !== name) {
        deeds.note('bowled', time, at, away, 1, name);
        body.launch(away.x * 7 + (moves.x / pace) * 6, 7, away.z * 7 + (moves.z / pace) * 6);
        body.shake(1);
        sound('thud', 1);
      }
      if (since < 0 || deeds.all('thump').some((deed) => deed.what === name)) return;
      deeds.note('thump', time, at, owner.ahead, 1, name);
      sound('thud', 1);
      body.shake(0.7);
    });
  if (clock && !deeds.last('blast')) {
    const ring = wave(clock, time);
    const away = hypot(at.x - ring.x, at.z - ring.z);
    if (ring.reach > 0 && ring.reach + 3 >= away) {
      const out = flat(spot.set(at.x - ring.x, 0, at.z - ring.z));
      deeds.note('blast', time, at, out);
      body.launch(out.x * 14, 11, out.z * 14);
      body.shake(1);
      sound('agreed', 1);
    }
  }
}

/** The domino within reach, or -1. */
export function nearest(street: Street, at: THREE.Vector3, time: number, reach: number): number {
  const row = street.dominoes();
  return row ? reached(row.tallies, time, local(street.find('dominoes')!, spot.copy(at)), reach) : -1;
}

/** Between the first one standing and the word it goes on by itself, it waits for a hand. */
export const waits = (street: Street, time: number) => Boolean(street.find('dominoes')) && time > ON.eighty + 0.3 && time < ON.last && street.topple.time === ON.last;

/** The fall of the dominoes, as it is felt by whoever is among them. */
function tumbling(owner: Owner, street: Street, time: number, sound: Host['sound']) {
  const { deeds, at, velocity, body } = owner;
  const row = time < ON.fallen + 0.5 ? street.dominoes() : null;
  if (!row) return;
  if (waits(street, time) && max(hypot(velocity.x, velocity.z), body.wish.way.length() * 2) > 1) {
    const i = nearest(street, at, time, 0.55);
    if (i >= 0) {
      deeds.note('topple', time, at, velocity, 1, String(i));
      sound('click', 1);
    }
  }
  const site = street.find('dominoes')!;
  // Every one is heard until they come too fast, and the tall ones are felt.
  const heard = Number(deeds.last('clack')?.what ?? -1);
  const down = row.tallies.findLastIndex((_, i) => i >= street.topple.from && time > tips(street.topple, i) + falls(i));
  if (down >= max(heard, street.topple.from) + (heard < 24 ? 3 : 4)) {
    const { x, z, height } = row.tallies[down];
    deeds.note('clack', time, at, owner.ahead, 1, String(down));
    world(site, spot.set(x, height * 0.3, z));
    const near = hypot(spot.x - at.x, spot.z - at.z);
    sound(height < 1.6 ? 'click' : height < 4 ? 'stone' : 'thud', min(1, 0.35 + height * 0.1), spot.clone());
    if (height > 3) body.shake(min(0.5, (height * 0.7) / max(6, near)));
  }
  const under = lands(row.tallies, street.topple, time, local(site, spot.copy(at)));
  if (under >= 0 && !has(deeds.last('bowled'), time - 1)) {
    const { yaw } = row.tallies[under];
    const across = turned(site.yaw + yaw, new THREE.Vector3(1, 0, 0));
    const side = Math.sign((at.x - world(site, spot.set(row.tallies[under].x, 0, row.tallies[under].z)).x) * across.x + (at.z - spot.z) * across.z) || 1;
    deeds.note('bowled', time, at, across.multiplyScalar(side), 1, `year${under}`);
    body.launch(across.x * 9, 6.5, across.z * 9);
    body.shake(0.8);
    sound('thud', 1);
  }
  // Whoever is right up against the last one when it is struck is knocked back, to where there is a ring for them.
  if (time > STRUCK && time < STRUCK + 0.3 && !deeds.last('struck')) {
    const { z, x } = local(row.last, local(site, spot.copy(at)));
    if (abs(x) < LAST.width / 2 + 0.5 && z > 0 && z < 5.2) {
      const back = turned(site.yaw + row.last.yaw, new THREE.Vector3(0, 0, 1));
      deeds.note('struck', time, at, back);
      body.launch(back.x * (7.5 - z) * 1.7, 4.2, back.z * (7.5 - z) * 1.7);
      sound('thud', 1);
    }
  }
  if (time < ON.fallen || deeds.last('spared')) return;
  // It has come down round them, and the ground gives them a hop.
  deeds.note('spared', time, at, owner.ahead);
  body.launch(velocity.x * 0.4, 2.6, velocity.z * 0.4);
  body.shake(1);
  sound('heavy', 1);
}

export function boot(owner: Owner, street: Street, time: number, sound: (kind: 'kicked', strength?: number) => void) {
  const { cup } = street;
  if (!cup) return;
  const way = new THREE.Vector3(cup.x - owner.at.x, 0, cup.z - owner.at.z).normalize().multiplyScalar(4).add(owner.velocity);
  owner.deeds.note('kick', time, new THREE.Vector3(cup.x, fallsIn(time), cup.z), flat(way), 1);
  owner.body.shake(0.4);
  sound('kicked', 1);
}

/** Up on the string, over the festival and down. The owner steers across it. */
export function lift(owner: Owner, street: Street, time: number, dt: number) {
  const { deeds, at, body } = owner;
  if (time < AT.tonight || street.dropped) return;
  const string = street.string ?? deeds.note('string', time, at, owner.ahead);
  const [now, before] = [ride(time), ride(time - dt)];
  const steer = 7 * ease(time, AT.tonight, 0.8);
  spot.set(at.x + body.wish.way.x * steer * dt, string.at.y + now.up, at.z - (now.along - before.along) + body.wish.way.z * steer * dt);
  spot.x = mix(spot.x, min(30, max(-30, spot.x)), 1 - exp(-3 * dt));
  body.hold(spot, 1);
}
