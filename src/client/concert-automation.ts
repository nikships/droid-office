import type { ConcertId } from './ui/concert';

const r2 = (n: number) => Math.round(n * 100) / 100;
const SHOWS: readonly ConcertId[] = ['whitepill', 'bliss'];
export const CONCERT_COMMANDS = ['open', 'state', 'goTo', 'walk', 'look', 'press', 'pause', 'resume', 'leave'] as const;

/**
 * `building` while the owner still works, `waiting` when it is ready and they are not, `opening` for the count in. Any open
 * window makes a show `paused`.
 */
export type ConcertPhase = 'off' | 'building' | 'waiting' | 'opening' | 'playing' | 'paused' | 'leaving';
export type ConcertState = {
  show: ConcertId | null;
  phase: ConcertPhase;
  /** The browser wants a click before it plays the song. */
  blocked: boolean;
  /** Seconds into the song, below zero during the count in. */
  time: number | null;
  /** Where their body is. `office` on the way in and out. */
  place: { id: string; title: string } | null;
  prompt: string | null;
  /** In the metres of the place they are in. Yaw 0 looks along -z, and grows to the left. */
  owner: { x: number; y: number; z: number; yaw: number; pitch: number; size: number; speed: number; mode: 'walk' | 'fly' | 'fall'; grounded: boolean; riding: boolean } | null;
  /** The next stretch with two places in one frame, and the seconds until it starts and ends. */
  seam: { seam: string; starts: number; ends: number } | null;
  /** What a frame costs the graphics card, in milliseconds. */
  gpuMs: number | null;
  places: { id: string; title: string; at: number }[];
};
export type Steering = { ahead: number; right: number; run: boolean; jump: boolean; down: boolean };
export type Gaze = { yaw: number; pitch: number };

/** What the runtime lets a script do. The runtime does no checking of its own. */
export type ConcertDriver = {
  state(): ConcertState;
  /** Resolves once the show is round the owner, or once it is clear that it will not be. */
  open(id: ConcertId, soft: boolean): Promise<void>;
  seek(time: number): void;
  /** Keys held on the owner's behalf until told otherwise. */
  steer(steering: Steering | null): void;
  /** Which way the thing worth looking at is. */
  focus(): Gaze;
  look(gaze: Gaze): void;
  press(): void;
  pause(): void;
  resume(): void;
  leave(): void;
};
type Stagehand = {
  busy(): string | null;
  closeAll(): void;
  until(done: () => boolean, ms: number): Promise<boolean>;
  settle(): Promise<unknown>;
};
export type ConcertAutomation = {
  open(show: ConcertId, opts?: { soft?: boolean }): Promise<ConcertState>;
  state(): ConcertState;
  goTo(place: string | number, opts?: { after?: number }): Promise<ConcertState>;
  walk(opts?: Partial<Steering> & { seconds?: number }): Promise<ConcertState>;
  look(gaze?: Partial<Gaze>): Promise<ConcertState>;
  press(): Promise<ConcertState>;
  pause(): Promise<ConcertState>;
  resume(): Promise<ConcertState>;
  leave(): Promise<ConcertState>;
};

/** Seconds into the song for a place's id or title, or for a plain number of seconds. */
function moment(query: string | number, places: ConcertState['places']): number {
  if (typeof query === 'number' && Number.isFinite(query) && query >= 0) return query;
  const q = String(query).trim().toLowerCase();
  const hits = places.filter(({ id }) => id === q);
  if (!hits.length) hits.push(...places.filter(({ title }) => title.toLowerCase() === q));
  if (hits.length === 1) return hits[0].at;
  if (hits.length > 1) throw new Error(`"${query}" could be ${hits.map(({ id }) => id).join(' or ')}: use the id`);
  throw new Error(`No such place "${query}": one of ${places.map(({ id }) => id).join(', ')}, or seconds into the song`);
}

export function createConcertAutomation(driver: ConcertDriver, { busy, closeAll, until, settle }: Stagehand): ConcertAutomation {
  const state = (): ConcertState => {
    const now = driver.state();
    const tidy = <T extends object>(from: T) => Object.fromEntries(Object.entries(from).map(([name, value]) => [name, typeof value === 'number' ? r2(value) : value])) as T;
    return { ...tidy(now), owner: now.owner && tidy(now.owner), seam: now.seam && tidy(now.seam), places: now.places.map(tidy) };
  };
  const settled = async () => {
    await settle();
    return state();
  };
  const inShow = () => {
    const now = state();
    if (now.phase === 'opening' || now.phase === 'playing' || now.phase === 'paused') return now;
    throw new Error(now.phase === 'off' ? 'No show is on: concert.open("bliss") or concert.open("whitepill") first' : `The show is ${now.phase}`);
  };
  const running = () => {
    const now = inShow();
    if (now.phase === 'paused') throw new Error('The show is paused: concert.resume() first');
    return now;
  };
  return {
    state,
    async open(show, { soft = false } = {}) {
      if (!SHOWS.includes(show)) throw new Error(`No such show "${show}": one of ${SHOWS.join(', ')}`);
      const now = state();
      if (now.phase !== 'off') throw new Error(`One show at a time: ${now.show} is ${now.phase}`);
      const why = busy();
      if (why) throw new Error(`Can't start a show now: ${why}`);
      closeAll();
      await driver.open(show, soft);
      if (state().phase === 'off') throw new Error(`${show} did not start: it was cancelled, or the console says why`);
      return settled();
    },
    async goTo(place, { after = 0 } = {}) {
      inShow();
      const time = moment(place, driver.state().places) + after;
      if (!Number.isFinite(after) || !Number.isFinite(time) || time < 0) throw new Error('Seek to a non-negative number of seconds into the song');
      driver.seek(time);
      return settled();
    },
    async walk({ ahead = 1, right = 0, run = false, jump = false, down = false, seconds = 1 } = {}) {
      running();
      if (!Number.isFinite(ahead) || !Number.isFinite(right)) throw new Error('Walk direction takes numbers for ahead and right');
      if (!Number.isFinite(seconds) || seconds < 0) throw new Error('Walk for a non-negative number of seconds');
      const from = driver.state().time ?? 0;
      driver.steer({ ahead, right, run, jump, down });
      try {
        // The song is the clock, so a slow machine walks just as far.
        const moving = () => ['opening', 'playing'].includes(state().phase);
        if (!(await until(() => !moving() || (driver.state().time ?? 0) >= from + seconds, seconds * 1000 + 20_000))) throw new Error('The song stood still');
        if (state().phase === 'paused') running();
      } finally {
        driver.steer(null);
      }
      return settled();
    },
    async look(gaze = {}) {
      const { owner } = inShow();
      const at = gaze.yaw === undefined && gaze.pitch === undefined ? driver.focus() : { yaw: owner?.yaw ?? 0, pitch: owner?.pitch ?? 0, ...gaze };
      if (!Number.isFinite(at.yaw) || !Number.isFinite(at.pitch)) throw new Error('Look takes finite angles in radians');
      driver.look(at);
      return settled();
    },
    async press() {
      running();
      driver.press();
      return settled();
    },
    async pause() {
      running();
      driver.pause();
      return settled();
    },
    async resume() {
      if (inShow().phase !== 'paused') return state();
      closeAll();
      driver.resume();
      return settled();
    },
    async leave() {
      if (state().phase === 'off') return state();
      closeAll();
      driver.leave();
      if (!(await until(() => state().phase === 'off', 20_000))) throw new Error(`The show is still ${state().phase} after 20 s`);
      return settled();
    },
  };
}
