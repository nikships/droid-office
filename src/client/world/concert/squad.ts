import * as THREE from 'three';
import type { Act, Host, Spot } from './act';
import { bearing, footprint, type Footprint, type Friend, lately, type Owner, PARTY, since, wrap } from './owner';
import { ramp, type Cue, type Score } from './score';
import type { Figure } from './squad/figures';
import { BONES, bones, CLING, hold, pin, ROWS, Stance, type Mood } from './squad/moves';
import { RADIUS, STEP } from '../../player';
import { clear, distance, overhead, under, type Solid, type Venue } from './venue';

const STRANGERS = ['#4aa8e8', '#7fd05a', '#e35bd8', '#f2c230'];
/** How tall a droid is, against the owner's size. */
const TALL = 1.42;
/** Nobody stands closer to the owner, or to each other, than this many owner sizes. */
const ROOM = 0.95;
const ELBOWS = 0.7;
/** Furniture up to this many owner sizes high is hopped over, from this far off, and not walked round. */
const LOW = 1.25;
const RUN_UP = 1.1;
/** A wall with this many owner sizes of it either side of its middle has an inside, and they stay in there with the owner. */
const LONG = 1.8;
/** Seconds of the owner's way that go into where a friend is. */
const WINDOW = 0.9;
/** How far behind where they mean to be the owner can leave them, in owner sizes. */
const SLACK = 1.1;
/** A fence round the owner closer than this, in owner sizes, is theirs alone, or there would be no room for anybody. */
const OUTSIDE = 3.8;
/** Half the width of the view towards the focus that they keep out of, in radians. */
const VIEW = 0.46;
/** The most of it they give up to something wide, or they would be out of sight themselves. */
const BROAD = 0.66;
/** Half a droid at arm's length, in radians. */
const HALF = 0.14;
/** The second pair stand this much further round than the first. */
const FANNED = 0.32;
/** Which way from the owner's own, in radians to the right, how far, and how high in the air, in owner sizes. */
type Post = readonly [angle: number, away: number, high?: number];
const RUNNING: readonly Post[] = [
  [0.6, 3.0],
  [-0.66, 3.3],
  [1.45, 2.85],
  [-1.7, 3.0],
];
const RESTING: readonly Post[] = [
  [0.62, 2.9],
  [-0.66, 3.05],
  [1.2, 2.8],
  [-1.3, 2.9],
];
const FLYING: readonly Post[] = [
  [0.58, 3.8, 0.45],
  [-0.68, 4.4, -0.5],
  [1.3, 3.2, -1.0],
  [-1.5, 3.6, 0.9],
];
/** Where there may be room for somebody: how much further round the owner, and what share of the way out. */
const TRIES = [
  [0, 1],
  [0, 0.7],
  [0.6, 1],
  [0.6, 0.7],
  [1.3, 1],
  [0, 0.45],
  [1.3, 0.7],
  [0.6, 0.45],
  [2, 0.7],
  [1.3, 0.45],
  [2, 0.45],
] as const;
/** What a place knows about whoever comes along. */
type Company = Pick<Act, 'focus' | 'wide' | 'joins'>;
/** What they are fastened to stays where it is, whoever looks at them. */
const FASTENED: ReadonlySet<Spot['pose']> = new Set(['sit', 'floor', 'lie', 'hang', 'hold', 'cling']);
const { lerp, clamp } = THREE.MathUtils;

const hash = (text: string) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h >>> 0) % 9973) / 9973;
};
const noise = (n: number) => {
  const x = Math.sin(n * 91.3458) * 47453.5453;
  return x - Math.floor(x);
};

/** Nobody is nearer than this many owner sizes within this many radians of where the owner looks. */
export const LENS = { near: 2.5, wide: THREE.MathUtils.degToRad(25) };
/** How far off somebody is, in owner sizes, and how far from the middle of the view, measured to the nearest of them. */
export function inView({ eye, ahead: gaze, size }: Pick<Owner, 'eye' | 'ahead' | 'size'>, { at, size: tall }: Pick<Friend, 'at' | 'size'>) {
  const middle = Math.max(0.2, Math.hypot(at.x - eye.x, at.z - eye.z));
  const level = eye.y + (gaze.y / Math.max(0.2, Math.hypot(gaze.x, gaze.z))) * middle;
  pointed.set(at.x, clamp(level, at.y + 0.1 * tall, at.y + TALL * tall), at.z).sub(eye);
  return { far: pointed.length() / size, off: pointed.angleTo(gaze) };
}

/**
 * How much of somebody there is to see. An owner who is thrown at a friend, or has them against a wall, is quicker than
 * anyone can step aside, and would have a droid's back in their face for as long as it lasts.
 */
function solidity(owner: Owner, friend: Friend, sooner = 0) {
  const { far, off } = inView(owner, friend);
  return 1 - (1 - ramp(far - sooner, LENS.near - 0.6, LENS.near)) * (1 - ramp(off, LENS.wide, LENS.wide + 0.35));
}

export type Casting = {
  /** The colour a worker wears here, for a show that keeps one for somebody else. */
  tint?(color: string): string;
};

/** Who comes along: up to four of the owner's workers, or strangers when there are none. */
export function company(workers: Host['workers'], { tint = (color) => color }: Casting = {}): Friend[] {
  const chosen: { name: string | null; color: string }[] = workers.length ? workers.slice(0, PARTY) : STRANGERS.map((color) => ({ name: null, color }));
  return chosen.map(({ name, color }) => ({ name, color: tint(color), at: new THREE.Vector3(), yaw: 0, size: 1, present: 0, solid: 1 }));
}

/**
 * The owner's friends, running through the show with them. Where they are is worked out from the way the owner came and
 * the ground there is now, so a seek, a slow frame and a preview all find them in the same place.
 */
export class Squad {
  readonly figures: Figure[];
  readonly bones: Float32Array;
  private readonly dice: number[];
  private readonly stance = new Stance();
  private readonly near: Solid[] = [];
  /** Of those, what can be hopped over, and what can't. */
  private readonly low: Solid[] = [];
  private readonly walls: Solid[] = [];
  private readonly long: Solid[] = [];
  private readonly step = footprint();
  private readonly early = footprint();
  private readonly spare = footprint();
  private readonly foot: { y: number; on: Solid | null } = { y: 0, on: null };
  /** Where the owner is for this friend, how far round from the focus on their own side they keep, and how far off. */
  private readonly spot = { x: 0, y: 0, z: 0, show: 0, half: 0, aside: 0, away: 0, ok: false };
  /** What there was to see at the moments looked at this frame. */
  private readonly sights: { time: number; at: THREE.Vector3; wide: number }[] = [];
  private looked = 0;
  /** Where the owner looks, without the sharpest of the turns. */
  private readonly gaze = { eye: new THREE.Vector3(), ahead: new THREE.Vector3(), size: 1, yaw: 0, turn: 0 };
  private tight = 0;

  constructor(
    readonly friends: readonly Friend[],
    private readonly score: Pick<Score, 'cueAt'>,
    private readonly soft = false,
  ) {
    this.figures = friends.map((friend) => ({ friend, floor: 0, crown: TALL, named: 1 }));
    this.bones = new Float32Array(friends.length * BONES * ROWS * 4);
    this.dice = friends.map(({ name, color }, i) => hash(`${name ?? color}${i}`));
  }

  /** Where everyone is and what they are doing at this instant. `spots` are places a set has for them. */
  follow(cue: Cue, owner: Owner, venue: Venue, act: Company, spots: readonly (Spot | null)[] | 'away' | null = null) {
    const last = owner.trail.steps.at(-1);
    if (spots === 'away' || !last) {
      for (const [i, friend] of this.friends.entries()) {
        friend.present = 0;
        this.bones.fill(0, i * BONES * ROWS * 4, (i + 1) * BONES * ROWS * 4);
      }
      return;
    }
    this.looked = 0;
    this.near.length = 0;
    for (const solid of venue.solids ?? []) if (distance(solid, owner.at.x, owner.at.z) < 14 * owner.size) this.near.push(solid);
    const here: Venue = { ...venue, solids: this.near };
    this.low.length = this.walls.length = this.long.length = 0;
    for (const solid of this.near)
      (solid.top - last.floor < LOW * owner.size && !this.near.some((other) => (other.bottom ?? -Infinity) >= solid.top - 1e-3 && other.bottom! < solid.top + TALL * owner.size && distance(other, solid.x, solid.z) < 0)
        ? this.low
        : this.walls
      ).push(solid);
    for (const solid of this.walls) if (solid.half && Math.max(...solid.half) > LONG * owner.size) this.long.push(solid);
    this.tight = enclosed(this.long, owner);
    let groove = 0;
    lately(cue.time, 1, (time, weight) => void (groove += this.score.cueAt(time, cue.soft).driving ? weight : 0));
    let turned = 0;
    lately(cue.time, 0.25, (time, weight) => void (turned += wrap(owner.trail.seen(time, this.spare)!.yaw - owner.yaw) * weight));
    const yaw = owner.yaw + turned;
    const level = Math.cos(owner.pitch);
    this.gaze.eye.copy(owner.eye);
    this.gaze.ahead.set(-Math.sin(yaw) * level, Math.sin(owner.pitch), -Math.cos(yaw) * level);
    Object.assign(this.gaze, { size: owner.size, yaw, turn: Math.abs(turned) });
    for (const i of this.friends.keys()) this.one(i, cue, owner, here, act, spots?.[i] ?? null, last, groove);
  }

  /** What there is to see at a moment. It may be something else than a moment later. */
  private sight(time: number, owner: Owner, act: Company, soft: boolean) {
    for (let n = 0; n < this.looked; n++) if (this.sights[n].time === time) return this.sights[n];
    const sight = (this.sights[this.looked++] ??= { time, at: new THREE.Vector3(), wide: 0 });
    const cue = this.score.cueAt(time, soft);
    sight.time = time;
    act.focus(cue, sight.at, owner);
    sight.wide = act.wide?.(cue, owner) ?? 0;
    return sight;
  }

  private one(i: number, cue: Cue, owner: Owner, venue: Venue, act: Company, spot: Spot | null, last: Footprint, groove: number) {
    const friend = this.friends[i];
    const dice = this.dice[i];
    const { trail } = owner;
    const lag = 0.05 + 0.05 * i + 0.05 * dice;
    const { step } = this;
    const at = friend.at.set(0, 0, 0);
    let [size, aloft, there, way, vx, vz, toward, away, turning, parting] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const facing = trail.seen(cue.time, this.spare)!.way;
    const focus = this.sight(cue.time, owner, act, cue.soft).at;
    const view = bearing(owner.at, focus);
    const side = Math.sign(RESTING[i][0]);
    let [before, swung, unrest, half] = [view, 0, 0, 0];
    let [roomX, roomZ] = [0, 0];
    lately(cue.time - lag, WINDOW + 0.36 * this.tight, (time, weight, change) => {
      trail.seen(time, step);
      this.stand(i, time, owner, venue, this.sight(time, owner, act, cue.soft), last);
      const { x, y, z, ok } = this.spot;
      // Bearings and distances are averaged rather than places, or a turn would take everyone straight through the owner.
      // They are counted from the focus of their moment, round their own side, so no average of them is ever in the view.
      swung += wrap(this.spot.show - before);
      before = this.spot.show;
      unrest += Math.abs(swung) * weight;
      half += this.spot.half * weight;
      const round = swung - side * this.spot.aside;
      const post = this.spot.show - side * this.spot.aside;
      roomX += (x - Math.sin(post) * this.spot.away) * weight;
      roomZ += (z - Math.cos(post) * this.spot.away) * weight;
      toward += round * weight;
      turning += round * change;
      away += this.spot.away * weight;
      parting += this.spot.away * change;
      at.x += x * weight;
      at.y += y * weight;
      at.z += z * weight;
      vx += x * change;
      vz += z * change;
      size += step.size * weight;
      aloft += flying(step) * weight;
      there += ok ? weight : 0;
      way += wrap(step.way - facing) * weight;
    });
    way += facing;
    toward += view;
    // However suddenly the owner sets off, nobody is left so far behind that catching up would take them through the owner.
    const [tx, tz] = [at.x - owner.at.x, at.z - owner.at.z];
    const trailing = Math.hypot(tx, tz);
    // In a tight corner the post itself is nearer. The usual slack would take it through the owner and out the other side.
    const slack = Math.min(SLACK * owner.size, Math.max(0.01 * owner.size, 0.36 * away));
    const kept = trailing > 1e-6 ? (slack * Math.tanh(trailing / slack)) / trailing : 1;
    at.x = owner.at.x + tx * kept;
    at.z = owner.at.z + tz * kept;
    const loose = 1 - Math.tanh(trailing / slack) ** 2;
    let [ox, oz] = [0, 0];
    lately(cue.time, 0.3, (time, _, change) => {
      trail.seen(time, step);
      ox += (step.at.x - step.carried.x) * change;
      oz += (step.at.z - step.carried.z) * change;
    });
    vx = lerp(ox, vx, loose);
    vz = lerp(oz, vz, loose);
    const fallen = at.y - owner.at.y;
    at.y = owner.at.y + lerp(fallen, 2.4 * owner.size * Math.tanh(fallen / (2.4 * owner.size)), aloft);
    const [sx, sz] = [-Math.sin(toward), -Math.cos(toward)];
    at.x += sx * away;
    at.z += sz * away;
    // An arc between two posts along a wall bulges through it. Take the chord while there is no room to turn.
    at.x = lerp(at.x, roomX, this.tight);
    at.z = lerp(at.z, roomZ, this.tight);
    // How far off they stood a moment ago can be too far now that the owner is at an edge. Their posts were all on the floor.
    if (aloft < 0.5) this.ashore(venue, at, roomX, roomZ, size);
    vx += sx * parting + sz * away * turning;
    vz += sz * parting - sx * away * turning;
    friend.size = size;
    friend.present = ramp(there, 0.2, 0.7);

    // Up and down on an ordinary jump, a moment after the owner.
    let hop = 0;
    let climb = 0;
    const eager = 0.85 + 0.3 * dice;
    lately(cue.time - 0.02 - 0.07 * i - 0.05 * dice, 0.14, (time, weight, change) => {
      trail.seen(time, step);
      const high = hopped(step) * eager;
      hop += high * weight;
      climb += (high + (step.at.y / step.size) * flying(step)) * change;
    });

    const [onX, onZ] = [at.x, at.z];
    // While the view itself swings round, they are on their way out of it and not there yet.
    this.makeRoom(i, owner, venue, hop * size, focus, half * (1 - ramp(unrest, 0.06, 0.5)) * (1 - this.tight), aloft < 0.5);
    if (aloft < 0.5) this.ashore(venue, at, onX, onZ, size);
    const level = at.y;
    let [floor, sunk, vault] = [0, 0, 0];
    const rest = () => {
      floor = under(venue, at.x, at.z, Math.max(level, aloft > 0.5 ? level : owner.at.y), size, this.foot, 1.4).y;
      sunk = Number.isFinite(floor) && aloft < 0.5 ? clamp((floor - level) / size, 0, 0.22) : 0;
      at.y = Math.max(level + hop * size, floor);
      const ground = Math.max(level, floor);
      vault = 0;
      if (aloft < 0.5) for (const solid of this.low) if (solid.top > ground) vault = Math.max(vault, (solid.top - ground) * (1 - ramp(distance(solid, at.x, at.z) / size, 0.5 * RADIUS, RUN_UP + 0.55 * this.tight)));
      at.y = Math.max(at.y, ground + vault);
      // From where they are: over an edge, the floor they came off is above whatever is below, and no ceiling of theirs.
      const low = overhead(venue, at.x, at.z, ground, size) - TALL * size;
      if (at.y > low) at.y = Math.max(low, floor);
    };
    rest();
    // Higher or lower than they set out to be, they may be in the view after all.
    const [x, z] = [at.x, at.z];
    if (this.stepBack(friend, side, 1, venue)) {
      const settle = () => {
        if (aloft < 0.5) for (const wall of this.long) sameSide(wall, owner.at, at, at.y, size);
        const out = clear({ ...venue, solids: aloft < 0.5 ? this.walls : venue.solids }, at.x, at.z, at.y, TALL * size, size);
        [at.x, at.z] = [out.x, out.z];
        venue.keep?.(at);
      };
      settle();
      if (this.slip(friend)) {
        settle();
        // Beside the end of a wall there may now be room to step back.
        if (this.stepBack(friend, side, 1 - this.tight, venue)) settle();
      }
      rest();
      const off = () => aloft < 0.5 && Math.abs(floor - level) > 1.2 * size;
      if (off()) {
        // Nowhere to step back to on something this small, but there may be beside the view, or beside it and nearer.
        for (const share of [1, 0.75, 0]) {
          [at.x, at.z] = [x, z];
          if (share && this.slip(friend, share)) settle();
          rest();
          if (!off()) break;
        }
      }
    }
    if (Math.hypot(at.x - owner.at.x, at.z - owner.at.z) < 0.6 * owner.size && Math.abs(at.y - owner.at.y) < 1.5 * owner.size) friend.present = 0;

    const speed = Math.hypot(vx, vz) / size;
    const moving = ramp(speed, 0.6, 2);
    const eye = pointed.set(at.x, at.y + 1.1 * size, at.z);
    // Standing about, they half face the show and half each other.
    const show = bearing(at, focus);
    const you = bearing(at, owner.at);
    const chatty = ramp(Math.sin(cue.time * (0.31 + 0.1 * dice) + dice * 40) + 0.5 * Math.sin(cue.time * 0.83 + i * 2), -0.1, 0.5);
    const resting = show + clamp(wrap(you - show), -0.6, 0.6) * (0.5 + 0.5 * chatty);
    const going = aloft > 0.5 ? way : Math.atan2(-vx, -vz);
    friend.yaw = Math.atan2(lerp(Math.sin(resting), Math.sin(going), Math.max(moving, aloft)), lerp(Math.cos(resting), Math.cos(going), Math.max(moving, aloft)));

    let settled = 0;
    let fast = 0;
    if (spot) {
      settled = spot.settled ?? 1;
      const tall = spot.pose === 'cling' ? (spot.size ?? owner.size) : 0;
      at.lerp(pointed.set(spot.at.x + Math.sin(spot.yaw) * CLING.on * tall, spot.at.y - CLING.up * tall, spot.at.z + Math.cos(spot.yaw) * CLING.on * tall), settled);
      if (settled < 1) this.goRound(side, spot.at, settled, at);
      friend.yaw += wrap(spot.yaw - friend.yaw) * settled;
      friend.size = lerp(size, spot.size ?? owner.size, settled);
      friend.present = Math.max(friend.present, settled);
      // Crossing the view on the way to a seat, they can still step back until they actually take it.
      if (FASTENED.has(spot.pose)) fast = ramp(settled, 0.85, 1);
      if (settled > 0 && this.stepBack(friend, side, 1 - fast, venue) && fast < 1) {
        const [x, z] = [at.x, at.z];
        // Looked straight in the face they go to their own side, or they would dither in the middle.
        if (this.slip(friend, 1, -0.17 * side)) {
          const out = clear(venue, lerp(x, at.x, settled * (1 - fast)), lerp(z, at.z, settled * (1 - fast)), at.y, TALL * size, size);
          [at.x, at.z] = [out.x, out.z];
          this.stepBack(friend, side, 1 - fast, venue);
        }
      }
    }
    const looked = this.lookedAt(cue.time, owner, at);
    const attention = Math.max(looked, chatty * (1 - 0.7 * moving));
    const look = (target: THREE.Vector3) => ({ yaw: wrap(friend.yaw - bearing(eye, target)), pitch: Math.atan2(target.y - eye.y, Math.hypot(target.x - eye.x, target.z - eye.z)) });
    const toYou = look(owner.eye);
    const toShow = look(focus);
    const mood: Mood = {
      time: cue.time,
      beat: cue.beat,
      kick: cue.kick,
      groove,
      dice,
      which: i,
      soft: this.soft || cue.soft,
      speed: speed * (1 - settled),
      climb: climb * (1 - settled),
      aloft: aloft * (1 - settled),
      hop: Math.max(hop, vault / size) * (1 - settled),
      gazeYaw: clamp(lerp(clamp(toShow.yaw, -1.2, 1.2), clamp(toYou.yaw, -1.2, 1.2), attention), -1.15, 1.15),
      gazePitch: clamp(lerp(toShow.pitch, toYou.pitch, attention), -0.6, 0.7),
      thereYaw: toShow.yaw,
      therePitch: toShow.pitch,
      pointing: this.pointing(i, cue) * (Math.abs(toShow.yaw) < 1.9 ? 1 : 0),
      waving: looked * (1 - moving),
      ...this.answers(i, cue, owner),
      pose: spot?.pose ?? 'stand',
      posed: settled,
      tip: spot?.tip,
    };
    hold(this.stance, mood);
    this.stance.add({ dip: sunk });
    const lid = Math.abs((((cue.time + dice * 17) % (4.2 + 2 * dice)) + 4.2 + 2 * dice) % (4.2 + 2 * dice));
    const blink = ramp(Math.abs(lid - 0.12), 0, 0.1);
    // They spring up out of the ground rather than appear.
    const risen = (friend.present *= act.joins?.(cue, i) ?? 1);
    bones(this.stance, at, friend.yaw, friend.size * risen, blink, -cue.beat * 0.8 - dice * 6, this.bones, i);
    if (spot?.pose === 'cling' && fast > 0) at.add(pin(this.bones, i, spot.at, fast, pointed));
    // A grip can move the whole body. Check the sight line where it ends up, not where it stood before reaching.
    friend.solid = spot?.pose === 'floor' || spot?.pose === 'lie' || spot?.pose === 'sit' ? solidity(owner, friend, 0.35) : lerp(solidity(owner, friend), 1, fast);
    const figure = this.figures[i];
    figure.floor = settled > 0.5 ? spot!.at.y : floor;
    figure.named = spot?.named ?? 1;
    figure.crown = at.y + (TALL + this.stance.get('hop') - this.stance.get('dip')) * friend.size;
  }

  /** Where somebody running after the owner would have been at one moment of the way here. */
  private stand(i: number, time: number, owner: Owner, venue: Venue, { at: focus, wide }: { at: THREE.Vector3; wide: number }, last: Footprint) {
    const { step, early, spot } = this;
    const { trail } = owner;
    const { size } = step;
    trail.seen(time - 0.9, early);
    const rest = 1 - ramp(step.path - early.path, 0.3, 2.4);
    trail.seen(time - 0.2, early);
    const past = Math.max(1 / 60, step.time - early.time);
    const moved = ahead.subVectors(step.at, early.at).sub(step.carried).add(early.carried);
    // They know where the owner is off to, and overshoot when it turns out they were not.
    moved
      .setY(0)
      .multiplyScalar((WINDOW / 2 + 0.05 * i) * 0.85 * (past >= 0.1 ? 1 / past : 0))
      .clampLength(0, (4.5 - 3.5 * ramp(Math.abs(wrap(step.yaw - early.yaw)), 0.1, 0.5)) * size);
    const from = came.copy(step.at).add(last.carried).sub(step.carried);
    const air = flying(step);

    // Use the moment of each step: a sway now must not move every past footfall across a wall at once.
    const angle = lerp(lerp(RUNNING[i][0], RESTING[i][0], rest), FLYING[i][0], air) + 0.07 * Math.sin(time * 0.45 + i * 2.1);
    const away = lerp(lerp(RUNNING[i][1], RESTING[i][1], rest), FLYING[i][1], air) * (1 + 0.05 * Math.sin(time * 0.37 + i * 1.3));
    const side = Math.sign(RESTING[i][0]);
    const show = bearing(step.at, focus);
    const far = Math.hypot(focus.x - step.at.x, focus.z - step.at.z);
    const half = clamp(Math.atan2(wide / 2, far) + HALF, VIEW, BROAD) * ramp(far / size, 0.9, 2);
    // Whoever's place would be over on the other side has it mirrored on their own, and nobody crosses the view.
    const aside = Math.max(Math.abs(wrap(step.way - angle - show)), half + (i > 1 ? FANNED : 0));
    const round = (x: number, z: number) => THREE.MathUtils.euclideanModulo(side * (show - Math.atan2(-x, -z)), Math.PI * 2);
    spot.show = show;
    spot.half = half;
    spot.aside = aside;

    if (air > 0.5) {
      const dx = -Math.sin(show - side * aside) * away * size;
      const dz = -Math.cos(show - side * aside) * away * size;
      const out = clear(venue, from.x + dx + moved.x, from.z + dz + moved.z, from.y, TALL * size, size);
      spot.away = away * size;
      spot.x = out.x - dx;
      spot.z = out.z - dz;
      under(venue, out.x, out.z, from.y, size, this.foot);
      const drift = (FLYING[i][2] ?? 0) + 0.25 * Math.sin(time * 0.6 + i * 2);
      spot.y = Math.max(this.foot.y, lerp(from.y - hopped(step) * size, from.y + drift * size, air));
      spot.ok = true;
      return;
    }
    const level = step.floor + last.carried.y - step.carried.y;
    const { bounds } = venue;
    for (const [turn, share] of TRIES) {
      // Never as far round as the other side, or the way back would be through somebody.
      const toward = show - side * (turn ? Math.max(aside, Math.min(aside + turn, Math.PI * 0.92)) : aside);
      const dx = -Math.sin(toward) * away * size;
      const dz = -Math.cos(toward) * away * size;
      let x = from.x + (dx + moved.x) * share;
      let z = from.z + (dz + moved.z) * share;
      let [px, pz] = [dx * share, dz * share];
      const fence = bounds ? Math.max(bounds.radius, OUTSIDE * size) : Infinity;
      const out = bounds ? Math.hypot(x - bounds.x, z - bounds.z) : 0;
      if (bounds && out > fence) {
        // Along the inside of the fence to the owner's side, not off to the back because the front is shut.
        const nx = bounds.x + ((x - bounds.x) * fence) / out;
        const nz = bounds.z + ((z - bounds.z) * fence) / out;
        px += nx - x;
        pz += nz - z;
        x = nx;
        z = nz;
      }
      const seen = Math.abs(wrap(Math.atan2(from.x - x, from.z - z) - step.yaw)) < LENS.wide + 0.08;
      if (seen && Math.hypot(x - from.x, z - from.z) < (LENS.near + 0.1) * size) continue;
      if (!this.walkable(venue, from, x - from.x, z - from.z, level, size)) continue;
      spot.away = Math.hypot(px, pz);
      if (spot.away > 1e-3 * size) spot.aside = clamp(round(px, pz), half, Math.PI * 2 - half);
      spot.x -= px;
      spot.z -= pz;
      return;
    }
    // No room beside them: in single file, exactly where they walked.
    const back = trail.along(step.path - 1.25 - 1.15 * i, early);
    const file = back ? ahead.copy(early.at).add(last.carried).sub(early.carried) : from;
    under(venue, file.x, file.z, Math.max(file.y, level), size, this.foot);
    spot.away = Math.hypot(file.x - from.x, file.z - from.z);
    if (spot.away > 1e-3 * size) spot.aside = round(file.x - from.x, file.z - from.z);
    const seen = spot.aside < half || spot.aside > Math.PI * 2 - half;
    spot.x = from.x;
    spot.z = from.z;
    spot.y = Number.isFinite(this.foot.y) ? this.foot.y : level;
    spot.ok = !!back && !seen && Number.isFinite(this.foot.y);
  }

  /** Whether somebody could get from the owner to a spot this far off without climbing a wall or stepping off an edge. */
  private walkable(venue: Venue, from: THREE.Vector3, dx: number, dz: number, level: number, size: number): boolean {
    const { foot, spot } = this;
    let high = level;
    for (let k = 1; k <= 4; k++) {
      const x = from.x + (dx * k) / 4;
      const z = from.z + (dz * k) / 4;
      under(venue, x, z, high, size, foot, 0.6);
      if (Math.abs(foot.y - high) > 0.75 * size) return false;
      if (k < 4) {
        high = foot.y;
        for (const solid of venue.solids!) if (high < solid.top - LOW * size && high + TALL * size > (solid.bottom ?? -Infinity) && distance(solid, x, z) < 0.05 * size) return false;
      }
    }
    const out = clear(venue, from.x + dx, from.z + dz, foot.y, TALL * size, size);
    if (Math.hypot(out.x - from.x - dx, out.z - from.z - dz) > 0.8 * size) return false;
    const { x, z } = out;
    const { bounds } = venue;
    if (bounds && Math.hypot(x - bounds.x, z - bounds.z) > Math.max(bounds.radius, OUTSIDE * size) + 1e-3 * size) return false;
    if (venue.keep) {
      venue.keep(pointed.set(x, foot.y, z));
      if (Math.hypot(pointed.x - x, pointed.z - z) > 0.4 * size) return false;
    }
    under(venue, x, z, foot.y, size, foot, 0.6);
    if (Math.abs(foot.y - high) > 0.75 * size) return false;
    spot.x = x;
    spot.z = z;
    spot.y = foot.y;
    spot.ok = true;
    return true;
  }

  /** How much further off somebody close up in the view ought to be, in owner sizes. */
  private crowds(friend: Friend): number {
    const { far, off } = inView(this.gaze, friend);
    return (LENS.near + 0.12 - far) * (1 - ramp(off, LENS.wide + 0.04, LENS.wide + 0.6));
  }

  /** Whoever is close up in the view backs off until they are not, by this much of the way. Going round would mean jumping from one side to the other. */
  private stepBack(friend: Friend, side: number, much: number, venue: Venue): boolean {
    const { gaze } = this;
    const { at } = friend;
    const room = this.crowds(friend);
    if (room <= 0 || much <= 0) return false;
    const [dx, dz] = [at.x - gaze.eye.x, at.z - gaze.eye.z];
    const flat = Math.hypot(dx, dz);
    const aside = gaze.yaw - side * LENS.wide;
    const nx = flat > 1e-3 * gaze.size ? dx / flat : -Math.sin(aside);
    const nz = flat > 1e-3 * gaze.size ? dz / flat : -Math.cos(aside);
    // Only as far as the wall behind them. Put out of the far side of it, they would be back in a frame later.
    const retreat = lerp(1, 0.6 * ramp(flat / gaze.size, 0.85, 2.45) * (1 - ramp(gaze.turn, 0.05, 0.26)), this.tight);
    const back = free(venue, at, nx, nz, room * gaze.size * much * retreat, friend.size);
    at.x += nx * back;
    at.z += nz * back;
    return true;
  }

  /** With something at their back that they can't step through, they go off to the side they are nearer to. */
  private slip({ at, size }: Friend, share = 1, lean = 0): boolean {
    const { eye, yaw, ahead: gaze, size: own, turn } = this.gaze;
    const { far } = inView(this.gaze, { at, size });
    const tight = ramp(LENS.near + 0.1 - far, 0, 0.25) * (1 - this.tight * ramp(turn, 0.07, 0.26));
    const [dx, dz] = [at.x - eye.x, at.z - eye.z];
    const flat = Math.max(0.3 * own, Math.hypot(dx, dz));
    const from = wrap(Math.atan2(-dx, -dz) - yaw);
    // A slow glance needs a quick sidestep. During a spin the same response would fling them across the whole view in a frame.
    const to = ((LENS.wide + 0.22) / Math.max(0.6, Math.hypot(gaze.x, gaze.z))) * Math.tanh((from + lean) / (0.08 + 0.3 * this.tight + Math.min(0.2, turn * 0.65)));
    if (tight <= 0 || (Math.abs(from) > LENS.wide && Math.abs(to) <= Math.abs(from))) return false;
    const way = yaw + lerp(from, to, tight);
    at.x = eye.x - Math.sin(way) * flat * share;
    at.z = eye.z - Math.cos(way) * flat * share;
    return true;
  }

  /** Whoever stands out past an edge comes back towards a place on the floor, as far as the floor. */
  private ashore(venue: Venue, at: THREE.Vector3, x: number, z: number, size: number) {
    const over = (k: number) => at.y - under(venue, lerp(at.x, x, k), lerp(at.z, z, k), at.y, size, this.foot, 0.6).y > 1.2 * size;
    if (!over(0) || over(1)) return;
    let [out, on] = [0, 1];
    for (let n = 0; n < 7; n++) {
      const k = (out + on) / 2;
      if (over(k)) out = k;
      else on = k;
    }
    at.x = lerp(at.x, x, on);
    at.z = lerp(at.z, z, on);
  }

  /** On the way to a spot they keep to their own side of where the owner looks, and only cross it at the end. */
  private goRound(side: number, spot: THREE.Vector3, settled: number, at: THREE.Vector3) {
    const { eye, yaw, size } = this.gaze;
    const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
    const across = ({ x, z }: THREE.Vector3) => side * ((x - eye.x) * c - (z - eye.z) * s);
    const deep = -(at.x - eye.x) * s - (at.z - eye.z) * c;
    const clear = (1.2 * size + 0.15 * Math.max(0, deep)) * ramp(deep / size, -0.5, 0.8);
    const short = lerp(clear, Math.min(clear, across(spot)), ramp(settled, 0.55, 1)) - across(at);
    if (deep < -0.5 * size || short <= 0) return;
    at.x += side * c * short;
    at.z -= side * s * short;
  }

  /** Steps out of the owner's way and view, off each other's toes and out of whatever is solid. */
  private makeRoom(i: number, owner: Owner, venue: Venue, hop: number, focus: THREE.Vector3, half: number, standing: boolean) {
    const friend = this.friends[i];
    const { at, size } = friend;
    const view = bearing(owner.at, focus);
    const beyond = Math.hypot(focus.x - owner.at.x, focus.z - owner.at.z);
    /** How far to the left of the view they are, and at what distance. */
    const across = () => ({ off: wrap(bearing(owner.at, at) - view), far: Math.hypot(at.x - owner.at.x, at.z - owner.at.z) });
    const give = (x: number, z: number, room: number, brush = false) => {
      const dx = at.x - x;
      const dz = at.z - z;
      const far = Math.hypot(dx, dz);
      if (far >= room) return;
      // From dead centre, off to their own side.
      const side = owner.yaw - RESTING[i][0];
      const nx = far > 1e-3 * size ? dx / far : -Math.sin(side);
      const nz = far > 1e-3 * size ? dz / far : -Math.cos(side);
      // Two who cross brush past each other. Kept all the way apart, the second would be flung round the first in a frame.
      const apart = lerp(brush ? room * Math.sin((Math.PI / 2) * (far / room)) : room, far * (1 + 0.15 * (1 - far / room)), this.tight);
      at.x = x + nx * apart;
      at.z = z + nz * apart;
    };
    for (let pass = 0; pass < 3; pass++) {
      if (!pass && Math.abs(at.y - owner.at.y) < 1.7 * owner.size) give(owner.at.x, owner.at.z, ROOM * Math.max(size, owner.size));
      if (!pass) for (let j = 0; j < i; j++) if (Math.abs(this.friends[j].at.y - at.y) < TALL * size) give(this.friends[j].at.x, this.friends[j].at.z, ELBOWS * size, true);
      const { off, far } = across();
      if (far < beyond && Math.abs(off) < half) {
        const edge = view + half * (off ? Math.sign(off) : -Math.sign(RESTING[i][0]));
        at.x = owner.at.x - Math.sin(edge) * far;
        at.z = owner.at.z - Math.cos(edge) * far;
      }
      const [x, z] = [at.x, at.z];
      if (!pass) this.stepBack(friend, Math.sign(RESTING[i][0]), 1 - this.tight, venue);
      // Not off a ledge.
      if (standing && (x !== at.x || z !== at.z) && at.y - under(venue, at.x, at.z, at.y, size, this.foot, 0.6).y > 1.2 * size) [at.x, at.z] = [x, z];
      const [px, pz] = [at.x, at.z];
      if (standing) for (const wall of this.long) sameSide(wall, owner.at, at, at.y + hop, size);
      // Clamping to one wall may put them behind a wall already checked at a corner.
      const clamped = px !== at.x || pz !== at.z;
      venue.keep?.(at);
      const out = clear({ ...venue, solids: standing ? this.walls : venue.solids }, at.x, at.z, at.y + hop, TALL * size, size);
      at.x = out.x;
      at.z = out.z;
      if (!out.touched && !clamped) break;
    }
  }

  /** 1 once the owner has had their eyes on somebody for a moment, and back to 0 when they have been waved at long enough. */
  private lookedAt(time: number, { trail, eye, pitch, size }: Owner, at: THREE.Vector3): number {
    const to = Math.atan2(eye.x - at.x, eye.z - at.z);
    const far = Math.hypot(at.x - eye.x, at.z - eye.z) / size;
    if (far > 9 || far < 0.3) return 0;
    const level = Math.abs(pitch - Math.atan2(at.y + 0.9 * size - eye.y, far * size)) < 0.45 ? 1 : 0;
    const wide = 0.1 + 0.3 / far;
    const seen = (moment: number) => (Math.abs(wrap(trail.seen(moment, this.early)!.yaw - to)) < wide ? 1 : 0);
    let [short, long] = [0, 0];
    lately(time, 0.7, (moment, weight) => void (short += seen(moment) * weight));
    lately(time, 5, (moment, weight) => void (long += seen(moment) * weight));
    return level * ramp(short, 0.5, 0.95) * (1 - ramp(long, 0.75, 0.95));
  }

  /** Every four bars one or two of them point at whatever there is to see. */
  private pointing(i: number, cue: Cue): number {
    const round = Math.floor(cue.beat / 16);
    if (noise(round * 7.3 + i * 3.1) > 0.38) return 0;
    const b = cue.beat - round * 16 - 2 - 4 * Math.floor(noise(round * 1.7 + i) * 3);
    return ramp(b, 0, 0.5) * (1 - ramp(b, 3, 3.8));
  }

  /** What they do about the last things the owner did. */
  private answers(i: number, cue: Cue, owner: Owner): Pick<Mood, 'cheering' | 'braced' | 'emote'> {
    const late = 0.12 + 0.11 * i + 0.08 * this.dice[i];
    const thrown = since(owner.deeds.last('launch'), cue) - late;
    const cheering = ramp(thrown, 0, 0.18) * (1 - ramp(thrown, 1.4, 2.1));
    const landing = owner.deeds.last('land');
    const landed = since(landing, cue) - 0.03 - 0.07 * i;
    const braced = landing && landed > 0 && landed < 1 ? clamp((landing.strength - 3) / 12, 0, 1) * ramp(landed, 0, 0.06) * Math.exp(-5.5 * landed) : 0;
    const copied = owner.deeds.last('emote');
    const ago = since(copied, cue) - 0.3 - 0.22 * i - 0.1 * this.dice[i];
    const long = copied?.what === 'dance' ? 4.5 : 2.2;
    const amount = ramp(ago, 0, 0.22) * (1 - ramp(ago, long, long + 0.35));
    return { cheering, braced, emote: copied && amount > 0 ? { what: copied.what ?? 'wave', amount, since: ago } : null };
  }
}

/** A wall or a corner still leaves room to turn. In a room just a few posts across they gather more slowly. */
function enclosed(walls: readonly Solid[], { at, size }: Owner) {
  if (walls.length < 4) return 0;
  let [north, south, east, west] = [Infinity, Infinity, Infinity, Infinity];
  for (const { x, z, yaw = 0, half, top, bottom = -Infinity } of walls) {
    if (top < at.y + size || bottom > at.y) continue;
    const flat = half![0] > half![1];
    const [long, thin] = flat ? half! : [half![1], half![0]];
    const [ux, uz] = flat ? [Math.cos(yaw), -Math.sin(yaw)] : [Math.sin(yaw), Math.cos(yaw)];
    if (Math.abs((x - at.x) * ux + (z - at.z) * uz) > long) continue;
    const out = (z - at.z) * ux - (x - at.x) * uz;
    const gap = (Math.abs(out) - thin) / size;
    if (gap < 0) continue;
    if (Math.abs(ux) > Math.abs(uz)) {
      if (ux * out > 0) south = Math.min(south, gap);
      else north = Math.min(north, gap);
    } else if (uz * out > 0) west = Math.min(west, gap);
    else east = Math.min(east, gap);
  }
  return 1 - ramp(Math.max(north + south, east + west), 14, 20);
}

/** How far somebody can go one way, up to `far` metres, before they are up against something. */
function free({ solids = [] }: Venue, { x, y, z }: THREE.Vector3, nx: number, nz: number, far: number, size: number): number {
  const room = RADIUS * size;
  let clearTo = far;
  for (const solid of solids) {
    if (y >= solid.top - STEP * size || y + TALL * size <= (solid.bottom ?? -Infinity)) continue;
    // The distance to it is how far there is certainly nothing of it, so this never goes past.
    let along = 0;
    let gap = distance(solid, x, z) - room;
    for (let n = 0; n < 16 && along < clearTo; n++) {
      // Whoever leans on it can still walk away from it, or along it.
      const on = along + Math.max(gap, 0.06 * size);
      const next = distance(solid, x + nx * on, z + nz * on) - room;
      if (next < 0 && next < gap - 1e-3 * size) break;
      along = on;
      gap = next;
    }
    clearTo = Math.min(clearTo, along);
  }
  return clearTo;
}

/** Puts somebody who has got into a wall, or through it, back on the side of it that the owner is on. */
function sameSide({ x, z, top, bottom = -Infinity, half, yaw = 0 }: Solid, owner: THREE.Vector3, at: THREE.Vector3, y: number, size: number) {
  if (y >= top - STEP * size || y + TALL * size <= bottom) return;
  const flat = half![0] > half![1];
  const [long, thin] = flat ? half! : [half![1], half![0]];
  // Along the wall, and out of it.
  const [ux, uz] = flat ? [Math.cos(yaw), -Math.sin(yaw)] : [Math.sin(yaw), Math.cos(yaw)];
  const out = (p: THREE.Vector3) => (p.z - z) * ux - (p.x - x) * uz;
  const theirs = out(owner);
  if (Math.abs(theirs) <= thin) return;
  const side = Math.sign(theirs);
  const short = thin + RADIUS * size - out(at) * side;
  if (short <= 0) return;
  // A post can overshoot both walls at a corner. Test where the path crosses this wall, not just where it ends.
  const across = (p: THREE.Vector3) => (p.x - x) * ux + (p.z - z) * uz;
  if (Math.abs(across(at)) > long) {
    const beyond = -out(at) * side;
    if (beyond < 0 || Math.abs(lerp(across(owner), across(at), Math.abs(theirs) / (Math.abs(theirs) + beyond))) > long) return;
  }
  at.x -= uz * side * short;
  at.z += ux * side * short;
}

/** The part of a height that is an ordinary jump: all of a small one, none of a long flight. */
function hopped({ grounded, flying, at, floor, size }: Footprint): number {
  const high = (at.y - floor) / size;
  // Over nothing at all the height is endless.
  return grounded || flying || high <= 0 || high >= 3 ? 0 : high * (1 - ramp(high, 1.2, 3));
}
/** How much of a moment was flight, and not standing or an ordinary jump. */
function flying({ grounded, flying: aloft, at, floor, size }: Footprint): number {
  if (aloft) return 1;
  if (grounded) return 0;
  const high = (at.y - floor) / size;
  return high < 0 ? ramp(-high, 0, 1.2) : ramp(high, 1.2, 3);
}
const ahead = new THREE.Vector3();
const came = new THREE.Vector3();
const pointed = new THREE.Vector3();
