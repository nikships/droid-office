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
    const inside = wide(along) - Math.hypot(dx - way.z * along, dz - way.w * along);
    one = Math.max(one, inside + 1.5);
    two = Math.max(two, inside);
  }
  return Math.min(most(level), level + clamp((since - arrives(off)) / settles(off), 0, 1) + clamp(one, 0, 1) + clamp(two, 0, 1));
}
/** Nothing is brought to life early: the last step is the ring's alone. */
const most = (level: number) => (level > WHOLE - 1.5 ? WHOLE : WHOLE - 1);
const wide = (along: number) => 1.1 + 0.15 * along;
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
    float inside = 1.1 + 0.15 * along - distance(off, shoves[i].zw * along);
    most = max(most, vec2(inside + 1.5, inside));
  }
  return most;
}`;

export type Runner = {
  readonly at: THREE.Vector3;
  yaw: number;
  /** Beats of its own run that it has got through, so its feet go as fast as the ground does. */
  steps: number;
  /** Metres a second. */
  speed: number;
};

/** Seconds between the places in the headliner's way that are looked at, and between the footprints that go on spreading. */
const GRID = 0.15;
const PRINTS = 0.3;
/** Seconds it is behind its own plans, so it plans that far ahead, and the most metres a second it makes to get there. */
const AHEAD = 0.5;
const FASTEST = 11.5;
/** Metres to the top of its helmet. */
const TALL = 1.95;
/** Metres it likes to keep between them. */
const ROOMY = 4;

/** Everything about the run that follows from the song and from what the owner has done in it. */
export class Course {
  readonly detail = newDetail();
  readonly hero: Runner = { at: new THREE.Vector3(), yaw: 0, steps: 0, speed: 0 };
  /** Whoever lands on its head goes up again. */
  private readonly solid: Solid = { x: 0, z: 0, top: 0, radius: 0.5, bounce: 0.9, moves: new THREE.Vector3() };
  private readonly gust = new THREE.Vector3();
  private known = '';
  private readonly step = footprint();
  private readonly spot = new THREE.Vector3();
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
    const { at, yaw, speed } = this.hero;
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

  /** Whoever keeps running gets to the brow with the song, however often they stopped to jump. */
  venue(cue: Pick<Cue, 'time'>, owner: Owner): Venue {
    this.at(cue, owner);
    const left = Math.max(0.4, STOP - cue.time);
    const stopped = cue.time >= STOP;
    return {
      ground: (x, z) => this.groundAt(x, z),
      solids: cue.time >= START ? [this.solid] : [],
      footing: this.levelAt(owner.at.x, owner.at.z) > 5.5 ? 'grass' : 'floor',
      bounds: ROOM,
      drift: this.shoulder(owner.at, cue.time),
      pace: stopped ? 0 : clamp((owner.at.z - BROW) / (SPRINT * left), 0.62, 1.3),
      jump: stopped ? 0 : 1,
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

  /** Just ahead of the owner and to one side. For somebody who stands and watches it runs a figure of eight in front of them instead. */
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
    const [ex, ez] = [5.2 * Math.sin(round + 0.3), -7 - 2.4 * Math.cos(round * 2 + 0.6)];
    out.set(x + vx * AHEAD + lerp(ex, 1.35, moving), 0, z + vz * AHEAD + lerp(ez, -4.6, moving));
    // It is the first to the brow, and waits there for the owner's last step.
    out.z = WAITS + 0.8 * Math.log(1 + Math.exp((out.z - WAITS) / 0.8));
    return out;
  }
  /** It goes after its spot no faster than it can run. The whole chase is run again from the first bar line, so nothing is remembered. */
  private run(time: number, owner: Owner) {
    const { hero, way, spot } = this;
    const beats = Math.max(0, (time - START) / GRID);
    const count = Math.floor(beats);
    const f = beats - count;
    way.length = Math.min(way.length, count + 3);
    this.spotAt(START, owner, (way[0] ??= new THREE.Vector3()));
    (way[1] ??= new THREE.Vector3()).copy(way[0]);
    let gone = 0;
    let [was, is] = [0, 0];
    for (let i = 2; i < count + 3; i++) {
      gone += (was + is) / 2;
      const moment = START + (i - 2) * GRID;
      this.spotAt(moment, owner, spot)
        .sub(way[i - 1])
        .multiplyScalar(0.45);
      this.dodge(moment, owner, way[i - 1], spot);
      spot.clampLength(0, FASTEST * GRID);
      (way[i] ??= new THREE.Vector3()).addVectors(way[i - 1], spot);
      was = is;
      is = spot.length();
    }
    // A curve through the middles of the stretches, so it never turns or starts with a jerk.
    const [a, b, c] = way.slice(count, count + 3);
    hero.at
      .copy(a)
      .multiplyScalar((1 - f) ** 2 / 2)
      .addScaledVector(b, 0.5 + f - f * f)
      .addScaledVector(c, (f * f) / 2);
    const [dx, dz] = [lerp(b.x - a.x, c.x - b.x, f) / GRID, lerp(b.z - a.z, c.z - b.z, f) / GRID];
    hero.speed = Math.hypot(dx, dz);
    hero.steps = 4 + (gone + was * (f - (f * f) / 2) + (is * f * f) / 2) / RUN;
    // Standing still it faces the brow.
    hero.yaw = Math.atan2(dx, dz - 0.8);
  }

  /** Whoever runs straight at it finds it has stepped to one side. */
  private dodge(time: number, owner: Owner, from: THREE.Vector3, step: THREE.Vector3) {
    const now = owner.trail.seen(time, this.step) ?? owner;
    const [x, z] = [now.at.x, now.at.z];
    const before = owner.trail.seen(time - GRID, this.step) ?? owner;
    // Where they will be by the time it has moved.
    const [vx, vz] = [x - before.at.x, z - before.at.z];
    const [ox, oz] = [from.x - x - vx * 2, from.z - z - vz * 2];
    const shy = ramp(ROOMY - Math.min(Math.hypot(ox, oz), Math.hypot(from.x - x, from.z - z)), 0, 1.6);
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
