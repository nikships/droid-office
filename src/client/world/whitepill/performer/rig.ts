import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { glyphGeometry } from '../../glyph3d';
import type { Materials } from './materials';
import { ease, wrap, type ArmPose, type LegPose, type Pose, type V3 } from './pose';

const TAU = Math.PI * 2;
const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);
const DOWN = new THREE.Vector3(0, -1, 0);
const CAPE_CHAINS = 7;
const CAPE_LINKS = [0, 1, 2, 3] as const;
/**
 * The pinch, solved offline against the finger lengths in `performer.py`: both pads flat on a pill
 * `PILL` across that lies along the hand's z, from opposite sides, so neither finger crosses in front of it.
 */
const PILL = 0.022;
const GRIP = {
  pill: [0.0563, -0.1222, 0.027],
  thumb: [1.157, 0.938, -1.109, 0.774, 0.476],
  curl: { index: [0.436, 0.588, 0.536], middle: [0.34, 0.36, 0.24], ring: [0.22, 0.32, 0.2], pinky: [0.1, 0.26, 0.16] },
  spread: { index: -0.035, middle: 0.1, ring: 0.27, pinky: 0.45 },
} as const;
const FINGERS = ['index', 'middle', 'ring', 'pinky'] as const;

export type Side = 'L' | 'R';
/** Where the chest is, seen from the group, for the cape that hangs off it. */
export type Carriage = { at: THREE.Vector3; q: THREE.Quaternion };
/** What moves the cape besides the body: `step` is the seconds between the trail's carriages and `push` how hard the beat hits it. */
export type Wind = { time: number; step: number; beat: number; push: number };

const v = (a: V3) => new THREE.Vector3(...a);
const euler = ([x, y, z]: V3) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'YXZ'));
/** The rotation that takes -y to `down` and +z as near as it can to `front`. */
function frame(down: THREE.Vector3, front: THREE.Vector3): THREE.Quaternion {
  const y = down.clone().normalize().negate();
  const x = y.clone().cross(front).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y)));
}
/** The white capsule itself, three times as long as it is wide, with the same rolled lip as the headliner's cap. */
function pillGeometry() {
  const dome = (radius: number, end: 1 | -1) => Array.from({ length: 9 }, (_, i) => ((end > 0 ? i : 8 - i) / 8) * (Math.PI / 2)).map((a) => [Math.cos(a) * radius, end * (3 - radius + Math.sin(a) * radius)]);
  const outline = [...dome(0.955, -1), [0.955, -0.29], [0.94, -0.27], [0.985, -0.27], [1, -0.25], [1, -0.2], ...dome(1, 1)];
  return new THREE.LatheGeometry(
    outline.map(([x, y]) => new THREE.Vector2(Math.max(0, x) * PILL, y * PILL)),
    44,
  ).rotateX(Math.PI / 2);
}
const softMax = (a: number, b: number, k: number) => (a + b + Math.sqrt((a - b) ** 2 + k * k)) / 2;

export async function loadRig(materials: Materials) {
  const draco = new DRACOLoader().setDecoderPath('/props/draco/');
  const { scene } = await new GLTFLoader()
    .setDRACOLoader(draco)
    .loadAsync('/whitepill/performer.glb')
    .finally(() => draco.dispose());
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
    (part.material as THREE.Material).dispose();
    const mesh = new THREE.SkinnedMesh(part.geometry, materials.byName[name]);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.bind(skeleton, new THREE.Matrix4());
    body.add(mesh);
  }
  for (const old of new Set(parts.map((part) => part.skeleton))) old.dispose();

  const bone = (name: string) => bones.get(name)!;
  const at = (name: string) => rest.get(name)!;

  const glyph = new THREE.Mesh(glyphGeometry(0.063, 0.0016, 3, 0.0004), materials.glyph);
  bone('glyph').add(glyph);

  const pill = new THREE.Mesh(pillGeometry(), materials.pill);
  pill.position.set(...GRIP.pill);
  bone('handR').add(pill);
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

  function poseArm(side: Side, arm: ArmPose, fore: ArmPose, hand: ArmPose) {
    const s = side === 'L' ? 1 : -1;
    const up = v(arm.upper).normalize();
    const lower = v(fore.fore).normalize();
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
    const handQ = frame(v(hand.fingers).normalize(), v(hand.thumb));
    bone(`arm${side}`).quaternion.copy(clavicle.clone().invert().multiply(upperQ));
    bone(`fore${side}`).quaternion.copy(upperQ.clone().invert().multiply(foreQ));
    // A wrist only bends so far; past that the forearm takes the rest of the turn.
    const wrist = foreQ.clone().invert().multiply(handQ);
    bone(`hand${side}`).quaternion.copy(wrist);
    const pinch = hand.pinch;
    for (const [i, finger] of FINGERS.entries()) {
      const own = hand.curl * (finger === 'index' ? 1 - hand.point : 1);
      const fan = (1 - own) * 0.06 * (1.5 - i);
      const relax = 0.06 * i;
      const held = GRIP.curl[finger];
      curlFinger(
        side,
        finger,
        [1.25, 1.55, 0.95].map((most, k) => {
          const free = most * own + relax * (1 - own);
          return free + (held[k] - free) * pinch;
        }),
        -fan + (GRIP.spread[finger] + fan) * pinch,
      );
    }
    const c = hand.curl;
    const free = [0.25 * c - 0.1, -0.5 * c, -0.75 * c + 0.1, 0.5 * c, 0.6 * c];
    setThumb(
      side,
      free.map((angle, i) => angle + (GRIP.thumb[i] - angle) * pinch),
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

  function hang(target: THREE.Bone, direction: THREE.Vector3, tilt: THREE.Vector3, least: number, most: number) {
    // `tilt` is how far the loose end is off to each side, as an angle.
    const out = THREE.MathUtils.clamp(tilt.dot(direction), least, most);
    const along = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), direction);
    const sideways = THREE.MathUtils.clamp(tilt.dot(along), -0.6, 0.6);
    const total = direction.clone().multiplyScalar(out).addScaledVector(along, sideways);
    const angle = total.length();
    target.quaternion.setFromAxisAngle(angle > 1e-6 ? new THREE.Vector3().crossVectors(DOWN, total).normalize() : X, angle);
    return Math.max(0, out);
  }

  /** Now, then ever earlier. */
  type Trail = readonly [Carriage, Carriage, Carriage, Carriage, Carriage];
  /** Where a point fixed to the chest was a moment ago, seen from the chest now. */
  const drag = (point: THREE.Vector3, now: Carriage, then: Carriage) => point.clone().applyQuaternion(then.q).add(then.at).sub(now.at).applyQuaternion(now.q.clone().invert()).sub(point);

  // Each link of the cape follows a slightly older chest than the one above it,
  // so a turn or a drop travels down the cloth as a wave.
  function poseCape(trail: Trail, air: number, { time, step, beat, push }: Wind) {
    const [now] = trail;
    const down = DOWN.clone().applyQuaternion(now.q.clone().invert());
    // Flat on its back the cape is a sheet under the headliner instead.
    const lying = ease(-down.z, 0.5, 0.95);
    const turned = now.q.clone().multiply(trail[1].q.clone().invert());
    const omega = (2 * Math.atan2(turned.y, turned.w * Math.sign(turned.w || 1)) * Math.sign(turned.w || 1)) / step;
    const whirl = 1 - Math.exp(-((omega / 7) ** 2));
    for (let i = 0; i < CAPE_CHAINS; i++) {
      const outward = at(`cape1${i}`).clone().setY(0).normalize();
      let above = 0;
      for (const link of CAPE_LINKS) {
        const point = at(`cape${link}${i}`)
          .clone()
          .sub(at('chest'))
          .add(new THREE.Vector3(0, -0.16, 0));
        // Two moments rather than one: cloth remembers a hit a little longer than the body does.
        const lag = drag(point, now, trail[link + 1])
          .add(drag(point, now, trail[Math.min(4, link + 2)]))
          .multiplyScalar(0.55);
        const tilt = lag.clone().multiplyScalar([1.7, 1.25, 1, 0.85][link]);
        if (link === 0) tilt.addScaledVector(down.clone().setY(0), 0.7 * (1 - air));
        const lifted = Math.max(-0.04, lag.y) * [1.9, 1.2, 0.9, 0.7][link];
        const ripple = Math.sin(time * (1.5 + 0.8 * air) - link * 1.05 + i * 0.75);
        const billow = air * ([0.46, 0.14, 0.1, 0.06][link] + 0.13 * ripple) + (1 - air) * 0.03 * ripple;
        // Every beat snaps the shoulders, and the snap runs down to the hem.
        const f = wrap(beat - 0.1 - 0.13 * link, 1);
        const snap = push * [0.1, 0.16, 0.2, 0.24][link] * Math.exp(-3.4 * f) * Math.sin(TAU * f);
        tilt.addScaledVector(outward, lifted + billow + snap + whirl * [0.66, 0.2, 0.08, 0.03][link]);
        tilt.multiplyScalar(1 - lying);
        if (link === 0) tilt.addScaledVector(outward, 0.36 * lying * Math.min(0, outward.z));
        // The cloth may never swing in through the legs.
        above = hang(bone(`cape${link}${i}`), outward, tilt, -0.06 - above - 0.4 * lying, [0.42, 0.22, 0.16, 0.12][link]);
      }
    }
  }

  return {
    body,
    bone,
    at,
    pill,
    carriage,
    /** `late` and `later` are slightly older poses: the chest, head and hands arrive after the hips that throw them. */
    apply(pose: Pose, late: Pose, later: Pose, trail: Trail, wind: Wind) {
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
      poseCape(trail, pose.air, wind);
    },
    dispose() {
      for (const skeleton of skeletons.values()) skeleton.dispose();
      for (const part of parts) part.geometry.dispose();
      glyph.geometry.dispose();
      pill.geometry.dispose();
    },
  };
}
export type Rig = Awaited<ReturnType<typeof loadRig>>;
