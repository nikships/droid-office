import * as THREE from 'three';
import type { Dance } from '../concert/performer/moves';
import { ease } from '../concert/performer/pose';
import { blinkAt, EYE_AT } from './performer/face';
import { buildMaterials } from './performer/materials';
import { poseAt, type Move } from './performer/moves';
import { loadRig } from './performer/rig';
import { envelope, sung, type Cue } from './score';

export { STRIDE } from '../concert/performer/moves';
export type { Move } from './performer/moves';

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
  /** A move laid over the dance, for something the owner set off. */
  over?: Dance<Move>['over'];
  /** How much of the daylight on it there is, 1 for all of it. The lights in its face and its seams are its own. */
  lit?: number;
};

/** The headliner is a droid whose head is the white pill: 1.8 m tall at scale 1, feet at the origin, facing +z. Scale the group for the giant. */
export type Performer = {
  group: THREE.Group;
  /** World position of the pinch between the right finger and thumb, after `update`, whether or not `pill` is held there. */
  pill: THREE.Vector3;
  /** World position of the middle of its left eye, after `update`. */
  eye(out: THREE.Vector3): THREE.Vector3;
  update(cue: Cue, performance: Performance): void;
  dispose(): void;
};

/** Seconds between a movement of the hips and the parts that trail behind it. */
const LATE = 0.035;
const LATER = 0.075;
const TRAIL = 0.1;

/** It smiles whenever it sings "love", whatever the body is doing. */
const FOND = [1.5, 1.5, 0.7].map((lasts, chorus) => ({ at: sung('Smarter', 'love', chorus), lasts }));
const smile = (time: number) => Math.max(...FOND.map(({ at, lasts }) => envelope(time, at - 0.12, at + 0.06, at + lasts, at + lasts + 0.3)));

export async function buildPerformer(soft: boolean): Promise<Performer> {
  const group = new THREE.Group();
  const materials = buildMaterials();
  const rig = await loadRig(materials);
  group.add(rig.body);
  const pill = new THREE.Vector3();
  const { eyes, seam } = materials;
  const aim = new THREE.Vector3();
  const chestQ = new THREE.Quaternion();
  const shiny = Object.values(materials.byName).map((material) => ({ material, full: material.envMapIntensity }));
  const eyeAt = leftEye(group);

  return {
    group,
    pill,
    eye: (out) => eyeAt(eyes.look.value, out),
    update(cue, { move, was, blend = 1, energy = 0.6, sing = true, gaze, pill: holding = false, over, lit = 1 }) {
      const dance: Dance<Move> = { move, was, blend, energy, soft: soft || cue.soft, pinch: holding, over };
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
      for (const { material, full } of shiny) material.envMapIntensity = full * lit;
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

/** Finds its left eye on its face, wherever the head is and whichever way it looks. */
function leftEye(group: THREE.Group) {
  const [middle, above, beside] = [
    [EYE_AT.x, 0],
    [EYE_AT.x, 0.5],
    [EYE_AT.x - 0.5, 0],
  ].map(([u, v]) => {
    let [mesh, at, least] = [null as THREE.Mesh | null, 0, Infinity];
    group.traverse((part) => {
      if (!(part instanceof THREE.Mesh) || (part.material as THREE.Material).customProgramCacheKey() !== 'whitepill-head') return;
      const { uv } = part.geometry.attributes;
      for (let i = 0; i < uv.count; i++) {
        const off = Math.hypot(uv.getX(i) - u, uv.getY(i) - v);
        if (off < least) [mesh, at, least] = [part, i, off];
      }
    });
    if (!mesh) throw new Error('The headliner has no face');
    const { uv } = (mesh as THREE.Mesh).geometry.attributes;
    return { mesh: mesh as THREE.Mesh, at, u: uv.getX(at), v: uv.getY(at) };
  });
  const point = ({ mesh, at }: typeof middle, out: THREE.Vector3) => mesh.getVertexPosition(at, out).applyMatrix4(mesh.matrixWorld);
  const [up, side] = [new THREE.Vector3(), new THREE.Vector3()];
  // The face is nearly flat between three corners this close together.
  const det = (above.u - middle.u) * (beside.v - middle.v) - (above.v - middle.v) * (beside.u - middle.u);
  return (glance: THREE.Vector2, out: THREE.Vector3) => {
    const u = EYE_AT.x + glance.x * EYE_AT.glanceX - middle.u;
    const v = glance.y * EYE_AT.glanceY - middle.v;
    // Only this brings a skinned mesh's own binding up to date.
    middle.mesh.updateMatrixWorld(true);
    point(middle, out);
    point(above, up).sub(out);
    point(beside, side).sub(out);
    return out.addScaledVector(up, (u * (beside.v - middle.v) - v * (beside.u - middle.u)) / det).addScaledVector(side, ((above.u - middle.u) * v - (above.v - middle.v) * u) / det);
  };
}
