import * as THREE from 'three';
import { RUN as SPRINT } from '../../../player';
import { footprint, lately, type Owner } from '../../concert/owner';
import type { Solid, Venue } from '../../concert/venue';
import { heightAt } from '../hill/shape';
import { RUN } from '../performer/moves';
import { ramp, sung, timeOfBar, timeOfBeat, type Cue } from '../score';

const { clamp, lerp } = THREE.MathUtils;

const FROM = 69;
/** The bar lines the world doubles on, after one beat of a single colour: four colours, sixteen, blocks, small blocks, facets, form, light, every blade. */
export const DOUBLINGS = Array.from({ length: 8 }, (_, i) => (i ? timeOfBar(FROM + i) : timeOfBeat((FROM - 1) * 4 + 1)));
export const START = timeOfBar(FROM);
export const WHOLE = DOUBLINGS.length;
export const LIGHT = DOUBLINGS[6];
/** The last beat before bar 77: one step short of the brow, everything stops. */
export const STOP = timeOfBeat((77 - 1) * 4 - 1);
const LINE = 'Close all your windows';
const word = (text: string) => sung(LINE, text, 4);
/** One word after another, the world is folded away. */
export const FOLD = { close: word('Close'), all: word('all'), your: word('your'), windows: word('windows'), end: timeOfBar(79) } as const;

/** Where the owner comes in, and the line under the brow that nobody crosses. */
export const FOOT = new THREE.Vector3(3, 0, 88);
export const BROW = 7.6;
const WAITS = BROW - 2.4;

/** The round of hillside they have to themselves. Its near side touches the line under the brow. */
const ROOM = { x: 1.5, z: BROW + 41, radius: 41 };

/** Metres a doubling has run out from the feet it started at, after so many seconds: a stride at first, and over the horizon by the next bar. */
export const spread = (seconds: number) => (seconds > 0 ? 3 * (Math.exp(3.9 * seconds) - 1) : 0);
/** The other way round: seconds until it gets there. */
const arrives = (metres: number) => Math.log(metres / 3 + 1) / 3.9;
/** Seconds the ground takes to settle once it has: slowly enough near the runners that it lifts them and does not fire them off. */
const settles = (metres: number) => 0.55 - 0.42 * ramp(metres, 8, 90);

/** Edge of a block at each level that has them, how high its steps are, and how much lumpier than the truth the country still is. */
export const TILE = [6.4, 6.4, 3.2, 1.6, 0.8] as const;
const FINE = TILE[4];
export const RISE = [1, 1, 0.5, 0.3, 0.2] as const;
const LUMP = [1.9, 1.9, 1.15, 0.65, 0.32, 0.12] as const;
export function lumpy(level: number, x: number, z: number) {
  const calm = ramp(Math.hypot(x - FOOT.x, z - FOOT.z), 4, 13) * ramp(z, BROW, 26);
  return LUMP[level] * calm * (0.62 * Math.sin(x * 0.61 + z * 0.29 + 1) * Math.sin(z * 0.57 - x * 0.23) + 0.38 * Math.sin(x * 0.27 - z * 0.41 + 2));
}
/** The top of a block whose middle is here, `wide` metres across. */
export function blockTop(level: number, x: number, z: number, wide: number = TILE[level]) {
  const rise = RISE[level] * Math.max(1, wide / TILE[level]);
  return Math.round((heightAt(x, z) + lumpy(level, x, z)) / rise) * rise;
}
/** The ground as somebody standing on it would find it at one whole level. */
export function floorAt(level: number, x: number, z: number) {
  if (level >= 6) return heightAt(x, z);
  if (level === 5) return heightAt(x, z) + lumpy(5, x, z);
  const tile = TILE[level];
  return blockTop(level, (Math.floor(x / tile) + 0.5) * tile, (Math.floor(z / tile) + 0.5) * tile);
}

/** Blocks of the sun that hang along the way. Whoever runs through one finishes everything round it. */
export const LIGHTS = Array.from({ length: 10 }, (_, i) => ({ x: 3 + 3.1 * Math.sin(i * 1.9 + 0.4), z: 79 - 6.3 * i }));
const TAKES = 1.7;

export const MAX_DISCS = 112;
export const MAX_SHOVES = 8;
/** How far a shove of both hands finishes the ground, and how wide it is by then. */
const FAR = 52;
/** `level` everywhere, one more wherever the ring has got to in `since` seconds from where the two runners were on the bar line, and more again near everything in the lists. */
export type Detail = {
  level: number;
  since: number;
  /** x and z of the owner and of the headliner when it set out. */
  from: THREE.Vector4;
  /** x, z, and the radii inside which it is one and two levels further on. */
  discs: THREE.Vector4[];
  discCount: number;
  /** x, z, and the way it goes. */
  shoves: THREE.Vector4[];
  /** How far each has got. */
  gone: number[];
  shoveCount: number;
};
export const newDetail = (): Detail => ({
  level: 0,
  since: 0,
  from: new THREE.Vector4(),
  discs: Array.from({ length: MAX_DISCS }, () => new THREE.Vector4()),
  discCount: 0,
  shoves: Array.from({ length: MAX_SHOVES }, () => new THREE.Vector4()),
  gone: Array.from({ length: MAX_SHOVES }, () => 0),
  shoveCount: 0,
});

/** How finished the world is at a point: 0 is one flat colour and 8 is every blade. Between two whole numbers it is changing from one into the other. */
export function levelAt({ level, since, from, discs, discCount, shoves, gone, shoveCount }: Detail, x: number, z: number) {
  const off = Math.min(Math.hypot(x - from.x, z - from.y), Math.hypot(x - from.z, z - from.w));
  let [one, two] = [0, 0];
  for (let i = 0; i < discCount && two < 1; i++) {
    const disc = discs[i];
    const [dx, dz] = [x - disc.x, z - disc.y];
    if (Math.abs(dx) > disc.z || Math.abs(dz) > disc.z) continue;
    const d = Math.sqrt(dx * dx + dz * dz);
    one = Math.max(one, disc.z - d);
    two = Math.max(two, disc.w - d);
  }
  for (let i = 0; i < shoveCount; i++) {
    const way = shoves[i];
    const [dx, dz] = [x - way.x, z - way.y];
    const along = clamp(dx * way.z + dz * way.w, 0, gone[i]);
    const inside = wide(along) - lags(along, gone[i]) - Math.hypot(dx - way.z * along, dz - way.w * along);
    one = Math.max(one, inside + 1.5);
    two = Math.max(two, inside);
  }
  return Math.min(most(level), level + clamp((since - arrives(off)) / settles(off), 0, 1) + clamp(one, 0, 1) + clamp(two, 0, 1));
}
/** Nothing is brought to life early: the last step is the ring's alone. */
const most = (level: number) => (level > WHOLE - 1.5 ? WHOLE : WHOLE - 1);
const wide = (along: number) => 1.1 + 0.15 * along;
/** At the feet of whoever shoves, the ground takes a moment, or it would be gone from under them in a frame. */
const lags = (along: number, gone: number) => 2.6 * (1 - clamp(gone / 42, 0, 1)) * Math.exp(-along / 3);
/** The ring's share of a level at a point, for a shader. */
export const RING_GLSL = /* glsl */ `
uniform float ringSince;
uniform vec4 ringFrom;
float ringAt(vec2 p) {
  float off = min(distance(p, ringFrom.xy), distance(p, ringFrom.zw));
  return clamp((ringSince - log(off / 3.0 + 1.0) / 3.9) / (0.55 - 0.42 * smoothstep(8.0, 90.0, off)), 0.0, 1.0);
}`;
/** And the lists: metres inside the first and the second edge of whatever is nearest. */
export const INSIDE_GLSL = /* glsl */ `
uniform vec4 discs[${MAX_DISCS}];
uniform int discCount;
uniform vec4 shoves[${MAX_SHOVES}];
uniform float gone[${MAX_SHOVES}];
uniform int shoveCount;
vec2 insideAt(vec2 p) {
  vec2 most = vec2(-40.0);
  for (int i = 0; i < discCount; i++) most = max(most, discs[i].zw - distance(p, discs[i].xy));
  for (int i = 0; i < shoveCount; i++) {
    vec2 off = p - shoves[i].xy;
    float along = clamp(dot(off, shoves[i].zw), 0.0, gone[i]);
    float inside = 1.1 + 0.15 * along - 2.6 * (1.0 - clamp(gone[i] / 42.0, 0.0, 1.0)) * exp(-along / 3.0) - distance(off, shoves[i].zw * along);
    most = max(most, vec2(inside + 1.5, inside));
  }
  return most;
}`;

export type Runner = {
  readonly at: THREE.Vector3;
  yaw: number;
  /** Beats of its own run that it has got through, so its feet go as fast as the ground does. */
  steps: number;
  /** Metres a second, and how much of a run that is. */
  speed: number;
  running: number;
  /** How far it has turned round to the owner, 0 to 1. */
  turned: number;
  /** The last thing it does is jump for joy: how much of that there is, and metres off the ground. */
  leap: number;
  hop: number;
};

const BEAT = timeOfBeat(1) - timeOfBeat(0);
/** When it turns to the owner and when it turns away again: to fetch them, to run backwards in front of them, to see their face in the sun, and in the air at the very end. */
const LEAP = timeOfBeat((76 - 1) * 4 + 1);
const TURN = 0.5;
/** On the second beat of the last bar the light that has just gone out from under them lifts them both, and it all stops at the top of that. */
const HIGH = 5.6;
export const LIFT = { at: LEAP, speed: (2 * HIGH) / (STOP - LEAP), gravity: (2 * HIGH) / (STOP - LEAP) ** 2 / 18 } as const;
const TURNS = [
  [START - 9, DOUBLINGS[0] + 0.3],
  [DOUBLINGS[2] + BEAT, DOUBLINGS[3] + 1.5 * BEAT],
  [LIGHT + 0.5 * BEAT, DOUBLINGS[7] - BEAT],
  [STOP - TURN, STOP + 9],
] as const;
export const turnedAt = (time: number) => TURNS.reduce((most, [from, to]) => Math.max(most, ramp(time, from, from + TURN) * (1 - ramp(time, to, to + TURN))), 0);
/** From here on the owner draws level with it, and from there on it gets away from them. */
const PASSED = DOUBLINGS[4] - 0.3;
const PASSES = DOUBLINGS[5] + 0.2;
/** How much of the way back from its place in front of the owner to their shoulder it has fallen. */
export const beatenAt = (time: number) => ramp(time, PASSED, PASSED + 1.3) * (1 - ramp(time, PASSES, PASSES + 1.3));
/** How much it is the thing to look at: only half while they race it, for the way ahead is the other half. */
export const leadingAt = (time: number) => 1 - 0.5 * beatenAt(time);
/** It takes a run-up on the spot for the jump. */
const runningAt = (time: number, speed: number) => Math.max(ramp(speed, 0.6, 3.4), ramp(time, LEAP - 0.35, LEAP));
/** Beats into the dance's pair of jumps at which its arms and legs are furthest out. */
const WIDEST = 1.62;

/** Seconds between the places in the headliner's way that are looked at, and between the footprints that go on spreading. */
const GRID = 0.15;
const PRINTS = 0.3;
/** Seconds it is behind its own plans, so it plans that far ahead, and the most metres a second it makes to get there. */
const AHEAD = 0.5;
/** And as many again behind its spot by the time it has run there. */
const TRAILS = 0.32;
const FASTEST = 11.5;
/** Metres to the top of its helmet. */
const TALL = 1.95;
/** Metres it likes to keep between them. */
const ROOMY = 4;

/** Everything about the run that follows from the song and from what the owner has done in it. */
export class Course {
  readonly detail = newDetail();
  readonly hero: Runner = { at: new THREE.Vector3(), yaw: 0, steps: 0, speed: 0, running: 0, turned: 0, leap: 0, hop: 0 };
  /** Whoever lands on its head goes up again. */
  private readonly solid: Solid = { x: 0, z: 0, top: 0, radius: 0.5, bounce: 0.9, moves: new THREE.Vector3() };
  private readonly gust = new THREE.Vector3();
  private known = '';
  private readonly step = footprint();
  private readonly spot = new THREE.Vector3();
  private readonly past = new THREE.Vector3();
  private readonly way: THREE.Vector3[] = [];

  /** Works it all out for one moment. Asking again for the same one costs nothing. */
  at(cue: Pick<Cue, 'time'>, owner: Owner): this {
    const time = Math.min(cue.time, STOP);
    const { trail, deeds } = owner;
    const known = `${time} ${trail.steps.length} ${trail.steps[0]?.time} ${trail.steps.at(-1)?.time} ${deeds.log.length} ${deeds.log.at(-1)?.id}`;
    if (known === this.known) return this;
    this.known = known;
    this.run(time, owner);
    this.survey(time, owner);
    const { at, speed } = this.hero;
    const yaw = this.heading(time);
    at.y = this.footing(at.x, at.z);
    Object.assign(this.solid, { x: at.x, z: at.z, top: at.y + TALL, bottom: at.y + TALL - 0.3 });
    this.solid.moves!.set(Math.sin(yaw), 0, Math.cos(yaw)).multiplyScalar(speed);
    return this;
  }
  levelAt(x: number, z: number) {
    return levelAt(this.detail, x, z);
  }
  groundAt(x: number, z: number) {
    if (this.detail.level >= 6) return heightAt(x, z);
    let level = this.levelAt(x, z);
    if (level >= 6) return heightAt(x, z);
    // Blocks move whole, each by the level at its middle.
    if (level < 5) level = Math.min(5, this.levelAt((Math.floor(x / FINE) + 0.5) * FINE, (Math.floor(z / FINE) + 0.5) * FINE));
    const whole = Math.floor(level);
    const part = ramp(level - whole, 0, 1);
    const low = part < 1 ? floorAt(whole, x, z) : 0;
    return part > 0 ? lerp(low, floorAt(whole + 1, x, z), part) : low;
  }
  /** Where somebody stands who has only just come in, before anything has been doubled. */
  floor(x: number, z: number) {
    return floorAt(0, x, z);
  }
  /** Ground for a pair of feet that can see a step coming: it leans up to it from a stride away. */
  footing(x: number, z: number) {
    let high = this.groundAt(x, z);
    for (const far of [0.35, 0.7, 1.1]) for (let i = 0; i < 6; i++) high = Math.max(high, this.groundAt(x + Math.sin(i * 1.047) * far, z + Math.cos(i * 1.047) * far) - 1.15 * far);
    return high;
  }

  /** A step against the fence asks for the ground behind it before it is turned back, and that can be the next block. */
  private underfoot(x: number, z: number) {
    const [ox, oz] = [x - ROOM.x, z - ROOM.z];
    const pull = Math.min(1, (ROOM.radius - 0.01) / (Math.hypot(ox, oz) || 1));
    return this.groundAt(ROOM.x + ox * pull, ROOM.z + oz * pull);
  }

  /** Whoever keeps running gets to the brow with the song, however often they stopped to jump. */
  venue(cue: Pick<Cue, 'time'>, owner: Owner): Venue {
    this.at(cue, owner);
    const left = Math.max(0.4, STOP - cue.time);
    const stopped = cue.time >= STOP;
    return {
      ground: (x, z) => this.underfoot(x, z),
      solids: cue.time >= START ? [this.solid] : [],
      footing: this.levelAt(owner.at.x, owner.at.z) > 5.5 ? 'grass' : 'floor',
      bounds: ROOM,
      drift: this.shoulder(owner.at, cue.time),
      pace: stopped ? 0 : clamp((owner.at.z - BROW) / (SPRINT * left), 0.62, 1.3),
      jump: cue.time >= LEAP ? 0 : 1,
      gravity: cue.time >= LEAP ? LIFT.gravity : 1,
    };
  }

  /** It can run into them faster than a wall would push them, so it shoulders them aside instead. */
  private shoulder(at: THREE.Vector3, time: number) {
    const { x, y, z } = this.hero.at;
    this.gust.set(at.x - x, 0, at.z - z);
    const off = this.gust.length() || 1;
    const over = time < START || time >= STOP ? 0 : Math.max(0, 1.5 - off) * ramp(y + TALL - at.y, 0, 0.6);
    return this.gust.multiplyScalar((over * 14) / off);
  }

  /** Just ahead of the owner and to one side, but for two bars in which they run level with it. For somebody who stands and watches it runs a figure of eight in front of them instead, and stops for a word with them. */
  private spotAt(time: number, owner: Owner, out: THREE.Vector3) {
    let [x, z, vx, vz] = [0, 0, 0, 0];
    lately(time, 0.9, (moment, weight, change) => {
      const { at } = owner.trail.seen(moment, this.step) ?? owner;
      x += at.x * weight;
      z += at.z * weight;
      vx += at.x * change;
      vz += at.z * change;
    });
    const moving = ramp(Math.hypot(vx, vz), 0.8, 4.4);
    const round = (time - START) * 0.85;
    // No more weaving about once it has shown them the sun: the jump is next, and a friend may be standing to one side.
    const loose = (1 - turnedAt(time + AHEAD)) * (1 - ramp(time, LIGHT, LIGHT + 0.5));
    const [ex, ez] = [5.2 * loose * Math.sin(round + 0.3), -5.6 - loose * (1.4 + 2.4 * Math.cos(round * 2 + 0.6))];
    // Level is as far back as it is still in the corner of their eye. Now one of them is ahead by a nose, and now the other.
    const beaten = beatenAt(time);
    const level = 1.7 + 0.35 * Math.sin(((time - PASSED) / BEAT) * (Math.PI / 2));
    // Once past, it gets well out in front, or it would jump at the very edge of a runner's view.
    const front = ramp(time, PASSES + 0.4, LEAP - 0.6);
    const lead = AHEAD + TRAILS * moving;
    out.set(x + vx * lead + lerp(ex, 2 - 0.2 * beaten - 1.1 * front, moving), 0, z + vz * lead + lerp(ez, -4.6 + level * beaten - 2.8 * front, moving));
    // It is the first to the brow, and waits there for the owner's last step.
    out.z = WAITS + 0.8 * Math.log(1 + Math.exp((out.z - WAITS) / 0.8));
    return out;
  }
  /** It goes after its spot no faster than it can run. The whole chase is run again from the first bar line, so nothing is remembered. */
  private run(time: number, owner: Owner) {
    const { hero, way, spot } = this;
    const count = Math.floor(Math.max(0, time - START) / GRID);
    way.length = Math.min(way.length, count + 3);
    this.spotAt(START, owner, (way[0] ??= new THREE.Vector3()));
    (way[1] ??= new THREE.Vector3()).copy(way[0]);
    for (let i = 2; i < count + 3; i++) {
      const moment = START + (i - 2) * GRID;
      this.spotAt(moment, owner, spot)
        .sub(way[i - 1])
        .multiplyScalar(0.45);
      this.dodge(moment, owner, way[i - 1], spot);
      spot.clampLength(0, FASTEST * GRID);
      (way[i] ??= new THREE.Vector3()).addVectors(way[i - 1], spot);
    }
    const { speed } = this.moving(time, hero.at);
    const yaw = this.heading(time);
    hero.speed = speed;
    hero.running = runningAt(time, speed);
    hero.turned = turnedAt(time);
    hero.steps = this.stepsAt(Math.min(time, LEAP));
    hero.leap = ramp(time, LEAP, LEAP + 0.2);
    const up = clamp((time - LEAP) / (STOP - LEAP), 0, 1);
    hero.hop = 0.82 * HIGH * up * (2 - up);
    if (up > 0) {
      // The jump is at its widest on every other beat of its own, so the clock is hurried on to the next of those.
      const goal = hero.steps + 0.5 + ((((WIDEST - hero.steps - 0.5) % 2) + 2) % 2);
      hero.steps = lerp(hero.steps, goal, up);
    }
    hero.yaw = yaw;
    if (hero.turned <= 0) return;
    // Which way round it goes is settled when it starts to turn, or it could change its mind half way.
    const since = TURNS.findLast(([from]) => time >= from) ?? TURNS[0];
    const start = Math.max(START, time >= since[1] ? since[1] : since[0]);
    const going = this.heading(start);
    this.moving(start, this.past);
    const set = this.away(start, owner, going, this.past);
    const first = Math.atan2(Math.sin(set), Math.cos(set));
    const now = this.away(time, owner, yaw, hero.at);
    hero.yaw = yaw + hero.turned * (first + Math.atan2(Math.sin(now - first), Math.cos(now - first)));
  }
  /** Where it is on its way at a moment, how fast, and which way that is. A curve through the middles of the stretches, so it never turns or starts with a jerk. */
  private moving(time: number, at: THREE.Vector3) {
    const beats = Math.max(0, time - START) / GRID;
    const count = Math.floor(beats);
    const f = beats - count;
    const [a, b, c] = this.way.slice(count, count + 3);
    at.copy(a)
      .multiplyScalar((1 - f) ** 2 / 2)
      .addScaledVector(b, 0.5 + f - f * f)
      .addScaledVector(c, (f * f) / 2);
    const [dx, dz] = [lerp(b.x - a.x, c.x - b.x, f) / GRID, lerp(b.z - a.z, c.z - b.z, f) / GRID];
    return { speed: Math.hypot(dx, dz), dx, dz };
  }
  /** The way it has been going lately: a body does not turn on the spot. Standing still it faces the brow. */
  private heading(time: number) {
    let [x, z] = [0, -0.8];
    for (let i = 0; i < 6; i++) {
      const { dx, dz } = this.moving(time - i * 0.06, this.past);
      x += dx / 6;
      z += dz / 6;
    }
    return Math.atan2(x, z);
  }
  /** From the way it is going round to the owner. */
  private away(time: number, owner: Owner, yaw: number, from: THREE.Vector3) {
    const { at } = owner.trail.seen(time, this.step) ?? owner;
    return Math.atan2(at.x - from.x, at.z - from.z) - yaw;
  }
  /** Its feet go as fast as the ground under them, backwards too, and on the beat when it stands. */
  private stepsAt(time: number) {
    let steps = 4;
    for (let from = START; from < time; from += GRID) {
      const long = Math.min(GRID, time - from);
      const middle = from + long / 2;
      const { speed } = this.moving(middle, this.past);
      const running = runningAt(middle, speed);
      steps += long * ((running * Math.max(speed, 3) * (1 - 2 * turnedAt(middle))) / RUN + (1 - running) / BEAT);
    }
    return steps;
  }

  /** Whoever runs straight at it finds it has stepped to one side. */
  private dodge(time: number, owner: Owner, from: THREE.Vector3, step: THREE.Vector3) {
    const now = owner.trail.seen(time, this.step) ?? owner;
    const [x, z] = [now.at.x, now.at.z];
    const before = owner.trail.seen(time - GRID, this.step) ?? owner;
    // Where they will be by the time it has moved.
    const [vx, vz] = [x - before.at.x, z - before.at.z];
    const [ox, oz] = [from.x - x - vx * 2, from.z - z - vz * 2];
    // Side by side they are closer.
    const roomy = lerp(ROOMY, 2.7, ramp(time, PASSED, PASSED + 1) * (1 - ramp(time, LIGHT, LIGHT + 1)));
    const shy = ramp(roomy - Math.min(Math.hypot(ox, oz), Math.hypot(from.x - x, from.z - z)), 0, 1.6);
    if (shy <= 0) return;
    const side = Math.sign(vx * (from.z - z) - vz * (from.x - x)) || 1;
    const fast = Math.hypot(vx, vz) || 1;
    const far = Math.hypot(ox, oz) || 1;
    step.x += shy * GRID * 9 * (ox / far - (side * vz) / fast);
    step.z += shy * GRID * 9 * (oz / far + (side * vx) / fast);
    step.z = Math.max(step.z, WAITS - 0.4 - from.z);
  }

  private disc(x: number, z: number, one: number, two: number) {
    const { detail } = this;
    if (one <= 0 || detail.discCount >= MAX_DISCS) return;
    detail.discs[detail.discCount++].set(x, z, one, two);
  }
  private survey(time: number, { trail, deeds, at }: Owner) {
    const { detail, step, way } = this;
    const last = DOUBLINGS.findLastIndex((bar) => time >= bar);
    detail.level = Math.max(0, last);
    detail.since = last < 0 ? 0 : time - DOUBLINGS[last];
    detail.discCount = detail.shoveCount = 0;
    const set = DOUBLINGS[Math.max(0, last)];
    const began = trail.seen(set, step)?.at ?? at;
    const theirs = way[Math.min(way.length - 1, Math.round((set - START) / GRID))];
    detail.from.set(began.x, began.z, theirs.x, theirs.z);
    // Whatever they did before, the last ring goes over all of it.
    if (last < 0 || last === WHOLE - 1) return;

    // Newest first: what the owner has just done is never what there is no room for.
    this.disc(at.x, at.z, 1.7 * ramp(time, DOUBLINGS[0], DOUBLINGS[0] + 0.3), 0);
    for (const deed of deeds.log.slice(-60).reverse()) {
      const age = time - deed.time;
      if (age < 0) continue;
      if (deed.kind === 'light') this.disc(deed.at.x, deed.at.z, 17 * ramp(age, 0, 0.9), 12.5 * ramp(age, 0.1, 1.3));
      else if (deed.kind === 'land' && deed.strength > 3) this.disc(deed.at.x, deed.at.z, Math.min(7, 0.7 * deed.strength) * ramp(age, 0, 0.35), 0.4 * deed.strength * ramp(age, 0.05, 0.5));
      else if (deed.kind === 'shove' && detail.shoveCount < MAX_SHOVES) {
        const { x, z } = deed.toward;
        const flat = Math.hypot(x, z) || 1;
        detail.gone[detail.shoveCount] = FAR * (1 - Math.exp(-2.4 * age));
        detail.shoves[detail.shoveCount++].set(deed.at.x, deed.at.z, x / flat, z / flat);
      }
    }
    const first = Math.ceil(DOUBLINGS[0] / PRINTS);
    for (let i = Math.floor(time / PRINTS); i >= first; i--) {
      const age = time - i * PRINTS;
      const print = trail.when(i * PRINTS, step);
      if (print) this.disc(print.at.x, print.at.z, Math.min(12, 1.7 + 2.3 * age ** 0.8), Math.min(7.5, 1.6 * (age - 0.35)));
      const mark = i % 2 ? undefined : way[Math.round((i * PRINTS - START) / GRID)];
      if (mark) this.disc(mark.x, mark.z, Math.min(8, 1.3 + 1.7 * age ** 0.8), Math.min(4.5, 1.2 * (age - 0.5)));
    }
  }
}

/** Which of the lights on the way they are running through and have not had yet, or -1. */
export function lightAt({ at, deeds }: Owner) {
  return LIGHTS.findIndex(({ x, z }, i) => Math.hypot(x - at.x, z - at.z) < TAKES && !deeds.log.some(({ kind, what }) => kind === 'light' && what === `${i}`));
}

/** How far through the loading the sun is, in blocks: one on every beat until the bar that lights the world, and one for each light somebody ran through. */
export const BLOCKS = 24;
export function loaded(time: number, owner: Owner) {
  const beats = BLOCKS * clamp((time - START) / (LIGHT - START), 0, 1);
  let extra = 0;
  for (const { kind, time: at } of owner.deeds.log) if (kind === 'light') extra += ramp(time, at + 0.35, at + 0.75);
  // Whatever nobody fetched comes in a rush at the end.
  const left = BLOCKS - 6;
  const own = beats < left ? beats * 0.8 : lerp(left * 0.8, BLOCKS, (beats - left) / 6);
  return Math.min(BLOCKS, own + extra * (1 - beats / BLOCKS));
}
