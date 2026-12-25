import { JUKEBOX } from '../../shared/layout';
import type { SynthKit } from './types';
import { biquad, blip, click, createPanner, noiseBurst, panTo, pick, playBuffer, rand, sample, swish } from './utils';

/** Everything around a concert but the concert: the ticket, the doors, the house lights, the count, the way home. */
export type DoorCue = 'print' | 'punch' | 'dark' | 'bank' | 'count' | 'close' | 'home' | 'tear';

const AT = { x: JUKEBOX.x, y: 1.2, z: JUKEBOX.z };
/** B flat, the key both songs are in, two octaves under the staff. */
const ROOT = 58.27;

/** Two bars of the band as they are through a wall: the kick, a bass that answers it, and a full house. */
function through(ctx: BaseAudioContext, beat: number) {
  const line = [1, 1, 1.5, 1, 1.2, 1.2, 0.9, 0.9];
  let [low, crowd] = [0, 0];
  return sample(
    ctx,
    beat * 8,
    (t) => {
      const n = Math.floor(t / beat);
      const into = t - n * beat;
      const off = into - beat / 2;
      low += (Math.random() * 2 - 1 - low) * 0.05;
      crowd += (low - crowd) * 0.2;
      const kick = Math.sin(2 * Math.PI * (46 * into + 3.4 * (1 - Math.exp(-into * 26)))) * Math.exp(-into * 11);
      const bass = off > 0 ? Math.tanh(2.2 * Math.sin(2 * Math.PI * ROOT * line[n] * t)) * Math.min(1, off / 0.012) * Math.exp(-off * 7) : 0;
      return kick + 0.42 * bass + 0.7 * crowd * (0.7 + 0.3 * Math.sin(2 * Math.PI * (t / (beat * 8))));
    },
    0.85,
  );
}

/** Keeps every one of them under the loudest chorus, as heard from a step in front of the jukebox. */
const LEVEL: Record<DoorCue, number> = { print: 1, punch: 0.56, dark: 0.45, bank: 0.5, count: 0.7, close: 0.75, home: 0.6, tear: 0.45 };

type Wall = { source: AudioBufferSourceNode; tone: BiquadFilterNode; level: GainNode };

export function doorSounds(kit: SynthKit) {
  const { ctx } = kit;
  const bus = ctx.createGain();
  bus.connect(kit.ambience);
  let wall: Wall | null = null;
  const thump = ({ ambience }: SynthKit, at: number, from: number, gain: number) => blip(ctx, ambience, at, from, 0.36, 0.2, gain);

  const PLAY: Record<DoorCue, (kit: SynthKit) => void> = {
    print(kit) {
      const t0 = ctx.currentTime;
      for (let i = 0; i < 5; i++) noiseBurst(kit, { type: 'bandpass', freq: 2600 + 260 * (i % 2), q: 2.4, t0: t0 + i * 0.034, stop: 0.03, env: [0.002, 0.12, 0.022, 0], offset: rand(0, 4) });
      blip(ctx, kit.ambience, t0, 142, 1.05, 0.18, 0.03, 'sawtooth');
    },
    punch(kit) {
      const t0 = ctx.currentTime;
      click(kit, t0, 1500, 0.3);
      thump(kit, t0 + 0.012, 190, 0.5);
      click(kit, t0 + 0.11, 2400, 0.16);
    },
    dark(kit) {
      const t0 = ctx.currentTime;
      // A big switch, whatever was humming on it, and then everybody who has been waiting for this.
      click(kit, t0, 520, 0.4);
      thump(kit, t0, 130, 0.9);
      blip(ctx, kit.ambience, t0 + 0.04, 118, 0.42, 0.9, 0.12, 'sawtooth');
      noiseBurst(kit, { type: 'bandpass', freq: 780, q: 0.45, freqEnd: [1250, 1.1, 'lin'], t0: t0 + 0.12, stop: 3.1, env: [0.55, 0.2, 1.4, 0.13, 2.95, 0], offset: rand(0, 2) });
      for (let i = 0; i < 34; i++) {
        const side = rand(-1, 1);
        const out = createPanner(ctx, { x: AT.x - rand(1, 9), y: 1.4, z: AT.z + side * 7 }, 3, 0.7);
        out.connect(kit.ambience);
        const f = rand(420, 1250);
        const at = t0 + 0.12 + rand(0, 1) ** 1.6 * 1.9;
        // Droids whoop in two halves: up, and a little further up.
        blip(ctx, out, at, f, rand(1.25, 1.6), rand(0.12, 0.2), rand(0.03, 0.065), i % 3 ? 'triangle' : 'square');
        blip(ctx, out, at + rand(0.14, 0.2), f * 1.5, rand(1.05, 1.35), rand(0.14, 0.3), rand(0.03, 0.06), 'triangle');
      }
    },
    bank(kit) {
      const t0 = ctx.currentTime;
      // One more row of lamps lets go, and the light leaves the room.
      click(kit, t0, 430, 0.3);
      thump(kit, t0, 96, 0.6);
      noiseBurst(kit, { type: 'bandpass', freq: 620, q: 0.7, freqEnd: [1700, 0.34, 'exp'], t0, stop: 0.4, env: [0.03, 0.22, 0.36, 0], offset: rand(0, 3) });
    },
    count(kit) {
      const t0 = ctx.currentTime;
      blip(ctx, kit.ambience, t0, 2350, 0.97, 0.05, 0.3, 'triangle');
      noiseBurst(kit, { type: 'bandpass', freq: 3300, q: 1.6, t0, stop: 0.05, env: [0.001, 0.4, 0.03, 0], offset: rand(0, 4) });
      thump(kit, t0, 120, 0.42);
      // Somebody they know turns up on every number.
      const out = createPanner(ctx, { x: AT.x - rand(1, 2.5), y: 1.2, z: AT.z + (rand(0, 1) < 0.5 ? -2 : 2) }, 3, 0.7);
      out.connect(kit.ambience);
      const f = rand(560, 900);
      blip(ctx, out, t0 + 0.05, f, 1.5, 0.12, 0.09, 'triangle');
      blip(ctx, out, t0 + 0.19, f * 1.5, 1.2, 0.16, 0.08, 'triangle');
    },
    close(kit) {
      const t0 = ctx.currentTime;
      noiseBurst(kit, { type: 'bandpass', freq: 260, q: 0.8, freqEnd: [1900, 1.1, 'exp'], t0, stop: 1.35, env: [1, 0.3, 1.3, 0], offset: rand(0, 3) });
      swish(kit, t0 + 1.12, 0.5, 1500, 360, 0.26, 0.9);
    },
    home(kit) {
      const t0 = ctx.currentTime;
      const out = panTo(kit, AT, 4, 0.8);
      // It drops back into the slot, and the machine rings with it.
      click(kit, t0, 700, 0.24);
      thump(kit, t0, 160, 0.6);
      for (const [i, ratio] of [2, 3, 4, 5.04, 8].entries()) blip(ctx, out, t0 + 0.05 + i * 0.055, ROOT * 4 * ratio, 0.998, 1.5 - 0.12 * i, 0.15 / (1 + 0.4 * i));
    },
    tear(kit) {
      const t0 = ctx.currentTime;
      for (let i = 0; i < 9; i++) noiseBurst(kit, { type: 'highpass', freq: rand(1800, 3400), q: 0.7, t0: t0 + i * 0.026, stop: 0.04, env: [0.002, rand(0.1, 0.26), 0.03, 0], offset: rand(0, 4) });
      playBuffer(kit, kit.buf.rustle, { gain: 0.3, rate: 1.5, when: t0 + 0.06 });
      playBuffer(kit, pick(kit.buf.spaces), { gain: 0.2, rate: 0.8, when: t0 + 0.3 });
    },
  };

  return {
    stop() {
      wall?.source.stop();
      wall = null;
      bus.disconnect();
    },
    play(cue: DoorCue) {
      kit.count(`concert.${cue}`);
      const ambience = ctx.createGain();
      ambience.gain.value = LEVEL[cue];
      ambience.connect(bus);
      PLAY[cue]({ ...kit, ambience });
    },
    /** The band behind the doors, louder and clearer the nearer they are to opening. Null once they are. */
    behind(ready: number | null, beat: number) {
      const now = ctx.currentTime;
      if (ready === null) {
        if (!wall) return;
        const { source, level } = wall;
        wall = null;
        level.gain.setTargetAtTime(0, now, 0.09);
        source.stop(now + 0.7);
        return;
      }
      if (!wall) {
        const source = Object.assign(ctx.createBufferSource(), { buffer: through(ctx, beat), loop: true });
        const tone = biquad(ctx, 'lowpass', 90, 0.8);
        const level = ctx.createGain();
        level.gain.value = 0;
        source
          .connect(tone)
          .connect(level)
          .connect(panTo(kit, AT, 2.2, 1.3, bus));
        source.start(now);
        kit.count('concert.behind');
        wall = { source, tone, level };
      }
      wall.tone.frequency.setTargetAtTime(90 + 330 * ready * ready, now, 0.3);
      wall.level.gain.setTargetAtTime(0.064 + 0.176 * ready, now, 0.4);
    },
  };
}
export type DoorSounds = ReturnType<typeof doorSounds>;
