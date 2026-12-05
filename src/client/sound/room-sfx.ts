import { FLOOR, GONG } from '../../shared/layout';
import type { GongWhy } from '../../shared/protocol';
import type { AlertKind, Listener, Pos, SynthKit, Typist } from './types';
import { biquad, blip, createNoise, createPanner, envelope, pick, playBuffer, rand, randInt } from './utils';

/** The middle of the gong's disc. */
const GONG_AT: Pos = { x: GONG.x, y: GONG.height - 1.36, z: GONG.z };
/** A gong's overtones don't line up like a string's: [ratio to the lowest, loudness, seconds to die away]. */
const GONG_PARTIALS: [number, number, number][] = [
  [1, 0.8, 7],
  [1.51, 0.75, 5.5],
  [2.13, 0.65, 4.6],
  [2.66, 0.55, 3.8],
  [3.19, 0.45, 3.1],
  [3.84, 0.38, 2.5],
  [4.48, 0.3, 2],
  [5.27, 0.22, 1.6],
  [6.35, 0.16, 1.2],
  [7.61, 0.1, 0.9],
  [9.08, 0.07, 0.6],
];

/** Short, and not the same shape: a rise, a major third, two low notes down. Square is quieter so it doesn't shout. */
const ALERTS: Record<AlertKind, { freq: number; type: OscillatorType; at: number; len: number; gain: number }[]> = {
  needs_input: [
    { freq: 784, type: 'sine', at: 0, len: 0.09, gain: 0.22 },
    { freq: 1175, type: 'sine', at: 0.1, len: 0.11, gain: 0.2 },
  ],
  done: [
    { freq: 659, type: 'triangle', at: 0, len: 0.1, gain: 0.24 },
    { freq: 880, type: 'triangle', at: 0.11, len: 0.14, gain: 0.22 },
  ],
  error: [
    { freq: 392, type: 'square', at: 0, len: 0.08, gain: 0.08 },
    { freq: 247, type: 'square', at: 0.1, len: 0.12, gain: 0.07 },
  ],
};

function playKey(kit: SynthKit, t: Typist, when: number, kind: 'key' | 'space' | 'enter' | 'mouse') {
  const b = kit.buf;
  const buf = kind === 'key' ? pick(b.keys) : kind === 'mouse' ? b.mouse : pick(b.spaces);
  const gain = kind === 'enter' ? 0.55 : kind === 'space' ? 0.4 : kind === 'mouse' ? 0.3 : rand(0.24, 0.34);
  playBuffer(kit, buf, { gain, rate: rand(0.93, 1.07), when, dest: t.panner! });
  kit.count(kind);
}

export function scheduleTyping(kit: SynthKit, typists: Iterable<Typist>, now: number) {
  // Schedule a little ahead on the audio clock so the rhythm doesn't wobble with the frame rate.
  const horizon = now + 0.12;
  for (const t of typists) {
    if (!t.on) continue;
    if (!t.panner) {
      t.panner = createPanner(kit.ctx, { x: t.x, y: 0.9, z: t.z }, 1.2, 1.3);
      t.panner.connect(kit.ambience);
    }
    // Just started, or fell behind while the tab was hidden: begin again shortly.
    if (t.next < now - 0.25) {
      t.next = now + rand(0.05, 0.8);
      t.left = 0;
    }
    while (t.next < horizon) {
      const when = t.next;
      if (t.left === 0) {
        t.left = randInt(6, 36);
        t.word = randInt(2, 8);
        // Now and then they click around before typing again.
        if (Math.random() < 0.3) {
          playKey(kit, t, when, 'mouse');
          if (Math.random() < 0.5) playKey(kit, t, when + rand(0.1, 0.16), 'mouse');
          t.next = when + rand(0.4, 1.2);
          continue;
        }
      }
      t.left--;
      if (t.left === 0) {
        // End of a burst: often Enter, then a pause to read or think.
        playKey(kit, t, when, Math.random() < 0.4 ? 'enter' : 'key');
        t.next = when + (Math.random() < 0.15 ? rand(4, 9) : rand(0.6, 3));
      } else if (--t.word <= 0) {
        playKey(kit, t, when, 'space');
        t.word = randInt(2, 8);
        t.next = when + rand(0.1, 0.22);
      } else {
        playKey(kit, t, when, 'key');
        t.next = when + rand(0.065, 0.16);
      }
    }
  }
}

export function playPaper(kit: SynthKit) {
  playBuffer(kit, kit.buf.rustle, { gain: 0.5, rate: rand(1.1, 1.3) });
  kit.count('paper');
}

export function playRung(kit: SynthKit, soft = false) {
  kit.count('rung');
  const t0 = kit.ctx.currentTime + 0.005;
  const f = rand(820, 980) * (soft ? 0.7 : 1);
  blip(kit.ctx, kit.ambience, t0, f, 0.97, 0.12, soft ? 0.05 : 0.08);
  blip(kit.ctx, kit.ambience, t0, f * 2.71, 0.98, 0.06, 0.03);
  playBuffer(kit, pick(kit.buf.steps), { gain: 0.12, rate: rand(1.6, 1.9) });
}

export function playHatch(kit: SynthKit, at: Pos, open: boolean) {
  const { ctx } = kit;
  kit.count(open ? 'hatchOpen' : 'hatchShut');
  const out = createPanner(ctx, at, 2, 1.1);
  out.connect(kit.ambience);
  const t0 = ctx.currentTime + 0.01;
  if (open) {
    // A creaky hinge: a rough, wavering squeak.
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(420, t0);
    o.frequency.linearRampToValueAtTime(640, t0 + 0.18);
    o.frequency.linearRampToValueAtTime(380, t0 + 0.36);
    const wobble = ctx.createOscillator();
    wobble.frequency.value = 23;
    const depth = ctx.createGain();
    depth.gain.value = 40;
    wobble.connect(depth).connect(o.frequency);
    const g = ctx.createGain();
    envelope(g.gain, t0, [
      [0.04, 0.05],
      [0.3, 0.04],
      [0.4, 0],
    ]);
    o.connect(biquad(ctx, 'bandpass', 1400, 2.5))
      .connect(g)
      .connect(out);
    for (const n of [o, wobble]) {
      n.start(t0);
      n.stop(t0 + 0.45);
    }
  } else playBuffer(kit, pick(kit.buf.steps), { gain: 0.5, rate: 0.62, dest: out });
}

export function playBonk(kit: SynthKit) {
  kit.count('bonk');
  playBuffer(kit, pick(kit.buf.steps), { gain: 0.35, rate: 0.5 });
  blip(kit.ctx, kit.ambience, kit.ctx.currentTime + 0.01, 180, 0.6, 0.18, 0.12);
}

/** Where your ears are: in the office, where thunder is muffled by the glass, in the garage, or out in it. */
function listenerZone(listener: Listener): 'office' | 'garage' | 'out' {
  const { x, y, z } = listener;
  const under = (m: number) => x > FLOOR.minX - m && x < FLOOR.maxX + m && z > FLOOR.minZ - m && z < FLOOR.maxZ + m;
  if (under(0) && y > -0.5) return 'office';
  return under(0.3) ? 'garage' : 'out';
}

export function playThunder(kit: SynthKit, listener: Listener, delay: number, loud: number) {
  const { ctx } = kit;
  if (ctx.state !== 'running') return;
  kit.count('thunder');
  const t0 = ctx.currentTime + delay;
  const peak = 0.45 * loud * (listenerZone(listener) === 'office' ? 0.6 : 1);
  const src = createNoise(ctx, kit.buf.brown, true);
  const tone = biquad(ctx, 'lowpass', 700, 0.7);
  tone.frequency.setValueAtTime(700, t0);
  tone.frequency.exponentialRampToValueAtTime(110, t0 + 3.5);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + 0.08 + (1 - loud) * 0.5);
  g.gain.exponentialRampToValueAtTime(peak * 0.35, t0 + 1.3);
  g.gain.exponentialRampToValueAtTime(peak * 0.6, t0 + 1.9);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + 4 + loud * 2.5);
  src.connect(tone).connect(g).connect(kit.ambience);
  src.start(t0, rand(0, 5));
  src.stop(t0 + 7);
  if (delay < 1) {
    const crack = createNoise(ctx, kit.buf.white);
    const cg = ctx.createGain();
    envelope(cg.gain, t0, [
      [0.01, peak * 0.5],
      [0.25, 0],
    ]);
    crack
      .connect(biquad(ctx, 'bandpass', 1800, 0.6))
      .connect(cg)
      .connect(kit.ambience);
    crack.start(t0);
    crack.stop(t0 + 0.3);
  }
}

export function playGong(kit: SynthKit, alertsBus: AudioNode, why: GongWhy) {
  const { ctx } = kit;
  if (ctx.state === 'suspended') void ctx.resume();
  kit.count(`gong.${why}`);
  // Someone banging it is the room; a merge is news for the whole floor (and from another tab too,
  // like the dings), so it carries further.
  const out = why === 'hit' ? createPanner(ctx, GONG_AT, 4, 0.6) : createPanner(ctx, GONG_AT, 8, 0.45);
  out.connect(why === 'hit' ? kit.ambience : alertsBus);
  const t0 = ctx.currentTime + 0.03;
  strikeGong(kit, out, t0, why === 'merged' ? 1 : rand(0.6, 0.8));
}

/** One stroke of the mallet: a felt thump, the metal ringing, and a bright wash that blooms after. */
function strikeGong(kit: SynthKit, out: AudioNode, t0: number, strength: number) {
  const { ctx } = kit;
  const f0 = 118 * rand(0.98, 1.02);
  const ring = ctx.createGain();
  ring.gain.value = 0.3 * strength;
  ring.connect(out);
  const long = 0.6 + 0.4 * strength;
  for (const [ratio, amp, decay] of GONG_PARTIALS) {
    const f = f0 * ratio;
    const end = t0 + decay * long;
    // Two of each a few cents apart, so the tone shimmers as it rings.
    for (const cents of [-1, 1]) {
      const o = ctx.createOscillator();
      // Struck hard, a gong starts a touch sharp and settles.
      o.frequency.setValueAtTime(f * (1 + 0.012 * strength), t0);
      o.frequency.exponentialRampToValueAtTime(f, t0 + 1.2);
      o.detune.value = cents * rand(2, 5);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(amp * 0.5, t0 + 0.01 + ratio * 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, end);
      o.connect(g).connect(ring);
      o.start(t0);
      o.stop(end + 0.05);
    }
  }
  const thump = createNoise(ctx, kit.buf.white);
  const thumpG = ctx.createGain();
  thumpG.gain.setValueAtTime(0.0001, t0);
  thumpG.gain.exponentialRampToValueAtTime(0.45 * strength, t0 + 0.005);
  thumpG.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
  thump
    .connect(biquad(ctx, 'lowpass', 420, 0.8))
    .connect(thumpG)
    .connect(out);
  thump.start(t0);
  thump.stop(t0 + 0.15);
  const wash = createNoise(ctx, kit.buf.white, true);
  const washG = ctx.createGain();
  washG.gain.setValueAtTime(0, t0);
  washG.gain.linearRampToValueAtTime(0.03 * strength, t0 + 0.45);
  washG.gain.exponentialRampToValueAtTime(0.0001, t0 + 3.5 * long);
  wash
    .connect(biquad(ctx, 'bandpass', 3200, 1.2))
    .connect(washG)
    .connect(out);
  wash.start(t0);
  wash.stop(t0 + 3.5 * long + 0.05);
}

export function playAlertTone(ctx: AudioContext, kind: AlertKind, dest: AudioNode, at?: number) {
  if (ctx.state === 'suspended') void ctx.resume();
  const base = at ?? ctx.currentTime;
  for (const n of ALERTS[kind]) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = n.type;
    o.frequency.value = n.freq;
    const t0 = base + n.at;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(n.gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.len);
    o.connect(g).connect(dest);
    o.start(t0);
    o.stop(t0 + n.len + 0.02);
  }
}
