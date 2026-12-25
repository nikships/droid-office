import type { DoorCue } from '../sound/doors-sfx';
import type { Marquee } from '../world/jukebox';

export type FrontHost = {
  /** Puts something up on the jukebox, or gives it back to whatever it was doing. */
  announce(marquee: Marquee | null): void;
  doorCue(cue: DoorCue): void;
  /** The band through the doors: how far the show is on its way, or null, and the seconds one of its beats takes. */
  behindDoors(ready: number | null, beat: number): void;
};

/** Beats of the count in that are counted out loud. */
const COUNTED = 4;
const LAST = 8;
/** Seconds between two pushes of the printer. */
const FEEDS = 0.42;
/** Seconds the jukebox goes on about the show after it, and how much of that it takes to calm down. */
const AFTERGLOW = 9;
const CALMS = 2.6;
/** How bright its tubes get when the last of the show drops in. Any more and the orange goes yellow. */
const FLASH = 3.4;
/** How far on the way home the last of the show drops into the slot. */
const DROPS = 0.9;

/** The front of the house: what the jukebox shows and is heard doing before the first note and after the last. */
export function frontOfHouse(host: FrontHost) {
  const marquee: Marquee = { over: '', text: '', glow: 1 };
  let since = 0;
  let fed = 0;
  let counted = 0;
  let after = 0;
  let up = false;
  const put = (over: string, text: string, glow: number, more: Pick<Marquee, 'big' | 'ready'> = {}) => {
    up = true;
    host.announce(Object.assign(marquee, { over, text, glow, big: more.big, ready: more.ready }));
  };
  const down = () => {
    if (up) host.announce(null);
    up = false;
  };
  return {
    /** Runs while a show is on its way, `ready` of the way there. `waiting` once only the owner is missing. */
    building(title: string, ready: number, waiting: boolean, beat: number, dt: number) {
      after = 0;
      since += dt;
      const pulse = Math.exp(-5 * ((since / beat) % 1));
      host.behindDoors(ready, beat);
      put(waiting ? 'READY WHEN YOU ARE' : 'DOORS OPEN SOON', title, 0.5 + 0.7 * ready + (0.3 + 1.3 * ready) * pulse, { ready });
    },
    /** The printer pushes the ticket a little further out. */
    feed(now: number) {
      if (now - fed < FEEDS * 1000) return;
      fed = now;
      host.doorCue('print');
    },
    /** The owner is in, and the lights go down. */
    open() {
      since = counted = 0;
      host.behindDoors(null, 1);
      host.doorCue('punch');
      host.doorCue('dark');
    },
    /** The count in, from however many beats before the first note. */
    counting(title: string, beat: number) {
      if (beat >= 0) return down();
      const pulse = Math.exp(-4.5 * (beat - Math.floor(beat)));
      const left = -Math.floor(beat);
      const near = Math.max(0, 1 + beat / LAST);
      // The first beat is the big switch itself.
      if (left !== counted && left < LAST) host.doorCue(left > COUNTED ? 'bank' : 'count');
      counted = left;
      if (left > COUNTED) return put('NOW PLAYING', title, 1.2 + 2 * near + 1.4 * pulse);
      put('', String(left), 2.4 + 2.4 * near + 3.4 * pulse, { big: true });
    },
    /** `ring` when what they leave closes up round them. */
    leave(ring: boolean) {
      if (ring) host.doorCue('close');
    },
    /** Runs on the way home, `gone` of it behind them. */
    homeward(title: string, gone: number) {
      if (gone < DROPS || after) return;
      after = AFTERGLOW;
      host.doorCue('home');
      put('THAT WAS', title, FLASH);
    },
    /** Runs while nothing is on. Returns whether anything here still moves. */
    rest(dt: number): boolean {
      if (after <= 0) return false;
      after -= dt;
      if (after <= 0) down();
      else put('THAT WAS', marquee.text, 0.7 + (FLASH - 0.7) * Math.exp((-5 * (AFTERGLOW - after)) / CALMS));
      return after > AFTERGLOW - CALMS;
    },
    /** Cancelled, or something broke. */
    shut() {
      after = 0;
      host.behindDoors(null, 1);
      down();
    },
  };
}
export type FrontOfHouse = ReturnType<typeof frontOfHouse>;
