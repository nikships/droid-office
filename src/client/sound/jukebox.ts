import { JUKEBOX } from '../../shared/layout';
import { STREAM } from '../../shared/jukebox';
import { soundCloudUrl } from '../../shared/soundcloud';
import { TunePlayer } from '../music';
import { SoundCloudPlayer } from '../ui/soundcloud';
import type { JukeboxPlay, Listener } from './types';

/** How the jukebox fades with distance: the same curve for its tunes (a panner) and a stream (by hand). */
export const MUSIC_REF = 2.5;
export const MUSIC_ROLLOFF = 1.3;

export interface JukeboxSlots {
  jukebox: JukeboxPlay | null;
  tune: TunePlayer | null;
  stream: HTMLAudioElement | null;
  soundcloud: SoundCloudPlayer | null;
  musicTimer: number;
  musicCutoff: number;
}

export function jukeboxDistance(listener: Listener): number {
  return Math.hypot(listener.x - JUKEBOX.x, listener.y - JUKEBOX.y, listener.z - JUKEBOX.z);
}

/** How far into the jukebox's track it is now, in seconds. */
export function jukeboxAt(play: JukeboxPlay | null): number {
  return play ? Math.max(0, (performance.now() - play.since) / 1000) : 0;
}

/** An audio file (not live radio) picks up where everyone else is. */
export function seekJukeboxStream(a: HTMLAudioElement, play: JukeboxPlay | null) {
  if (Number.isFinite(a.duration) && a.duration > 0) a.currentTime = jukeboxAt(play) % a.duration;
}

/** 1 on each beat of the tune, falling to 0 before the next, for the jukebox's lights. */
export function jukeboxBeat(slots: JukeboxSlots): number {
  if (slots.tune) return slots.tune.beat(jukeboxAt(slots.jukebox));
  if (slots.soundcloud?.playing) return 0.35 + 0.25 * Math.sin(performance.now() / 320);
  if (slots.stream && !slots.stream.paused) return 0.35 + 0.25 * Math.sin(performance.now() / 320);
  return 0;
}

/** A stream plays outside Web Audio (most don't allow that), so it gets quieter with distance by hand. */
export function updateStreamAttenuation(slots: JukeboxSlots, listener: Listener, gain: number) {
  if (!slots.stream && !slots.soundcloud) return;
  const d = Math.max(MUSIC_REF, jukeboxDistance(listener));
  const volume = Math.min(1, gain * (MUSIC_REF / (MUSIC_REF + MUSIC_ROLLOFF * (d - MUSIC_REF))));
  if (slots.stream) slots.stream.volume = volume;
  slots.soundcloud?.setVolume(volume);
}

/** Muffles the jukebox the further you are from it. */
export function updateJukeboxSpatial(slots: JukeboxSlots, listener: Listener, musicTone: BiquadFilterNode, gain: number, now: number) {
  const d = jukeboxDistance(listener);
  const cutoff = d < 5 ? 16000 : Math.max(1600, 16000 * (5 / d) ** 1.5);
  if (Math.abs(cutoff - slots.musicCutoff) > slots.musicCutoff * 0.02) {
    slots.musicCutoff = cutoff;
    musicTone.frequency.setTargetAtTime(cutoff, now, 0.1);
  }
  updateStreamAttenuation(slots, listener, gain);
}

/** Starts what the jukebox plays now, once there's audio; `changed` puts it on again from the top. */
export function applyJukeboxPlayback(ctx: AudioContext, musicIn: PannerNode, slots: JukeboxSlots, listener: Listener, gain: number, count: (what: string) => void, onError: (text: string) => void, changed = false) {
  if (!changed && (slots.tune || slots.stream || slots.soundcloud)) return;
  slots.tune?.stop();
  slots.tune = null;
  slots.soundcloud?.dispose();
  slots.soundcloud = null;
  if (slots.stream) {
    slots.stream.pause();
    slots.stream.removeAttribute('src');
    slots.stream.load();
    slots.stream = null;
  }
  clearInterval(slots.musicTimer);
  const j = slots.jukebox;
  if (!j) return;
  if (j.track === STREAM && j.url) {
    const sc = soundCloudUrl(j.url);
    if (sc) {
      slots.soundcloud = new SoundCloudPlayer(sc, onError);
      updateStreamAttenuation(slots, listener, gain);
      count('soundcloud');
      return;
    }
    const a = new Audio();
    a.preload = 'auto';
    a.loop = true;
    a.src = j.url;
    a.addEventListener('loadedmetadata', () => seekJukeboxStream(a, slots.jukebox));
    a.addEventListener('error', () => {
      if (slots.stream === a) onError("📻 The jukebox can't play that stream in your browser");
    });
    slots.stream = a;
    updateStreamAttenuation(slots, listener, gain);
    void a.play().catch(() => {});
    count('stream');
    return;
  }
  const tune = (slots.tune = new TunePlayer(ctx, musicIn, j.track));
  count('tune');
  // On a timer rather than every frame, so it carries on in a background tab.
  const tick = () => tune.tick(jukeboxAt(slots.jukebox));
  tick();
  slots.musicTimer = window.setInterval(tick, 150);
}
