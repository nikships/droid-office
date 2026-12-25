import * as THREE from 'three';
import type { Dance } from '../concert/performer/moves';
import { ease } from '../concert/performer/pose';
import { buildMaterials } from './performer/materials';
import { poseAt, type Move } from './performer/moves';
import { buildPixels, type Pixels } from './performer/pixels';
import { assemble, GLOBE, hire } from './performer/rig';
import type { Cue } from './score';
import { breathe } from '../concert/turns';

export { buildCopies, type Copies, type Copy } from './performer/copies';
export { DESK, RUN, STRIDE, type Move } from './performer/moves';

export type Performance = {
  move: Move;
  /** Cross-fade out of an earlier move: 0 is all `was`, 1 is all `move`. */
  was?: Move;
  blend?: number;
  /** How far the body commits to the dance, 0 to 1. */
  energy?: number;
  /** The weather in the globe follows the vocal. Off for shots where the headliner listens. */
  sing?: boolean;
  /** World-space point to look at. */
  gaze?: THREE.Vector3;
  /** The sky inside the globe: 0 clear noon, 1 thunderstorm. */
  storm?: number;
  /** The same sky's time of day: 0 noon, 1 night with stars. */
  night?: number;
  /** A rainbow over the hill, 0 to 1. */
  rainbow?: number;
  /** Brings the sun out without a word sung, 0 to 1. */
  sun?: number;
  /** How bright the room is. 1 is a sunny day or a studio; near 0 only the act's own lights and the globe are left. */
  room?: number;
  /** Lights the plastic from inside, 0 to 1 and beyond. */
  glow?: number;
  /** Reaches a hand towards a point in the world, over whatever the move does with it. */
  touch?: Touch | readonly Touch[];
  /** Turns a hand into cubes. */
  pixels?: Pixels;
};
export type Touch = {
  hand: 'left' | 'right';
  at: THREE.Vector3;
  /** Fades the reach in, 0 to 1. */
  amount: number;
  /** 0 a relaxed open hand, 1 a pointing finger. */
  point?: number;
  /** Closes the whole hand round what is there, 0 to 1. */
  grip?: number;
  /** 0 palm down, 1 palm up. */
  palm?: number;
};
/** The headliner: 1.8 m tall at scale 1, feet at the origin, facing +z. Scale the group for a giant or a desk toy. */
export type Performer = {
  group: THREE.Group;
  /** World positions of the palms after `update`. */
  hands: { left: THREE.Vector3; right: THREE.Vector3 };
  /** World position of the globe's centre after `update`, and its radius at scale 1. */
  globe: { center: THREE.Vector3; radius: number };
  /** World positions of the tips of the middle fingers after `update`. */
  tips: { left: THREE.Vector3; right: THREE.Vector3 };
  /** World positions of the balls of the feet after `update`. */
  feet: { left: THREE.Vector3; right: THREE.Vector3 };
  update(cue: Cue, performance: Performance): void;
  dispose(): void;
};

/** Seconds between a movement of the hips and the parts that trail behind it. */
const LATE = 0.035;
const LATER = 0.075;

const PALM = new THREE.Vector3(0, -0.06, 0);
const TIP = new THREE.Vector3(0, -0.034, 0);
const UP = new THREE.Vector3(0, 1, 0);
const FAN_TURNS = 0.32;

export async function buildPerformer(soft: boolean): Promise<Performer> {
  const [cast, release] = await hire();
  const group = new THREE.Group();
  await breathe();
  const materials = buildMaterials(cast.finish);
  const rig = assemble(cast, materials);
  group.add(rig.body);
  await breathe();
  const cubes = buildPixels(rig.body);
  group.add(cubes.mesh);
  const { sky, candy, lamp } = materials;
  const hands = { left: new THREE.Vector3(), right: new THREE.Vector3() };
  const tips = { left: new THREE.Vector3(), right: new THREE.Vector3() };
  const feet = { left: new THREE.Vector3(), right: new THREE.Vector3() };
  const globe = { center: new THREE.Vector3(), radius: GLOBE.radius };
  const aim = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const bone = rig.bone;
  const inGlobe = GLOBE.at.clone().sub(rig.at('head'));
  const toUnit = new THREE.Matrix4().makeScale(1 / GLOBE.radius, 1 / GLOBE.radius, 1 / GLOBE.radius).multiply(new THREE.Matrix4().makeTranslation(-inGlobe.x, -inGlobe.y, -inGlobe.z));

  /** Turns the head towards a point as far as a neck allows. */
  function look(gaze: THREE.Vector3, attend: number) {
    const head = bone('head');
    head.parent!.getWorldQuaternion(q).invert();
    aim.copy(gaze).sub(globe.center).applyQuaternion(q);
    const yaw = Math.atan2(aim.x, aim.z);
    const pitch = -Math.atan2(aim.y, Math.hypot(aim.x, aim.z));
    const front = 1 - ease(Math.abs(yaw), 1.9, 2.8);
    const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(THREE.MathUtils.clamp(pitch, -0.6, 0.5) * 0.85 * front, THREE.MathUtils.clamp(yaw, -1.05, 1.05) * 0.85 * front, head.rotation.z, 'YXZ'));
    head.quaternion.slerp(turn, attend);
  }

  /** Two-bone reach in the chest's own axes, so it works in any pose at any size. */
  function reachFor({ hand, at, amount, point = 0, grip = 0, palm: turned = 0 }: Touch) {
    const side = hand === 'left' ? 'L' : 'R';
    const out = side === 'L' ? 1 : -1;
    const [upper, fore, wrist] = [bone(`arm${side}`), bone(`fore${side}`), bone(`hand${side}`)];
    const before = [upper, fore, wrist].map((b) => b.quaternion.clone());
    const clavicle = upper.parent!;
    clavicle.updateWorldMatrix(true, false);
    const target = clavicle.worldToLocal(at.clone()).sub(upper.position);
    const near = fore.position.length();
    const far = wrist.position.length();
    // The fingertips arrive at the point, not the wrist.
    const palm = Math.min(0.17 - 0.09 * grip, target.length() * 0.4);
    const length = THREE.MathUtils.clamp(target.length() - palm, 0.12, (near + far) * 0.985);
    const n = target.normalize();
    const pole = new THREE.Vector3(out * 0.55, -1, -0.25);
    pole.addScaledVector(n, -pole.dot(n)).normalize();
    const cos = THREE.MathUtils.clamp((near * near + length * length - far * far) / (2 * near * length), -1, 1);
    const along = n
      .clone()
      .multiplyScalar(cos)
      .addScaledVector(pole, Math.sqrt(1 - cos * cos));
    const lower = n.clone().multiplyScalar(length).addScaledVector(along, -near).normalize();
    // The palm faces down and in while the hand reaches out.
    const frame = (down: THREE.Vector3) => {
      const y = down.clone().negate();
      const x = new THREE.Vector3(out * 0.35, 1, -0.25).multiplyScalar(out);
      x.addScaledVector(y, -x.dot(y)).normalize();
      return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y)));
    };
    const roll = (share: number) => new THREE.Quaternion().setFromAxisAngle(UP, out * Math.PI * turned * share);
    const [a, b, c] = [frame(along), frame(lower).multiply(roll(0.55)), frame(n).multiply(roll(1))];
    const goal = [a, a.clone().invert().multiply(b), b.clone().invert().multiply(c)];
    [upper, fore, wrist].forEach((joint, i) => joint.quaternion.copy(before[i]).slerp(goal[i], amount));
    const inward = -out;
    for (const [i, finger] of ['index', 'middle', 'ring'].entries())
      for (let k = 0; k < 3; k++) {
        const open = [0.1, 0.13, 0.1][k] + 0.05 * i;
        const curled = finger === 'index' ? 0.03 : [1.05, 1.2, 0.8][k];
        const joint = bone(`${finger}${k}${side}`);
        const angles = new THREE.Quaternion().setFromEuler(new THREE.Euler(k === 0 ? (i - 1) * 0.1 * (1 - point) : 0, 0, inward * THREE.MathUtils.lerp(open + (curled - open) * point, [1.15, 1.3, 0.8][k], grip)));
        joint.quaternion.slerp(angles, amount);
      }
  }

  return {
    group,
    hands,
    tips,
    feet,
    globe,
    update(cue, { move, was, blend = 1, energy = 0.6, sing = true, gaze, storm = 0, night = 0, rainbow = 0, sun = 0, room = 1, glow = 0, touch, pixels }) {
      const dance: Dance<Move> = { move, was, blend, energy, soft: soft || cue.soft };
      const pose = poseAt(cue.time, dance);
      cubes.whole();
      rig.apply(pose, poseAt(cue.time - LATE, dance), poseAt(cue.time - LATER, dance));
      const voice = sing ? ease(cue.voice, 0.04, 0.6) : 0;
      bone('fan').rotation.z = -Math.PI * 2 * FAN_TURNS * cue.time;
      group.updateWorldMatrix(true, true);
      bone('head').localToWorld(globe.center.copy(inGlobe));
      if (gaze) look(gaze, pose.attend);
      bone('head').quaternion.multiply(q.setFromAxisAngle(aim.set(1, 0, 0), voice * (cue.soft ? 0.03 : 0.07)));
      for (const reach of [touch ?? []].flat()) if (reach.amount > 0) reachFor(reach);
      group.updateMatrixWorld(true);

      bone('head').localToWorld(globe.center.copy(inGlobe));
      for (const [name, side] of [
        ['left', 'L'],
        ['right', 'R'],
      ] as const) {
        bone(`hand${side}`).localToWorld(hands[name].copy(PALM));
        bone(`middle2${side}`).localToWorld(tips[name].copy(TIP));
        bone(`toe${side}`).getWorldPosition(feet[name]);
      }
      sky.intoGlobe.value.copy(bone('head').matrixWorld).invert().premultiply(toUnit);
      cubes.update(pixels, cue.time);
      sky.clock.value = cue.time;
      sky.storm.value = storm;
      sky.night.value = night;
      sky.rainbow.value = rainbow;
      sky.sun.value = Math.max(0.3 + 0.7 * voice, sun) * (1 - storm);
      sky.shine.value = 0.5 + 0.5 * room;
      // One strike every couple of bars while it storms, gone within a beat.
      const strike = cue.beat % 7;
      sky.flash.value = cue.soft ? 0 : ease(storm, 0.7, 0.95) * Math.exp(-7 * strike) * (0.7 + 0.3 * Math.cos(strike * 40));
      candy.glow.value = glow;
      materials.setRoom(room);
      lamp.emissiveIntensity = 0.55 + 0.3 * Math.sin(cue.time * 1.6) + 1.6 * voice;
    },
    dispose() {
      rig.dispose();
      cubes.dispose();
      materials.dispose();
      release();
      group.clear();
    },
  };
}
