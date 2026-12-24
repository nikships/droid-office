import type * as THREE from 'three';
import type { Pose, Troupe } from '../monuments/troupe';
import { ramp, timeOfBar, type Cue } from '../score';
import { mix, pop } from '../stage/kit';
import { EMPTY, SOFA, type Raft } from './raft';
import { HELM, NEST, OVERBOARD, rally, TABLE, wheel } from './rigging';

const TITLE = timeOfBar(15);
/** Droids at the bow, who frame the title from below. */
const BOW = [
  { x: -1.75, z: -13.3, turn: -0.12 },
  { x: 1.8, z: -13.45, turn: 0.12 },
  { x: -2.75, z: -12.5, turn: -0.2 },
  { x: 2.85, z: -12.75, turn: 0.2 },
];
/** Droids hanging over the stern rail to wave at whoever is underneath. */
const STERN = [1.3, 3, 4.7];
const SOLO = { helm: 0, fisher: 1, left: 2, right: 3, king: 4, lookout: 5, sitter: 6, sofa: 7 } as const;

const SEATED = { thighL: [-1.5, 0, -0.08], thighR: [-1.5, 0, 0.08] } as const satisfies Pose;

export const crewSize = (raft: Raft) => raft.desks.filter((_, i) => !EMPTY(i)).length + 9 + BOW.length + STERN.length;

/** Everyone aboard, posed for an instant. */
export function buildCrew(raft: Raft, troupe: Troupe, colors: readonly string[]) {
  const seated = raft.desks.map((desk, i) => ({ ...desk, i })).filter(({ i }) => !EMPTY(i));
  const solo = seated.length;
  const row = solo + 9;
  const paint = (i: number) => colors[i % colors.length];

  return {
    /** The matrix of a ping-pong player's racket hand. */
    hold: (player: 0 | 1, into: THREE.Matrix4) => troupe.joint(solo + (player ? SOLO.right : SOLO.left), 'forearmR', into),
    update(cue: Cue) {
      const { time, beat, soft } = cue;
      const awe = ramp(time, TITLE - 0.1, TITLE + 0.7);
      const hit = soft ? ramp(time, TITLE - 0.2, TITLE + 0.4) : pop((time - TITLE + 0.06) / 0.42);
      const notice = ramp(time, timeOfBar(10), timeOfBar(10.25)) * (1 - ramp(time, timeOfBar(10.75), timeOfBar(11)));
      const blink = (seed: number) => ((time * 0.31 + seed * 0.37) % 1 > 0.965 ? 0.1 : 1);
      const sway = Math.sin(beat * Math.PI * 0.5) * 0.08;
      const bounce = 0.07 * Math.abs(Math.sin(beat * Math.PI)) * (1 - awe);

      for (const [slot, { x, z, turn, i }] of seated.entries()) {
        const tap = (k: number) => 0.1 * Math.abs(Math.sin(beat * Math.PI * 2 + k + i)) * (1 - awe);
        // Those facing the bow look up at the pill; the rest twist round to see what everyone is staring at.
        const facing = Math.cos(turn) > 0;
        const glance = i < 4 ? notice * (i % 2 ? -1 : 1) : 0;
        troupe.set(
          slot,
          { x: x + Math.sin(turn) * 0.95, y: -0.03, z: z + Math.cos(turn) * 0.95, turn: turn + Math.PI, size: 0.86, color: paint(i) },
          {
            ...SEATED,
            body: [0.1 - 0.12 * awe, facing ? 0 : awe * 0.7 * (i % 2 ? 1 : -1), 0],
            neck: [0.2 + 0.09 * cue.kick * (1 - awe) - 0.55 * awe - 0.2 * Math.abs(glance), glance * 0.75 + (facing ? 0 : awe * 1.1 * (i % 2 ? 1 : -1)), 0.05 * Math.sin(beat * Math.PI * 0.5 + i)],
            armL: [-0.62 - tap(0) + 0.45 * awe, 0, 0.12],
            armR: [-0.62 - tap(1.6) + 0.45 * awe, 0, -0.12],
            forearmL: [-0.98 + tap(0), 0, 0.1],
            forearmR: [-0.98 + tap(1.6), 0, -0.1],
            shinL: [1.42, 0, 0],
            shinR: [1.42, 0, 0],
            eyes: blink(i),
          },
        );
      }

      const helm = wheel(cue);
      troupe.set(
        solo + SOLO.helm,
        { x: HELM.x, y: 0, z: HELM.z + 0.82, turn: Math.PI, size: 1.12, color: paint(1) },
        {
          body: [0.08, 0.12 * helm, -0.12 * helm],
          neck: [-0.12 - 0.3 * awe, 0.1 * helm, 0.1 * helm],
          armL: [-1.42 + 0.32 * helm, 0, -0.3],
          armR: [-1.42 - 0.32 * helm, 0, 0.3],
          forearmL: [-0.32, 0, 0.1],
          forearmR: [-0.32, 0, -0.1],
          thighL: [0.05, 0, -0.16],
          thighR: [0.05, 0, 0.16],
          eyes: blink(2),
        },
      );
      const nibble = Math.max(0, Math.sin(beat * Math.PI * 0.5)) ** 6;
      troupe.set(
        solo + SOLO.fisher,
        { x: -10.05, y: -0.62, z: -1.6, turn: -Math.PI / 2, size: 1.12, color: paint(2) },
        {
          body: [0.12 - 0.25 * nibble, 0, 0],
          neck: [0.2 - 0.6 * awe, -0.6 * awe, 0],
          thighL: [-1.45, 0, -0.05],
          thighR: [-1.45, 0, 0.05],
          shinL: [1.1 + 0.3 * Math.sin(beat * Math.PI * 0.5), 0, 0],
          shinR: [1.1 - 0.3 * Math.sin(beat * Math.PI * 0.5), 0, 0],
          armL: [-0.9 - 0.2 * nibble, 0, 0.25],
          armR: [-0.9 - 0.2 * nibble, 0, -0.25],
          forearmL: [-0.5, 0, 0.2],
          forearmR: [-0.5, 0, -0.2],
        },
      );

      const shot = rally(beat);
      for (const side of [-1, 1]) {
        // Wind up while the ball comes, swing through it on the beat.
        const receiving = shot.side === side;
        const swing = receiving ? -0.7 * shot.k ** 2 : 0.95 * Math.exp(-shot.k * 5) - 0.1;
        troupe.set(
          solo + (side < 0 ? SOLO.left : SOLO.right),
          { x: TABLE.x + side * TABLE.reach, y: 0, z: shot.z * 0.6 + TABLE.z * 0.4 + side * 0.15, turn: (-side * Math.PI) / 2, size: 1.08, color: paint(side < 0 ? 3 : 4) },
          {
            lift: -0.05 + 0.04 * Math.abs(Math.sin(beat * Math.PI)),
            body: [0.2, 0.5 * swing, 0],
            neck: [-0.1, -0.3 * swing, 0],
            armL: [-0.5, 0, -0.5],
            armR: [-0.75 - 0.9 * Math.max(0, swing), 0.3 * swing, 0.3 - 0.5 * swing],
            forearmL: [-0.7, 0, 0],
            forearmR: [-0.75, 0, 0],
            thighL: [-0.35, 0, -0.2],
            thighR: [-0.35, 0, 0.2],
            shinL: [0.5, 0, 0],
            shinR: [0.5, 0, 0],
          },
        );
      }

      troupe.set(
        solo + SOLO.king,
        { x: 4.9, y: 2.3, z: -11, turn: Math.PI, size: 1.15, color: paint(0) },
        { body: [-0.12, 0, sway * 0.6], neck: [-0.16 - 0.25 * awe, 0, -sway], armL: [0.1, 0, -1.48 + sway * 0.7], armR: [0.1, 0, 1.48 + sway * 0.7], forearmL: [-0.12, 0, 0], forearmR: [-0.12, 0, 0] },
      );
      // The lookout sweeps the horizon with a hand over their eyes.
      troupe.set(
        solo + SOLO.lookout,
        { x: NEST.x, y: NEST.y + 0.04, z: NEST.z, turn: Math.PI + 0.9 * Math.sin(beat * Math.PI * 0.125) * (1 - awe), size: 1.05, color: paint(5) },
        { body: [0.1, 0, sway], neck: [-0.05 - 0.2 * awe, 0, 0], armR: [-2.15, 0, -0.35], forearmR: [-1.25, 0, -0.35], armL: [-0.5, 0, -0.4], forearmL: [-0.8, 0, 0] },
      );
      troupe.set(
        solo + SOLO.sitter,
        { x: 0.05, y: -0.62, z: -15, turn: Math.PI, color: paint(6) },
        {
          body: [-0.12 * hit, 0, sway],
          neck: [-0.2 - 0.25 * awe, 0, -sway],
          thighL: [-1.45, 0, -0.1],
          thighR: [-1.45, 0, 0.1],
          shinL: [1 + 0.35 * Math.sin(beat * Math.PI), 0, 0],
          shinR: [1 - 0.35 * Math.sin(beat * Math.PI), 0, 0],
          armL: [mix(0.25, -2.6, hit), 0, -0.4],
          armR: [mix(0.25, -2.6, hit), 0, 0.4],
        },
      );
      for (const k of [0, 1]) {
        const along = k ? 1.15 : -0.75;
        const nap = k === 1;
        troupe.set(
          solo + SOLO.sofa + k,
          { x: SOFA.x + 0.1 * Math.cos(SOFA.turn) + along * Math.sin(SOFA.turn), y: 0.02, z: SOFA.z - 0.1 * Math.sin(SOFA.turn) + along * Math.cos(SOFA.turn), turn: Math.PI / 2 + SOFA.turn, color: paint(7 + k) },
          {
            body: [-0.28, 0, nap ? 0.16 : 0],
            neck: [nap ? 0.35 : -0.1, 0, nap ? 0.25 : sway],
            armL: [nap ? 0 : 0.3, 0, nap ? -0.1 : -1.2],
            armR: [nap ? 0 : -1.9 - 0.3 * Math.sin(beat * Math.PI), 0, nap ? 0.1 : 0.4],
            forearmL: [nap ? -0.9 : -1.4, 0, nap ? 0.5 : 0],
            forearmR: [nap ? -0.9 : -0.5, 0, nap ? -0.5 : 0],
            thighL: [-1.45, 0, 0],
            thighR: [-1.45, 0, 0.1],
            shinL: [0.7, 0, 0],
            shinR: [nap ? 0.8 : 0.35 + 0.2 * Math.sin(beat * Math.PI), 0, 0],
            eyes: nap ? 0 : 1,
          },
        );
      }

      for (const [i, spot] of BOW.entries()) {
        const beatSway = Math.sin(beat * Math.PI + i * 1.4);
        const early = [mix(-0.3, -2.6, Number(i % 2 === 0)), mix(-0.3, -2.6, Number(i % 2 === 1))];
        const up = -2.72 + 0.1 * beatSway * awe;
        troupe.set(
          row + i,
          { ...spot, y: 0.16 * Math.sin(Math.PI * Math.min(1, hit)) * (time < TITLE + 0.5 ? 1 : 0), turn: Math.PI + spot.turn, size: 1.06, color: paint([3, 1, 5, 8][i]) },
          {
            lift: bounce,
            body: [-0.06 * hit, 0, sway * (i % 2 ? 1 : -1)],
            neck: [-0.18 - 0.14 * awe, 0, 0.05 * beatSway],
            armL: [mix(early[0], up, hit), 0, -0.34 + 0.16 * beatSway],
            armR: [mix(early[1], up, hit), 0, 0.34 + 0.16 * beatSway],
            forearmL: [-0.3 * (1 - hit), 0, 0],
            forearmR: [-0.3 * (1 - hit), 0, 0],
          },
        );
      }

      const startled = ramp(time, OVERBOARD.chair - 0.1, OVERBOARD.chair + 0.15) * (1 - ramp(time, timeOfBar(14), timeOfBar(14.25)));
      for (const [i, x] of STERN.entries()) {
        const wave = Math.sin(beat * Math.PI * 2 + i * 1.9);
        const fold = 0.95 + 0.06 * Math.sin(beat * Math.PI + i);
        // The nearest one makes a grab for the chair.
        const grab = i === 0 ? startled : 0;
        troupe.set(
          row + BOW.length + i,
          { x, y: 0, z: 10.85, turn: (i - 1) * 0.15 - 0.5 * grab, size: 1.15, color: paint([8, 0, 4][i]) },
          {
            body: [fold, 0, 0.06 * wave],
            neck: [-0.35, -0.3 * grab, 0.12 * wave],
            armL: [mix(-1.2, -1.6, grab), 0, -0.5],
            armR: [mix(-2.3, -1.5, grab), 0, 0.35 + 0.5 * wave * (1 - grab)],
            forearmL: [-0.3, 0, 0],
            forearmR: [-0.25, 0, 0],
            thighL: [-fold, 0, -0.1],
            thighR: [-fold, 0, 0.1],
          },
        );
      }
      troupe.commit();
    },
  };
}
