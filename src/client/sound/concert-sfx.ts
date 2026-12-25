import type { Sound } from '../world/concert/act';
import type { Footing } from '../world/concert/venue';
import type { SynthKit } from './types';
import { biquad, blip, click, createNoise, noiseBurst, pick, playBuffer, rand, randInt } from './utils';

/** The fewest seconds between two of a kind, and how loud a full one is. */
const MIX: Record<Sound, readonly [gap: number, level: number]> = {
  step: [0.12, 0.38],
  jump: [0.1, 0.58],
  land: [0.08, 0.44],
  bounce: [0.07, 0.5],
  launch: [0.15, 0.37],
  bump: [0.12, 0.36],
  click: [0.03, 0.7],
  press: [0.05, 0.62],
  pop: [0.02, 0.46],
  shatter: [0.05, 0.6],
  chime: [0.045, 0.21],
  whoosh: [0.08, 0.43],
  splash: [0.07, 0.42],
  rustle: [0.1, 0.44],
  thud: [0.05, 0.32],
  coin: [0.05, 0.32],
  spark: [0.05, 0.63],
  squeak: [0.08, 0.46],
};
/** Both songs hold every note of B flat pentatonic, so whatever rings, rings in tune. */
const SCALE = [0, 2, 4, 7, 9];
const B_FLAT = 466.16;
const note = (step: number) => B_FLAT * 2 ** (Math.floor(step / SCALE.length) + SCALE[step % SCALE.length] / 12);
/** Chimes and coins that follow each other this closely climb the scale, up to so many notes. */
const RUN_ON = 1.1;
const CLIMB = 10;

type Voice = { kit: SynthKit; out: AudioNode; t0: number };

/** What the shoes meet, on top of the shoe itself. */
function scuff({ kit, out, t0 }: Voice, footing: Footing, s: number) {
  const { ctx, buf } = kit;
  if (footing === 'floor') noiseBurst(kit, { type: 'bandpass', freq: rand(1900, 2700), q: 1, t0, stop: 0.03, env: [0.002, 0.18 * s, 0.022, 0], dest: out });
  else if (footing === 'metal') {
    const f = rand(560, 700);
    void (blip(ctx, out, t0, f, 0.985, 0.2, 0.2 * s), blip(ctx, out, t0, f * 2.76, 0.99, 0.12, 0.15 * s), blip(ctx, out, t0, f * 5.4, 0.99, 0.05, 0.08 * s));
  } else if (footing === 'glass') void (blip(ctx, out, t0, rand(1900, 2350), 0.98, 0.07, 0.2 * s), blip(ctx, out, t0, rand(3500, 3900), 0.98, 0.035, 0.09 * s));
  else if (footing === 'sand')
    for (let i = 0; i < 3; i++) noiseBurst(kit, { type: 'bandpass', freq: rand(1500, 2600), q: 0.6, freqEnd: [900, 0.1, 'exp'], t0: t0 + i * rand(0.018, 0.034), stop: 0.12, env: [0.018, 0.36 * s, 0.1, 0], offset: rand(0, 4), dest: out });
  else if (footing === 'grass') playBuffer(kit, buf.rustle, { gain: 0.4 * s, rate: rand(2.2, 2.7), when: t0, dest: out });
  else if (footing === 'water') {
    noiseBurst(kit, { type: 'bandpass', freq: 1100, q: 0.5, freqEnd: [380, 0.16, 'exp'], t0, stop: 0.22, env: [0.012, 0.6 * s, 0.07, 0.24 * s, 0.2, 0], offset: rand(0, 4), dest: out });
    for (let i = 0; i < 2; i++) blip(ctx, out, t0 + rand(0.03, 0.13), rand(320, 560), 1.8, 0.045, 0.22 * s);
  }
}

const PLAY: Record<Sound, (voice: Voice, s: number, footing: Footing, climbed: number) => void> = {
  step(voice, s, footing) {
    const muffled = footing === 'soft' || footing === 'grass' || footing === 'sand';
    playBuffer(voice.kit, pick(voice.kit.buf.steps), { gain: 0.55, rate: rand(0.92, 1.1) * (muffled ? 0.76 : 1), dest: voice.out });
    scuff(voice, footing, 0.7 + 0.3 * s);
  },
  jump({ kit, out, t0 }) {
    playBuffer(kit, pick(kit.buf.steps), { gain: 0.5, rate: rand(1.2, 1.35), dest: out });
    noiseBurst(kit, { type: 'bandpass', freq: 420, q: 0.7, freqEnd: [1100, 0.14, 'exp'], t0, stop: 0.22, env: [0.09, 0.22, 0.2, 0], offset: rand(0, 4), dest: out });
  },
  land(voice, s, footing) {
    const { kit, out, t0 } = voice;
    playBuffer(kit, pick(kit.buf.steps), { gain: 0.8, rate: 0.92 - 0.34 * s, dest: out });
    blip(kit.ctx, out, t0, 104 - 20 * s, 0.42, 0.1 + 0.16 * s, 0.18 + 0.5 * s);
    scuff(voice, footing, 0.8 + s);
    noiseBurst(kit, { type: 'bandpass', freq: 900, q: 0.7, freqEnd: [480, 0.16, 'exp'], t0: t0 + 0.045, stop: 0.2, env: [0.05, 0.09, 0.18, 0], offset: rand(0, 4), dest: out });
    if (s > 0.55) noiseBurst(kit, { buf: kit.buf.brown, type: 'lowpass', freq: 900, q: 0.6, freqEnd: [160, 0.5, 'exp'], t0, stop: 0.6, env: [0.01, 0.9 * s, 0.12, 0.35 * s, 0.55, 0], offset: rand(0, 5), dest: out });
  },
  bounce({ kit, out, t0 }, s) {
    const f = 128 + 40 * s;
    // Down into it, and flung back up out of it with a wobble.
    blip(kit.ctx, out, t0, f * 1.5, 0.6, 0.07, 0.5, 'triangle');
    blip(kit.ctx, out, t0 + 0.05, f, 2.7, 0.2, 0.55, 'triangle');
    blip(kit.ctx, out, t0 + 0.16, f * 2.4, 0.86, 0.2, 0.24, 'triangle');
    playBuffer(kit, pick(kit.buf.steps), { gain: 0.4, rate: 0.8, dest: out });
  },
  launch({ kit, out, t0 }, s) {
    blip(kit.ctx, out, t0, 132, 0.36, 0.32, 0.62);
    noiseBurst(kit, { type: 'bandpass', freq: 240, q: 0.8, freqEnd: [1500 + 900 * s, 0.34, 'exp'], t0, stop: 0.72, env: [0.03, 0.35, 0.26, 0.6, 0.7, 0], offset: rand(0, 4), dest: out });
  },
  bump({ kit, out, t0 }) {
    playBuffer(kit, pick(kit.buf.steps), { gain: 0.8, rate: rand(0.58, 0.68), dest: out });
    blip(kit.ctx, out, t0, rand(165, 190), 0.55, 0.1, 0.3);
  },
  click({ kit, out, t0 }) {
    const near = { ...kit, ambience: out };
    void (click(near, t0, rand(2300, 2700), 0.42), click(near, t0 + rand(0.065, 0.085), rand(3000, 3400), 0.2));
  },
  press({ kit, out, t0 }) {
    void (blip(kit.ctx, out, t0, 215, 0.5, 0.075, 0.55), noiseBurst(kit, { type: 'bandpass', freq: 1500, q: 0.9, t0, stop: 0.03, env: [0.001, 0.45, 0.02, 0], dest: out }));
    void (blip(kit.ctx, out, t0 + 0.11, 330, 0.7, 0.04, 0.2), noiseBurst(kit, { type: 'bandpass', freq: 2300, q: 0.9, t0: t0 + 0.11, stop: 0.03, env: [0.001, 0.2, 0.016, 0], dest: out }));
  },
  pop({ kit, out, t0 }) {
    const f = note(randInt(0, 4)) * 0.8;
    void (blip(kit.ctx, out, t0, f, 2.6, 0.05, 0.7), noiseBurst(kit, { type: 'highpass', freq: 1800, q: 0.7, t0, stop: 0.02, env: [0.001, 0.5, 0.013, 0], offset: rand(0, 4), dest: out }));
    // What was in it, let out: a breath, and the note it burst on.
    void (blip(kit.ctx, out, t0 + 0.03, f * 2.5, 1, 0.2, 0.2), noiseBurst(kit, { type: 'bandpass', freq: 2600, q: 0.8, freqEnd: [900, 0.12, 'exp'], t0: t0 + 0.012, stop: 0.14, env: [0.006, 0.26, 0.13, 0], offset: rand(0, 4), dest: out }));
  },
  shatter({ kit, out, t0 }, s) {
    playBuffer(kit, pick(kit.buf.steps), { gain: 0.4, rate: 1.5, dest: out });
    noiseBurst(kit, { type: 'highpass', freq: 2600, q: 0.6, t0, stop: 0.36, env: [0.002, 0.42, 0.05, 0.14, 0.34, 0], offset: rand(0, 4), dest: out });
    const shards = 5 + Math.round(6 * s);
    for (let i = 0; i < shards; i++) blip(kit.ctx, out, t0 + rand(0, 0.05) + 0.3 * (i / shards) ** 1.6, note(randInt(8, 16)) * rand(0.99, 1.01), 0.995, rand(0.06, 0.2), 0.16 * (1 - (0.7 * i) / shards));
  },
  chime({ kit, out, t0 }, _, __, climbed) {
    const f = note(5 + climbed);
    void (blip(kit.ctx, out, t0, f, 1, 0.95, 0.5), blip(kit.ctx, out, t0, f * 2.756, 1, 0.34, 0.13), blip(kit.ctx, out, t0, f * 5.404, 1, 0.09, 0.07));
    noiseBurst(kit, { type: 'bandpass', freq: 3200, q: 1.5, t0, stop: 0.02, env: [0.001, 0.12, 0.012, 0], dest: out });
  },
  whoosh({ kit, out, t0 }, s) {
    const [len, top] = [0.46 - 0.12 * s, 900 + 1300 * s];
    noiseBurst(kit, { type: 'bandpass', freq: 320, q: 0.9, freqEnd: [top, len * 0.5, 'exp'], t0, stop: len, env: [len * 0.45, 0.8, len * 0.6, 0.5, len, 0], offset: rand(0, 4), dest: out });
  },
  splash({ kit, out, t0 }, s) {
    noiseBurst(kit, { type: 'bandpass', freq: 1700, q: 0.45, freqEnd: [420, 0.36, 'exp'], t0, stop: 0.5, env: [0.012, 0.8, 0.11, 0.35, 0.48, 0], offset: rand(0, 4), dest: out });
    blip(kit.ctx, out, t0, 150, 0.5, 0.14, 0.3 * s);
    for (let i = 0; i < 6; i++) blip(kit.ctx, out, t0 + rand(0.06, 0.42), rand(300, 760), rand(1.5, 2.1), rand(0.03, 0.055), rand(0.08, 0.18));
  },
  rustle({ kit, out }) {
    playBuffer(kit, kit.buf.rustle, { gain: 0.8, rate: rand(1.15, 1.45), dest: out });
  },
  thud({ kit, out, t0 }, s) {
    playBuffer(kit, pick(kit.buf.steps), { gain: 0.9, rate: rand(0.46, 0.54), dest: out });
    blip(kit.ctx, out, t0, 84, 0.45, 0.2 + 0.1 * s, 0.6);
  },
  coin({ kit, out, t0 }, _, __, climbed) {
    const [low, high] = [note(5 + climbed), note(8 + climbed)];
    void (blip(kit.ctx, out, t0, low, 1, 0.09, 0.42, 'triangle'), blip(kit.ctx, out, t0 + 0.075, high, 1, 0.42, 0.45, 'triangle'), blip(kit.ctx, out, t0 + 0.075, high * 2, 1, 0.16, 0.1));
  },
  spark({ kit, out, t0 }, s) {
    const crackles = 6 + Math.round(5 * s);
    for (let i = 0; i < crackles; i++)
      noiseBurst(kit, { type: 'bandpass', freq: rand(2600, 5200), q: 1.2, t0: t0 + 0.24 * (i / crackles) ** 1.4 + rand(0, 0.012), stop: 0.014, env: [0.001, rand(0.4, 0.95), rand(0.004, 0.009), 0], offset: rand(0, 4), dest: out });
    blip(kit.ctx, out, t0, 118, 0.9, 0.12, 0.09, 'sawtooth');
  },
  squeak({ kit, out, t0 }) {
    const f = rand(760, 920);
    void (blip(kit.ctx, out, t0, f, 1.55, 0.075, 0.55, 'triangle'), blip(kit.ctx, out, t0 + 0.07, f * 1.5, 0.72, 0.1, 0.45, 'triangle'));
  },
};

/** Two ears of air and the rumble between them. Louder and higher the faster it goes past. */
function gale(kit: SynthKit, out: AudioNode) {
  const { ctx } = kit;
  const ears = [-1, 1].map((side) => {
    const [noise, tone, loud, where] = [createNoise(ctx, kit.buf.white, true), biquad(ctx, 'bandpass', 400, 0.55), ctx.createGain(), ctx.createStereoPanner()];
    void ((loud.gain.value = 0), (where.pan.value = side * 0.8), noise.connect(tone).connect(loud).connect(where).connect(out), noise.start(ctx.currentTime, rand(0, 4)));
    return { noise, tone, loud, side };
  });
  const [rumble, body, weight] = [createNoise(ctx, kit.buf.brown, true), biquad(ctx, 'lowpass', 160, 0.5), ctx.createGain()];
  void ((weight.gain.value = 0), rumble.connect(body).connect(weight).connect(out), rumble.start(ctx.currentTime, rand(0, 5)));
  return {
    blow(rush: number, from: number) {
      const t = ctx.currentTime;
      for (const { tone, loud, side } of ears) {
        const gust = 0.8 + 0.2 * Math.sin(t * 1.9 + side + 2 * Math.sin(t * 0.8 + side * 2));
        loud.gain.setTargetAtTime(0.076 * rush * gust * (1 + 0.45 * from * side), t, 0.09);
        tone.frequency.setTargetAtTime((340 + 1250 * rush) * (0.9 + 0.1 * gust), t, 0.12);
      }
      weight.gain.setTargetAtTime(0.19 * rush, t, 0.14);
      body.frequency.setTargetAtTime(120 + 240 * rush, t, 0.14);
    },
    stop() {
      for (const noise of [...ears.map((ear) => ear.noise), rumble]) noise.stop();
    },
  };
}

/** Seconds of stillness before the wind is taken down, so it costs nothing while nobody flies. */
const CALM = 1.5;

/**
 * What the owner does in a show, over the song: short and dry, with the harsh top taken off so it sits under the
 * recording and never in front of it. Everything goes out through the office's own volume and mute.
 */
export function concertSounds(office: SynthKit) {
  const { ctx } = office;
  const [bus, warm] = [ctx.createGain(), biquad(ctx, 'highshelf', 5200, 0.7)];
  void ((warm.gain.value = -5), bus.connect(warm).connect(office.ambience));
  const kit: SynthKit = { ...office, ambience: bus };
  const last: Partial<Record<Sound, number>> = {};
  let foot = 1;
  let climbed = 0;
  let wind: ReturnType<typeof gale> | null = null;
  let blown = 0;
  return {
    /** `strength` is 0 to 1, and a little over for something out of all proportion. */
    play(kind: Sound, strength = 1, footing: Footing = 'floor') {
      const now = ctx.currentTime;
      const [gap, level] = MIX[kind];
      const since = now - (last[kind] ?? -Infinity);
      const s = Math.max(0, Math.min(1.4, strength));
      if (ctx.state !== 'running' || since < gap || s <= 0.02) return;
      last[kind] = now;
      kit.count(`concert.${kind}`);
      if (kind === 'chime' || kind === 'coin') climbed = since < RUN_ON ? Math.min(CLIMB, climbed + 1) : 0;
      if (kind === 'step') foot = -foot;
      const [out, where] = [ctx.createGain(), ctx.createStereoPanner()];
      void ((out.gain.value = level * s ** 0.55), (where.pan.value = kind === 'step' ? foot * 0.16 : rand(-0.12, 0.12)), out.connect(where).connect(bus));
      PLAY[kind]({ kit, out, t0: now + 0.004 }, Math.min(1, s), footing, climbed);
    },
    /** Air going past the ears, 0 to 1. `from` is -1 when it comes from the left and 1 from the right. Call it every frame. */
    blow(rush: number, from = 0) {
      const now = ctx.currentTime;
      if (rush > 0.01) {
        blown = now;
        wind ??= gale(kit, bus);
      } else if (wind && now - blown > CALM) {
        wind.stop();
        wind = null;
      }
      wind?.blow(rush, from);
    },
  };
}
export type ConcertSounds = ReturnType<typeof concertSounds>;
