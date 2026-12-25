import * as THREE from 'three';
import { GRAVITY, JUMP_V } from '../../../player';
import type { Owner } from '../../concert/owner';
import { LENS, type Venue } from '../../concert/venue';
import type { Deck } from './deck';
import { DECK } from './deck';
import type { Stairs } from './stairs';
import { WIDE } from './stairs';
import { SATIN } from './track';
import { BORE } from './tunnel';
import { BEAT, TURNS, type Way } from './way';

const { clamp, lerp, smoothstep } = THREE.MathUtils;

/** Somebody's soles stay this far inside the wall of the flume, so their eyes never go through it. */
const SKIN = 0.95;
/** How far the owner may fly from the way while they are loose among the pipes. */
const LOOSE = 7.5;
/** Rooftops are about this high. Above them somebody may drift out over the city. */
const ROOFS = 12;
/** Half the width of the cap that throws the owner out of the grass. */
export const CAP = 2.9;
/** Where in a beat whoever the kick has not thrown yet is thrown anyway. Before it, a jump is a jump on the kick. */
const THROWN = 0.24;
/** Seconds a jump can be asked for before the ground is near enough, and how near that is. The street falls away under them after every kick. */
const ASKED = 0.2;
const NEAR = 1.2;
/** The most of their own running speed that a bounce keeps, metres a second. */
const RUNS = 12;
/** Beats of the street a hop starts on, and the beat it comes down on. The long one is under the headliner's first call. */
const HOPS = [10, 11, 12, 14, 15, TURNS.edge - 0.04];

/** What the soft ride's launches lose in `Body.launch`, given back: it goes less far, and bounces just the same. */
const GENTLE = Math.sqrt(0.45);

/** Fast on the kick, and in the last breath before it. */
const near = (beat: number) => {
  const phase = beat - Math.floor(beat);
  return Math.max(Math.exp(-5.2 * phase), smoothstep(phase, 0.8, 1));
};

/** Carries the owner through all four wonders. Everything here is in the ride's own metres but what goes in and out. */
export function ride(way: Way, deck: Deck, stairs: Stairs, shift: THREE.Vector3, land: (x: number, z: number) => number) {
  const { soft } = way;
  const on = new THREE.Vector3();
  const at = new THREE.Vector3();
  const speed = new THREE.Vector3();
  const before = new THREE.Vector3();
  const drift = new THREE.Vector3();
  const dir = new THREE.Vector3();
  let beat = 0;
  let time = 0;
  /** When `play` last threw them, to tell its own throws from the ground's. */
  let mine = 0;
  let pressing = false;
  let asked = Number.NEGATIVE_INFINITY;
  let leapt = Number.NEGATIVE_INFINITY;
  /** Shares of the office's gravity. A bounce lasts as long in reduced motion and goes half as high. */
  const pull = (now: number) => (now < TURNS.stairs - 0.2 ? (soft ? 1.15 : 2) : soft ? 1.7 : 2.5);
  const ground = (x: number, z: number): number => {
    if (beat < TURNS.thrown) return Math.max(land(x, z), Math.hypot(x, z) < CAP + 0.4 ? way.at(beat, on).y : -Infinity);
    if (beat < TURNS.edge) return deck.height(x, z, beat, time);
    return beat < TURNS.caught ? stairs.height(z) : -Infinity;
  };
  const venue: Venue = {
    ground: (x, z) => ground(x - shift.x, z - shift.z) + shift.y,
    near: 0.09,
    keep(p) {
      p.sub(shift);
      way.at(beat, on);
      if (beat >= TURNS.thrown && beat < TURNS.out) {
        p.sub(on);
        way.speed(beat, dir).normalize();
        // Catch up along the pipe while it is still straight. Waiting for the bend spends all the slack in a few frames.
        p.addScaledVector(dir, -p.dot(dir) * smoothstep(beat, TURNS.thrown, TURNS.swallowed));
        const room = lerp(LOOSE, BORE - SKIN, smoothstep(beat, TURNS.swallowed - 1.2, TURNS.swallowed - 0.1));
        const away = p.length();
        if (away > room) p.multiplyScalar(room / away);
        p.add(on);
      } else if (beat >= TURNS.out && beat < TURNS.caught) {
        const street = beat < TURNS.edge;
        const long = street ? lerp(BORE, DECK.long - 1, smoothstep(beat, TURNS.out, TURNS.out + 1)) : lerp(DECK.long - 1, 8, smoothstep(beat, TURNS.edge, TURNS.edge + 1));
        p.z = clamp(p.z, on.z - long, on.z + long);
        // A steep shoulder shoves somebody falling fast sideways at the speed of their fall, then stops them dead.
        const out = DECK.wide - 0.6 + Math.max(0, p.y - ROOFS) * 0.35;
        const over = street ? out : lerp(out, WIDE - 1, smoothstep(beat, TURNS.edge, TURNS.stairs - 0.3));
        p.x = clamp(p.x, -over, over);
        // Never left behind by a step it came at too low.
        if (beat > TURNS.lands && (street || beat > TURNS.stairs - 0.5)) p.y = Math.max(p.y, ground(p.x, p.z));
      } else if (beat >= TURNS.caught) {
        const k = smoothstep(beat, TURNS.caught, TURNS.caught + 1.5);
        p.sub(on);
        const room = lerp(Math.hypot(WIDE - 1, 8), SATIN - 0.5, k);
        const flat = Math.hypot(p.x, p.z);
        if (flat > room) void ((p.x *= room / flat), (p.z *= room / flat));
        p.y = clamp(p.y, lerp(-14, 0, k), lerp(16, 2.6, k));
        p.add(on);
      }
      p.add(shift);
    },
    drift,
  };

  return {
    /** What there is to stand on, swim through and slide round, with the owner's soles at `feet` in the scene. */
    venue(now: number, seconds: number, feet: THREE.Vector3): Venue {
      beat = now;
      time = seconds;
      at.copy(feet).sub(shift);
      way.at(beat, on);
      way.speed(beat, speed);
      venue.bounds = undefined;
      venue.jump = 1;
      venue.pace = 1;
      venue.gravity = 1;
      venue.lens = LENS;
      drift.set(0, 0, 0);
      if (beat < TURNS.thrown) {
        venue.mode = 'walk';
        // A held jump must not keep firing on alternate frames as the cap overtakes the feet.
        if (speed.y > JUMP_V && Math.hypot(at.x, at.z) < CAP + 0.4) venue.jump = 0;
        if (beat > -0.05) venue.bounds = { x: shift.x, z: shift.z, radius: CAP - 0.5 };
      } else if (beat < TURNS.out) {
        venue.mode = 'fly';
        const inside = smoothstep(beat, TURNS.swallowed - 0.5, TURNS.swallowed);
        venue.pace = lerp(1.2, 1.5, inside);
        venue.lens = lerp(66, 68, inside);
        const hurry = lerp(0.7, 7, smoothstep(beat, TURNS.swallowed - 1.3, TURNS.swallowed));
        drift.copy(speed).addScaledVector(on.sub(at), hurry * (1 - inside));
        // Down is wherever the bend throws them: the floor on the straight, and a long way up the wall in a turn.
        dir.copy(speed).normalize();
        way
          .speed(beat + 0.12, at)
          .sub(way.speed(beat - 0.12, before))
          .divideScalar(0.24 * BEAT);
        at.addScaledVector(dir, -at.dot(dir));
        before.set(0, -8.5, 0).addScaledVector(at, soft ? -0.1 : -0.13);
        drift.addScaledVector(before.clampLength(0, 17), inside);
      } else if (beat < TURNS.caught) {
        venue.mode = 'walk';
        venue.gravity = pull(beat);
        venue.pace = soft ? 1.1 : 1.5;
        venue.jump = beat < TURNS.edge ? (soft ? 1.3 : 1.7) + (soft ? 1.2 : 2.7) * near(beat) : (soft ? 1.7 : 2.3) + near(beat);
        drift.set(speed.x, 0, speed.z);
      } else {
        venue.mode = 'fly';
        venue.pace = 0.8;
        venue.lens = 64;
        drift.copy(speed).addScaledVector(on.sub(at), lerp(1, 5, smoothstep(beat, TURNS.caught, TURNS.caught + 1.2)));
      }
      return venue;
    },
    /** Somewhere to stand for whoever turns up in the middle of it. */
    spawn(now: number, seconds: number, out: THREE.Vector3): THREE.Vector3 {
      beat = now;
      time = seconds;
      way.at(beat, out);
      if ((beat >= TURNS.lands && beat < TURNS.edge) || (beat >= TURNS.stairs && beat < TURNS.caught)) out.y = ground(out.x, out.z);
      return out;
    },
    /** Throws the owner about on the beat, from wherever they have got to, so that they come down on one. */
    play(now: number, seconds: number, dt: number, owner: Owner, startOf: (beat: number) => number): 'thrown' | 'out' | 'edge' | 'bounce' | 'caught' | 'tight' | null {
      beat = now;
      time = seconds;
      const { body, deeds } = owner;
      at.copy(owner.at).sub(shift);
      const thrownSince = (from: number) => deeds.log.some(({ kind, time: when }) => kind === 'launch' && when > startOf(from) - 1e-3);
      /** Up at whatever speed brings them down on the ground at a beat. */
      const toss = (lands: number, runs = false) => {
        mine = seconds;
        const wait = Math.max(0.12, (lands - now) * BEAT);
        const g = GRAVITY * pull(now);
        const goes = way.at(lands, before).z - way.at(now, on).z;
        const floor = now < TURNS.edge && lands > TURNS.lands - 0.5 ? 2.3 : stairs.height(at.z + goes);
        const up = (floor - at.y) / wait + 0.5 * g * wait;
        dir.set(body.velocity.x - drift.x, 0, body.velocity.z - drift.z).clampLength(0, runs ? RUNS : 0);
        if (soft) dir.divideScalar(GENTLE * GENTLE);
        body.launch(dir.x, soft ? up / GENTLE : up, dir.z);
      };
      const phase = beat - Math.floor(beat);
      if (beat >= TURNS.thrown && beat < TURNS.swallowed - 1 && !thrownSince(TURNS.thrown)) {
        body.launch(0, 7, 0);
        return 'thrown';
      }
      if (beat >= TURNS.out && beat < TURNS.lands - 0.3 && !thrownSince(TURNS.out)) {
        toss(TURNS.lands + 0.02);
        return 'out';
      }
      if (beat >= TURNS.edge && beat < TURNS.stairs - 0.6 && !thrownSince(TURNS.edge)) {
        toss(TURNS.stairs + 0.02);
        return 'edge';
      }
      if (beat >= TURNS.caught && beat < TURNS.caught + 1 && !thrownSince(TURNS.caught)) {
        body.launch(0, 5, 0);
        return 'caught';
      }
      if (beat >= TURNS.tight && beat - dt / BEAT < TURNS.tight) return 'tight';
      if (seconds < mine) mine = 0;
      if (seconds < Math.max(asked, leapt)) asked = leapt = Number.NEGATIVE_INFINITY;
      if (body.wish.jump && !pressing) asked = seconds;
      pressing = body.wish.jump;
      const last = deeds.log[deeds.log.length - 1];
      const street = beat > TURNS.lands && beat < TURNS.edge - 0.4;
      const sprang = last?.kind === 'jump' && last.time > seconds - 1.5 * dt;
      const low = at.y - ground(at.x, at.z) < NEAR;
      // However briefly they pressed, and a little early or late, they go over the rooftops and come down on a beat.
      if ((street || (beat > TURNS.stairs && beat < TURNS.caught - 0.4)) && seconds - leapt > 0.35 && (sprang || (low && seconds - asked < ASKED))) {
        if (!sprang) deeds.note('jump', seconds, owner.at);
        leapt = seconds;
        asked = Number.NEGATIVE_INFINITY;
        toss((street && !soft && near(beat) > 0.3 ? Math.round(beat) + 3 : Math.ceil(beat + 1.8)) + 0.02, true);
        return 'bounce';
      }
      // The kick throws as hard as it likes. How long for is the song's business.
      const heaved = last?.kind === 'launch' && last.time > mine + 1e-6 && last.time > seconds - 2.5 * dt;
      if (street && (heaved || (owner.grounded && phase > THROWN && phase < 0.55))) {
        toss((HOPS.find((lands) => lands > beat + 0.5) ?? TURNS.edge) + 0.02, true);
        return 'bounce';
      }
      if (!owner.grounded || phase < 0.1 || phase > 0.55) return null;
      if (beat > TURNS.stairs && beat < TURNS.caught) {
        toss(Math.floor(beat) + 1.02, true);
        return 'bounce';
      }
      return null;
    },
  };
}
