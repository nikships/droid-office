import * as THREE from 'three';
import { ease, type ArmPose, type LegPose, type Pose, type V3 } from './pose';

const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);
const DOWN = new THREE.Vector3(0, -1, 0);
const NONE = [0, 0, 0] as const;

export type Side = 'L' | 'R';
/** Where the chest is, seen from the group, for whatever hangs off it. */
export type Carriage = { at: THREE.Vector3; q: THREE.Quaternion };
/** How finger and thumb close around whatever the pinch holds. */
export type Grip = { thumb: readonly number[]; curl: Record<string, readonly number[]>; spread: Record<string, number> };
/** A round part of the standing body that the arms may not pass through. */
export type Bulk = { at: V3; radius: number };

const v = (a: V3) => new THREE.Vector3(...a);
const euler = ([x, y, z]: V3) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'YXZ'));
/** The rotation that takes -y to `down` and +z as near as it can to `front`. */
function frame(down: THREE.Vector3, front: THREE.Vector3): THREE.Quaternion {
  const y = down.clone().normalize().negate();
  const x = y.clone().cross(front).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y)));
}
const softMax = (a: number, b: number, k: number) => (a + b + Math.sqrt((a - b) ** 2 + k * k)) / 2;

/**
 * Drives the skeleton of a performer's GLB from a `Pose`. The scene is only read, so several bodies can
 * share its geometry; `materials` are looked up by the names Blender gave them.
 */
export function articulate(scene: THREE.Object3D, materials: Record<string, THREE.Material>, fingers: readonly string[], { grip, keepOut = [] }: { grip?: Grip; keepOut?: readonly Bulk[] } = {}) {
  scene.updateMatrixWorld(true);
  const parts: THREE.SkinnedMesh[] = [];
  scene.traverse((node) => void (node instanceof THREE.SkinnedMesh && parts.push(node)));

  // Rebuild the skeleton with every joint square to the body at rest, so a pose
  // is a plain rotation in the body's own axes whatever Blender thought a bone's roll was.
  const source = parts[0].skeleton;
  const rest = new Map<string, THREE.Vector3>();
  const bones = new Map<string, THREE.Bone>();
  for (const bone of source.bones) {
    rest.set(bone.name, bone.getWorldPosition(new THREE.Vector3()));
    bones.set(bone.name, Object.assign(new THREE.Bone(), { name: bone.name }));
  }
  const body = new THREE.Group();
  for (const bone of source.bones) {
    const own = bones.get(bone.name)!;
    const parent = bone.parent && bones.get(bone.parent.name);
    own.position.copy(rest.get(bone.name)!);
    if (parent) own.position.sub(rest.get(bone.parent!.name)!);
    (parent || body).add(own);
  }
  const skeletons = new Map<THREE.Skeleton, THREE.Skeleton>();
  for (const part of parts) {
    let skeleton = skeletons.get(part.skeleton);
    if (!skeleton) {
      const own = part.skeleton.bones.map((bone) => bones.get(bone.name)!);
      const at = own.map((bone) => rest.get(bone.name)!);
      skeleton = new THREE.Skeleton(
        own,
        at.map((p) => new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z)),
      );
      skeletons.set(part.skeleton, skeleton);
    }
    const name = (part.material as THREE.Material).name;
    const mesh = new THREE.SkinnedMesh(part.geometry, materials[name]);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.bind(skeleton, new THREE.Matrix4());
    body.add(mesh);
  }

  const bone = (name: string) => bones.get(name)!;
  const at = (name: string) => rest.get(name)!;

  const curlFinger = (side: Side, finger: string, angles: readonly number[], spread: number) => {
    const inward = side === 'L' ? -1 : 1;
    for (let k = 0; k < 3; k++) bone(`${finger}${k}${side}`).rotation.set(k === 0 ? spread : 0, 0, inward * angles[k]);
  };
  const setThumb = (side: Side, [x, y, z, a, b]: readonly number[]) => {
    const s = side === 'L' ? 1 : -1;
    bone(`thumb0${side}`).rotation.set(x, y * s, z * s);
    bone(`thumb1${side}`).rotation.set(a, 0, 0);
    bone(`thumb2${side}`).rotation.set(b, 0, 0);
  };

  const rootQ = new THREE.Quaternion();
  const joints = { hip: { L: at('thighL'), R: at('thighR') }, thigh: at('thighL').distanceTo(at('shinL')), shin: at('shinL').distanceTo(at('footL')) };
  // The ankle sits a little behind the knee at rest, so the shin bone is not quite plumb.
  const plumb = new THREE.Quaternion().setFromUnitVectors(at('footL').clone().sub(at('shinL')).normalize(), DOWN);
  const LONGEST = (joints.thigh + joints.shin) * 0.9996;

  const footOf = (side: Side, leg: LegPose) => {
    const toe = at(`toe${side}`);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(leg.heel, leg.yaw, 0, 'YXZ'));
    // The ball is the pivot. It keeps its height above the floor while the heel comes up.
    const ball = new THREE.Vector3(leg.ball[0], toe.y + leg.ball[1], toe.z + leg.ball[2]);
    return { q, ankle: at(`foot${side}`).clone().sub(toe).applyQuaternion(q).add(ball) };
  };

  function hipsOf(pose: Pose) {
    const q = euler(pose.pelvis);
    const p = at('hips').clone().add(v(pose.hips));
    let drop = 0;
    for (const [side, leg] of [
      ['L', pose.legL],
      ['R', pose.legR],
    ] as const) {
      const { ankle } = footOf(side, leg);
      const hip = joints.hip[side].clone().sub(at('hips')).applyQuaternion(q).add(p);
      const flat = (hip.x - ankle.x) ** 2 + (hip.z - ankle.z) ** 2;
      const over = hip.y - (ankle.y + Math.sqrt(Math.max(0.05, LONGEST * LONGEST - flat)));
      drop = softMax(drop, over, 0.003);
    }
    p.y -= drop;
    return { p, q };
  }

  /** Root, pelvis and chest only. Cheap enough to ask about several moments of the recent past. */
  function carriage(pose: Pose): Carriage {
    const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(pose.pitch, pose.yaw, pose.roll, 'YXZ'));
    const { p, q } = hipsOf(pose);
    const chestQ = q.clone();
    let from = at('hips');
    for (const [name, angles] of [
      ['spine', pose.spine],
      ['chest', pose.chest],
    ] as const) {
      p.add(at(name).clone().sub(from).applyQuaternion(chestQ));
      from = at(name);
      chestQ.multiply(euler(angles));
    }
    return { at: p.applyQuaternion(turn).add(v(pose.root)), q: turn.multiply(chestQ) };
  }

  const reach = { upper: at('armL').distanceTo(at('foreL')), fore: at('foreL').distanceTo(at('handL')) };
  const bulks = keepOut.map(({ at: p, radius }) => ({ p: v(p), radius }));
  /** Bends an arm round the body's bulk: the elbow, the wrist and the fingertips are each pushed out to its surface. */
  function evade(side: Side, up: THREE.Vector3, lower: THREE.Vector3, fingers: THREE.Vector3) {
    if (!bulks.length) return;
    const shoulder = at(`arm${side}`);
    const push = (point: THREE.Vector3, margin: number) => {
      for (const { p, radius } of bulks) {
        const d = point.distanceTo(p);
        if (d < radius + margin)
          point
            .sub(p)
            .multiplyScalar((radius + margin) / Math.max(d, 1e-4))
            .add(p);
      }
      return point;
    };
    const elbow = push(shoulder.clone().addScaledVector(up, reach.upper), 0.05);
    up.copy(elbow).sub(shoulder).normalize();
    elbow.copy(shoulder).addScaledVector(up, reach.upper);
    const wrist = elbow.clone().addScaledVector(lower, reach.fore);
    // A forearm can straddle a bulk with both its ends in the clear.
    const middle = elbow.clone().lerp(wrist, 0.6);
    wrist.add(push(middle.clone(), 0.055).sub(middle).multiplyScalar(1.7));
    push(wrist, 0.045);
    lower.copy(wrist).sub(elbow).normalize();
    wrist.copy(elbow).addScaledVector(lower, reach.fore);
    const tip = push(wrist.clone().addScaledVector(fingers, 0.15), 0.02);
    fingers.copy(tip).sub(wrist).normalize();
  }

  function poseArm(side: Side, arm: ArmPose, fore: ArmPose, hand: ArmPose) {
    const s = side === 'L' ? 1 : -1;
    const up = v(arm.upper).normalize();
    const lower = v(fore.fore).normalize();
    const tips = v(hand.fingers).normalize();
    evade(side, up, lower, tips);
    // The collarbone follows a raised arm.
    const lift = 0.42 * ease(up.y, -0.35, 0.95);
    const clavicle = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -s * 0.22 * Math.max(0, up.z), s * lift, 'YXZ'));
    bone(`clavicle${side}`).quaternion.copy(clavicle);
    // A straight arm has no hinge of its own. Lean on the body's sideways axis, or on the ground plane when the arm lies along that.
    // The forearm lags in a fast swing, so ask the pose itself which way the elbow bends.
    const hinge = up
      .clone()
      .cross(v(arm.fore).normalize())
      .addScaledVector(X, -0.2)
      .addScaledVector(up.clone().cross(Z), 0.25 * up.x ** 4);
    hinge.addScaledVector(up, -hinge.dot(up)).normalize();
    const upperQ = frame(up, hinge.clone().cross(up));
    const foreQ = frame(lower, hinge.clone().cross(lower));
    const handQ = frame(tips, v(hand.thumb));
    bone(`arm${side}`).quaternion.copy(clavicle.clone().invert().multiply(upperQ));
    bone(`fore${side}`).quaternion.copy(upperQ.clone().invert().multiply(foreQ));
    // A wrist only bends so far; past that the forearm takes the rest of the turn.
    const wrist = foreQ.clone().invert().multiply(handQ);
    bone(`hand${side}`).quaternion.copy(wrist);
    const pinch = grip ? hand.pinch : 0;
    for (const [i, finger] of fingers.entries()) {
      const own = hand.curl * (finger === 'index' ? 1 - hand.point : 1);
      const fan = (1 - own) * 0.06 * ((fingers.length - 1) / 2 - i);
      const relax = 0.06 * i;
      const held = grip?.curl[finger] ?? NONE;
      curlFinger(
        side,
        finger,
        [1.25, 1.55, 0.95].map((most, k) => {
          const free = most * own + relax * (1 - own);
          return free + (held[k] - free) * pinch;
        }),
        -fan + ((grip?.spread[finger] ?? 0) + fan) * pinch,
      );
    }
    const c = hand.curl;
    const free = [0.25 * c - 0.1, -0.5 * c, -0.75 * c + 0.1, 0.5 * c, 0.6 * c];
    setThumb(
      side,
      free.map((angle, i) => angle + ((grip?.thumb[i] ?? 0) - angle) * pinch),
    );
  }

  function poseLeg(side: Side, leg: LegPose, hipsP: THREE.Vector3, hipsQ: THREE.Quaternion) {
    const { q: footQ, ankle } = footOf(side, leg);
    const hip = joints.hip[side].clone().sub(at('hips')).applyQuaternion(hipsQ).add(hipsP);
    const line = ankle.clone().sub(hip);
    const length = Math.min(line.length(), LONGEST);
    line.normalize();
    const { thigh, shin } = joints;
    const cos = (thigh * thigh + length * length - shin * shin) / (2 * thigh * length);
    const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
    // Knees track over the toes.
    const toes = new THREE.Vector3(Math.sin(leg.yaw), 0, Math.cos(leg.yaw)).add(Z.clone().applyQuaternion(hipsQ).multiplyScalar(0.6));
    toes.y += 3 * leg.knee;
    const pole = toes.addScaledVector(line, -toes.dot(line)).normalize();
    const knee = line.clone().multiplyScalar(cos).addScaledVector(pole, sin);
    const thighQ = frame(knee, pole);
    const below = line.clone().multiplyScalar(length).addScaledVector(knee, -thigh);
    const shinQ = frame(below, pole.clone().addScaledVector(line, 0.3)).multiply(plumb);
    bone(`thigh${side}`).quaternion.copy(hipsQ).invert().multiply(thighQ);
    bone(`shin${side}`).quaternion.copy(thighQ).invert().multiply(shinQ);
    bone(`foot${side}`).quaternion.copy(shinQ).invert().multiply(footQ);
    // On the floor the toes stay flat while the heel lifts. In the air they point.
    const planted = 1 - ease(leg.ball[1], 0.005, 0.05);
    bone(`toe${side}`).quaternion.setFromAxisAngle(X, -leg.heel * 0.92 * planted + 0.12 * (1 - planted));
  }

  return {
    body,
    bone,
    at,
    parts,
    carriage,
    poseArm,
    /** `late` and `later` are slightly older poses: the chest, head and hands arrive after the hips that throw them. */
    apply(pose: Pose, late: Pose, later: Pose) {
      body.position.set(...pose.root);
      body.quaternion.copy(rootQ.setFromEuler(new THREE.Euler(pose.pitch, pose.yaw, pose.roll, 'YXZ')));
      const { p, q } = hipsOf(pose);
      bone('hips').position.copy(p);
      bone('hips').quaternion.copy(q);
      bone('spine').quaternion.copy(euler(pose.spine));
      bone('chest').quaternion.copy(euler(late.chest));
      bone('neck').quaternion.copy(euler(late.neck));
      bone('head').quaternion.copy(euler(later.head));
      poseArm('L', pose.left, late.left, later.left);
      poseArm('R', pose.right, late.right, later.right);
      poseLeg('L', pose.legL, p, q);
      poseLeg('R', pose.legR, p, q);
    },
    /** Frees the skeletons. The geometry belongs to whoever loaded the scene. */
    dispose() {
      for (const skeleton of skeletons.values()) skeleton.dispose();
    },
  };
}
export type Body = ReturnType<typeof articulate>;
