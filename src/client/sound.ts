/**
 * Office sounds, synthesized with Web Audio so there are no audio files to ship: workers typing
 * while they work, thunder after a flash, the gong, and the dings when a worker
 * needs you. And the lounge jukebox, whose tunes are in music.ts.
 *
 * Everything here is triggered by something: there is no background hum, no weather, no random
 * room noise. Silence until something happens.
 *
 * Everything goes through one master gain that Settings turns down or mutes, except the jukebox,
 * which has a volume of its own.
 */
import { JUKEBOX } from '../shared/layout';
import type { GongWhy } from '../shared/protocol';
import type { GunCue } from './world/gun-motion';
import type { WandCue } from './world/wand-motion';
import type { AlertKind, Buffers, JukeboxPlay, Listener, Pos, SynthKit, Typist } from './sound/types';
import { biquad, createPanner, makeBuffers, place, rms } from './sound/utils';
import { playAlertTone, playBonk, playGong, playHatch, playPaper, playRung, playThunder, scheduleTyping } from './sound/room-sfx';
import { playDoze, playFizzle, playGunCue, playGunshot, playHit, playImpact, playSidearmCharge, playSpellHit, playThud, playWandCue, playWandZap } from './sound/sidearm-sfx';
import { applyJukeboxPlayback, jukeboxBeat, type JukeboxSlots, MUSIC_REF, MUSIC_ROLLOFF, seekJukeboxStream, updateJukeboxSpatial, updateStreamAttenuation } from './sound/jukebox';

export type { AlertKind, JukeboxPlay, Listener } from './sound/types';

export class OfficeSound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  /** The room itself; it goes quiet while the tab is hidden. */
  private ambience!: GainNode;
  /** The gong (other than a plain hit). Still audible in a background tab. */
  private alerts!: GainNode;
  /** Needs-you, done, and error. The alert mute is this bus alone, so it leaves the gong. */
  private dings!: GainNode;
  private analyser!: AnalyserNode;
  private buf!: Buffers;
  private volume = 0.7;
  private muted = false;
  /** Worker tones only. The office mute still silences them, because they share its volume. */
  private alertsMuted = false;
  private typists = new Map<string, Typist>();
  private listener: Listener = { x: 0, y: 1.4, z: 0, fx: 0, fz: -1 };
  // The jukebox: from the cabinet, through a filter that muffles it from across the room, to your own volume.
  private musicIn!: PannerNode;
  private musicTone!: BiquadFilterNode;
  private musicBus!: GainNode;
  private musicMeter!: AnalyserNode;
  private musicVolume = 0.5;
  private musicMuted = false;
  private music?: JukeboxSlots;
  /** A stream that won't play here. */
  onMusicError?: (text: string) => void;
  /** How many of each sound have played, for quick checks from the console. */
  readonly played: Record<string, number> = {};

  constructor() {
    // Browsers only allow audio after a click or key press.
    const unlock = () => this.unlock();
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    document.addEventListener('visibilitychange', () => this.applyVisibility());
  }

  /** Volume is 0–1; muted silences everything without losing the level. */
  setVolume(volume: number, muted: boolean) {
    this.volume = Math.max(0, Math.min(1, volume));
    this.muted = muted;
    this.applyVolume();
  }

  /** Silences the worker tones (needs you, done, error) and leaves the room alone. */
  setAlertsMuted(muted: boolean) {
    this.alertsMuted = muted;
    this.applyAlerts();
  }

  /** Output level (RMS) right now, for headless checks. */
  level(): number {
    return this.ctx ? rms(this.analyser) : 0;
  }

  /** The jukebox's level (RMS) where you stand, after your music volume. A stream doesn't show here. */
  musicLevel(): number {
    return this.ctx ? rms(this.musicMeter) : 0;
  }

  get state(): AudioContextState | 'locked' {
    return this.ctx?.state ?? 'locked';
  }

  private unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      // A ding can start audio before you've touched the page, when a stream isn't allowed to play yet.
      if (this.music?.stream?.paused) void this.music.stream.play().catch(() => {});
      return;
    }
    let ctx: AudioContext;
    try {
      ctx = new AudioContext();
    } catch {
      return; // no audio here
    }
    this.ctx = ctx;
    this.buf = makeBuffers(ctx);
    // A gentle compressor, so a room full of typing never clips.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.25;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(comp).connect(ctx.destination);
    comp.connect(this.analyser);
    this.ambience = ctx.createGain();
    this.ambience.connect(this.master);
    this.alerts = ctx.createGain();
    this.alerts.connect(this.master);
    this.dings = ctx.createGain();
    this.dings.connect(this.master);
    // The jukebox skips the master (it has its own volume) and keeps playing while the tab is hidden.
    this.musicIn = createPanner(ctx, JUKEBOX, MUSIC_REF, MUSIC_ROLLOFF);
    this.musicTone = biquad(ctx, 'lowpass', 16000, 0.5);
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0;
    this.musicMeter = ctx.createAnalyser();
    this.musicMeter.fftSize = 2048;
    this.musicIn.connect(this.musicTone).connect(this.musicBus).connect(ctx.destination);
    this.musicBus.connect(this.musicMeter);
    this.applyVolume();
    this.applyAlerts();
    this.applyMusicVolume();
    this.applyJukebox();
    this.applyVisibility();
    void ctx.resume();
  }

  private applyVolume() {
    if (!this.ctx) return;
    // Squared, so the slider feels even to the ear.
    const g = this.muted ? 0 : this.volume * this.volume;
    this.master.gain.setTargetAtTime(g, this.ctx.currentTime, 0.04);
  }

  private applyAlerts() {
    if (!this.ctx) return;
    this.dings.gain.setTargetAtTime(this.alertsMuted ? 0 : 1, this.ctx.currentTime, 0.03);
  }

  private applyVisibility() {
    if (!this.ctx) return;
    if (!document.hidden && this.ctx.state === 'suspended') void this.ctx.resume();
    this.ambience.gain.setTargetAtTime(document.hidden ? 0 : 1, this.ctx.currentTime, 0.15);
  }

  private count(what: string) {
    this.played[what] = (this.played[what] ?? 0) + 1;
  }

  private synth(): SynthKit | null {
    if (!this.ctx) return null;
    return { ctx: this.ctx, ambience: this.ambience, buf: this.buf, count: (what) => this.count(what) };
  }

  private musicSlots(): JukeboxSlots {
    if (!this.music) this.music = { jukebox: null, tune: null, stream: null, soundcloud: null, musicTimer: 0, musicCutoff: 16000 };
    return this.music;
  }

  // ---- Every frame -------------------------------------------------------------------------------

  /** Moves your ears and schedules whatever the room does next. */
  update(l: Listener) {
    const ctx = this.ctx;
    if (ctx?.state !== 'running') return;
    this.listener = l;
    // Level the facing, so looking straight down never lines it up with "up".
    const len = Math.hypot(l.fx, l.fz) || 1;
    const L = ctx.listener;
    if (L.positionX) {
      L.positionX.value = l.x;
      L.positionY.value = l.y;
      L.positionZ.value = l.z;
      L.forwardX.value = l.fx / len;
      L.forwardY.value = 0;
      L.forwardZ.value = l.fz / len;
      L.upX.value = 0;
      L.upY.value = 1;
      L.upZ.value = 0;
    } else {
      L.setPosition(l.x, l.y, l.z);
      L.setOrientation(l.fx / len, 0, l.fz / len, 0, 1, 0);
    }
    const now = ctx.currentTime;
    updateJukeboxSpatial(this.musicSlots(), this.listener, this.musicTone, this.musicGain(), now);
    scheduleTyping(this.synth()!, this.typists.values(), now);
  }

  // ---- Workers typing ----------------------------------------------------------------------------

  /** The worker at desk (x, z) types while `on`. */
  setTyping(id: string, x: number, z: number, on: boolean) {
    let t = this.typists.get(id);
    if (!t) this.typists.set(id, (t = { x, z, on: false, panner: null, next: 0, left: 0, word: 0 }));
    if (t.panner && (t.x !== x || t.z !== z)) place(t.panner, x, 0.9, z);
    t.x = x;
    t.z = z;
    if (on && !t.on) t.next = 0;
    t.on = on;
  }

  removeTypist(id: string) {
    this.typists.get(id)?.panner?.disconnect();
    this.typists.delete(id);
  }

  // ---- Room, ladder, thunder & gong --------------------------------------------------------------

  /** An issue card in your hands: taken off the board, or put down on a desk. */
  paper() {
    const kit = this.synth();
    if (kit) playPaper(kit);
  }

  /** Your hand closing on a steel rung: a soft clank. */
  rung(soft = false) {
    const kit = this.synth();
    if (kit) playRung(kit, soft);
  }

  /** A trapdoor at the ladder: creaking open, or banging shut. From where it is, so you hear it from across the room. */
  hatch(at: Pos, open: boolean) {
    const kit = this.synth();
    if (kit) playHatch(kit, at, open);
  }

  /** Your head on the ceiling: the ladder doesn't go any higher. */
  bonk() {
    const kit = this.synth();
    if (kit) playBonk(kit);
  }

  /** Thunder, `delay` seconds after the flash: a crack when it's close, then a long low rumble. */
  thunder(delay: number, loud: number) {
    const kit = this.synth();
    if (kit) playThunder(kit, this.listener, delay, loud);
  }

  /**
   * The gong by the PR board rings: someone hit it, or a pull request merged (a harder stroke). From
   * where it hangs, so you hear which way it is.
   */
  gong(why: GongWhy) {
    this.unlock();
    const kit = this.synth();
    if (kit) playGong(kit, this.alerts, why);
  }

  // ---- Sidearms (.44 Magnum & magic wand) --------------------------------------------------------

  /** A held charge, through the usual volume bus. Canceling fades and stops every voice. */
  sidearmCharge(wand: boolean): () => void {
    this.unlock();
    const kit = this.synth();
    return kit ? playSidearmCharge(kit, wand) : () => {};
  }

  /** A normal crack, or a heavy round's dry attack, pressure slap, sub-bass body and steel tail. */
  gunshot(superShot = false) {
    this.unlock();
    const kit = this.synth();
    if (kit) playGunshot(kit, superShot);
  }

  /** The gun's moves (world/gun-motion.ts). All yours, so none of it is positional. */
  gunCue(cue: GunCue) {
    this.unlock();
    const kit = this.synth();
    if (kit) playGunCue(kit, cue);
  }

  /** Your spell: a bright rising zing over a quick run of chimes and a shimmer. Yours, so not positional. */
  wandZap() {
    this.unlock();
    const kit = this.synth();
    if (kit) playWandZap(kit);
  }

  /** A spell landing on a worker, from where it hit: a soft "boing" down and a sprinkle of chimes. */
  spellHit(at: Pos, superShot = false) {
    const kit = this.synth();
    if (kit) playSpellHit(kit, at, superShot);
  }

  /** A spell fizzling out on a wall or the floor, from where it landed. */
  fizzle(at: Pos, superShot = false) {
    const kit = this.synth();
    if (kit) playFizzle(kit, at, superShot);
  }

  /** A worker under the wand's spell drifting off on the floor: a soft bump and a sleepy three-note slide down. */
  doze(at: Pos) {
    const kit = this.synth();
    if (kit) playDoze(kit, at);
  }

  /** The wand's moves and spells (world/wand-motion.ts). */
  wandCue(cue: WandCue) {
    this.unlock();
    const kit = this.synth();
    if (kit) playWandCue(kit, cue);
  }

  /** A body landing on the floorboards, from where it fell. */
  thud(at: Pos) {
    const kit = this.synth();
    if (kit) playThud(kit, at);
  }

  /** A bullet striking a worker, from where it went in: a short wet smack over a dull thump. */
  hit(at: Pos) {
    const kit = this.synth();
    if (kit) playHit(kit, at);
  }

  /** A missed shot cracking into the wall or floor, from where it hit. */
  impact(at: Pos) {
    const kit = this.synth();
    if (kit) playImpact(kit, at);
  }

  // ---- Alerts ----------------------------------------------------------------------------------

  /**
   * A short tone, different for each reason: needs input rises, done is two notes up, an error
   * falls. They stay audible in a background tab. The alert mute drops them; the office mute does
   * too, since they share its volume.
   */
  ding(kind: AlertKind) {
    this.unlock();
    if (!this.ctx || this.alertsMuted) return;
    this.count(kind);
    playAlertTone(this.ctx, kind, this.dings);
  }

  /** The elevator arriving: the done tone, on the office volume, so the alert mute doesn't cover it. */
  floorChime() {
    this.unlock();
    if (!this.ctx) return;
    this.count('floor');
    playAlertTone(this.ctx, 'done', this.master);
  }

  /** The three tones in order, on one clock, so they don't pile up. Nothing while they're muted. */
  previewAlerts() {
    this.unlock();
    const ctx = this.ctx;
    if (!ctx || this.alertsMuted) return;
    const t0 = ctx.currentTime;
    (['needs_input', 'done', 'error'] as const).forEach((kind, i) => {
      this.count(kind);
      playAlertTone(ctx, kind, this.dings, t0 + i * 0.32);
    });
  }

  // ---- The jukebox ------------------------------------------------------------------------------

  /** What the office-wide jukebox plays, or null for nothing. It starts once the browser allows audio. */
  setJukebox(play: JukeboxPlay | null) {
    const slots = this.musicSlots();
    const was = slots.jukebox;
    slots.jukebox = play;
    // The same play, sent again after a reconnect or timed better once the clocks are compared: carry on
    // (a tune lines itself up again as it goes; an audio file jumps to the right spot).
    if (was && play && was.startedAt === play.startedAt && was.track === play.track && was.url === play.url) {
      if (slots.stream && Math.abs(was.since - play.since) > 250) seekJukeboxStream(slots.stream, play);
      return;
    }
    this.applyJukebox(true);
  }

  /** Your own jukebox volume, 0–1, apart from the office sounds'. */
  setMusicVolume(volume: number, muted: boolean) {
    this.musicVolume = Math.max(0, Math.min(1, volume));
    this.musicMuted = muted;
    this.applyMusicVolume();
  }

  /** 1 on each beat of the tune, falling to 0 before the next, for the jukebox's lights. */
  beat(): number {
    return jukeboxBeat(this.musicSlots());
  }

  private musicGain(): number {
    return this.musicMuted ? 0 : this.musicVolume * this.musicVolume;
  }

  private applyMusicVolume() {
    if (!this.ctx) return;
    const gain = this.musicGain();
    this.musicBus.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.04);
    updateStreamAttenuation(this.musicSlots(), this.listener, gain);
  }

  /** Starts what the jukebox plays now, once there's audio; `changed` puts it on again from the top. */
  private applyJukebox(changed = false) {
    if (!this.ctx) return;
    applyJukeboxPlayback(
      this.ctx,
      this.musicIn,
      this.musicSlots(),
      this.listener,
      this.musicGain(),
      (what) => this.count(what),
      (text) => this.onMusicError?.(text),
      changed,
    );
  }
}
