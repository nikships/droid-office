/** Points of a curve: seconds, value, seconds, value. Straight in between, and it stays at the last. */
export type Curve = readonly number[];

/** How something rings: its partials as shares of the lowest, how loud each is and how many seconds it takes to go. */
export type Body = readonly (readonly [ratio: number, loud: number, seconds: number])[];
export const BODIES = {
  glass: [
    [1, 1, 1],
    [2.32, 0.7, 0.7],
    [4.25, 0.5, 0.42],
    [6.63, 0.32, 0.26],
    [9.38, 0.2, 0.16],
  ],
  porcelain: [
    [1, 1, 0.5],
    [2.71, 0.6, 0.24],
    [5.15, 0.35, 0.12],
    [8.1, 0.2, 0.07],
  ],
  bell: [
    [0.5, 0.35, 1.3],
    [1, 1, 1],
    [1.5, 0.25, 0.7],
    [2, 0.5, 0.62],
    [2.74, 0.3, 0.4],
    [4.07, 0.18, 0.24],
  ],
  bar: [
    [1, 1, 1],
    [2.756, 0.32, 0.36],
    [5.404, 0.14, 0.1],
  ],
  steel: [
    [1, 1, 1],
    [1.59, 0.8, 0.85],
    [2.14, 0.6, 0.8],
    [2.65, 0.55, 0.6],
    [3.6, 0.45, 0.5],
    [4.93, 0.3, 0.32],
    [6.8, 0.2, 0.2],
  ],
  wood: [
    [1, 1, 0.16],
    [2.57, 0.5, 0.08],
    [4.6, 0.3, 0.045],
    [6.9, 0.15, 0.03],
  ],
  stone: [
    [1, 1, 0.12],
    [1.83, 0.7, 0.09],
    [2.9, 0.5, 0.06],
    [4.4, 0.3, 0.035],
  ],
  coin: [
    [1, 1, 1],
    [1.47, 0.8, 0.8],
    [2.09, 0.6, 0.6],
    [2.56, 0.45, 0.45],
  ],
  skin: [
    [1, 1, 0.45],
    [1.59, 0.5, 0.26],
    [2.14, 0.35, 0.2],
    [2.3, 0.25, 0.16],
    [2.65, 0.2, 0.13],
  ],
  plastic: [
    [1, 1, 0.09],
    [1.72, 0.7, 0.06],
    [3.4, 0.4, 0.03],
    [5.8, 0.25, 0.018],
  ],
} as const satisfies Record<string, Body>;

const { PI, abs, cos, exp, floor, max, min, sin, tan, tanh } = Math;

/** The same numbers for the same seed, so that a sound is the same every time it is made. */
export function dice(seed: number): () => number {
  let a = (seed * 0x9e3779b1) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const read = (curve: Curve, t: number) => {
  let i = 2;
  while (i < curve.length && t >= curve[i]) i += 2;
  if (i >= curve.length) return curve[curve.length - 1];
  const [from, a, to, b] = [curve[i - 2], curve[i - 1], curve[i], curve[i + 1]];
  return t <= from ? a : a + ((b - a) * (t - from)) / (to - from);
};

type Where = { at?: number; gain?: number /** -1 left to 1 right, and where it has gone by the end. */; pan?: number | readonly [from: number, to: number] };
export type Hiss = Where & {
  len: number;
  /** What is left of the noise, from so many hertz to so many, and what that has become by the end. */
  band: readonly [low: number, high: number];
  to?: readonly [low: number, high: number];
  /** How quickly it gets there: 1 evenly, less at once. */
  bend?: number;
  env: Curve;
  /** 0 the same in both ears, 1 a different noise in each. */
  wide?: number;
  /** Rumbles: every octave up is half as loud. */
  dark?: boolean;
};
export type Tone = Where & {
  f: number;
  to?: number;
  len: number;
  /** Seconds the pitch takes to get there. The whole length unless given. */
  over?: number;
  /** Left out, it is struck and dies away over its length. */
  env?: Curve;
  wave?: 'sine' | 'triangle' | 'saw' | 'square';
  /** Cycles a second, and how far up and down as a share of the pitch. */
  vibrato?: readonly [rate: number, deep: number];
  /** Another sine that bends this one: its pitch as a share, how much, and the seconds until it has let go. */
  bent?: readonly [ratio: number, much: number, seconds: number];
};
export type Strike = Where & {
  f: number;
  body: Body;
  /** Times as long as that kind of thing rings by itself. */
  ring?: number;
  /** 0 with a pillow, 1 with a hammer. */
  hard?: number;
  /** Shares each partial may be out by. No two real ones are alike. */
  loose?: number;
};

/** Below this share of its loudest a sound is lost under the song. */
const HEARD = 0.0015;

/** A second or two of sound being made, in stereo. Everything adds to what is there and gives the take back. */
export class Take {
  l: Float32Array<ArrayBuffer>;
  r: Float32Array<ArrayBuffer>;
  constructor(
    readonly rate: number,
    readonly seconds: number,
    readonly random: () => number,
  ) {
    this.l = new Float32Array(Math.ceil(seconds * rate));
    this.r = new Float32Array(this.l.length);
  }
  between(a: number, b: number): number {
    return a + this.random() * (b - a);
  }
  /** Every sample of a stretch of it: which one, how many seconds in, and how much of it each ear gets. */
  private through({ at = 0, pan = 0 }: Where, len: number, each: (i: number, t: number, left: number, right: number) => void) {
    const [from, to] = typeof pan === 'number' ? [pan, pan] : pan;
    const start = floor(at * this.rate);
    const n = min(floor(len * this.rate), this.l.length - start);
    let [left, right] = [1, 1];
    for (let i = max(0, -start); i < n; i++) {
      if (i % 32 === 0) {
        const side = ((from + ((to - from) * i) / n + 1) * PI) / 4;
        void ((left = cos(side) * Math.SQRT2), (right = sin(side) * Math.SQRT2));
      }
      each(start + i, i / this.rate, left, right);
    }
  }

  /** Air, cloth, water, rubble: noise with its ends cut off. */
  hiss(o: Hiss): this {
    const { band, to = band, gain = 1, wide = 0.5, bend = 1, dark = false, env, len } = o;
    const { rate, random, l, r } = this;
    // Two of everything: what both ears hear, and what they don't.
    const s = new Float64Array(8);
    let [g1, g2, loud, brown, side] = [0, 0, 0, 0, 0];
    const reach = rate * 0.45;
    const edge = (k: number, one: 0 | 1) => tan((PI * min(reach, band[one] * (to[one] / band[one]) ** k)) / rate);
    const pass = (x: number, at: number) => {
      // Twelve decibels an octave off the top and off the bottom.
      const a = (x - s[at]) / (1 + g2);
      s[at] += 2 * g2 * a;
      const low = s[at] - g2 * a;
      const b = (low - s[at + 1]) / (1 + g2);
      s[at + 1] += 2 * g2 * b;
      const lower = s[at + 1] - g2 * b;
      const c = (lower - s[at + 2]) / (1 + g1);
      s[at + 2] += 2 * g1 * c;
      const d = (c - s[at + 3]) / (1 + g1);
      s[at + 3] += 2 * g1 * d;
      return d;
    };
    this.through(o, len, (i, t, left, right) => {
      if (i % 16 === 0 || loud === 0) {
        const k = (t / len) ** bend;
        void ((g1 = edge(k, 0)), (g2 = edge(k, 1)), (loud = read(env, t) * gain));
      }
      let [mid, off] = [random() * 2 - 1, wide ? random() * 2 - 1 : 0];
      if (dark) void ((mid = brown = brown * 0.985 + mid * 0.17), (off = side = side * 0.985 + off * 0.17));
      const m = pass(mid, 0) * loud;
      const w = wide ? pass(off, 4) * loud * wide : 0;
      l[i] += (m + w) * left;
      r[i] += (m - w) * right;
    });
    return this;
  }

  /** One pitch, still, sliding or shaking. */
  tone(o: Tone): this {
    const { f, to = f, len, over = len, gain = 1, wave = 'sine', vibrato, bent } = o;
    const { env } = o;
    const { rate, l, r } = this;
    let [phase, other, loud, step] = [0, 0, 0, 0];
    this.through(o, len, (i, t, left, right) => {
      if (i % 16 === 0 || step === 0) {
        const now = f * (to / f) ** min(1, t / over);
        step = (now * (1 + (vibrato ? vibrato[1] * sin(2 * PI * vibrato[0] * t) : 0))) / rate;
        loud = gain * (env ? read(env, t) : min(1, t / 0.002) * exp((-6.9 * t) / len) * min(1, (len - t) / 0.004));
      }
      phase += step;
      let x = phase;
      if (bent) {
        other += step * bent[0];
        x += (bent[1] * exp((-4 * t) / bent[2]) * sin(2 * PI * other)) / (2 * PI);
      }
      x -= floor(x);
      const v = wave === 'sine' ? sin(2 * PI * x) : wave === 'triangle' ? 4 * abs(x - 0.5) - 1 : wave === 'saw' ? round(2 * x - 1, x, step) : round(x < 0.5 ? 1 : -1, x, step, true);
      l[i] += v * loud * left;
      r[i] += v * loud * right;
    });
    return this;
  }

  /** Something hit once, that rings the way it is built. */
  strike(o: Strike): this {
    const { f, body, gain = 1, ring = 1, hard = 0.6, loose = 0.006, at = 0 } = o;
    const { rate } = this;
    for (const [ratio, share, seconds] of body) {
      const pitch = f * ratio * (1 + loose * (this.random() * 2 - 1));
      if (pitch > rate * 0.42) continue;
      const w = (2 * PI * pitch) / rate;
      const len = min(this.seconds - at, seconds * ring * 1.1);
      const fall = exp(-6.9 / (seconds * ring * rate));
      // Whatever is soft has no edge to set the high ones going.
      const loud = gain * share * this.between(0.75, 1) * exp((-(1 - hard) * pitch) / 1400);
      const [c1, c2] = [2 * cos(w) * fall, fall * fall];
      let [y1, y2] = [0, (-sin(w) * loud) / fall];
      const [l, r] = [this.l, this.r];
      const rise = 0.0004 + 0.004 * (1 - hard);
      this.through(o, len, (i, t, left, right) => {
        const y = c1 * y1 - c2 * y2;
        void ((y2 = y1), (y1 = y));
        const v = t < rise ? (y * t) / rise : y;
        l[i] += v * left;
        r[i] += v * right;
      });
    }
    return this;
  }

  /** A string, plucked or bowed off its rest. */
  pluck(o: Where & { f: number; len: number; bright?: number }): this {
    const { f, len, gain = 1, bright = 0.5 } = o;
    const { rate, random, l, r } = this;
    const long = rate / f - 0.5;
    const n = floor(long);
    const line = new Float32Array(n + 1);
    let held = 0;
    for (let i = 0; i < line.length; i++) line[i] = held += (random() * 2 - 1 - held) * (0.15 + 0.8 * bright);
    const mean = line.reduce((a, b) => a + b, 0) / line.length;
    const part = 1 - (long - n);
    const keep = exp(-6.9 / (len * f));
    let [k, last] = [0, 0];
    this.through(o, len, (i, _, left, right) => {
      const next = (k + 1) % line.length;
      const v = line[k] - mean;
      const slid = v * (1 - part) + (line[next] - mean) * part;
      line[k] = 0.5 * (slid + last) * keep + mean;
      last = slid;
      k = next;
      l[i] += v * gain * left;
      r[i] += v * gain * right;
    });
    return this;
  }

  /** Does something `n` times over a while, crowded towards the start by `early` over 1, and later than that by under 1. */
  scatter(n: number, { at = 0, over, early = 1 }: { at?: number; over: number; early?: number }, each: (at: number, k: number) => void): this {
    for (let i = 0; i < n; i++) {
      const k = (i + this.random()) / n;
      each(at + over * k ** early, k);
    }
    return this;
  }

  /** Another take on top of this one. `rate` over 1 plays it faster and higher. */
  lay(other: Take, { at = 0, gain = 1, speed = 1, pan = 0 }: Where & { speed?: number } = {}): this {
    this.through({ at, pan }, other.seconds / speed, (i, _, left, right) => {
      const x = (i - floor(at * this.rate)) * speed;
      const k = floor(x);
      if (k + 1 >= other.l.length) return;
      const part = x - k;
      this.l[i] += (other.l[k] * (1 - part) + other.l[k + 1] * part) * gain * left;
      this.r[i] += (other.r[k] * (1 - part) + other.r[k + 1] * part) * gain * right;
    });
    return this;
  }

  /** The room it happens in: seconds until it has died away, and how dull its walls are, 0 to 1. */
  room({ seconds, wet, dull = 0.4, size = 1, wait = 0 }: { seconds: number; wet: number; dull?: number; size?: number; wait?: number }): this {
    const { rate, l, r } = this;
    const lines = [0.0297, 0.0371, 0.0411, 0.0437, 0.0533, 0.0617, 0.0683, 0.0797].map((s) => new Float32Array(floor(s * size * rate)));
    const keep = lines.map((line) => exp((-6.9 * line.length) / (seconds * rate)));
    const [heads, soft, out] = [new Int32Array(8), new Float64Array(8), new Float64Array(8)];
    const early = new Float32Array(max(1, floor(wait * rate)));
    let e = 0;
    for (let i = 0; i < l.length; i++) {
      const x = early.length > 1 ? early[e] : l[i] + r[i];
      void ((early[e] = l[i] + r[i]), (e = (e + 1) % early.length));
      let sum = 0;
      for (let k = 0; k < 8; k++) {
        const y = lines[k][heads[k]];
        soft[k] += (y - soft[k]) * (1 - dull * 0.85);
        out[k] = soft[k] * keep[k];
        sum += out[k];
      }
      for (let k = 0; k < 8; k++) {
        lines[k][heads[k]] = out[k] - sum * 0.25 + x * 0.25;
        heads[k] = (heads[k] + 1) % lines[k].length;
      }
      l[i] += wet * (out[0] - out[2] + out[4] - out[6]);
      r[i] += wet * (out[1] - out[3] + out[5] - out[7]);
    }
    return this;
  }

  /** Pushes it until it breaks up, so that what is low can be heard on small speakers. */
  push(much: number): this {
    const [l, r, full] = [this.l, this.r, tanh(much)];
    for (let i = 0; i < l.length; i++) void ((l[i] = tanh(l[i] * much) / full), (r[i] = tanh(r[i] * much) / full));
    return this;
  }

  /** Takes off everything above and below. */
  cut(low: number, high: number): this {
    for (const x of [this.l, this.r]) void (highPass(x, low, this.rate), lowPass(x, high, this.rate));
    return this;
  }

  /** Fewer steps and fewer moments, the way an old machine kept it. */
  crush(bits: number, rate: number): this {
    const [steps, every] = [2 ** (bits - 1), this.rate / rate];
    const top = this.peak() || 1;
    for (const x of [this.l, this.r]) for (let i = 0; i < x.length; i++) x[i] = (Math.round((x[floor(floor(i / every) * every)] / top) * steps) / steps) * top;
    return this;
  }

  /** Back to front. */
  turned(): this {
    return void (this.l.reverse(), this.r.reverse()), this;
  }

  /** Louder and quieter as it goes. */
  shape(env: Curve): this {
    for (let i = 0; i < this.l.length; i++) {
      const k = read(env, i / this.rate);
      void ((this.l[i] *= k), (this.r[i] *= k));
    }
    return this;
  }

  /** Lets go of the end nobody hears. */
  trim(): this {
    const quiet = this.peak() * HEARD;
    let n = this.l.length;
    while (n > 1 && abs(this.l[n - 1]) < quiet && abs(this.r[n - 1]) < quiet) n--;
    void ((this.l = this.l.slice(0, n)), (this.r = this.r.slice(0, n)));
    return this;
  }

  peak(): number {
    let most = 0;
    for (let i = 0; i < this.l.length; i++) most = max(most, abs(this.l[i]), abs(this.r[i]));
    return most;
  }
}

/** Takes the corner off a saw or a square where it jumps, or it would sing notes of its own. */
function round(v: number, x: number, step: number, square = false): number {
  return square ? v + corner(x, step) - corner(x < 0.5 ? x + 0.5 : x - 0.5, step) : v - corner(x, step);
}
function corner(p: number, step: number): number {
  if (p < step) {
    const k = p / step;
    return k + k - k * k - 1;
  }
  if (p <= 1 - step) return 0;
  const k = (p - 1) / step;
  return k * k + k + k + 1;
}

type Section = readonly [b0: number, b1: number, b2: number, a1: number, a2: number];
function filter(x: Float32Array, [b0, b1, b2, a1, a2]: Section): Float32Array {
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    void ((x2 = x1), (x1 = v), (y2 = y1), (y1 = y));
    x[i] = y;
  }
  return x;
}
function pass(f: number, rate: number, high: boolean): Section {
  const w = (2 * PI * min(f, rate * 0.48)) / rate;
  const [c, a] = [cos(w), sin(w) / Math.SQRT2];
  const [edge, all] = [high ? 1 + c : 1 - c, 1 + a];
  return [edge / 2 / all, ((high ? -1 : 1) * edge) / all, edge / 2 / all, (-2 * c) / all, (1 - a) / all];
}
/** Turns what is under `f` down by so many decibels. */
function lighten(x: Float32Array, f: number, db: number, rate: number): Float32Array {
  const w = (2 * PI * f) / rate;
  const [k, c, a] = [10 ** (-db / 40), cos(w), sin(w) / Math.SQRT2];
  const [more, less, root] = [k + 1, k - 1, 2 * Math.sqrt(k) * a];
  const all = more + less * c + root;
  return filter(x, [(k * (more - less * c + root)) / all, (2 * k * (less - more * c)) / all, (k * (more - less * c - root)) / all, (-2 * (less + more * c)) / all, (more + less * c - root) / all]);
}
const highPass = (x: Float32Array, f: number, rate: number) => filter(x, pass(f, rate, true));
const lowPass = (x: Float32Array, f: number, rate: number) => filter(x, pass(f, rate, false));

/** What the ear makes of it: less of the lows, more of the highs (the K weighting of ITU-R BS.1770). */
function weighted(x: Float32Array, rate: number): Float32Array {
  const shelf = () => {
    const [k, q, up] = [tan((PI * 1681.974) / rate), 0.7071752, 10 ** (3.999844 / 20)];
    const mid = up ** 0.4996667;
    const all = 1 + k / q + k * k;
    return [(up + (mid * k) / q + k * k) / all, (2 * (k * k - up)) / all, (up - (mid * k) / q + k * k) / all, (2 * (k * k - 1)) / all, (1 - k / q + k * k) / all] as const;
  };
  const rumble = () => {
    const [k, q] = [tan((PI * 38.13547) / rate), 0.5003271];
    const all = 1 + k / q + k * k;
    return [1, -2, 1, (2 * (k * k - 1)) / all, (1 - k / q + k * k) / all] as const;
  };
  return filter(filter(Float32Array.from(x), shelf()), rumble());
}

/** Seconds of sound the ear takes together when it says how loud something is. */
export const MOMENT = 0.1;
/** How loud it is, moment by moment, in decibels as the ear counts them. */
export function loudness(l: Float32Array, r: Float32Array, rate: number, hop = MOMENT / 4): number[] {
  const [a, b, n, step] = [weighted(l, rate), weighted(r, rate), floor(MOMENT * rate), floor(hop * rate)];
  const sums = new Float64Array(a.length + 1);
  for (let i = 0; i < a.length; i++) sums[i + 1] = sums[i] + a[i] * a[i] + b[i] * b[i];
  const out: number[] = [];
  for (let i = 0; i === 0 || i + n <= a.length; i += step) out.push(-0.691 + 10 * Math.log10(max(1e-12, (sums[min(a.length, i + n)] - sums[i]) / n)));
  return out;
}

/** The end of a take is out of hearing, and starts nowhere but at nothing. */
const FADES = 0.03;
/** Small speakers have nothing under this many hertz, so a hit may not be all weight. */
const WEIGHT = 130;
const LIFTS = 5;
/** Brings a take to one loudness at its loudest, so that how loud each sound is in a show is said in one place. */
export function level(take: Take, to: number): Take {
  const { rate } = take;
  for (const x of [take.l, take.r]) lighten(highPass(x, 28, rate), WEIGHT, LIFTS, rate);
  const { l, r } = take.trim();
  const n = min(l.length, floor(FADES * rate));
  for (let i = 0; i < n; i++) void ((l[l.length - 1 - i] *= i / n), (r[r.length - 1 - i] *= i / n));
  const most = Math.max(...loudness(l, r, rate));
  const gain = 10 ** ((to - most) / 20);
  for (let i = 0; i < l.length; i++) void ((l[i] *= gain), (r[i] *= gain));
  return take;
}
export const decibels = (x: number) => 20 * Math.log10(max(1e-9, x));
export const gainOf = (db: number) => 10 ** (db / 20);
