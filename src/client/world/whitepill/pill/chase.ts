import * as THREE from 'three';
import { FLOOR } from '../../../../shared/layout';
import { type Deed, type Footprint, footprint, lately, type Owner } from '../../concert/owner';
import { clear, type Venue } from '../../concert/venue';
import { ramp } from '../score';
import { mix } from '../stage/kit';

/** Metres from where they were come to that somebody can stroll with nobody after them, and how many more until everybody is. */
const NEAR = 2.6;
const ROUSED = 1.5;
/** Metres from where somebody waits to the owner's first step. */
const JOIN = 1.6;
/** Seconds over which a sudden start or stop is taken up. */
const EASE = 0.8;
/** Room a chair needs. */
const TALL = 1.2;
const WALLS = 0.32;

const { clamp } = THREE.MathUtils;

/** Whoever walks off while everybody is coming over is come after, in their own steps, which never lead through a table. */
export class Chase {
  /** When they stood there with their back to everybody, who then came round. Nobody goes after them from there. */
  round: Deed | undefined;
  private owner: Owner | null = null;
  private called: Deed | undefined;
  private time = 0;
  /** How far they had gone on their own feet when they were come to, and when they left. */
  private from = 0;
  private left = Infinity;
  /** To the right of the way they went off. */
  readonly right = { x: 1, z: 0 };
  private readonly step = footprint();

  /** Says for which moment everything else is asked. */
  follow(time: number, owner: Owner, called: Deed | undefined) {
    const { step, right } = this;
    const round = owner.deeds.last('round');
    this.round = called && round && round.time > called.time && round.time <= time ? round : undefined;
    if (this.round) time = this.round.time;
    Object.assign(this, { time, owner, called, left: Infinity });
    if (!called || time <= called.time || !owner.trail.when(called.time, step)) return;
    this.from = step.path;
    const { at } = called;
    const gone = owner.trail.steps.find((one: Footprint) => one.time > called.time && Math.hypot(one.at.x - at.x, one.at.z - at.z) > NEAR);
    if (!gone || gone.time > time) return;
    this.left = gone.path;
    const way = Math.atan2(at.x - gone.at.x, at.z - gone.at.z);
    right.x = Math.cos(way);
    right.z = -Math.sin(way);
  }

  get gone() {
    return this.left < Infinity;
  }

  /** How far to the right of the way they went off this is. */
  beside({ x, z }: { x: number; z: number }) {
    return x * this.right.x + z * this.right.z;
  }

  /** Metres further for somebody who keeps `back` metres behind them. */
  further(back: number) {
    const { owner, called, step, from, left } = this;
    if (!owner || !called || !this.gone) return 0;
    let metres = 0;
    lately(this.time, EASE, (when, weight) => {
      const { path } = owner.trail.seen(Math.max(when, called.time), step)!;
      metres += weight * ramp(path, left, left + ROUSED) * Math.max(0, path - from - back + JOIN);
    });
    return metres;
  }

  /** Takes somebody who waits at `at` so many metres on, `aside` metres to the right of the owner's steps. */
  on(at: THREE.Vector3, metres: number, aside: number, venue?: Venue) {
    if (metres <= 0 || !this.owner) return;
    const { step } = this;
    if (!this.owner.trail.along(this.from + Math.max(0, metres - JOIN), step)) return;
    const k = ramp(metres, 0, JOIN);
    let x = step.at.x + Math.cos(step.way) * aside;
    let z = step.at.z - Math.sin(step.way) * aside;
    // Never on the far side of an outer wall.
    if (venue) ({ x, z } = clear(venue, clamp(x, FLOOR.minX + WALLS, FLOOR.maxX - WALLS), clamp(z, FLOOR.minZ + WALLS, FLOOR.maxZ - WALLS), 0, TALL, 1));
    at.x = mix(at.x, x, k);
    at.z = mix(at.z, z, k);
  }
}
