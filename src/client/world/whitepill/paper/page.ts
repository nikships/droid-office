import * as THREE from 'three';
import { footprint, type Owner } from '../../concert/owner';
import { beatAt, ramp } from '../score';
import { clamp01, mix, seeded } from '../stage/kit';
import { CLICKS, W } from './when';

/** Metres between two points of the sheet, how many there are each way, and how far that reaches. */
export const CELL = 0.5;
export const SIDE = 257;
export const HALF = ((SIDE - 1) / 2) * CELL;

/** Metres they are thrown, through the middle of the protein, and how far in front of the middle of the basket they stand in it. */
export const THROWN = 34;
export const STANDS = 0.93;

/** One leaf of an accordion: 1 on the fold and -1 half a period away. */
const leaf = (x: number) => 1 - 4 * Math.abs(x - Math.floor(x + 0.5));
const smooth = (x: number, from: number, to: number) => {
  const k = clamp01((x - from) / (to - from));
  return k * k * (3 - 2 * k);
};
const random = seeded(83);
const NOISE = Float32Array.from({ length: 64 * 64 }, () => random());
/** Soft hills between 0 and 1, `x` and `z` in hills. */
function hills(x: number, z: number) {
  const [ix, iz] = [Math.floor(x), Math.floor(z)];
  const [fx, fz] = [smooth(x - ix, 0, 1), smooth(z - iz, 0, 1)];
  const at = (i: number, j: number) => NOISE[((iz + j) & 63) * 64 + ((ix + i) & 63)];
  return mix(mix(at(0, 0), at(1, 0), fx), mix(at(0, 1), at(1, 1), fx), fz);
}

/** Metres from one pillar of the computer to the next. */
export const BIT = 3;
/** Whether the pillar at a place in the grid is up on a half beat. The owner's own has a mind of its own. */
export function bitAt(i: number, j: number, half: number) {
  const n = Math.sin(i * 127.1 + j * 311.7 + Math.floor(half) * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

/** The seven days lie one behind the other. Metres that a day is long, and to either side of the middle that it is wide. */
export const DAY = { long: 7.5, wide: 6 };
/** How much of each day has been folded away. */
export function gone(day: number, time: number) {
  const [tue, sat, sun] = W.hops;
  const at = [tue + 0.22, sat + 0.22, tue + 0.05, tue + 0.17, tue + 0.29, sun + 0.24, 1e9][day];
  return ramp(time, at, at + 0.3);
}
/** Where each day begins, ahead of the middle of Monday. A day that is folded away draws those behind it in, unless they are being stood on. */
export function days(time: number): number[] {
  const edges = [-DAY.long / 2];
  for (let day = 0; day < 7; day++) {
    // Monday, Tuesday and Saturday are behind them by the time they go, and leave the rest where it is.
    const shrinks = day >= 2 && day <= 4;
    edges.push(edges[day] + DAY.long * (shrinks ? 1 - 0.93 * gone(day, time) : 1));
  }
  return edges;
}
/** Ahead of the middle of Monday that they come down on each throw. */
export const LANDINGS = (() => {
  const settled = days(W.hops[1] - 0.02);
  return [1, 5, 6].map((day) => (settled[day] + settled[day + 1]) / 2);
})();

const PIER = -7;

export type FormName = 'plain' | 'pleats' | 'linen' | 'rotor' | 'book' | 'bits' | 'week' | 'field';
/** Heights of the sheet, `u` metres to the right of where the owner stood when it was folded, and `v` ahead of them. */
const FORMS: Record<FormName, (u: number, v: number) => number> = {
  // An open page: flat where they stand on the full stop, and rising all round so that it can be read from there.
  plain: (u, v) => {
    const r = Math.hypot(u, v);
    return 21 * smooth(r, 7, 58) + 0.2 * leaf(u / 14) + 0.2 * leaf((v + 4) / 14);
  },
  // A Miura fold, like a map that opens and shuts in one pull. They stand on a crest.
  pleats: (u, v) => {
    const zag = 3.4 * Math.abs(leaf(u / 26 + 0.5));
    const high = mix(5, 9.5, smooth(Math.hypot(u, v), 12, 34));
    return high * (0.5 + 0.5 * leaf((v + zag - 3.4) / 17));
  },
  linen: (u, v) => {
    const r = Math.hypot(u, v);
    return 0.35 * Math.sin(u * 0.33 + Math.sin(v * 0.21)) + 3.2 * smooth(r, 14, 40) * (0.5 + 0.5 * Math.sin(v * 0.24 + 0.9 * Math.sin(u * 0.13)));
  },
  // Pressed into the shape of a case for the thing they land on.
  rotor: (u, v) => {
    const r = Math.hypot(u, v);
    const spokes = leaf((Math.atan2(u, v) / (Math.PI * 2)) * 26);
    return -0.5 * smooth(r, 15.4, 14.6) + (2.4 + 3.4 * (0.5 + 0.5 * spokes)) * smooth(r, 27, 35) * (1 - 0.55 * smooth(r, 38, 60));
  },
  // Flat where the page will fall, and stacks of leaves to either side.
  book: (u, v) => {
    const out = Math.abs(u);
    const swell = 6.5 * smooth(out, 22, 40) * (1 - 0.6 * smooth(out, 44, 62));
    return (Math.round(swell / 0.32) * 0.32 + swell) / 2 + 2.6 * smooth(v, 34, 48) * (1 - smooth(v, 52, 60));
  },
  bits: (u, v) => 6 * smooth(Math.hypot(u, v), 34, 52) * hills(u / 11, v / 11 + 5),
  // A valley with the week standing in it like a pier.
  week: (u, v) => PIER + 13 * smooth(Math.abs(u), 17, 44) * hills(u / 15 + 3, v / 15),
  // What is left of the sheet once the middle of it has been taken up.
  field: (u, v) => {
    const r = Math.hypot(u, v);
    return 7 * smooth(r, 29, 46) * (0.35 + 0.65 * hills(u / 13 + 20, v / 13 + 7)) + 1.4 * smooth(r, 29, 36) * leaf(u / 9) * leaf(v / 9);
  },
};

const ACROSS = Math.ceil(HALF / BIT);
const pillars = new Float32Array((ACROSS * 2 + 1) ** 2);
type Alive = (u: number, v: number) => number;
/** What still moves in a form once it is there, at one moment. */
const ALIVE: Partial<Record<FormName, (time: number) => Alive>> = {
  bits(time) {
    const half = beatAt(time) * 2;
    const since = half - Math.floor(half);
    const grown = smooth(time, W.number, W.number + 0.6);
    for (let j = -ACROSS, n = 0; j <= ACROSS; j++)
      for (let i = -ACROSS; i <= ACROSS; i++, n++) {
        const far = Math.hypot(i, j);
        // Those they can get to stay under their eyes and take their time, or they would be a wall in front of them, and shoot up whoever lands on one.
        const k = smooth(since, 0, mix(0.8, 0.45, smooth(far, 5, 7)));
        pillars[n] = grown * (0.35 + mix(bitAt(i, j, half - 1), bitAt(i, j, half), k) * mix(0.95, 4.2, smooth(far, 4, 9)));
      }
    pillars[(pillars.length - 1) / 2] = CLICKS.reduce((sum, at) => sum + 1.05 * smooth(time, at, at + 0.24), 0);
    return (u, v) => {
      const [i, j] = [Math.round(u / BIT), Math.round(v / BIT)];
      // Flat on top, with a skirt that paper can be folded to.
      const side = Math.max(Math.abs(u - i * BIT), Math.abs(v - j * BIT));
      return (1 - smooth(side, BIT / 2 - 0.55, BIT / 2 - 0.05)) * pillars[(j + ACROSS) * (ACROSS * 2 + 1) + i + ACROSS];
    };
  },
  week(time) {
    const edges = days(time);
    const away = Array.from({ length: 7 }, (_, day) => gone(day, time));
    return (u, v) => {
      const across = 1 - smooth(Math.abs(u), DAY.wide - 0.2, DAY.wide + 0.6);
      const ends = 1 - smooth(Math.max(edges[0] - v, v - edges[7]), 0, 0.8);
      if (across * ends <= 0) return 0;
      let day = 0;
      while (day < 6 && v >= edges[day + 1]) day++;
      const at = clamp01((v - edges[day]) / Math.max(0.01, edges[day + 1] - edges[day]));
      // Midweek goes up in a pleat and shuts. A day they have left falls away behind them.
      const lift = day >= 2 && day <= 4 ? 3.4 * Math.sin(away[day] * Math.PI) * (1 - Math.abs(2 * at - 1)) : PIER * away[day];
      return across * ends * (lift - PIER + 0.16 * Math.min(1, Math.min(at, 1 - at) * 14));
    };
  },
};
const STILL: Alive = () => 0;

type Fold = {
  form: FormName;
  at: number;
  takes: number;
  /** Metres a second it runs out from where they stand. */
  spread: number;
  /** How high the creases stand on the way. */
  busy: number;
  /** It begins at the far edge, and runs in towards them. */
  inward?: true;
};
export const FOLDS: readonly Fold[] = [
  { form: 'plain', at: -1e6, takes: 1, spread: 1e6, busy: 0 },
  { form: 'pleats', at: W.start - 0.34, takes: 0.62, spread: 125, busy: 0, inward: true },
  { form: 'linen', at: W.flick, takes: 0.42, spread: 110, busy: 1.2 },
  { form: 'rotor', at: W.flick + 0.72, takes: 0.5, spread: 130, busy: 2.4 },
  { form: 'book', at: W.book, takes: 0.5, spread: 110, busy: 2.2 },
  { form: 'bits', at: W.number - 0.05, takes: 0.45, spread: 110, busy: 2 },
  { form: 'week', at: W.week, takes: 0.5, spread: 110, busy: 2 },
  { form: 'field', at: W.ever + 0.26, takes: 0.5, spread: 130, busy: 3 },
];
const NAMES = Object.keys(FORMS) as FormName[];
export const FORM = Object.fromEntries(NAMES.map((name, i) => [name, i])) as Record<FormName, number>;

/** Where the owner stood and which way they looked when a fold began. Everything in it is laid out from there. */
export type Anchor = { x: number; z: number; yaw: number };
export const toLocal = ({ x, z, yaw }: Anchor, px: number, pz: number, out: { u: number; v: number }) => {
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  const [dx, dz] = [px - x, pz - z];
  out.u = dx * c - dz * s;
  out.v = -dx * s - dz * c;
  return out;
};
export const toWorld = ({ x, z, yaw }: Anchor, u: number, v: number, out: THREE.Vector3, y = 0) => {
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  return out.set(x + u * c - v * s, y, z - u * s - v * c);
};

export const foldAt = (time: number) => {
  let i = 0;
  while (i < FOLDS.length - 1 && time >= FOLDS[i + 1].at) i++;
  return i;
};
/** Starts at once and comes to rest no harder than a body falls, so whoever is on it is lifted and not thrown. */
const settle = (x: number) => (x < 0.12 ? (x * x) / 0.12 : 1 - (1 - x) ** 2 / 0.88);

/** The one sheet of paper. What is drawn and what is walked on are the same numbers. */
export class Page {
  /** Height and how far this fold has got at each point, for the shader. */
  readonly texture: THREE.DataTexture;
  readonly now: Anchor = { x: 0, z: 0, yaw: 0 };
  readonly before: Anchor = { x: 0, z: 0, yaw: 0 };
  /** Which fold is under way, or done. */
  index = 0;
  private readonly data = new Float32Array(SIDE * SIDE * 2);
  private readonly baked = Object.fromEntries(NAMES.map((name) => [name, new Float32Array(SIDE * SIDE)])) as Record<FormName, Float32Array>;
  private readonly out = new Float32Array(SIDE * SIDE);
  private readonly print = footprint();
  private readonly point = new THREE.Vector3();
  private readonly thrown: Anchor = { x: 0, z: 0, yaw: 0 };
  private posed = '';

  private constructor() {
    this.texture = new THREE.DataTexture(this.data, SIDE, SIDE, THREE.RGFormat, THREE.FloatType);
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
  }

  /** A sheet with all its shapes worked out. */
  static *make(): Generator<void, Page> {
    const page = new Page();
    for (let j = 0; j < SIDE; j++) {
      for (let i = 0; i < SIDE; i++) {
        const [u, v] = [i * CELL - HALF, j * CELL - HALF];
        const edge = 1 - smooth(Math.max(Math.abs(u), Math.abs(v)), HALF - 14, HALF - 1);
        for (const name of NAMES) page.baked[name][j * SIDE + i] = FORMS[name](u, v) * edge;
        page.out[j * SIDE + i] = Math.hypot(u, v);
      }
      if (j % 8 === 0) yield;
    }
    return page;
  }

  /** Laid out from where they were, but for the two things that come to meet them: what they are thrown at, and what is folded up round them. */
  anchor(i: number, owner: Owner, out: Anchor): Anchor {
    const { form, at } = FOLDS[i];
    // They can look round before the first fold runs in, and none of what is waiting out there may turn with them.
    if (form === 'plain' || form === 'pleats') return Object.assign(out, { x: 0, z: 0, yaw: 0 });
    const step = owner.trail.seen(at, this.print);
    Object.assign(out, { x: step?.at.x ?? owner.at.x, z: step?.at.z ?? owner.at.z, yaw: step?.yaw ?? owner.yaw });
    if (form === 'field') toWorld(out, 0, -STANDS, this.point);
    else if (form === 'rotor') toWorld(this.anchor(FORM.pleats, owner, this.thrown), 0, THROWN, this.point);
    else return out;
    out.x = this.point.x;
    out.z = this.point.z;
    return out;
  }

  /** Folds it as it is at this moment. Cheap to ask again for the same one. */
  pose(time: number, owner: Owner) {
    const i = foldAt(time);
    this.index = i;
    this.anchor(i, owner, this.now);
    this.anchor(Math.max(0, i - 1), owner, this.before);
    const { now, before, data } = this;
    const steps = owner.deeds.log.filter(({ kind, time: at, strength }) => kind === 'land' && time - at < 1.4 && strength > 2).slice(-2);
    const key = [time, now.x, now.z, now.yaw, steps.length].join();
    if (key === this.posed) return;
    const { form, at, takes, spread, busy, inward } = FOLDS[i];
    const last = FOLDS[Math.max(0, i - 1)].form;
    const done = time > at + takes + (HALF * 1.45) / spread;
    const moves = !!ALIVE[form] || steps.length > 0;
    // A sheet that has come to rest is not worked out again.
    const rest = `rest ${i} ${now.x} ${now.z} ${now.yaw}`;
    if (done && !moves) {
      if (this.posed === rest) return;
      this.posed = rest;
    } else this.posed = key;
    const heights = this.baked[form];
    const live = ALIVE[form]?.(time) ?? STILL;
    const lived = ALIVE[last]?.(time) ?? STILL;
    const [c, s] = [Math.cos(before.yaw - now.yaw), Math.sin(before.yaw - now.yaw)];
    const middle = toLocal(before, now.x, now.z, { u: 0, v: 0 });
    const dents = steps.map((deed) => ({ ...toLocal(now, deed.at.x, deed.at.z, { u: 0, v: 0 }), since: time - deed.time, deep: Math.min(0.42, deed.strength * 0.035) }));
    for (let y = 0, n = 0; y < SIDE; y++) {
      const v = y * CELL - HALF;
      for (let x = 0; x < SIDE; x++, n++) {
        const u = x * CELL - HALF;
        const r = this.out[n];
        const k = clamp01((time - at - (inward ? Math.max(0, HALF - r) : r) / spread) / takes);
        let h = heights[n] + (live !== STILL && r < 58 ? live(u, v) : 0);
        if (k < 1) {
          const [a, b] = [middle.u + u * c + v * s, middle.v - u * s + v * c];
          const from = this.sample(this.baked[last], a, b) + (Math.abs(a) < HALF && Math.abs(b) < HALF ? lived(a, b) : 0);
          // On its way from one shape to the next it is all creases, but never under their feet.
          const calm = clamp01((r - 3) / 12);
          h = from + (h - from) * settle(k) + (busy ? busy * 4 * k * (1 - k) * calm * leaf((u * 0.8 + v * 0.6) / 8) * (0.6 + 0.4 * leaf((u * 0.5 - v * 0.8) / 13)) : 0);
        }
        for (const { u: du, v: dv, since, deep } of dents) {
          const d = Math.hypot(u - du, v - dv);
          if (d < 14) h += deep * Math.exp(-since * 4) * Math.exp(-d * 0.22) * Math.sin(d * 1.7 - since * 15);
        }
        data[n * 2] = h;
        data[n * 2 + 1] = k;
      }
    }
    this.texture.needsUpdate = true;
  }
  private sample(grid: Float32Array, u: number, v: number, stride = 1) {
    const x = Math.max(0, Math.min(SIDE - 1.001, (u + HALF) / CELL));
    const y = Math.max(0, Math.min(SIDE - 1.001, (v + HALF) / CELL));
    const [ix, iy] = [x | 0, y | 0];
    const [fx, fy] = [x - ix, y - iy];
    const n = (iy * SIDE + ix) * stride;
    const [a, b, c, d] = [grid[n], grid[n + stride], grid[n + SIDE * stride], grid[n + (SIDE + 1) * stride]];
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
  }
  private readonly spot = { u: 0, v: 0 };
  /** Height of the sheet at a point in the world, as it was last posed. */
  readonly height = (x: number, z: number) => {
    const { u, v } = toLocal(this.now, x, z, this.spot);
    return this.sample(this.data, u, v, 2);
  };
}
