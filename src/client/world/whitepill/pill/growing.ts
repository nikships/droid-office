import * as THREE from 'three';
import { WALK } from '../../../player';
import type { Act, Host } from '../../concert/act';
import type { Deed, Owner } from '../../concert/owner';
import type { Venue } from '../../concert/venue';
import type { Kit } from '../act';
import { type Cue, ramp } from '../score';
import { before, closing, grow, grown, HULL, passed, type Room, share, SHUTS, type Stand, type Wall, WALLS, wayOut } from './nesting';
import { spun } from './stand';

/** Beats before a wall in which the glass comes in from the horizon. The first time they have a bar to understand it. */
export const LEADS = [4, 1, 1, 1, 1] as const;
/** The ground in front of a pill they may come to rest on, clear of whatever stands about it, and from how far a hand reaches it, in their own sizes. */
const LANDS = { aside: 0.42, near: 0.85, far: 1.8 } as const;
const REACH = 2.2;

/** One place of the ending: how big they are there at rest, the pill they stand in front of, and how far up the pill round it is porcelain. */
export type Place = { room: Room; stand: Stand; fill?: number };
/** A way out that somebody has taken: where they stood as it began, and what they have done to the pill since. */
type Taken = Wall & { feet: THREE.Vector3; yaw: number; flicks: readonly Deed[] };
/** What a place of the ending leaves to these. */
type Parts = Required<Pick<Act, 'spawn' | 'arrive' | 'venue' | 'play' | 'gate' | 'press' | 'prompt' | 'self' | 'squad'>>;

const AWAY = { pose: 'away' } as const;
const { clamp } = THREE.MathUtils;
const reach = new THREE.Vector3();

/** The ways between the places of the ending. The engine asks for each as its seam begins, and both sides of it live by the answer until the next. */
export class Ways {
  readonly taken: (Taken | null)[] = WALLS.map(() => null);
  /** How much of each growing it takes to get them out of the glass from where they stand. */
  private readonly shares: number[] = [];

  constructor(private readonly places: readonly Place[]) {}

  /** The way through a wall. For somebody who skipped into the middle of it, the way from where they would have stood. */
  private way(wall: number): Wall {
    const { room, stand } = this.places[wall];
    return this.taken[wall] ?? wayOut(room, before(stand), stand.yaw, this.places[wall + 1].stand);
  }

  /** Where somebody stood who has since grown out of a room, once the glass has shut round it. */
  little(n: number, bar: number): { at: THREE.Vector3; size: number } | null {
    const out = this.taken[n];
    return out && bar > WALLS[n] ? { at: out.feet, size: this.places[n].room.size } : null;
  }

  /** How far the pill in front of them has been turned: by their own hand, and by itself until it lies across their view if they came out of its end. */
  turned(n: number, { bar, time }: Pick<Cue, 'bar' | 'time'>, flicks: readonly Deed[]): number {
    const out = n > 0 && this.places[n - 1].room.shell ? 1 - ramp(bar, WALLS[n - 1] + 0.16, WALLS[n - 1] + 0.6) : 0;
    return spun(flicks, time) - (out * Math.PI) / 2;
  }

  /** What a place does with whoever is in it. `rest` is the ground they walk on while they stand still. */
  through(n: number, host: Host, rest: (cue: Cue, owner: Owner) => Venue): Parts {
    const { room, stand, fill = 0 } = this.places[n];
    const way = (wall: number) => this.way(wall);
    const { taken, places, shares } = this;
    const behind = (bar: number) => passed(bar, shares);
    const feet = new THREE.Vector3();
    const floor = before(stand).y;
    const yard: Venue = { ground: () => floor };
    /** The moment of the song they last grew in. */
    let grew = -Infinity;
    /** What they grow away from, or null while they stand still. */
    const pin = (bar: number) => (behind(bar) === n ? null : behind(bar) < n ? way(n - 1).to : way(n).from);
    const reaches = ({ bar }: Cue, owner: Owner) => {
      if (n === 0 || Math.abs(behind(bar) - n) > 0.2) return false;
      const { x, y, z } = reach.subVectors(stand.pill, owner.eye);
      return reach.dot(owner.ahead) > 0.8 * Math.hypot(x, y, z) && Math.hypot(x, z) < REACH * owner.size;
    };
    return {
      spawn({ bar }) {
        const at = before(stand);
        const from = pin(bar);
        return { at: from ? grow(at, from, grown(bar, n, shares)) : at, yaw: stand.yaw };
      },
      arrive(_, owner) {
        const from = places[n - 1];
        const at = owner.at.clone().setY(before(from.stand).y);
        const out = wayOut(from.room, at, owner.yaw, stand);
        taken[n - 1] = { ...out, feet: at, yaw: owner.yaw, flicks: [] };
        return out.arrival;
      },
      venue(cue, owner) {
        const still = rest(cue, owner);
        const size = room.size * grown(cue.bar, n, shares);
        if (behind(cue.bar) === n) return { ...still, size };
        // Nothing of a room is nearer to somebody in the pill than the glass is, and a lens that sees closer has no depth left for the far wall.
        return Object.assign(yard, { size, lens: still.lens, near: Math.max(0.05 * size, 0.006 * room.size), far: still.far });
      },
      play(cue, owner, dt) {
        const { body } = owner;
        const { bar } = cue;
        const came = n > 0 && taken[n - 1];
        if (came) came.flicks = owner.deeds.all('flick');
        const from = pin(bar);
        if (!from) {
          const next = taken[n];
          if (next && bar < WALLS[n]) shares[n] = share(room, next, body.pos);
          return;
        }
        // Not for a while, or not yet: they have come from somewhere else since.
        if (cue.time < grew || cue.time > grew + 0.2) feet.copy(body.pos);
        grew = cue.time;
        const size = room.size * grown(bar, n, shares);
        grow(feet, from, size / body.size);
        // Growing does not take their legs away: they walk as they will where they are going to stand.
        feet.addScaledVector(body.wish.way, WALK * size * dt);
        if (behind(bar) < n) {
          const ends = room.size / size;
          grow(feet, from, ends);
          const [sin, cos] = [Math.sin(stand.yaw), Math.cos(stand.yaw)];
          reach.subVectors(feet, stand.pill).divideScalar(room.size);
          const aside = clamp(reach.x * cos - reach.z * sin, -LANDS.aside, LANDS.aside) * room.size;
          const back = clamp(reach.x * sin + reach.z * cos, LANDS.near, LANDS.far) * room.size;
          feet.x = stand.pill.x + sin * back + cos * aside;
          feet.z = stand.pill.z + cos * back - sin * aside;
          grow(feet, from, 1 / ends);
        }
        body.hold(feet);
      },
      gate: (cue, _owner, _progress, gate) => {
        const { bar } = cue;
        const { at, along } = way(n);
        const size = room.size * closing(bar, n, LEADS[n]);
        gate.at.copy(at);
        gate.normal.copy(along);
        gate.radius = HULL.radius * size;
        gate.half.set(HULL.half * size, 0);
        gate.fill = fill;
        gate.turn = this.turned(n + 1, cue, taken[n]?.flicks ?? []) + (room.shell ? Math.PI / 2 : 0);
        gate.shut = ramp(bar, WALLS[n] + SHUTS, WALLS[n] + 0.745);
      },
      press(cue, owner) {
        if (!reaches(cue, owner)) return false;
        // Round the way a hand would send it that comes from where they stand.
        const side = (stand.pill.x - owner.eye.x) * Math.cos(owner.yaw) - (stand.pill.z - owner.eye.z) * Math.sin(owner.yaw);
        owner.deeds.note('flick', cue.time, stand.pill, undefined, side > 0 ? -1 : 1);
        host.sound('click', 0.7);
        host.sound('whoosh', 0.35);
        return true;
      },
      prompt: (cue, owner) => (reaches(cue, owner) && !owner.deeds.last('flick') ? 'Click to spin it' : null),
      self: ({ bar }) => (behind(bar) === n ? null : AWAY),
      squad: () => 'away',
    };
  }
}

const shared = new WeakMap<Kit, Ways>();
/** The same ways for every place of one show. */
export function waysOf(kit: Kit, places: readonly Place[]): Ways {
  const known = shared.get(kit) ?? new Ways(places);
  shared.set(kit, known);
  return known;
}
