import * as THREE from 'three';
import type { Performer, Touch } from '../performer';
import { beatAt, type Cue, ramp, timeOfBar, timeOfBeat, sung } from '../score';
import { type Bed, CROUCH, DOWN, jumping, STOMPS, TOSS } from './bed';
import { B, height, LAND } from './fall';
import { HOPS, LAST, SHUT } from './last';

/** As big as he falls, and as big as he has to be to shut a window the size of the sky. */
const BESIDE = 1.9;
const GIANT = 10;
/** He leaves the bar as it snaps shut, turns over backwards, and comes down behind the meeting on the word. */
const LEAPS = SHUT + 0.26;
const PERCH = -9;
/** Before that he lies on his front with everybody else round the one blade, and when there is grass everywhere he is up with a bound, in the frame of the last window. */
export const LYING = { x: 0.6, z: -27 } as const;
export const DOORWAY = { x: -13, z: 3.2 } as const;
export const MOUNTS = HOPS[0] - 0.72;
/** How high he jumps on the hill. */
const BOUNCE = 5.5;
const COMES = B(0) + 0.35;
const GOES = B(3) + 0.35;
const RIDES = SHUT - 0.2;
const TOUCHES = [...HOPS, RIDES] as const;
/** The grass comes up on this word, and the beat he lands on. */
const GREEN = sung('Go touch the grass', 'grass');
export const UP = GREEN + 0.22;
const STOOD = UP + 0.72;
const FIRST = Math.round(beatAt(DOWN));

const { lerp, clamp, smoothstep } = THREE.MathUtils;

/** The headliner in this place: upside down beside the owner, conducting; then a giant in, on and behind the last window. `bed` is the hill as he jumps on it. */
export function buildConductor(performer: Performer, foot: THREE.Vector3, heightAt: (x: number, z: number) => number, bed: Bed, soft: boolean) {
  const { group } = performer;
  const rest = new THREE.Vector3(bed.at.x, 0, bed.at.z);
  rest.y = heightAt(rest.x, rest.z) - 0.25;
  const left = new THREE.Vector3();
  const right = new THREE.Vector3();
  const from = new THREE.Vector3();

  /** One arm of a conductor: up through the beat and down on it. In his own metres, in front of him. */
  const baton = (beat: number, side: number, out: THREE.Vector3) => {
    const k = beat - Math.floor(beat);
    const up = smoothstep(k, 0.08, 0.72) * (1 - smoothstep(k, 0.84, 1));
    return out.set(side * (0.42 + 0.34 * Math.sin(Math.PI * k) + 0.08 * Math.sin(beat * Math.PI * 0.5)), 1.12 + 0.86 * up, 0.42);
  };

  return {
    /** Where the giant comes down, for whatever has to keep clear of it. */
    rest,
    /** Where the pages leave his hands, as he comes up from each of the first two landings. */
    lets: [0, TOSS].map((i) => ({ at: rest.clone().add(new THREE.Vector3(0, 2.3 * GIANT, 2)), time: STOMPS[i] + 0.4 })),
    /** `next` is the window that goes on the coming beat, `top` the height of the last one's title bar, and `blade` the one that everybody is looking at. */
    update(cue: Cue, eye: THREE.Vector3, next: THREE.Vector3 | null, top: (time: number) => number, blade: THREE.Vector3) {
      const { time } = cue;
      const falling = time > COMES && time < GOES + 0.5;
      const giant = time > LAND - 0.35;
      group.visible = falling || giant;
      if (falling) {
        // He drops in from above, hangs there for three beats, and goes on ahead through the ceiling of the office.
        const come = 1 - ramp(time, COMES, COMES + 0.34);
        const go = Math.max(0, time - GOES);
        const round = lerp(0.56, -0.16, ramp(time, COMES, GOES));
        const away = 6.6;
        const sway = soft ? 0 : 0.3 * Math.sin(cue.beat * Math.PI * 0.5);
        const middle = foot.y + height(time, soft) - 1.5 + sway + 16 * come * come - 70 * go * go;
        const roll = Math.PI + 0.22 * Math.sin(cue.beat * Math.PI * 0.5) + come * 2.4;
        group.position.set(foot.x + Math.sin(round) * away + Math.sin(roll) * 0.95 * BESIDE, middle - Math.cos(roll) * 0.95 * BESIDE, foot.z - Math.cos(round) * away);
        group.scale.setScalar(BESIDE);
        group.rotation.set(0, Math.atan2(eye.x - group.position.x, eye.z - group.position.z), 0, 'YXZ');
        group.rotateZ(roll);
        group.updateMatrixWorld(true);
        const touch: Touch[] = [
          { hand: 'left', at: group.localToWorld(baton(cue.beat, 1, left)), amount: 1, point: 0.35, palm: 0 },
          { hand: 'right', at: group.localToWorld(baton(cue.beat, -1, right)), amount: 1, point: 0.35, palm: 0 },
        ];
        if (next) {
          // Whichever hand is nearer throws the cue to the next window to go.
          const late = cue.beat - Math.floor(cue.beat);
          const cueing = smoothstep(late, 0.5, 0.78);
          const local = group.worldToLocal(from.copy(next));
          const hand = local.x > 0 ? 0 : 1;
          local
            .sub(right.set(0, 1.35, 0))
            .normalize()
            .multiplyScalar(0.78)
            .add(right);
          const own = hand ? touch[1].at : touch[0].at;
          touch[hand] = { ...touch[hand], at: own.clone().lerp(group.localToWorld(local.clone()), cueing), point: 1 };
        }
        performer.update(cue, { move: 'float', energy: 1, gaze: eye, sun: 1, touch });
        return;
      }
      if (!giant) return;

      const z = foot.z - LAST.away + 0.4;
      group.scale.setScalar(GIANT);
      if (time < LEAPS) {
        const { x: aside, z: before } = DOORWAY;
        if (time < STOOD) {
          const k = clamp((time - UP) / (STOOD - UP), 0, 1);
          const [x, z0] = [lerp(foot.x + LYING.x, foot.x + aside, k), lerp(foot.z + LYING.z, z + before, k)];
          group.position.set(x, heightAt(x, z0) - 0.3 + (soft ? 2 : 5) * 4 * k * (1 - k), z0);
          group.rotation.set(0, Math.atan2(blade.x - x, blade.z - z0), 0, 'YXZ');
          performer.update(cue, { move: k > 0 ? 'jump' : 'watch', was: 'watch', blend: ramp(k, 0, 0.8), energy: 0.8, gaze: from.copy(blade).lerp(eye, k), sun: 1, sing: true });
          return;
        }
        if (time < TOUCHES[0]) {
          // Up over the edge of the bar, and down on it on the beat.
          const k = clamp((time - MOUNTS) / (TOUCHES[0] - MOUNTS), 0, 1);
          const low = heightAt(foot.x + aside, z + before) - 0.3;
          const ready = ramp(time, MOUNTS - 0.24, MOUNTS - 0.04) * (1 - ramp(time, MOUNTS - 0.04, MOUNTS + 0.08));
          group.position.set(lerp(foot.x + aside, foot.x + PERCH, k), lerp(low, top(TOUCHES[0]), k) + (soft ? 6 : 13) * 4 * k * (1 - k) - 1.6 * ready, z + before * (1 - smoothstep(k, 0.5, 0.9)));
          group.rotation.set(0, Math.atan2(eye.x - group.position.x, eye.z - group.position.z), 0, 'YXZ');
          performer.update(cue, { move: 'jump', energy: 1, gaze: eye, sun: 1, sing: true });
          return;
        }
        let y = top(time);
        const n = TOUCHES.findLastIndex((at) => time >= at);
        if (n < TOUCHES.length - 1) {
          const [a, b] = [TOUCHES[n], TOUCHES[n + 1]];
          const k = (time - a) / (b - a);
          y = Math.max(y, lerp(top(a), top(b), k) + (soft ? 5 : 9) * 4 * k * (1 - k));
        }
        group.position.set(foot.x + PERCH, y, z);
        group.rotation.set(0, Math.atan2(eye.x - group.position.x, eye.z - z) * 0.6, 0, 'YXZ');
        performer.update(cue, { move: 'jump', energy: 1, gaze: eye, sun: 1, sing: true });
        return;
      }
      if (time < DOWN) {
        const k = clamp((time - LEAPS) / (DOWN - LEAPS), 0, 1);
        const angle = -ramp(k, 0.08, 0.88) * Math.PI * 2;
        const waist = 0.95 * GIANT;
        group.position.set(lerp(foot.x + PERCH, rest.x, k), lerp(top(LEAPS), rest.y, k) + 13 * 4 * k * (1 - k) + waist * (1 - Math.cos(angle)), lerp(z, rest.z, k) - waist * Math.sin(angle));
        group.rotation.set(angle, 0, 0, 'YXZ');
        performer.update(cue, { move: 'jump', was: 'float', blend: ramp(k, 0.75, 1), energy: 1, sun: 1 });
        return;
      }
      const { jump, k } = jumping(time);
      const q = clamp((k - CROUCH) / (1 - CROUCH), 0, 1);
      const round = jump === TOSS && !soft ? Math.PI * 2 * smoothstep(q, 0.05, 0.95) : 0;
      group.position.set(rest.x, rest.y + bed.sinks(rest.x, rest.z) + BOUNCE * (jump === TOSS ? 1.5 : 1) * (soft ? 0.5 : 1) * 4 * q * (1 - q), rest.z);
      group.rotation.set(0, Math.atan2(eye.x - rest.x, eye.z - rest.z) * 0.8 + round, 0, 'YXZ');
      // His own jump takes a beat. At this size it takes two, so he is shown the song at half its speed.
      const slow = timeOfBeat(FIRST + (beatAt(time) - FIRST) / 2);
      performer.update({ ...cue, time: slow }, { move: 'jump', energy: 1, gaze: round > 0 && round < Math.PI * 2 ? undefined : eye, sun: 1, sing: true });
    },
  };
}

/** The moments his feet come down on the last window, and how hard. */
export const STAMPS: readonly { at: number; hard: number }[] = [...HOPS.map((at) => ({ at, hard: 0.55 })), { at: SHUT, hard: 1.4 }, ...STOMPS.map((at, i) => ({ at, hard: i === TOSS ? 1.3 : 0.8 }))];
/** The bar line of the last word: from here the grass belongs to everybody. */
export const PLACE = timeOfBar(27);
