import * as THREE from 'three';
import type { Cue } from '../score';
import { B, height } from './fall';
import { type Baked, buildPanes, type PaneLight, type PaneSpec, type Way } from './index';
import { BREAKS, WAYS } from './ways';

/** Windows that fall with the owner. Each comes up from below, hangs where it can be looked into, and goes on its beat. */
type Faller = {
  /** The beat it goes on. */
  beat: number;
  /** Which way from the middle of the fall, in radians to the right of straight ahead, how far, and how much higher than the eye. */
  toward: number;
  away: number;
  up: number;
  room: Baked;
  way: Way;
  width: number;
  height: number;
};
const FALLERS: readonly Faller[] = [
  { beat: 1, toward: 0.2, away: 10.5, up: -0.6, room: 'meeting', way: 'slam', width: 10, height: 7.2 },
  { beat: 1, toward: -1.5, away: 11, up: 1.2, room: 'video', way: 'roll', width: 8.8, height: 6.4 },
  { beat: 1, toward: 2.6, away: 12, up: -1, room: 'calendar', way: 'tear', width: 7.6, height: 6.4 },
  { beat: 2, toward: -0.42, away: 11, up: -1.2, room: 'charts', way: 'shatter', width: 9, height: 6.6 },
  { beat: 2, toward: 1.35, away: 10, up: 0.8, room: 'nested', way: 'fold', width: 8, height: 6.4 },
  { beat: 2, toward: -2.5, away: 11.5, up: 0.6, room: 'chat', way: 'burst', width: 8, height: 6.2 },
  { beat: 3, toward: 0.08, away: 13.5, up: -1.6, room: 'mine', way: 'gulp', width: 13.5, height: 9.4 },
  { beat: 3, toward: -1.05, away: 11.5, up: 1.5, room: 'files', way: 'topple', width: 7.6, height: 5.6 },
  { beat: 3, toward: 1.8, away: 11, up: -0.4, room: 'updates', way: 'deflate', width: 8.6, height: 6.2 },
  { beat: 3, toward: 3.1, away: 12, up: 0.4, room: 'inbox', way: 'flush', width: 8.8, height: 6.4 },
];
/** Open frames lying flat, to be fallen through. The first is right in the way. */
const HOOPS = [
  { at: B(1) + 0.28, x: 0, z: 0.4, width: 10.5, height: 9 },
  { at: B(2) + 0.12, x: 7.6, z: -4.6, width: 7.4, height: 6.4 },
  { at: B(2) + 0.36, x: -7.4, z: -3.6, width: 7.4, height: 6.4 },
  { at: B(3) - 0.06, x: 0.6, z: 5.8, width: 7.4, height: 6.4 },
  { at: B(3) + 0.1, x: 2.2, z: -6.8, width: 6.8, height: 6 },
] as const;
/** Metres a second a hoop comes up at somebody falling. */
const CLIMB = 24;
const EYE = 1.4;
const TAKES = 0.46;
const PRESS = 0.16;

export type Shut = { readonly time: number; readonly broken: boolean };

export async function buildFallers(foot: THREE.Vector3, light: PaneLight, soft: boolean) {
  const frames = FALLERS.map(({ width, height, room, way }, i): PaneSpec => ({ width, height, room, way, glow: 1.12, seed: (i * 0.37) % 1 }));
  // Clear glass has to be drawn after what is behind it, so those that break are on their own.
  const breaks = frames.map((spec) => BREAKS.includes(WAYS[spec.way!]));
  const [solid, clear, hoops] = await Promise.all([
    buildPanes(
      frames.filter((_, i) => !breaks[i]),
      'hero',
    ),
    buildPanes(
      frames.filter((_, i) => breaks[i]),
      'hero',
    ),
    buildPanes(
      HOOPS.map(({ width, height }, i) => ({ width, height, room: 'open', way: 'gulp', unit: 0.5, seed: 0.2 * i, named: 'chat' })),
      'hero',
    ),
  ]);
  const slots = frames.map((_, i) => ({ panes: breaks[i] ? clear : solid, i: breaks.slice(0, i).filter((b) => b === breaks[i]).length }));
  for (const panes of [solid, clear, hoops]) panes.light(light);
  // They stand in front of everything else there is, so what they hide need not be painted.
  solid.mesh.renderOrder = -40;
  const group = new THREE.Group();
  group.add(solid.mesh, clear.mesh, hoops.mesh);

  const at = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const turn = new THREE.Euler();
  const one = new THREE.Vector3(1, 1, 1);
  const m = new THREE.Matrix4();
  const back = new THREE.Matrix4();
  const point = new THREE.Vector3();
  const calm = soft ? 0.35 : 1;

  /** Where one is, from the clock alone. */
  function pose(i: number, time: number, out: THREE.Matrix4): THREE.Matrix4 {
    const { beat, toward, away, up } = FALLERS[i];
    const wait = B(beat) - time;
    // It has been falling for longer than the owner, and slows to be caught up with.
    const below = 2.2 * Math.exp((wait - 0.35) * 3.1) - 1.2;
    const sway = time * 1.7 + i * 2.1;
    const near = away * 1.24 + 0.5 * Math.sin(sway * 0.8) * calm;
    at.set(foot.x + Math.sin(toward) * near, foot.y + height(time, soft) + EYE + up - Math.min(below, 260) + 0.35 * Math.sin(sway) * calm, foot.z - Math.cos(toward) * near);
    turn.set((0.09 * Math.sin(sway * 1.1) - 0.05) * calm, -toward + 0.1 * Math.sin(sway * 0.7) * calm, 0.07 * Math.sin(sway * 0.9 + 1) * calm, 'YXZ');
    return out.compose(at, q.setFromEuler(turn), one);
  }
  function lying(i: number, time: number, out: THREE.Matrix4): THREE.Matrix4 {
    const hoop = HOOPS[i];
    at.set(foot.x + hoop.x, foot.y + height(time, soft) + 0.9 + CLIMB * calm * (time - hoop.at), foot.z + hoop.z);
    turn.set(-Math.PI / 2 + 0.12 * Math.sin(time * 1.9 + i * 2) * calm, 0, 0.1 * Math.sin(time * 1.6 + i) * calm, 'YXZ');
    return out.compose(at, q.setFromEuler(turn), one);
  }

  return {
    group,
    panes: [solid, clear, hoops] as const,
    count: FALLERS.length,
    way: (i: number) => FALLERS[i].way,
    goes: (i: number) => B(FALLERS[i].beat),
    pose,
    half: (i: number) => [FALLERS[i].width / 2, FALLERS[i].height / 2] as const,
    /** The one somebody is looking at, near enough to its middle to have meant it. */
    aim(eye: THREE.Vector3, ahead: THREE.Vector3, time: number, shut: readonly Shut[]): number | null {
      let best = 0;
      let found: number | null = null;
      for (const [i, faller] of FALLERS.entries()) {
        if (shut[i].time <= time) continue;
        point.setFromMatrixPosition(pose(i, time, m)).sub(eye);
        const away = point.length();
        if (away > 70) continue;
        // A big one is easier to hit than a small one, as it looks.
        const miss = Math.acos(THREE.MathUtils.clamp(point.dot(ahead) / away, -1, 1)) / Math.atan2(Math.hypot(faller.width, faller.height) / 2, away);
        const score = 1.15 - miss - away * 0.004;
        if (score > best) [best, found] = [score, i];
      }
      return found;
    },
    /** The one a body has just fallen into. */
    hit(body: THREE.Vector3, time: number, shut: readonly Shut[]): number | null {
      for (const [i, { width, height: tall }] of FALLERS.entries()) {
        if (shut[i].time <= time) continue;
        point.copy(body).setY(body.y + 0.9);
        point.applyMatrix4(back.copy(pose(i, time, m)).invert());
        if (Math.abs(point.z) < 0.75 && Math.abs(point.x) < width / 2 && Math.abs(point.y) < tall / 2 + 0.4) return i;
      }
      return null;
    },
    /** The open frame a body has gone through since `before`. */
    through(body: THREE.Vector3, before: number, time: number): number | null {
      for (const [i, hoop] of HOOPS.entries()) {
        if (hoop.at <= before || hoop.at > time) continue;
        if (Math.abs(body.x - foot.x - hoop.x) < hoop.width / 2 - 0.3 && Math.abs(body.z - foot.z - hoop.z) < hoop.height / 2 - 0.2) return i;
      }
      return null;
    },
    /** The middle of an open frame. */
    hoop: (i: number, time: number, out: THREE.Vector3) => out.setFromMatrixPosition(lying(i, time, m)),
    update(cue: Cue, shut: readonly Shut[], dived: readonly (number | undefined)[], gusts: readonly { at: THREE.Vector3; age: number }[]) {
      const { time } = cue;
      group.visible = time < B(4) + 0.3;
      if (!group.visible) return;
      slots.forEach((slot, i) => {
        const { time: goes } = shut[i];
        slot.panes.place(slot.i, pose(i, time, m));
        slot.panes.close(slot.i, (time - goes) / TAKES, THREE.MathUtils.smoothstep(time, goes - PRESS, goes - 0.02));
      });
      HOOPS.forEach((hoop, i) => {
        const through = dived[i];
        const goes = through ?? hoop.at + 0.35;
        hoops.place(i, lying(i, time, m));
        hoops.close(i, (time - goes - 0.03) / 0.42, through === undefined ? 0 : 1);
      });
      for (const panes of [solid, clear, hoops]) {
        panes.gusts(gusts);
        panes.update(cue);
      }
    },
    dispose() {
      for (const panes of [solid, clear, hoops]) panes.dispose();
      group.clear();
    },
  };
}
