import * as THREE from 'three';
import type { Host } from '../../concert/act';
import type { Screen } from '../../concert/office/screens';
import type { Owner } from '../../concert/owner';
import { clamp01 } from '../../whitepill/stage/kit';
import type { Cue } from '../score';

/** Metres from a screen at which walking past is enough to switch it off, and how far off it can be pointed at. */
const PASSES = 2.2;
const POINTS = 45;
/** Radians beside a screen that still count as pointing at it. */
const NEARLY = 0.05;

/** How far a tube has gone, `since` seconds after it was switched off: 0 on, 1 a line, 2 a dot, 3 gone. */
export const collapse = (since: number) => (since <= 0 ? 0 : clamp01(since / 0.09) + clamp01((since - 0.09) / 0.11) + clamp01((since - 0.26) / 0.16));

/** Every screen in the office, and the moment it goes out: on its own note, or sooner because the owner came by or pointed at it. */
export class Switches {
  /** Those that say the words. They are the last to go, once they have been read. */
  readonly words: ReadonlySet<number>;
  private readonly notes = new Map<number, number>();
  private readonly to = new THREE.Vector3();

  /**
   * Those furthest from `own` are first, so the dark walks towards the owner's desk. That one says the words, and so does
   * the big one on a wall nearest to `over`. `read` is when they may be switched off, and `last` when they go by themselves.
   */
  constructor(
    private readonly list: readonly Screen[],
    own: number,
    over: THREE.Vector3,
    notes: readonly number[],
    private readonly read: number,
    last: number,
  ) {
    const [big = own] = [...list.keys()].filter((i) => list[i].desk === -1 && list[i].width * list[i].height > 12).sort((a, b) => list[a].at.distanceTo(over) - list[b].at.distanceTo(over));
    this.words = new Set([own, big]);
    const far = (i: number) => list[i].at.distanceTo(list[own].at);
    const others = [...list.keys()].filter((i) => !this.words.has(i)).sort((a, b) => far(b) - far(a));
    for (const [n, i] of others.entries()) this.notes.set(i, notes[Math.floor((n / others.length) * notes.length)]);
    for (const i of this.words) this.notes.set(i, last);
  }

  offAt(i: number, { deeds }: Owner) {
    const note = this.notes.get(i)!;
    const deed = deeds.log.find(({ kind, strength }) => kind === 'off' && strength === i);
    return deed ? Math.min(note, deed.time) : note;
  }

  private ready(i: number, cue: Cue, owner: Owner) {
    return cue.time < this.offAt(i, owner) && (!this.words.has(i) || cue.time > this.read);
  }

  private turnOff(i: number, cue: Cue, owner: Owner, host: Host) {
    owner.deeds.note('off', cue.time, this.list[i].at, this.list[i].facing, i);
    host.sound('click', 0.8);
  }

  /** The lit screen they are looking at, or -1. */
  aimed(cue: Cue, owner: Owner) {
    let [best, least] = [-1, NEARLY];
    for (const [i, screen] of this.list.entries()) {
      if (!this.ready(i, cue, owner)) continue;
      const away = this.to.subVectors(screen.at, owner.eye).length();
      if (away > POINTS || this.to.dot(screen.facing) > 0) continue;
      const beside = this.to.angleTo(owner.ahead) - Math.atan(screen.width / 2 / away);
      if (beside < least) [best, least] = [i, beside];
    }
    return best;
  }

  /** Whoever walks past a desk switches it off. */
  play(cue: Cue, owner: Owner, host: Host) {
    for (const [i, { at }] of this.list.entries()) {
      if (Math.hypot(at.x - owner.at.x, at.z - owner.at.z) > PASSES || Math.abs(at.y - owner.eye.y) > PASSES || this.words.has(i)) continue;
      if (this.ready(i, cue, owner)) this.turnOff(i, cue, owner, host);
    }
  }

  press(cue: Cue, owner: Owner, host: Host) {
    const i = this.aimed(cue, owner);
    if (i >= 0) this.turnOff(i, cue, owner, host);
    return i >= 0;
  }
}
