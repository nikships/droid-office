import type { GunCue } from '../world/gun-motion';
import type { WandCue } from '../world/wand-motion';
import type { Pos, SynthKit } from './types';
import { biquad, blip, click, createNoise, createPanner, envelope, pick, playBuffer, rand, shimmer, swish } from './utils';

/** A held charge, through the usual volume bus. Canceling fades and stops every voice. */
export function playSidearmCharge(kit: SynthKit, wand: boolean): () => void {
  const { ctx } = kit;
  kit.count(wand ? 'wandChargeHold' : 'gunChargeHold');
  const bus = ctx.createGain();
  const now = ctx.currentTime;
  bus.gain.setValueAtTime(0, now);
  bus.gain.linearRampToValueAtTime(1, now + 0.08);
  bus.connect(kit.ambience);
  const voices: AudioScheduledSourceNode[] = [];
  for (const ratio of [1, wand ? 2.005 : 1.012]) {
    const tone = ctx.createOscillator();
    tone.type = wand ? 'sine' : 'triangle';
    tone.frequency.setValueAtTime((wand ? 220 : 65) * ratio, now);
    tone.frequency.exponentialRampToValueAtTime((wand ? 880 : 130) * ratio, now + 0.63);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.012, now);
    gain.gain.linearRampToValueAtTime(wand ? 0.045 : 0.035, now + 0.63);
    tone.connect(gain).connect(bus);
    tone.start(now);
    // A safety cap also frees audio if the page disappears without delivering a release.
    tone.stop(now + 30);
    voices.push(tone);
  }
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    bus.gain.cancelScheduledValues(ctx.currentTime);
    bus.gain.setValueAtTime(bus.gain.value, ctx.currentTime);
    bus.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.035);
    for (const voice of voices) voice.stop(ctx.currentTime + 0.04);
  };
}

/** A normal crack, or a heavy round's dry attack, pressure slap, sub-bass body and steel tail. */
export function playGunshot(kit: SynthKit, superShot = false) {
  const { ctx } = kit;
  if (ctx.state === 'suspended') void ctx.resume();
  kit.count(superShot ? 'gunSuperShot' : 'gunshot');
  const t0 = ctx.currentTime + 0.005;
  // The crack: white noise through a wide band, gone in a blink.
  const crack = createNoise(ctx, kit.buf.white);
  const cg = ctx.createGain();
  envelope(cg.gain, t0, [
    [superShot ? 0.002 : 0.008, superShot ? 0.75 : 0.9],
    [0.09, superShot ? 0.3 : 0.25],
    [superShot ? 0.22 : 0.3, 0],
  ]);
  crack
    .connect(biquad(ctx, 'bandpass', superShot ? 1100 : 1600, 0.5))
    .connect(cg)
    .connect(kit.ambience);
  crack.start(t0);
  crack.stop(t0 + 0.35);
  // The boom under it: low noise swelling and rolling off.
  const boom = createNoise(ctx, kit.buf.brown, true);
  const tone = biquad(ctx, 'lowpass', 420, 0.6);
  tone.frequency.setValueAtTime(superShot ? 300 : 420, t0);
  tone.frequency.exponentialRampToValueAtTime(superShot ? 55 : 90, t0 + (superShot ? 0.7 : 0.5));
  const bg = ctx.createGain();
  bg.gain.setValueAtTime(0.0001, t0);
  bg.gain.exponentialRampToValueAtTime(superShot ? 0.8 : 0.7, t0 + 0.015);
  bg.gain.exponentialRampToValueAtTime(0.0001, t0 + (superShot ? 0.95 : 0.7));
  boom.connect(tone).connect(bg).connect(kit.ambience);
  boom.start(t0);
  boom.stop(t0 + (superShot ? 1 : 0.75));
  if (superShot) {
    // Not two reports: a single pressure front followed by the barrel/frame ringing down.
    blip(ctx, kit.ambience, t0, 92, 0.42, 0.38, 0.22, 'sine');
    swish(kit, t0 + 0.025, 0.08, 1800, 420, 0.2, 0.6);
    blip(ctx, kit.ambience, t0 + 0.04, 2140, 0.94, 0.22, 0.025, 'triangle');
    click(kit, t0 + 0.26, 2600, 0.07);
  }
}

/**
 * The gun's moves (world/gun-motion.ts): out of the leather and into it, spins whirring past,
 * the slap of a catch, the hammer back, the cylinder swinging out, ratcheting round and slammed
 * shut, a breath over the muzzle. All yours, so none of it is positional.
 */
export function playGunCue(kit: SynthKit, cue: GunCue) {
  const { ctx } = kit;
  if (ctx.state === 'suspended') void ctx.resume();
  const t0 = ctx.currentTime + 0.005;
  switch (cue) {
    case 'draw':
      // Steel sliding out of leather: a rising swish over a low creak.
      kit.count('gunDraw');
      swish(kit, t0, 0.2, 500, 2600, 0.22, 1.1);
      playBuffer(kit, pick(kit.buf.steps), { gain: 0.3, rate: 1.6, when: t0 });
      break;
    case 'holster':
      // Back into the leather: a falling swish and a soft, heavy slap.
      kit.count('gunHolster');
      swish(kit, t0 - 0.08, 0.14, 2200, 600, 0.12, 1.1);
      playBuffer(kit, pick(kit.buf.steps), { gain: 0.5, rate: 0.9, when: t0 });
      click(kit, t0 + 0.03, 1900, 0.05);
      break;
    case 'whoosh':
      kit.count('gunWhoosh');
      swish(kit, t0, 0.15, rand(700, 1000), rand(1500, 2100), 0.2, 2.2);
      break;
    case 'swap':
      kit.count('gunSwap');
      swish(kit, t0, 0.09, 1800, 700, 0.16, 1.4);
      playBuffer(kit, kit.buf.rustle, { gain: 0.18, rate: 2.4, when: t0 });
      break;
    case 'catch': {
      // The grip landing in a gloved palm.
      kit.count('gunCatch');
      playBuffer(kit, pick(kit.buf.steps), { gain: 0.55, rate: 1.9, when: t0 });
      const slap = createNoise(ctx, kit.buf.white);
      const g = ctx.createGain();
      envelope(g.gain, t0, [
        [0.003, 0.28],
        [0.04, 0],
      ]);
      slap
        .connect(biquad(ctx, 'bandpass', 1300, 0.9))
        .connect(g)
        .connect(kit.ambience);
      slap.start(t0);
      slap.stop(t0 + 0.06);
      break;
    }
    case 'cock':
      // The hammer back, then the cylinder locking on a chamber.
      kit.count('gunCock');
      click(kit, t0, 3300, 0.07);
      click(kit, t0 + 0.075, 2400, 0.12);
      break;
    case 'handle':
      kit.count('gunHandle');
      playBuffer(kit, kit.buf.rustle, { gain: 0.22, rate: rand(1.4, 1.7), when: t0 });
      break;
    case 'open':
      // The crane unlatching and the cylinder falling out against its stop, ringing a little.
      kit.count('gunOpen');
      click(kit, t0, 2800, 0.08);
      click(kit, t0 + 0.06, 2100, 0.1);
      blip(ctx, kit.ambience, t0 + 0.06, 1750, 0.99, 0.28, 0.025, 'triangle');
      break;
    case 'ratchet': {
      // The pawl ticking past each chamber, slowing as the cylinder runs down.
      kit.count('gunRatchet');
      let at = t0;
      let gap = 0.032;
      for (let i = 0; at < t0 + 1.05 && i < 40; i++) {
        click(kit, at, rand(3600, 4200), 0.05 * Math.max(0.35, 1 - (at - t0) * 0.6));
        at += gap;
        gap *= 1.09;
      }
      break;
    }
    case 'shut':
      // Flicked shut: a hard steel clack with a ring and a thump through the frame.
      kit.count('gunShut');
      click(kit, t0, 2000, 0.2);
      click(kit, t0 + 0.012, 3100, 0.12);
      blip(ctx, kit.ambience, t0, 1380, 0.98, 0.35, 0.05, 'triangle');
      playBuffer(kit, pick(kit.buf.steps), { gain: 0.5, rate: 1.4, when: t0 });
      break;
    case 'blow': {
      // A breath across the muzzle.
      kit.count('gunBlow');
      const breath = createNoise(ctx, kit.buf.white);
      const tone = biquad(ctx, 'bandpass', 650, 0.8);
      tone.frequency.setValueAtTime(650, t0);
      tone.frequency.linearRampToValueAtTime(1050, t0 + 0.45);
      const g = ctx.createGain();
      envelope(g.gain, t0, [
        [0.09, 0.32],
        [0.3, 0.22],
        [0.55, 0],
      ]);
      breath.connect(tone).connect(g).connect(kit.ambience);
      breath.start(t0);
      breath.stop(t0 + 0.6);
      break;
    }
    case 'puff':
      break;
  }
}

/** Your spell: a bright rising zing over a quick run of chimes and a shimmer. Yours, so not positional. */
export function playWandZap(kit: SynthKit) {
  const { ctx } = kit;
  if (ctx.state === 'suspended') void ctx.resume();
  kit.count('wandZap');
  const t0 = ctx.currentTime + 0.005;
  blip(ctx, kit.ambience, t0, 520, 3.2, 0.22, 0.16, 'triangle');
  [1319, 1568, 1976, 2637].forEach((f, i) => blip(ctx, kit.ambience, t0 + 0.04 + i * 0.045, f, 1.01, 0.28, 0.07));
  shimmer(kit, kit.ambience, t0, 0.45, 0.06);
}

/** A spell landing on a worker, from where it hit: a soft "boing" down and a sprinkle of chimes. */
export function playSpellHit(kit: SynthKit, at: Pos, superShot = false) {
  const { ctx } = kit;
  kit.count(superShot ? 'superSpellHit' : 'spellHit');
  const out = createPanner(ctx, at, 3, 0.9);
  out.connect(kit.ambience);
  const t0 = ctx.currentTime + 0.005;
  blip(ctx, out, t0, superShot ? 262 : 880, superShot ? 2 : 0.5, superShot ? 0.55 : 0.3, superShot ? 0.16 : 0.14, superShot ? 'triangle' : 'sine');
  (superShot ? [1047, 1568, 2093] : [2093, 2637, 3136]).forEach((f, i) => blip(ctx, out, t0 + 0.05 + i * 0.06, f, 1, superShot ? 0.6 : 0.22, 0.05));
  shimmer(kit, out, t0, superShot ? 0.85 : 0.5, 0.05);
}

/** A spell fizzling out on a wall or the floor, from where it landed. */
export function playFizzle(kit: SynthKit, at: Pos, superShot = false) {
  const { ctx } = kit;
  kit.count('fizzle');
  const out = createPanner(ctx, at, 3, 0.9);
  out.connect(kit.ambience);
  const t0 = ctx.currentTime + 0.005;
  blip(ctx, out, t0, superShot ? 660 : 1400, superShot ? 0.25 : 0.6, superShot ? 0.35 : 0.16, superShot ? 0.09 : 0.06, 'triangle');
  shimmer(kit, out, t0, superShot ? 0.55 : 0.3, 0.04);
}

/** A worker under the wand's spell drifting off on the floor: a soft bump and a sleepy three-note slide down. */
export function playDoze(kit: SynthKit, at: Pos) {
  const { ctx } = kit;
  kit.count('doze');
  const out = createPanner(ctx, at, 2.5, 1);
  out.connect(kit.ambience);
  const t0 = ctx.currentTime + 0.005;
  playBuffer(kit, pick(kit.buf.steps), { gain: 0.18, rate: 0.6, when: t0, dest: out });
  [784, 659, 523].forEach((f, i) => blip(ctx, out, t0 + 0.12 + i * 0.22, f, 0.97, 0.3, 0.07));
}

/**
 * The wand's moves and spells (world/wand-motion.ts): a hum as the rotor spins up, a bright
 * run on the way out, a falling one on the way back, air for every swing, chimes where the magic
 * happens and a tick per lit segment of the build.
 */
export function playWandCue(kit: SynthKit, cue: WandCue) {
  const { ctx } = kit;
  if (ctx.state === 'suspended') void ctx.resume();
  const t0 = ctx.currentTime + 0.005;
  switch (cue) {
    case 'draw':
      kit.count('wandDraw');
      swish(kit, t0, 0.18, 600, 2400, 0.12, 1.1);
      [1047, 1319, 1568].forEach((f, i) => blip(ctx, kit.ambience, t0 + 0.04 + i * 0.05, f, 1.01, 0.2, 0.05));
      break;
    case 'holster':
      kit.count('wandHolster');
      swish(kit, t0, 0.16, 2200, 700, 0.09, 1.1);
      [1568, 1319, 1047].forEach((f, i) => blip(ctx, kit.ambience, t0 + i * 0.05, f, 0.99, 0.18, 0.045));
      blip(ctx, kit.ambience, t0 + 0.12, 420, 0.4, 0.3, 0.05, 'triangle');
      break;
    case 'whoosh':
      playGunCue(kit, 'whoosh');
      break;
    case 'boot':
      // The rotor spinning up: a soft hum climbing an octave.
      kit.count('wandBoot');
      blip(ctx, kit.ambience, t0, 160, 2, 0.45, 0.06, 'sawtooth');
      blip(ctx, kit.ambience, t0, 320, 2, 0.45, 0.04, 'triangle');
      break;
    case 'ready':
      kit.count('wandReady');
      blip(ctx, kit.ambience, t0, 1760, 1, 0.12, 0.05);
      blip(ctx, kit.ambience, t0 + 0.07, 2637, 1, 0.18, 0.04);
      break;
    case 'charge':
      // Gathering: a glittering run that climbs.
      kit.count('wandCharge');
      for (let i = 0; i < 6; i++) blip(ctx, kit.ambience, t0 + i * 0.04, 880 * 2 ** (i / 4), 1.01, 0.12, 0.03);
      shimmer(kit, kit.ambience, t0, 0.3, 0.03);
      break;
    case 'release':
      playWandZap(kit);
      break;
    case 'superRelease':
      // A firm magical snap with a descending body and a luminous, suspended chord.
      kit.count('wandSuperRelease');
      swish(kit, t0, 0.14, 2800, 650, 0.2, 0.7);
      blip(ctx, kit.ambience, t0, 196, 0.3, 0.22, 0.17, 'triangle');
      [1568, 2093, 3136].forEach((f, i) => blip(ctx, kit.ambience, t0 + 0.025 + i * 0.035, f, 1.005, 0.55 - i * 0.07, 0.045 - i * 0.005));
      shimmer(kit, kit.ambience, t0 + 0.03, 0.65, 0.045);
      break;
    case 'lumos':
      // The tip catching light: a rising bell over a breath of glitter.
      kit.count('wandLumos');
      blip(ctx, kit.ambience, t0, 660, 2, 0.5, 0.08, 'triangle');
      [1319, 1976].forEach((f, i) => blip(ctx, kit.ambience, t0 + 0.08 + i * 0.08, f, 1, 0.6, 0.05));
      shimmer(kit, kit.ambience, t0, 0.7, 0.04);
      break;
    case 'swish':
      kit.count('wandSwish');
      swish(kit, t0, 0.32, 500, 2800, 0.18, 1.6);
      break;
    case 'flick':
      kit.count('wandFlick');
      swish(kit, t0, 0.08, 2600, 5200, 0.16, 2.4);
      blip(ctx, kit.ambience, t0 + 0.03, 1568, 1.5, 0.25, 0.08);
      shimmer(kit, kit.ambience, t0, 0.6, 0.05);
      break;
    case 'spark':
      // A sparkler fizzing: a few tiny crackles at random, over a breath of hiss.
      kit.count('wandSpark');
      for (let i = 0; i < 3; i++) click(kit, t0 + Math.random() * 0.06, rand(3200, 6400), 0.035);
      shimmer(kit, kit.ambience, t0, 0.09, 0.025);
      break;
    case 'confetti':
      // A party popper: a sharp pop, paper rushing out, and a bright little fanfare.
      kit.count('wandConfetti');
      click(kit, t0, 1800, 0.22);
      blip(ctx, kit.ambience, t0, 320, 0.5, 0.08, 0.12, 'triangle');
      swish(kit, t0 + 0.01, 0.4, 3500, 900, 0.1, 0.8);
      [784, 988, 1175, 1568].forEach((f, i) => blip(ctx, kit.ambience, t0 + 0.06 + i * 0.06, f, 1, 0.3, 0.05));
      shimmer(kit, kit.ambience, t0 + 0.1, 0.8, 0.035);
      break;
    case 'tick':
      kit.count('wandTick');
      blip(ctx, kit.ambience, t0, rand(2300, 2500), 1, 0.04, 0.035, 'square');
      break;
    case 'done':
      // The build passing: a bright major arpeggio.
      kit.count('wandDone');
      [1047, 1319, 1568, 2093].forEach((f, i) => blip(ctx, kit.ambience, t0 + i * 0.07, f, 1, 0.35, 0.06));
      shimmer(kit, kit.ambience, t0 + 0.2, 0.6, 0.04);
      break;
  }
}

/** A body landing on the floorboards, from where it fell. */
export function playThud(kit: SynthKit, at: Pos) {
  const { ctx } = kit;
  kit.count('thud');
  const out = createPanner(ctx, at, 2.5, 1);
  out.connect(kit.ambience);
  const t0 = ctx.currentTime + 0.005;
  const n = createNoise(ctx, kit.buf.brown);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(0.6, t0 + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.3);
  n.connect(biquad(ctx, 'lowpass', 260, 0.7))
    .connect(g)
    .connect(out);
  n.start(t0);
  n.stop(t0 + 0.35);
  playBuffer(kit, pick(kit.buf.steps), { gain: 0.3, rate: 0.55, when: t0, dest: out });
}

/** A bullet striking a worker, from where it went in: a short wet smack over a dull thump. */
export function playHit(kit: SynthKit, at: Pos) {
  const { ctx } = kit;
  kit.count('hit');
  const out = createPanner(ctx, at, 3, 0.9);
  out.connect(kit.ambience);
  const t0 = ctx.currentTime + 0.005;
  const smack = createNoise(ctx, kit.buf.white);
  const sg = ctx.createGain();
  envelope(sg.gain, t0, [
    [0.004, 0.55],
    [0.04, 0.12],
    [0.12, 0],
  ]);
  smack
    .connect(biquad(ctx, 'bandpass', 900, 1.1))
    .connect(sg)
    .connect(out);
  smack.start(t0);
  smack.stop(t0 + 0.14);
  const thump = createNoise(ctx, kit.buf.brown);
  const tg = ctx.createGain();
  tg.gain.setValueAtTime(0.0001, t0);
  tg.gain.exponentialRampToValueAtTime(0.5, t0 + 0.012);
  tg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
  thump
    .connect(biquad(ctx, 'lowpass', 180, 0.8))
    .connect(tg)
    .connect(out);
  thump.start(t0);
  thump.stop(t0 + 0.22);
}

/** A missed shot cracking into the wall or floor, from where it hit. */
export function playImpact(kit: SynthKit, at: Pos) {
  const { ctx } = kit;
  kit.count('impact');
  const out = createPanner(ctx, at, 3, 0.9);
  out.connect(kit.ambience);
  const t0 = ctx.currentTime + 0.005;
  const n = createNoise(ctx, kit.buf.white);
  const g = ctx.createGain();
  envelope(g.gain, t0, [
    [0.006, 0.4],
    [0.05, 0.15],
    [0.16, 0],
  ]);
  n.connect(biquad(ctx, 'highpass', 2000, 0.7))
    .connect(g)
    .connect(out);
  n.start(t0);
  n.stop(t0 + 0.2);
}
