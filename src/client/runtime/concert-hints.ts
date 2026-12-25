import { type HintId, takeApart } from '../ui/concert';
import type { Input } from '../world/concert/body';
import { type Prompt, samePrompt } from '../world/concert/prompt';

/** What could be true of them this frame. */
export type Doing = {
  /** They could walk: on their own feet, with nothing carrying them. */
  afoot: boolean;
  moving: boolean;
  flying: boolean;
  /** The place has something to say itself. */
  busy: boolean;
  did: readonly HintId[];
};

/** Seconds something has to have been possible, and not done, before anybody mentions it. */
const AFTER: Record<HintId, number> = { move: 4, fly: 3, jump: 9, throw: 22, run: 34, emote: 55 };
const LASTS = 7;
/** Seconds of peace between two of them. */
const APART = 9;
/** Somebody who has read it twice and doesn't care has heard it. */
const TIMES = 2;

/** One thing at a time, only while it is true, and never again once they have done it. */
export class Hints {
  private readonly waited: Record<HintId, number> = { move: 0, fly: 0, jump: 0, throw: 0, run: 0, emote: 0 };
  private readonly told: Record<HintId, number> = { move: 0, fly: 0, jump: 0, throw: 0, run: 0, emote: 0 };
  private showing: HintId | null = null;
  private left = 0;
  private quiet = 0;

  constructor(
    private readonly known: Set<HintId>,
    private readonly learnt: (known: readonly HintId[]) => void,
  ) {}

  step({ afoot, moving, flying, busy, did }: Doing, dt: number): HintId | null {
    for (const id of did) {
      if (this.known.has(id)) continue;
      this.known.add(id);
      this.learnt([...this.known]);
    }
    const can: Record<HintId, boolean> = { move: afoot && !moving, fly: flying, jump: afoot, throw: afoot || flying, run: afoot && moving, emote: afoot || flying };
    for (const id of ORDER) if (can[id] && !this.known.has(id)) this.waited[id] += dt;
    this.quiet -= dt;
    this.left -= dt;
    const { showing } = this;
    if (showing && (this.known.has(showing) || this.left <= 0 || busy || (!can[showing] && showing !== 'run'))) [this.showing, this.quiet] = [null, APART];
    if (!this.showing && this.quiet <= 0 && !busy) {
      const next = ORDER.find((id) => can[id] && !this.known.has(id) && this.told[id] < TIMES && this.waited[id] >= AFTER[id]);
      if (next) [this.showing, this.left, this.told[next], this.waited[next]] = [next, LASTS, this.told[next] + 1, 0];
    }
    return this.showing;
  }
}
const ORDER: readonly HintId[] = ['move', 'fly', 'jump', 'throw', 'run', 'emote'];

const PUSHED: Record<string, (input: Input, clicked: boolean) => boolean> = {
  Click: (_, clicked) => clicked,
  Space: ({ jump }) => jump,
  Shift: ({ run }) => run,
  C: ({ down }) => down,
  W: ({ ahead }) => ahead > 0,
  S: ({ ahead }) => ahead < 0,
  A: ({ right }) => right < 0,
  D: ({ right }) => right > 0,
};
/** Whether they are doing what a prompt says. One that names no key is answered by any of them. */
export function answers(prompt: Prompt, input: Input, clicked: boolean): boolean {
  const named = takeApart(typeof prompt === 'string' ? prompt : prompt.text).flatMap(({ word, control }) => (control ? word : []));
  return (named.length ? named : Object.keys(PUSHED)).some((name) => PUSHED[name](input, clicked));
}

/** Seconds a prompt is up at least. Any less and the chance is over before it has been read. */
export const READ = 1.2;
/** What the place asks of them, for long enough to be read. */
export class Prompts {
  showing: Prompt | null = null;
  private left = 0;
  private answered = false;

  /** `wanted` is what the place asks for now, and `lasts` whether it would still ask for it in `READ` seconds. */
  step(wanted: Prompt | null, lasts: () => boolean, answered: (prompt: Prompt) => boolean, dt: number): Prompt | null {
    this.left -= dt;
    if (this.showing) {
      this.answered ||= answered(this.showing);
      if (samePrompt(wanted, this.showing)) {
        this.showing = wanted;
        return wanted;
      }
      if (this.left > 0 && !this.answered) return this.showing;
      this.showing = null;
    }
    if (wanted && lasts()) [this.showing, this.left, this.answered] = [wanted, READ, false];
    return this.showing;
  }
  clear() {
    this.showing = null;
  }
}
