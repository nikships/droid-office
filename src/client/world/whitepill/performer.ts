import * as THREE from 'three';
import { blinkAt } from './performer/face';
import { buildMaterials } from './performer/materials';
import { poseAt, type Dance } from './performer/moves';
import { ease } from './performer/pose';
import { loadRig } from './performer/rig';
import { envelope, sung, type Cue } from './score';

export type Move = 'idle' | 'groove' | 'point' | 'spin' | 'jump' | 'float' | 'present' | 'reach' | 'sleep' | 'walk';

/** Metres the group has to travel per beat of `walk` for the feet to stay put on the ground. */
export const STRIDE = 0.75;

export type Performance = {
  move: Move;
  /** Cross-fade out of an earlier move: 0 is all `was`, 1 is all `move`. */
  was?: Move;
  blend?: number;
  /** How far the body commits to the dance, 0 to 1. */
  energy?: number;
  /** The seam ring glows and the head nods with the vocal. Off for shots where the headliner listens. */
  sing?: boolean;
  /** World-space point to look at. */
  gaze?: THREE.Vector3;
  /** Holds the white pill between finger and thumb. */
  pill?: boolean;
};

/** The headliner is a droid whose head is the white pill: 1.8 m tall at scale 1, feet at the origin, facing +z. Scale the group for the giant. */
export type Performer = {
  group: THREE.Group;
  /** World position of the pinch between the right finger and thumb, after `update`, whether or not `pill` is held there. */
  pill: THREE.Vector3;
  update(cue: Cue, performance: Performance): void;
  dispose(): void;
};

/** Seconds between a movement of the hips and the parts that trail behind it. */
const LATE = 0.035;
const LATER = 0.075;
const TRAIL = 0.1;

/** It smiles whenever it sings "love", whatever the body is doing. */
const FOND = [0, 1, 2].map((chorus) => sung('Smarter', 'love', chorus));
const smile = (time: number) => Math.max(...FOND.map((at) => envelope(time, at - 0.12, at + 0.06, at + 1.5, at + 1.8)));

export async function buildPerformer(soft: boolean): Promise<Performer> {
  const group = new THREE.Group();
  const materials = buildMaterials();
  const rig = await loadRig(materials);
  group.add(rig.body);
  const pill = new THREE.Vector3();
  const { eyes, seam } = materials;
  const aim = new THREE.Vector3();
  const chestQ = new THREE.Quaternion();

  return {
    group,
    pill,
    update(cue, { move, was, blend = 1, energy = 0.6, sing = true, gaze, pill: holding = false }) {
      const dance: Dance = { move, was, blend, energy, soft: soft || cue.soft, pill: holding };
      const pose = poseAt(cue.time, dance);
      const ago = (links: number) => rig.carriage(poseAt(cue.time - TRAIL * links, dance));
      const push = cue.driving && !dance.soft ? energy : 0.25 * energy;
      rig.apply(pose, poseAt(cue.time - LATE, dance), poseAt(cue.time - LATER, dance), [rig.carriage(pose), ago(1), ago(2), ago(3), ago(4)], { time: cue.time, step: TRAIL, beat: cue.beat, push });
      rig.pill.visible = holding;
      const voice = sing ? ease(cue.voice, 0.04, 0.7) : 0;
      const nod = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), voice * (cue.soft ? 0.05 : 0.11));
      group.updateWorldMatrix(true, true);

      const glance = { x: 0.12 * Math.sin(cue.time * 0.37), y: 0 };
      if (gaze) {
        const chest = rig.bone('chest');
        const head = rig.bone('head');
        // The head turns as far as a neck allows and the eyes make up the rest.
        head.parent!.getWorldQuaternion(chestQ).invert();
        aim.copy(gaze).sub(head.getWorldPosition(new THREE.Vector3())).applyQuaternion(chestQ);
        const yaw = Math.atan2(aim.x, aim.z);
        const pitch = -Math.atan2(aim.y - 0.1 * chest.getWorldScale(new THREE.Vector3()).y, Math.hypot(aim.x, aim.z));
        const front = 1 - ease(Math.abs(yaw), 1.9, 2.8);
        const turnY = THREE.MathUtils.clamp(yaw, -1.05, 1.05) * 0.72 * front * pose.attend;
        const turnX = THREE.MathUtils.clamp(pitch, -0.6, 0.55) * 0.72 * front * pose.attend;
        const dip = head.rotation.clone();
        head.quaternion.setFromEuler(new THREE.Euler(turnX + dip.x * 0.6, turnY + dip.y * 0.25, dip.z, 'YXZ'));
        glance.x = THREE.MathUtils.clamp((yaw - turnY) * 1.7, -1, 1) * front;
        glance.y = THREE.MathUtils.clamp(-(pitch - turnX) * 1.7, -1, 1) * front;
      }
      rig.bone('head').quaternion.multiply(nod);
      rig.bone('head').updateMatrixWorld(true);
      eyes.look.value.set(glance.x, glance.y);
      const joy = Math.max(pose.joy, sing ? smile(cue.time) : 0);
      eyes.lids.value = Math.max(pose.lids, blinkAt(cue.time) * (1 - pose.lids) * (1 - joy));
      eyes.joy.value = joy * (1 - pose.lids);
      eyes.wide.value = Math.min(1, pose.wide + 0.35 * voice);
      seam.emissiveIntensity = 0.32 + 2.4 * voice;
      rig.pill.getWorldPosition(pill);
    },
    dispose() {
      rig.dispose();
      for (const material of [...Object.values(materials.byName), materials.glyph, materials.pill]) material.dispose();
      materials.envMap.dispose();
      group.clear();
    },
  };
}
