import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { loadModelsFromDisk } from './helpers/models.js';

loadModelsFromDisk();
const { buildPerformer, RUN, STRIDE } = await import('../src/client/world/bliss/performer.js');
const { poseAt, STAGED } = await import('../src/client/world/bliss/performer/moves.js');
const { mirror } = await import('../src/client/world/concert/performer/pose.js');
const { cueAt, timeOfBar, timeOfBeat } = await import('../src/client/world/bliss/score.js');

type Move = keyof typeof STAGED;
type Pose = ReturnType<typeof poseAt>;
const MOVES = Object.keys(STAGED) as Move[];
/** Beats after which a move is back where it began. The others breathe by the clock and never quite repeat. */
const LOOPS: Partial<Record<Move, number>> = { groove: 16, point: 16, spin: 4, jump: 2, walk: 2, ride: 4, haul: 1, run: 1, twirl: 4, call: 4 };
/** Moves whose feet hang below the seat, which is what stands on their y = 0. */
const SEATED: readonly Move[] = ['ride'];
const LIMBS = [
  ['left', 'upper'],
  ['left', 'fore'],
  ['right', 'upper'],
  ['right', 'fore'],
] as const;
const LEGS = ['legL', 'legR'] as const;
const TURN = Math.PI * 2;
const FRAME = 1 / 60;

const unit = (v: readonly number[]) => v.map((c) => c / Math.hypot(...v));
const apart = (a: readonly number[], b: readonly number[]) => Math.hypot(...a.map((v, i) => v - b[i]));
const turned = (a: number, b: number) => Math.abs(a - b - TURN * Math.round((a - b) / TURN));

/** The furthest any number of one pose is from the same number of another. */
function furthest(a: unknown, b: unknown): number {
  if (typeof a === 'number') return Math.abs(a - (b as number));
  return Math.max(0, ...Object.entries(a as object).map(([key, value]) => (key === 'yaw' && typeof value === 'number' ? turned(value, (b as Pose).yaw) : furthest(value, (b as Record<string, unknown>)[key]))));
}

/** Nothing on the body goes further in a frame than a hard dance move throws it. */
function flows(pose: Pose, last: Pose, what: string) {
  assert.ok(apart(pose.root, last.root) < 0.12, `${what}: the body jumps ${apart(pose.root, last.root)} m`);
  // The knees take a landing from `jump` in a frame or two, 6.5 cm of it in the first.
  assert.ok(apart(pose.hips, last.hips) < 0.08, `${what}: the hips jump ${apart(pose.hips, last.hips)} m`);
  assert.ok(turned(pose.yaw, last.yaw) < 0.4, `${what}: it whips round`);
  for (const [side, bone] of LIMBS) assert.ok(apart(unit(pose[side][bone]), unit(last[side][bone])) < 0.65, `${what}: ${side} ${bone} jumps`);
  for (const leg of LEGS) assert.ok(apart(pose[leg].ball, last[leg].ball) < 0.16, `${what}: ${leg} jumps ${apart(pose[leg].ball, last[leg].ball)} m`);
}

test('every BLISS move knows where its limbs point and never jumps between frames', () => {
  for (const move of MOVES)
    for (const soft of [false, true])
      for (const energy of [0.2, 1]) {
        let last: Pose | null = null;
        for (let time = timeOfBar(39); time < timeOfBar(43); time += FRAME) {
          const pose = poseAt(time, { move, blend: 1, energy, soft });
          const what = `${move} at ${time.toFixed(2)}, energy ${energy}${soft ? ' (reduced motion)' : ''}`;
          for (const [side, bone] of LIMBS) assert.ok(Math.hypot(...pose[side][bone]) > 0.3, `${what}: ${side} ${bone} points nowhere`);
          if (last) flows(pose, last, what);
          last = pose;
        }
      }
});

test('every BLISS move that keeps the beat ends its loop where it began', () => {
  for (const [move, beats] of Object.entries(LOOPS) as [Move, number][])
    for (let beat = 0; beat < beats; beat += 1 / 8) {
      const at = (b: number) => STAGED[move]({ time: 0, beat: b, energy: 1, soft: false });
      const gap = furthest(at(beat), at(beat + beats));
      assert.ok(gap < 1e-6, `${move} is ${gap} off after ${beats} beats, from ${beat}`);
    }
});

test('the BLISS walk and run are the same on either foot', () => {
  for (const move of ['walk', 'run'] as const) {
    const half = LOOPS[move]! / 2;
    for (let beat = 0; beat < half; beat += 1 / 32) {
      const at = (b: number) => STAGED[move]({ time: 0, beat: b, energy: 0, soft: false });
      const gap = furthest(at(beat + half), mirror(at(beat)));
      assert.ok(gap < 1e-6, `${move} limps by ${gap} at ${beat}`);
    }
  }
});

test('changing BLISS move starts from the old one, ends on the new one and never swaps in a frame', () => {
  const time = timeOfBar(40.3);
  for (const was of MOVES)
    for (const move of MOVES) {
      if (was === move) continue;
      const at = (blend: number) => poseAt(time, { move, was, blend, energy: 1, soft: false });
      const alone = (which: Move) => poseAt(time, { move: which, blend: 1, energy: 1, soft: false });
      assert.ok(furthest(at(0), alone(was)) < 1e-6 && furthest(at(1), alone(move)) < 1e-6, `${was} to ${move}`);
      let last = at(0);
      for (let k = 1; k <= 50; k++) {
        const pose = at(k / 50);
        assert.ok(apart(pose.root, last.root) < 0.12, `${was} to ${move} at ${k / 50}: the body jumps`);
        assert.ok(turned(pose.yaw, last.yaw) < 0.4, `${was} to ${move} at ${k / 50}: it whips round`);
        last = pose;
      }
    }
});

test('the BLISS headliner itself keeps its feet out of the floor, and planted when they carry it', async () => {
  const performer = await buildPerformer(false);
  try {
    const toes = ['toeL', 'toeR'].map((name) => performer.group.getObjectByName(name)!);
    const at = new THREE.Vector3();
    /** Where both balls of the feet are, in the world, `time` into the song. */
    const feet = (time: number, move: Move, was?: Move, blend = 1) => {
      performer.update(cueAt(time), { move, was, blend, energy: 1 });
      return toes.map((toe) => toe.getWorldPosition(at).toArray());
    };
    const standing = Math.min(...feet(timeOfBar(40), 'idle').map(([, y]) => y));
    const start = timeOfBar(40);
    for (const move of MOVES) {
      if (SEATED.includes(move)) continue;
      for (let time = start; time < timeOfBar(42); time += 1 / 30) for (const [, y] of feet(time, move)) assert.ok(y > standing - 0.02, `${move} at ${time.toFixed(2)}: a foot is ${standing - y} m into the floor`);
    }
    for (const was of ['walk', 'spin'] as const)
      for (let k = 0; k <= 60; k++)
        for (const [, y] of [...feet(start + k * FRAME, 'run', was, k / 60), ...feet(start + k * FRAME, was, 'run', k / 60)])
          assert.ok(y > standing - 0.02, `${was} and run, ${k / 60} of the way: a foot is ${standing - y} m into the floor`);

    for (const [move, speed] of [
      ['walk', STRIDE],
      ['run', RUN],
    ] as const) {
      const beats = LOOPS[move]!;
      const step = 1 / 64;
      let flights = 0;
      let landed = 0;
      for (let i = 0; i < beats * 64; i++) {
        const now = feet(timeOfBeat(156 + i * step), move);
        const next = feet(timeOfBeat(156 + (i + 1) * step), move);
        const down = now.map(([, y], leg) => y < standing + 1e-4 && next[leg][1] < standing + 1e-4);
        if (!down.includes(true)) flights++;
        for (const leg of [0, 1]) {
          if (!down[leg]) continue;
          landed++;
          const slip = next[leg][2] - now[leg][2] + speed * step;
          assert.ok(Math.abs(slip) < 0.002, `${move}: a planted foot slides ${slip} m in ${step} of a beat, from beat ${i * step}`);
        }
      }
      assert.ok(landed > 0, `${move} never lands`);
      if (move === 'run') assert.ok(flights / 64 > 0.4, `it is only in the air for ${flights / 64} of the run`);
      else assert.equal(flights, 0, 'a walk always has a foot down');
    }
  } finally {
    performer.dispose();
  }
});
