import * as THREE from 'three';
import type { Performer, Touch } from '../performer';
import { type Cue, ramp, sung, timeOfBar } from '../score';
import { B, height } from './fall';
import { HOPS, LAST, SHUT } from './last';

/** As big as he falls, and as big as he has to be to shut a window the size of the sky. */
const BESIDE = 1.9;
const GIANT = 10;
/** He leaves the bar as it snaps shut, goes right over the owner, and comes down on the word. */
const LEAPS = SHUT + 0.26;
export const DOWN = sung('Bliss is a real place', 'Bliss');
const PERCH = -9;
const REST = { x: 9, z: 29 } as const;
const COMES = B(0) + 0.35;
const GOES = B(3) + 0.35;
const RIDES = SHUT - 0.2;
const TOUCHES = [...HOPS, RIDES] as const;

const { lerp, clamp, smoothstep } = THREE.MathUtils;

/** The headliner in this place: upside down beside the owner, conducting; then a giant on the last window. */
export function buildConductor(performer: Performer, foot: THREE.Vector3, heightAt: (x: number, z: number) => number, soft: boolean) {
  const { group } = performer;
  const rest = new THREE.Vector3(foot.x + REST.x, 0, foot.z + REST.z);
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
    /** `next` is the window that goes on the coming beat, and `top` the height of the last one's title bar. */
    update(cue: Cue, eye: THREE.Vector3, next: THREE.Vector3 | null, top: (time: number) => number) {
      const { time } = cue;
      const falling = time > COMES && time < GOES + 0.5;
      const giant = time > HOPS[0] - 0.75;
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
        let y = top(time);
        const n = TOUCHES.findLastIndex((at) => time >= at);
        if (n < 0) y += 0.5 * 150 * (TOUCHES[0] - time) ** 2;
        else if (n < TOUCHES.length - 1) {
          const [a, b] = [TOUCHES[n], TOUCHES[n + 1]];
          const k = (time - a) / (b - a);
          y = Math.max(y, lerp(top(a), top(b), k) + (soft ? 5 : 9) * 4 * k * (1 - k));
        }
        group.position.set(foot.x + PERCH, y, z);
        group.rotation.set(0, Math.atan2(eye.x - group.position.x, eye.z - z) * 0.6, 0, 'YXZ');
        performer.update(cue, { move: 'jump', energy: 1, gaze: eye, sun: 1, sing: true });
        return;
      }
      const k = clamp((time - LEAPS) / (DOWN - LEAPS), 0, 1);
      const y = lerp(top(LEAPS), rest.y, k) + 21 * 4 * k * (1 - k);
      const since = time - DOWN;
      // One somersault on the way over. He comes down with his back to them, and turns round.
      const over = ramp(k, 0.08, 0.9);
      const squat = since > 0 ? Math.exp(-since * 5) * Math.sin(Math.min(since * 14, Math.PI)) : 0;
      group.position.set(lerp(foot.x + PERCH, rest.x, k), y - squat * 1.6, lerp(z, rest.z, k));
      const facing = lerp(0, Math.PI, ramp(time, DOWN + 0.15, DOWN + 0.8));
      group.rotation.set(0, facing + 0.25 * (since > 0 ? 1 : 0) * ramp(since, 0, 0.7), 0, 'YXZ');
      if (k < 1) {
        const waist = 0.95 * GIANT;
        const angle = over * Math.PI * 2;
        group.rotateX(angle);
        group.position.y += waist * (1 - Math.cos(angle));
        group.position.z -= waist * Math.sin(angle);
      }
      performer.update(cue, {
        move: since < 0.9 ? 'float' : 'present',
        was: 'float',
        blend: ramp(since, 0.9, 1.3),
        energy: 1,
        gaze: since > 0.8 ? eye : undefined,
        sun: 1,
      });
    },
  };
}

/** The moments his feet come down on the last window, and how hard. */
export const STAMPS: readonly { at: number; hard: number }[] = [...HOPS.map((at) => ({ at, hard: 0.55 })), { at: SHUT, hard: 1.4 }, { at: DOWN, hard: 1.1 }];
/** The bar line of the last word: from here the grass belongs to everybody. */
export const PLACE = timeOfBar(27);
