import type { Body } from '../world/concert/body';
import type { HandsOn } from '../world/hand-grips';

/** Metres from the floor to the top of the owner's head, at size 1. */
const TALL = 1.55;
/** Nobody counts a shuffle as walking, or breathing as moving. */
const AFOOT = 0.4;
const STILL = 0.08;
/** What has to have happened before it is worth a line. */
const WORTH = { ran: 60, jump: 0.5, air: 12, still: 40, small: 0.5, big: 2 } as const;
const LINES = 4;

export type Outing = {
  /** Seconds of the song they were there for. */
  time: number;
  ran: number;
  jump: number;
  air: number;
  still: number;
  small: number;
  big: number;
  thrown: number;
  pressed: number;
  emotes: number;
};

/** What the owner did at a show, counted while they do it. Everything is in their own size, so a metre is always one of theirs. */
export class Tally {
  readonly outing: Outing = { time: 0, ran: 0, jump: 0, air: 0, still: 0, small: 1, big: 1, thrown: 0, pressed: 0, emotes: 0 };
  /** Where a jump of their own began, until something else throws them higher. */
  private from: number | null = null;
  private place = '';

  step(body: Pick<Body, 'pos' | 'velocity' | 'size' | 'grounded' | 'riding' | 'flying' | 'cues'>, place: string, did: HandsOn['did'], dt: number) {
    const { outing } = this;
    const { size, grounded, riding, flying, cues } = body;
    // Every place has metres and a height of its own.
    if (place !== this.place) [this.place, this.from] = [place, null];
    outing.time += dt;
    outing.small = Math.min(outing.small, size);
    outing.big = Math.max(outing.big, size);
    if (did) outing[did.kind === 'throw' ? 'thrown' : 'pressed']++;
    const speed = Math.hypot(body.velocity.x, body.velocity.z) / size;
    if (!grounded) outing.air += dt;
    else if (!riding && speed > AFOOT) outing.ran += speed * dt;
    else if (!riding && speed < STILL) outing.still += dt;
    for (const { kind } of cues) {
      if (kind === 'jump') this.from = body.pos.y;
      else if (kind === 'launch' || kind === 'bounce' || kind === 'land') this.from = null;
    }
    if (flying || riding) this.from = null;
    if (this.from !== null) outing.jump = Math.max(outing.jump, (body.pos.y - this.from) / size);
  }
  emote() {
    this.outing.emotes++;
  }
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const tall = (metres: number) => (metres < 1 ? `${Math.max(1, Math.round(metres * 100))} cm` : metres < 10 ? `${metres.toFixed(1)} m` : `${Math.round(metres).toLocaleString('en-GB')} m`);

/** The few lines of it worth keeping, the oddest first. What never happened isn't mentioned. */
export function memories({ ran, jump, air, still, small, big, thrown, pressed, emotes, time }: Outing, friends: readonly string[], threw: (n: number) => string): string[] {
  const odd: (string | false)[] = [
    small < WORTH.small && small * big < 1 && `You were ${tall(TALL * small)} tall for a while.`,
    big > WORTH.big && small * big >= 1 && `You were ${tall(TALL * big)} tall for a while.`,
    thrown > 0 && threw(thrown),
    ran > WORTH.ran && `You ran ${Math.round(ran).toLocaleString('en-GB')} m and ended up back here.`,
    still > WORTH.still && still > time * 0.4 && `You stood still for ${clock(still)}. Somebody has to.`,
    air > WORTH.air && `You were off the ground for ${clock(air)}.`,
    jump > WORTH.jump && `Highest jump, ${jump.toFixed(1)} m. No ladder.`,
    emotes > 0 && `You danced or waved ${emotes === 1 ? 'once' : `${emotes} times`}. People saw.`,
    pressed > 0 && `You pressed ${pressed === 1 ? 'one thing' : `${pressed} things`} to see what would happen.`,
  ];
  const [first, second, third] = friends;
  const along = friends.length > 2 ? `${first}, ${second} and ${friends.length > 3 ? `${friends.length - 2} more` : third}` : friends.join(' and ');
  const said = odd.filter((line) => line !== false);
  return along ? [...said.slice(0, LINES - 1), `${along} came along.`] : said.slice(0, LINES);
}
