import { choreograph, MOVES, still, type Beat } from '../../concert/performer/moves';
import { mirrorArm, reacher, sink, type ArmPose, type Pose, type V3 } from '../../concert/performer/pose';
import { beatAt } from '../score';

/** Arms are given as seen from the chest. This turns a direction seen from the ground for one that leans forwards by `lean`. */
const leaning = (lean: number) => {
  const [c, s] = [Math.cos(lean), Math.sin(lean)];
  return ([x, y, z]: V3): V3 => [x, y * c + z * s, z * c - y * s];
};
/** Upper arm and forearm that bring the left wrist to a point beside the upright body. */
const wristAt = reacher({ upper: 0.2543, fore: 0.225, shoulder: [0.19, 1.306, 0] });
const both = (p: Pose, arm: ArmPose) => {
  p.left = arm;
  p.right = mirrorArm(arm);
  return p;
};
/**
 * The next three are for somebody the size of a doll, standing on something in front of it: 0 is the height of their eyes, and what is below its waist is out of their sight.
 */

/** Upright, both hands to the crown on its head. */
function bear({ time, beat, energy }: Beat): Pose {
  const p = still();
  const breath = Math.sin(time * 1.2);
  const nod = sink(beat) * energy;
  p.root = [0, -1.4 - 0.014 * nod, -0.08];
  p.chest = [0.02 * breath, 0, 0];
  p.joy = 0.8;
  p.attend = 0.4;
  return both(p, { ...wristAt([0.178, 1.6, 0.03], [1, -0.3, 0.45]), fingers: [-0.06, 1, 0.1], thumb: [-0.1, 0.1, -1], curl: 0.08, point: 0, pinch: 0 });
}

/** Leaning out over a wall with both arms straight ahead, and what it holds between them let down in front of its face. */
function crown({ time, beat, energy }: Beat): Pose {
  const p = still();
  const breath = Math.sin(time * 1.2);
  const [pelvis, spine, chest] = [0.22, 0.16, 0.12 + 0.01 * breath];
  p.root = [0, -1.25, 0];
  p.pelvis = [pelvis, 0, 0];
  p.spine = [spine, 0, 0];
  p.chest = [chest, 0, 0];
  p.neck = [-0.04, 0, 0];
  p.head = [-0.02 + 0.03 * sink(beat) * energy, 0, 0.05 * breath];
  p.joy = 0.7;
  const seen = leaning(pelvis + spine + chest);
  return both(p, { upper: seen([0.16, -0.16, 0.98]), fore: seen([-0.14, 0.3, 0.96]), fingers: seen([-0.1, 0.12, 1]), thumb: seen([-0.05, 1, -0.12]), curl: 0.06, point: 0, pinch: 0 });
}

/** A deep bow that brings the top of its head down level with theirs, one hand on its heart and the other held out to the side. */
function homage({ time }: Beat): Pose {
  const p = still();
  const breath = Math.sin(time * 1.1);
  p.root = [0, -1.25, -0.5];
  p.pelvis = [0.38, 0.04, 0];
  p.spine = [0.22, 0.03, 0];
  p.chest = [0.16 + 0.01 * breath, 0.05, 0];
  p.neck = [0.06, 0, 0];
  p.head = [0.12, 0, 0];
  p.attend = 0;
  p.lids = 0.8;
  p.right = mirrorArm({ upper: [0.62, -0.7, 0.2], fore: [-0.86, 0.14, 0.42], fingers: [-0.95, 0.22, 0.12], thumb: [0, 1, 0.1], curl: 0.16, point: 0, pinch: 0 });
  p.left = { upper: [0.92, 0.12, 0.2], fore: [0.9, 0.3, 0.2], fingers: [0.92, 0.1, 0.3], thumb: [0.1, 0.5, 0.85], curl: 0.14, point: 0.1, pinch: 0 };
  return p;
}

/** Its feet as far apart as a gate and both hands thrown up out of the way. */
function astride({ time, beat, energy }: Beat): Pose {
  const p = still();
  const down = sink(beat) * energy;
  const sway = Math.sin((Math.PI * beat) / 2) * energy;
  p.legL = { ball: [0.36, 0, 0.02], yaw: 0.45, heel: 0, knee: 0 };
  p.legR = { ball: [-0.36, 0, 0.02], yaw: -0.45, heel: 0, knee: 0 };
  p.hips = [0.03 * sway, -0.03 - 0.03 * down, 0];
  p.pelvis = [0.06, 0, 0.04 * sway];
  p.spine = [0.04, 0.04 * sway, -0.04 * sway];
  p.chest = [0.02 + 0.05 * down, 0, 0];
  p.head = [0.12 + 0.08 * down, 0, 0.06 * Math.sin(time)];
  p.air = 0.85;
  p.joy = 0.9;
  return both(p, { upper: [0.86, 0.42 + 0.08 * down, 0.2], fore: [0.42, 0.9, 0.16], fingers: [0.3, 0.92, 0.2], thumb: [-0.75, 0.55, 0.3], curl: 0.05, point: 0, pinch: 0 });
}

const ALL = { ...MOVES, bear, crown, homage, astride };
export type Move = keyof typeof ALL;

export const poseAt = choreograph<Move>(ALL, beatAt);
