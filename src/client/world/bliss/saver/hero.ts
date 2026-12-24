import * as THREE from 'three';
import type { Performance } from '../performer';
import { bowOf } from './bow';
import type { Deck } from './deck';
import type { Run } from './pipes';
import type { Stairs } from './stairs';
import { bore, BORE, newFrame, WAIST } from './tunnel';
import { TURNS, type Way } from './way';

const { clamp, lerp, smoothstep } = THREE.MathUtils;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** How high its seat is over the pipe it rides, and its size there and in each of the wonders after. */
const SADDLE = 0.62;
const SIZES = { pipe: 3.4, flume: 1.9, street: 3.3, stairs: 3, bow: 12 } as const;
/** It leaves the pipe for the mouth of the flume just ahead of the owner. */
const LEAPS = 2.75;
/** How far ahead of the owner it slides, in beats. */
const LEADS = 0.36;
/** Off the end of the flume, and down on the board. */
const BOARDS = 9.5;
const FLIGHT = TURNS.tight - TURNS.caught;

/** The one pipe the headliner rides, close by the owner's own way up, a straight to a beat. */
export const heroPipe = (way: Way): Run => {
  const top = way.at(1.9, v(0, 0, 0)).y;
  const over = way.at(3, v(0, 0, 0)).y;
  const x = way.soft ? -11 : -12;
  return { points: [v(x, -14, -15), v(x, top, -15), v(x, top, -31), v(x, over, -31), v(x, over, -50), v(x - 16, over, -50)], radius: 1.7, color: '#dce8f6', from: 0 };
};
/** Riding the open end of a pipe while it grows: on top along the level, on the near side going up or down. */
export function astride({ points, radius, from }: Run, beat: number, out: THREE.Vector3): THREE.Vector3 {
  const seatOf = (i: number) => (Math.abs(points[i + 1].y - points[i].y) > 1 ? v(0, 0, 1) : v(0, 1, 0));
  const x = clamp(beat - from, 0, points.length - 1.001);
  const i = Math.floor(x);
  const run = 1 - (1 - (x - i)) ** 2.4;
  const seat = seatOf(Math.max(0, i - 1))
    .lerp(seatOf(i), smoothstep(x - i, 0, 0.3))
    .normalize();
  return out.lerpVectors(points[i], points[i + 1], run).addScaledVector(seat, radius + SADDLE);
}

export type Turn = { at: THREE.Vector3; yaw: number; roll: number; scale: number; act: Performance };

/** The headliner's way through all of it: always a little ahead, always turned towards whoever is following. */
export function hero(way: Way, deck: Deck, steps: Stairs) {
  const pipe = heroPipe(way);
  const at = v(0, 0, 0);
  const other = v(0, 0, 0);
  const frame = newFrame();
  const board = new THREE.Vector4();
  const bow = bowOf(way);
  const knot = bow.center.clone().add(v(0, 25 * bow.size, 0));
  const inFlume = (beat: number, out: THREE.Vector3) => {
    const { at: middle, up, side } = bore(way, Math.min(beat + LEADS, TURNS.out), frame);
    // It carves from wall to wall.
    const a = 0.75 * Math.sin((beat - TURNS.swallowed) * 2.4);
    return out
      .copy(middle)
      .addScaledVector(up, -Math.cos(a) * BORE * 0.95)
      .addScaledVector(side, Math.sin(a) * BORE * 0.95);
  };
  const onBoard = (beat: number, out: THREE.Vector3) => {
    deck.board(beat, board);
    return out.set(board.x, board.y, board.z);
  };
  /** From landing to landing up the stairs, a beat and a bit ahead of the owner. */
  const onStairs = (beat: number, out: THREE.Vector3) => {
    const step = (n: number) => {
      way.at(n + 1.25, other);
      return out.set(2.6 * Math.sin(n * 2.4), n < TURNS.stairs - 1 ? -2 : steps.height(other.z), other.z);
    };
    const i = Math.floor(beat);
    const x = beat - i;
    const [ax, ay, az] = step(i).toArray();
    step(i + 1);
    out.set(lerp(ax, out.x, x), lerp(ay, out.y, x) + 4 * x * (1 - x) * 4.2, lerp(az, out.z, x));
    return out;
  };
  const place = (beat: number, out: THREE.Vector3): THREE.Vector3 => {
    if (beat < LEAPS) return astride(pipe, beat, out);
    if (beat < TURNS.swallowed) {
      const x = (beat - LEAPS) / (TURNS.swallowed - LEAPS);
      const [bx, by, bz] = inFlume(TURNS.swallowed, out).toArray();
      astride(pipe, LEAPS, out).lerp(other.set(bx, by, bz), x);
      out.y += 4 * x * (1 - x) * 5;
      return out;
    }
    const leaves = TURNS.out - LEADS;
    if (beat < leaves) return inFlume(beat, out);
    if (beat < BOARDS) {
      const x = (beat - leaves) / (BOARDS - leaves);
      const [ax, ay, az] = inFlume(leaves, out).toArray();
      onBoard(beat, out);
      return out.set(lerp(ax, out.x, x), lerp(ay, out.y, x) + 4 * x * (1 - x) * 5, lerp(az, out.z, x));
    }
    if (beat < TURNS.edge) return onBoard(beat, out);
    if (beat < TURNS.edge + 2) {
      const x = (beat - TURNS.edge) / 2;
      const [bx, by, bz] = onStairs(TURNS.edge + 2, out).toArray();
      onBoard(TURNS.edge, out).lerp(other.set(bx, by, bz), x);
      out.y += 4 * x * (1 - x) * 13;
      return out;
    }
    if (beat < TURNS.caught) return onStairs(beat, out);
    const x = clamp((beat - TURNS.caught) / FLIGHT, 0, 1);
    if (x < 1) {
      onStairs(TURNS.caught, out).lerp(knot, x);
      out.y += 4 * x * (1 - x) * 34 * way.scale;
      return out;
    }
    // Thrown off the knot as it comes undone.
    const t = Math.max(0, beat - TURNS.undone);
    return out.copy(knot).setY(knot.y + bow.size * (90 * t + 20 * t * t));
  };
  return {
    pipe,
    place,
    turn(beat: number, owner: THREE.Vector3): Turn {
      place(beat, at);
      const { swallowed, out: spat, edge, caught, tight, undone } = TURNS;
      const act: Performance =
        beat < LEAPS
          ? { move: 'ride', energy: 1 }
          : beat < spat
            ? { move: 'ride', was: 'jump', blend: smoothstep(beat, swallowed - 0.2, swallowed + 0.1), energy: 1 }
            : beat < BOARDS
              ? { move: 'jump', was: 'ride', blend: clamp((beat - spat) * 4, 0, 1), energy: 1 }
              : beat < 12
                ? { move: 'ride', was: 'jump', blend: clamp((beat - BOARDS) * 4, 0, 1), energy: 1 }
                : beat < 15.2
                  ? { move: 'call', was: 'ride', blend: clamp((beat - 12) * 4, 0, 1), energy: 1 }
                  : beat < tight
                    ? { move: 'jump', was: 'call', blend: clamp((beat - 15.2) * 3, 0, 1), energy: 1 }
                    : beat < undone
                      ? { move: 'groove', was: 'jump', blend: clamp((beat - tight) * 4, 0, 1), energy: 1 }
                      : { move: 'float', was: 'groove', blend: clamp((beat - undone) * 3, 0, 1), energy: 1 };
      const [a, b, c, d, e] = [SIZES.pipe, SIZES.flume, SIZES.street, SIZES.stairs, SIZES.bow * way.scale];
      const scale = lerp(lerp(lerp(lerp(a, b, smoothstep(beat, LEAPS, swallowed)), c, smoothstep(beat, spat - LEADS, BOARDS)), d, smoothstep(beat, edge, edge + 2)), e, smoothstep(beat, caught, tight - 0.3));
      deck.board(beat, board);
      return { at, yaw: Math.atan2(owner.x - at.x, owner.z - at.z), roll: beat > BOARDS && beat < edge ? board.w : 0, scale, act };
    },
    /** What there is to look at: the headliner, wherever that is, and at the end the bow round it. */
    focus(beat: number, out: THREE.Vector3): THREE.Vector3 {
      place(beat, out);
      const tall = beat < LEAPS ? 3 : beat < TURNS.out ? 1.6 : 3;
      out.y += tall;
      if (beat > TURNS.caught) out.lerp(at.copy(bow.center), smoothstep(beat, TURNS.caught, TURNS.caught + 2));
      return out;
    },
    /** Metres from soles to waist, for whoever aims at it. */
    waist: WAIST,
  };
}
export type Hero = ReturnType<typeof hero>;
