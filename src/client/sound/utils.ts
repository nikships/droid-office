import type { Buffers, Pos, SynthKit } from './types';

export const rand = (a: number, b: number) => a + Math.random() * (b - a);
export const randInt = (a: number, b: number) => Math.floor(rand(a, b + 1));
export const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)];

export function rms(a: AnalyserNode): number {
  const d = new Float32Array(a.fftSize);
  a.getFloatTimeDomainData(d);
  let s = 0;
  for (const v of d) s += v * v;
  return Math.sqrt(s / d.length);
}

export function place(pn: PannerNode, x: number, y: number, z: number) {
  if (pn.positionX) {
    pn.positionX.value = x;
    pn.positionY.value = y;
    pn.positionZ.value = z;
  } else pn.setPosition(x, y, z);
}

export function createPanner(ctx: BaseAudioContext, p: Pos, ref = 1.5, rolloff = 1.2): PannerNode {
  const pn = ctx.createPanner();
  pn.panningModel = 'equalpower';
  pn.distanceModel = 'inverse';
  pn.refDistance = ref;
  pn.rolloffFactor = rolloff;
  place(pn, p.x, p.y, p.z);
  return pn;
}

export function createNoise(ctx: BaseAudioContext, buffer: AudioBuffer, loop = false): AudioBufferSourceNode {
  const s = ctx.createBufferSource();
  s.buffer = buffer;
  s.loop = loop;
  return s;
}

export function playBuffer(kit: SynthKit, buffer: AudioBuffer, o: { at?: Pos; when?: number; gain?: number; rate?: number; dest?: AudioNode; ref?: number; rolloff?: number }) {
  const { ctx } = kit;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = o.rate ?? 1;
  const g = ctx.createGain();
  g.gain.value = o.gain ?? 1;
  src.connect(g);
  let out: AudioNode = g;
  if (o.at) out = g.connect(createPanner(ctx, o.at, o.ref, o.rolloff));
  out.connect(o.dest ?? kit.ambience);
  src.start(o.when ?? ctx.currentTime);
}

export function biquad(ctx: BaseAudioContext, type: BiquadFilterType, freq: number, q: number): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

/** Ramps `param` from 0 through [seconds after t0, value] points. */
export function envelope(param: AudioParam, t0: number, points: [number, number][]) {
  param.setValueAtTime(0, t0);
  for (const [dt, v] of points) param.linearRampToValueAtTime(v, t0 + dt);
}

/** A short pitched blip: a bubble when `ratio` > 1, a drip when < 1. */
export function blip(ctx: BaseAudioContext, dest: AudioNode, when: number, freq: number, ratio: number, len: number, gain: number, type: OscillatorType = 'sine') {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, when);
  o.frequency.exponentialRampToValueAtTime(freq * ratio, when + len);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(gain, when + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, when + len);
  o.connect(g).connect(dest);
  o.start(when);
  o.stop(when + len + 0.02);
}

/** High, airy noise swelling and fading over `len` seconds: the glitter under a spell. */
export function shimmer(kit: SynthKit, dest: AudioNode, when: number, len: number, gain: number) {
  const { ctx } = kit;
  const n = createNoise(ctx, kit.buf.white);
  const g = ctx.createGain();
  envelope(g.gain, when, [
    [len * 0.2, gain],
    [len, 0],
  ]);
  n.connect(biquad(ctx, 'bandpass', 7000, 2))
    .connect(g)
    .connect(dest);
  n.start(when);
  n.stop(when + len + 0.02);
}

/** A short steel click: a tick of bright noise over a pinged tone at `freq`. */
export function click(kit: SynthKit, when: number, freq: number, gain: number) {
  const { ctx } = kit;
  const n = createNoise(ctx, kit.buf.white);
  const g = ctx.createGain();
  envelope(g.gain, when, [
    [0.001, gain],
    [0.018, 0],
  ]);
  n.connect(biquad(ctx, 'highpass', freq * 0.8, 0.7))
    .connect(g)
    .connect(kit.ambience);
  n.start(when);
  n.stop(when + 0.03);
  blip(ctx, kit.ambience, when, freq, 0.94, 0.035, gain * 0.5, 'square');
}

/** Air moving past fast: noise through a band swept from `from` to `to` Hz over `len` seconds. */
export function swish(kit: SynthKit, when: number, len: number, from: number, to: number, gain: number, q: number) {
  const { ctx } = kit;
  const start = Math.max(when, ctx.currentTime);
  const n = createNoise(ctx, kit.buf.white);
  const band = biquad(ctx, 'bandpass', from, q);
  band.frequency.setValueAtTime(from, start);
  band.frequency.exponentialRampToValueAtTime(to, start + len);
  const g = ctx.createGain();
  envelope(g.gain, start, [
    [len * 0.45, gain],
    [len, 0],
  ]);
  n.connect(band).connect(g).connect(kit.ambience);
  n.start(start);
  n.stop(start + len + 0.02);
}

// ---- Sound samples, made once when audio starts -----------------------------------------------------

export function makeBuffers(ctx: BaseAudioContext): Buffers {
  return {
    keys: [0, 1, 2, 3, 4, 5].map(() => keyClick(ctx, { body: rand(190, 300), bright: rand(0.7, 1), release: rand(0.06, 0.09), decay: 95, len: 0.12 })),
    spaces: [0, 1].map(() => keyClick(ctx, { body: rand(105, 130), bright: 0.55, release: rand(0.09, 0.12), decay: 55, len: 0.2 })),
    mouse: keyClick(ctx, { body: 900, bright: 1, release: 0.07, decay: 400, len: 0.1 }),
    steps: [0, 1, 2].map(() => footstep(ctx)),
    rustle: rustle(ctx),
    brown: loopable(ctx, 6, brownNoise()),
    white: sample(ctx, 5, () => Math.random() * 2 - 1),
  };
}

function sample(ctx: BaseAudioContext, seconds: number, next: (t: number) => number, peak?: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const b = ctx.createBuffer(1, Math.ceil(sr * seconds), sr);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = next(i / sr);
  if (peak) {
    let max = 0;
    for (const v of d) max = Math.max(max, Math.abs(v));
    if (max > 0) for (let i = 0; i < d.length; i++) d[i] *= peak / max;
  }
  return b;
}

/** A buffer whose end runs smoothly into its start, so it loops without a click. */
function loopable(ctx: BaseAudioContext, seconds: number, next: () => number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.ceil(sr * seconds);
  const fade = Math.floor(sr * 0.25);
  const raw = new Float32Array(n + fade);
  for (let i = 0; i < raw.length; i++) raw[i] = next();
  const b = ctx.createBuffer(1, n, sr);
  const d = b.getChannelData(0);
  d.set(raw.subarray(0, n));
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    d[i] = raw[i] * Math.sqrt(k) + raw[n + i] * Math.sqrt(1 - k);
  }
  return b;
}

function brownNoise(): () => number {
  let last = 0;
  return () => {
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
    return last * 3.5;
  };
}

/** A key bottoming out, a bright tick over a short woody thock, then a softer tick as it springs back. */
function keyClick(ctx: BaseAudioContext, o: { body: number; bright: number; release: number; decay: number; len: number }): AudioBuffer {
  let prev = 0;
  let hiss = 0;
  let low = 0;
  return sample(
    ctx,
    o.len,
    (t) => {
      const w = Math.random() * 2 - 1;
      hiss += (w - prev - hiss) * 0.5; // high-passed, then the harshest top taken off
      prev = w;
      low += (w - low) * 0.15;
      let v = hiss * Math.exp(-t * 700) * o.bright + (Math.sin(2 * Math.PI * o.body * t) * 0.5 + low) * Math.exp(-t * o.decay);
      const r = t - o.release;
      if (r > 0) v += hiss * Math.exp(-r * 900) * o.bright * 0.45;
      return v;
    },
    0.9,
  );
}

/** A soft shoe on carpet: a muffled thud and a little scuff. */
function footstep(ctx: BaseAudioContext): AudioBuffer {
  let low = 0;
  let prev = 0;
  const scuffAt = rand(0.025, 0.045);
  return sample(
    ctx,
    0.25,
    (t) => {
      const w = Math.random() * 2 - 1;
      low += (w - low) * 0.03;
      const attack = Math.min(1, t / 0.004);
      let v = (low * 3 + Math.sin(2 * Math.PI * 62 * t) * 0.5) * attack * Math.exp(-t * 30);
      const s = t - scuffAt;
      if (s > 0) v += (w - prev) * 0.06 * Math.exp(-s * 50);
      prev = w;
      return v;
    },
    0.9,
  );
}

/** Paper being shuffled: crackly mid-range noise in uneven bursts. */
function rustle(ctx: BaseAudioContext): AudioBuffer {
  const len = 0.8;
  let a = 0;
  let b = 0;
  let amp = 0;
  let target = 0;
  let hold = 0;
  const sr = ctx.sampleRate;
  return sample(
    ctx,
    len,
    (t) => {
      const w = Math.random() * 2 - 1;
      a += (w - a) * 0.5;
      b += (w - b) * 0.05;
      if (--hold <= 0) {
        target = Math.random() ** 3;
        hold = Math.floor(rand(0.008, 0.03) * sr);
      }
      amp += (target - amp) * 0.02;
      return (a - b) * amp * Math.sin((Math.PI * t) / len);
    },
    0.8,
  );
}
