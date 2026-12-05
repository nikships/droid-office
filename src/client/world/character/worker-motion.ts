import type * as THREE from 'three';
import type { TeamKit } from '../team-kit';
import type { WorkerSeat } from './stances';
import { BROW_LOCAL_L, BROW_LOCAL_R, MOUTH_LOCAL, PUPIL_LOCAL_L, PUPIL_LOCAL_R, WORKER_PIVOTS } from './worker-model';

/** Where a worker climbs up to dance, in the frame of the seat it sits in (see DeskView.stage). */
export interface Stage {
  pos: THREE.Vector3;
  /** Which way it faces up there, turned from the way it faces in its seat. */
  yaw: number;
}

/** Seconds a beat: a quick 140 to the minute. */
export const BEAT = 60 / 140;
/** A dance's parts, in seconds: the hop up on to the desk, eight beats of moves, the hop back down. */
export const DANCE = { up: 0.5, moves: 8 * BEAT, down: 0.5 } as const;
/** How high a hop between the seat and the desk goes, over the straight line. */
export const HOP = 0.5;

export interface LeavingState {
  box: THREE.Group;
  boxT: number;
  elapsed: number;
  stride: number;
}

export interface DancingState {
  stage: Stage;
  t: number;
}

export interface WorkerLimbs {
  armL: THREE.Group;
  armR: THREE.Group;
  forearmL: THREE.Group;
  forearmR: THREE.Group;
  thighL: THREE.Group;
  thighR: THREE.Group;
  shinL: THREE.Group;
  shinR: THREE.Group;
  footL: THREE.Group;
  footR: THREE.Group;
  head: THREE.Group;
  pupilGroups: [THREE.Group, THREE.Group];
  browMeshes: [THREE.Mesh, THREE.Mesh];
  mouthMesh: THREE.Mesh;
  kit: TeamKit;
}

export interface WorkerMotionRig extends WorkerLimbs {
  root: THREE.Group;
  body: THREE.Group;
  rotor: THREE.Group;
  bulbMat: THREE.MeshToonMaterial;
  papersGroup: THREE.Group;
  globeGroup: THREE.Group;
  bubble: THREE.Sprite | null;
  bubbleIsCard: boolean;
  nameTag: THREE.Sprite | null;
  seat: WorkerSeat;
  walking: boolean;
  getSitK(): number;
  setSitK(v: number): void;
  stepSit(dt: number): { y: number; z: number; lean: number };
  bulbScale(scale: number): void;
  blink(dt: number, lid?: number): void;
}

export function resetWorkerLimbs(w: WorkerLimbs): void {
  w.armL.position.copy(WORKER_PIVOTS.armL);
  w.armR.position.copy(WORKER_PIVOTS.armR);
  w.armL.rotation.set(0, 0, 0);
  w.armR.rotation.set(0, 0, 0);
  w.forearmL.rotation.set(0, 0, 0);
  w.forearmR.rotation.set(0, 0, 0);
  w.thighL.position.copy(WORKER_PIVOTS.thighL);
  w.thighR.position.copy(WORKER_PIVOTS.thighR);
  w.thighL.rotation.set(0, 0, 0);
  w.thighR.rotation.set(0, 0, 0);
  w.shinL.rotation.set(0, 0, 0);
  w.shinR.rotation.set(0, 0, 0);
  w.footL.rotation.set(0, 0, 0);
  w.footR.rotation.set(0, 0, 0);
  w.head.position.copy(WORKER_PIVOTS.neck);
  w.head.rotation.set(0, 0, 0);
  w.pupilGroups[0].position.copy(PUPIL_LOCAL_L);
  w.pupilGroups[1].position.copy(PUPIL_LOCAL_R);
  w.browMeshes[0].position.copy(BROW_LOCAL_L);
  w.browMeshes[1].position.copy(BROW_LOCAL_R);
  w.browMeshes[0].rotation.set(0, 0, 0);
  w.browMeshes[1].rotation.set(0, 0, 0);
  w.mouthMesh.position.copy(MOUTH_LOCAL);
  w.mouthMesh.rotation.set(0, 0, 0);
  w.mouthMesh.scale.set(1, 1, 1);
  w.kit.syncHead(w.head);
}

export function applyWorkerLegs(legs: Pick<WorkerLimbs, 'thighL' | 'thighR' | 'shinL' | 'shinR' | 'footL' | 'footR'>, seat: WorkerSeat, sit: number, tap: number, kick: number, hopStretch = 0): void {
  const k = sit * (1 - hopStretch * 0.65);
  const bag = seat === 'beanbag';
  legs.thighL.position.set(WORKER_PIVOTS.thighL.x, WORKER_PIVOTS.thighL.y, WORKER_PIVOTS.thighL.z + 0.048 * k);
  legs.thighR.position.set(WORKER_PIVOTS.thighR.x, WORKER_PIVOTS.thighR.y, WORKER_PIVOTS.thighR.z + 0.048 * k);
  const hipBend = (bag ? -1.42 : -1.58) * k;
  const splay = (bag ? 0.22 : 0.06) * k;
  legs.thighL.rotation.set(hipBend, 0, -splay);
  legs.thighR.rotation.set(hipBend - tap * 0.06, 0, splay);
  const kneeBend = (bag ? 0.68 : 1.38) * k - kick * 0.72 * k;
  legs.shinL.rotation.set(Math.max(0, kneeBend), 0, 0);
  legs.shinR.rotation.set(Math.max(0, kneeBend + tap * 0.16), 0, 0);
  const ankle = 0.18 * k - kick * 0.25 * k;
  legs.footL.rotation.set(ankle, 0, 0);
  legs.footR.rotation.set(ankle + tap * 0.36, 0, 0);
}

export function applyWorkerStride(legs: Pick<WorkerLimbs, 'thighL' | 'thighR' | 'shinL' | 'shinR' | 'footL' | 'footR'>, phase: number): void {
  const s = Math.sin(phase);
  legs.thighL.rotation.x += s * 0.56;
  legs.shinL.rotation.x += Math.max(0, -s) * 0.68 + 0.08;
  legs.footL.rotation.x += s * 0.2;
  legs.thighR.rotation.x -= s * 0.56;
  legs.shinR.rotation.x += Math.max(0, s) * 0.68 + 0.08;
  legs.footR.rotation.x -= s * 0.2;
}

/** Sent home: head hung, the box in its arms, striding out once off the chair. */
export function stepWorkerCarry(w: WorkerMotionRig, l: LeavingState, dt: number, t: number): void {
  l.elapsed += dt;
  const base = w.stepSit(dt);
  // The box pops in, overshooting a little.
  l.boxT = Math.min(1, l.boxT + dt * 2.5);
  const u = l.boxT - 1;
  l.box.scale.setScalar(Math.max(0.001, 1 + 2.7 * u * u * u + 1.7 * u * u));
  const k = Math.min(1, dt * 10);
  w.armL.rotation.x += (-0.98 - w.armL.rotation.x) * k;
  w.armR.rotation.x += (-0.98 - w.armR.rotation.x) * k;
  w.armL.rotation.z += (0.16 - w.armL.rotation.z) * k;
  w.armR.rotation.z += (-0.16 - w.armR.rotation.z) * k;
  w.forearmL.rotation.x += (-0.72 - w.forearmL.rotation.x) * k;
  w.forearmR.rotation.x += (-0.72 - w.forearmR.rotation.x) * k;
  w.forearmL.rotation.z += (0.22 - w.forearmL.rotation.z) * k;
  w.forearmR.rotation.z += (-0.22 - w.forearmR.rotation.z) * k;
  applyWorkerLegs(w, w.seat, w.getSitK(), 0, 0);
  if (w.walking) {
    l.stride += dt * 9.5;
    applyWorkerStride(w, l.stride);
  }
  const s = w.walking ? Math.sin(l.stride) : 0;
  w.body.position.set(0, base.y + Math.abs(s) * 0.045, base.z);
  w.body.rotation.z = s * 0.08;
  w.body.rotation.x += (base.lean + 0.12 - w.body.rotation.x) * Math.min(1, dt * 4);
  w.body.rotation.y += -w.body.rotation.y * k;
  w.head.rotation.set(0.16, 0, -s * 0.05);
  w.kit.syncHead(w.head);
  w.body.scale.setScalar(1);
  w.bulbScale(1);
  w.blink(dt, 0.72);
  if (w.bubble) w.bubble.position.y = 1.95 + Math.sin(t * 3) * 0.03;
  if (w.nameTag) w.nameTag.position.y = 1.55;
}

/** Up on the desk dancing: hop up, groove side to side, twirl, jump twice, hop back down. Returns true when finished. */
export function stepWorkerBoogie(w: WorkerMotionRig, d: DancingState, dt: number, t: number): boolean {
  d.t += dt;
  const { up, moves, down } = DANCE;
  if (d.t >= up + moves + down) return true;
  // Between the seat (0) and the stage (1), with a hop's arc over the line between them.
  let on = 1;
  let arc = 0;
  if (d.t < up || d.t > up + moves) {
    const u = d.t < up ? d.t / up : 1 - (d.t - up - moves) / down;
    on = u;
    arc = 4 * HOP * u * (1 - u);
  }
  const { pos, yaw } = d.stage;
  const e = on * on * (3 - 2 * on);
  w.root.position.set(pos.x * e, pos.y * on + arc, pos.z * e);
  w.root.rotation.y = yaw * e;
  // Unfold legs smoothly onto the desk stage and fold back into the chair on the hop down.
  const seatSit = w.seat && w.seat !== 'plinth' ? 1 - e : 0;
  w.setSitK(seatSit);
  const seatBaseY = (w.seat === 'beanbag' ? -0.44 : -0.436) * seatSit;
  const seatBaseZ = (w.seat === 'beanbag' ? -0.02 : 0.025) * seatSit;

  // Arms and the body's sway head for these, so one move runs into the next.
  let armXL = -2.55;
  let armXR = -2.55;
  let armZL = -0.25;
  let armZR = 0.25;
  let foreXL = -0.35;
  let foreXR = -0.35;
  let lift = 0;
  let sway = 0;
  let twist = 0;
  let step = 0;
  const beat = on < 1 ? -1 : (d.t - up) / BEAT;
  if (beat >= 0 && beat < 4) {
    // Groove: a bounce on every beat, swaying side to side, raising the roof one arm at a time.
    const s = Math.sin(beat * Math.PI);
    const c = Math.cos(beat * Math.PI);
    lift = Math.abs(s) * 0.12;
    sway = s * 0.2;
    twist = s * 0.3;
    step = s;
    armXL = -1.55 - c * 1.1;
    armXR = -1.55 + c * 1.1;
    foreXL = -0.55 + c * 0.3;
    foreXR = -0.55 - c * 0.3;
    armZL = -0.35;
    armZR = 0.35;
  } else if (beat >= 4 && beat < 6) {
    // A twirl on the spot, arms out wide.
    const u = (beat - 4) / 2;
    twist = u * u * (3 - 2 * u) * Math.PI * 2;
    lift = Math.sin(u * Math.PI) * 0.18;
    armXL = -0.3;
    armXR = -0.3;
    foreXL = -0.2;
    foreXR = -0.2;
    armZL = -1.35;
    armZR = 1.35;
  } else if (beat >= 6) {
    // Two big star jumps, arms high.
    lift = Math.abs(Math.sin((beat - 6) * Math.PI)) * 0.45;
    foreXL = -0.2;
    foreXR = -0.2;
    armZL = -0.35;
    armZR = 0.35;
  }
  w.armL.position.copy(WORKER_PIVOTS.armL);
  w.armR.position.copy(WORKER_PIVOTS.armR);
  w.rotor.rotation.z -= dt * 14;
  w.papersGroup.visible = false;
  w.globeGroup.visible = false;
  const k = 1 - Math.exp(-dt * 18);
  w.armL.rotation.x += (armXL - w.armL.rotation.x) * k;
  w.armL.rotation.z += (armZL - w.armL.rotation.z) * k;
  w.armR.rotation.x += (armXR - w.armR.rotation.x) * k;
  w.armR.rotation.z += (armZR - w.armR.rotation.z) * k;
  w.forearmL.rotation.x += (foreXL - w.forearmL.rotation.x) * k;
  w.forearmL.rotation.z += -w.forearmL.rotation.z * k;
  w.forearmR.rotation.x += (foreXR - w.forearmR.rotation.x) * k;
  w.forearmR.rotation.z += -w.forearmR.rotation.z * k;
  applyWorkerLegs(w, w.seat, seatSit, 0, 0);
  if (beat >= 0) {
    const kneeL = Math.max(0, step) * 0.65;
    const kneeR = Math.max(0, -step) * 0.65;
    w.thighL.rotation.x -= kneeL * 0.85;
    w.shinL.rotation.x += kneeL * 1.1;
    w.thighR.rotation.x -= kneeR * 0.85;
    w.shinR.rotation.x += kneeR * 1.1;
  }
  w.head.position.copy(WORKER_PIVOTS.neck);
  w.head.rotation.set(-0.08, 0, -sway * 0.45);
  w.pupilGroups[0].position.copy(PUPIL_LOCAL_L);
  w.pupilGroups[1].position.copy(PUPIL_LOCAL_R);
  w.browMeshes[0].position.set(BROW_LOCAL_L.x, BROW_LOCAL_L.y + 0.008, BROW_LOCAL_L.z);
  w.browMeshes[1].position.set(BROW_LOCAL_R.x, BROW_LOCAL_R.y + 0.008, BROW_LOCAL_R.z);
  w.browMeshes[0].rotation.z = 0.1;
  w.browMeshes[1].rotation.z = -0.1;
  w.mouthMesh.rotation.z = 0;
  w.mouthMesh.scale.set(1.38, 1.5, 1);
  w.kit.syncHead(w.head);

  w.body.position.set(sway * 0.3, seatBaseY + lift, seatBaseZ);
  w.body.rotation.set(0, twist, sway);
  // Squashed a little as it lands.
  const squash = beat >= 0 && lift < 0.03 ? 1 - (0.03 - lift) * 3 : 1;
  w.body.scale.set(2 - squash, squash, 2 - squash);
  // Its light flashes through the colors like a disco ball.
  w.bulbMat.color.setHSL((t * 1.3) % 1, 1, 0.5);
  w.bulbMat.emissive.copy(w.bulbMat.color).multiplyScalar(0.5);
  w.bulbScale(1 + Math.abs(Math.sin(t * 12)) * 0.3);
  w.blink(dt, 1.05);
  if (w.bubble) w.bubble.position.y = (w.bubbleIsCard ? 1.74 : 1.95) + lift + Math.sin(t * 3) * 0.03;
  if (w.nameTag) w.nameTag.position.y = 1.55 + lift;
  return false;
}
