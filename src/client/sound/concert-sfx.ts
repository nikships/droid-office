import type { ConcertId } from '../ui/concert';
import type { Footing } from '../world/concert/venue';
import type { Baked, Order } from './concert/baker';
import { EVERYDAY, type Kind, KINDS, type Sound } from './concert/kinds';
import { quiet } from './concert/quiet';
import { OCTAVE, up } from './concert/scale';
import type { SynthKit } from './types';
import { biquad, createNoise, rand } from './utils';

/** Notes that follow each other this closely climb the scale, up to so many of them. */
const RUN_ON = 1.1;
const CLIMB = 10;
/** Whatever comes again and again steps back: how much for each one before it, and the seconds until that is forgotten. */
const STEPS_BACK = 0.2;
const FORGETS = 2;
/** Sounds that can be heard at once. Past that, the one nearest its end makes room. */
const VOICES = 28;
/** Seconds a hush takes to shut everything up. Less than this clicks. */
const HUSH = 0.05;
/** How far the small sounds step back for a big one, and for how many seconds. */
const YIELD = 0.5;
const YIELDS = 0.45;

type Where = {
  /** -1 left to 1 right. */
  pan?: number;
  /** How far away it is, in owner's sizes. */
  far?: number;
};
type Voice = { gain: GainNode; tone: BiquadFilterNode; pan: StereoPannerNode; source: AudioBufferSourceNode | null; ends: number };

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
    blow(rush: number, from: number, under: number) {
      const t = ctx.currentTime;
      for (const { tone, loud, side } of ears) {
        const gust = 0.8 + 0.2 * Math.sin(t * 1.9 + side + 2 * Math.sin(t * 0.8 + side * 2));
        loud.gain.setTargetAtTime(0.034 * under * rush * gust * (1 + 0.45 * from * side), t, 0.09);
        tone.frequency.setTargetAtTime((300 + 650 * rush) * (0.9 + 0.1 * gust), t, 0.12);
      }
      weight.gain.setTargetAtTime(0.09 * under * rush, t, 0.14);
      body.frequency.setTargetAtTime(120 + 240 * rush, t, 0.14);
    },
    hush() {
      for (const { gain } of [weight, ...ears.map(({ loud }) => loud)]) void (gain.cancelScheduledValues(ctx.currentTime), gain.setTargetAtTime(0, ctx.currentTime, HUSH / 4));
    },
    stop() {
      for (const noise of [...ears.map((ear) => ear.noise), rumble]) noise.stop();
    },
  };
}

/**
 * What is heard of a show over its song. Every sound is made while the show is built, so that playing one only starts
 * it. Everything goes out through the office's own volume and mute.
 */
export function concertSounds(office: SynthKit) {
  const { ctx } = office;
  const [small, big, all] = [ctx.createGain(), ctx.createGain(), biquad(ctx, 'lowpass', 20000, 0.5)];
  void (small.connect(all), big.connect(all), all.connect(office.ambience));
  const voices: Voice[] = Array.from({ length: VOICES }, () => {
    const [gain, tone, pan] = [ctx.createGain(), biquad(ctx, 'lowpass', 20000, 0.5), ctx.createStereoPanner()];
    tone.connect(gain).connect(pan);
    return { gain, tone, pan, source: null, ends: 0 };
  });
  const takes = new Map<string, AudioBuffer[]>();
  const last = new Map<string, { at: number; which: number; crowd: number }>();
  let song: ConcertId = 'bliss';
  let foot = 1;
  let climbed = 0;
  let wind: ReturnType<typeof gale> | null = null;
  /** The wind has been let down. Letting it down again, gently, would undo a hush. */
  let calm = true;
  let baker: Worker | null = null;

  /** What the small sounds and the wind are turned down by, to stay under the song where it holds back. */
  const under = (time: number) => 10 ** (-quiet(song, time) / 20);
  const free = (now: number) => voices.reduce((best, voice) => (best.ends <= now || best.ends <= voice.ends ? best : voice));

  function hush() {
    const now = ctx.currentTime;
    small.gain.cancelScheduledValues(now);
    small.gain.setTargetAtTime(1, now, HUSH / 5);
    for (const voice of voices) {
      const { source } = voice;
      if (!source) continue;
      if (voice.ends <= now) {
        voice.source = null;
        continue;
      }
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setTargetAtTime(0, now, HUSH / 5);
      // A new sound can steal this voice before the fade has finished.
      source.onended = () => {
        if (voice.source === source) voice.source = null;
      };
      voice.ends = Math.min(voice.ends, now + HUSH);
      source.stop(voice.ends);
    }
    wind?.hush();
    calm = true;
    last.clear();
  }

  /** They are home, or never went. Lets go of everything that was made for the show. */
  function clear() {
    hush();
    baker?.terminate();
    wind?.stop();
    void ((baker = null), (wind = null));
    takes.clear();
  }

  return {
    /** Makes what a show needs, and is done when all of it is there. A show whose sounds can't be made goes on without them. */
    ready(show: ConcertId, signal: AbortSignal): Promise<void> {
      baker?.terminate();
      takes.clear();
      song = show;
      wind ??= gale(office, small);
      const worker = new Worker(new URL('./concert/baker.ts', import.meta.url), { type: 'module' });
      baker = worker;
      return new Promise((resolve) => {
        const done = () => void (worker.terminate(), resolve());
        signal.addEventListener('abort', () => void (clear(), resolve()), { once: true });
        worker.onerror = ({ message }) => void (console.warn('concert: no sounds', message), done());
        worker.onmessage = ({ data }: MessageEvent<Baked | null>) => {
          if (!data) return done();
          const { part, l, r } = data;
          const buffer = ctx.createBuffer(2, l.length, ctx.sampleRate);
          void (buffer.copyToChannel(l, 0), buffer.copyToChannel(r, 1));
          const key = part.footing ? `${part.kind}.${part.footing}` : part.kind;
          const made = takes.get(key) ?? [];
          made[part.which] = buffer;
          takes.set(key, made);
        };
        worker.postMessage({ show, rate: ctx.sampleRate } satisfies Order);
      });
    },
    /** `strength` is 0 to 1, and a little over for something out of all proportion. `time` is the song's. */
    play(kind: Sound, time: number, strength = 1, footing: Footing = 'floor', { pan, far = 0 }: Where = {}) {
      const now = ctx.currentTime;
      const { gap, sings, hero, inner, lead = 0, carries = 8 }: Kind = KINDS[kind];
      const made = takes.get(`${kind}.${footing}`) ?? takes.get(kind);
      const before = last.get(kind);
      const since = now - (before?.at ?? -Infinity);
      const s = Math.max(0, Math.min(1.4, strength));
      if (!made || ctx.state !== 'running' || since < gap || s <= 0.02) return;
      if (sings) climbed = since < RUN_ON ? Math.min(CLIMB, climbed + 1) : 0;
      if (kind === 'step') foot = -foot;
      // Never the same one twice running.
      const which = sings ? Math.min(made.length - 1, Math.floor(climbed / OCTAVE)) : ((before?.which ?? 0) + 1 + Math.floor(Math.random() * Math.max(1, made.length - 1))) % made.length;
      const crowd = before ? (before.crowd + 1) * Math.exp(-since / FORGETS) : 0;
      last.set(kind, { at: now, which, crowd });
      office.count(`concert.${kind}`);

      const speed = sings ? up(climbed - which * OCTAVE) : 1;
      const near = 1 / (1 + (far / carries) ** 2);
      const voice = free(now);
      voice.source?.stop(now);
      const source = ctx.createBufferSource();
      void ((source.buffer = made[which]), (source.playbackRate.value = speed), source.connect(voice.tone));
      void (voice.pan.disconnect(), voice.pan.connect(inner ? office.ambience : hero ? big : small));
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setValueAtTime((s ** 0.55 * near * (kind in EVERYDAY ? under(time) : 1)) / (1 + (hero ? 0 : STEPS_BACK * crowd)), now);
      // Whatever is gentle or far away has lost its edge.
      voice.tone.frequency.setValueAtTime(Math.min(20000, 3200 + 17000 * Math.min(1, s) * near), now);
      voice.pan.pan.setValueAtTime(pan ?? (kind === 'step' ? foot * 0.16 : rand(-0.12, 0.12)), now);
      source.start(now);
      voice.source = source;
      voice.ends = now + made[which].duration / speed;
      if (!hero) return;
      small.gain.setTargetAtTime(YIELD, now + lead, 0.015);
      small.gain.setTargetAtTime(1, now + lead + YIELDS, 0.2);
    },
    /** Air going past the ears, 0 to 1. `from` is -1 when it comes from the left and 1 from the right. `time` is the song's. Call it every frame. */
    blow(rush: number, time: number, from = 0) {
      const still = rush < 0.001;
      if (still && calm) return;
      calm = still;
      wind?.blow(rush, from, under(time));
    },
    /** How much is between them and all of it: 0 open air, 1 under water or behind thick glass. */
    muffle(much: number) {
      all.frequency.setTargetAtTime(20000 * (420 / 20000) ** Math.max(0, Math.min(1, much)), ctx.currentTime, 0.05);
    },
    /** Shuts everything up at once, tails and all. */
    hush,
    clear,
  };
}
export type ConcertSounds = ReturnType<typeof concertSounds>;
