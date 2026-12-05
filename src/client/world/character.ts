import * as THREE from 'three';
import type { TeamBadge, TodoProgress, WorkerAction, WorkerStatus, WorkerTask } from '../../shared/protocol';
import { isAsleep } from '../../shared/status';
import { isSharedGeometry } from './character/crew-kit';
import { emoteEnvelope, Person, type Pose, REACH_TIME, reachCurve } from './character/person';
import { boxOfStuff, globe, papers } from './character/props';
import {
  ACT_MIN,
  type Act,
  buildWorkerBubble,
  CHIP_BG,
  DESPAIR_MIN,
  ease,
  type PrBadge,
  popIn,
  SPEECH_SCALE,
  STANCE_KEYS,
  STATUS_BULB,
  type Stance,
  stanceOf,
  TWIRL_TIME,
  type VisitPose,
  WAIT_CYCLE,
  WAIT_HOPS,
  type WorkerSeat,
} from './character/stances';
import {
  BROW_LOCAL_L,
  BROW_LOCAL_R,
  buildProceduralWorkerRig,
  FADE_FAR,
  FADE_NEAR,
  fillWorkerModel,
  getWorkerModel,
  LEVITATE_HEIGHT,
  LEVITATE_TIME,
  labelFade,
  PUPIL_LOCAL_L,
  PUPIL_LOCAL_R,
  parseWorker,
  registerWaitingWorker,
  setTeamKit,
  setWorkerModel,
  unregisterWaitingWorker,
  WORKER_PIVOTS,
  workerReady,
} from './character/worker-model';
import { applyWorkerLegs, applyWorkerStride, DANCE, type DancingState, type LeavingState, resetWorkerLimbs, type Stage, stepWorkerBoogie, stepWorkerCarry, type WorkerMotionRig } from './character/worker-motion';
import { TeamKit } from './team-kit';
import { cardSprite, disposeSprite, textSprite, toonUnique } from './toon';

export { emoteEnvelope, FADE_FAR, FADE_NEAR, isSharedGeometry, LEVITATE_HEIGHT, LEVITATE_TIME, labelFade, Person, parseWorker, REACH_TIME, reachCurve, STATUS_BULB, setTeamKit, setWorkerModel, WORKER_PIVOTS, workerReady };
export type { Pose, PrBadge, Stage, VisitPose, WorkerSeat };

/** The autonomous Factory Droid worker that sits at a desk. Forward is +z. */
export class Worker {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  private skinMesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshToonMaterial>;
  private chassis = new THREE.Group();
  private rotor = new THREE.Group();
  readonly head = new THREE.Group();
  private headShell = new THREE.Group();

  /** Its crown beacon dome, lit in its status color so you can tell from across the room. */
  private bulb: { mat: THREE.MeshToonMaterial; mesh: THREE.Mesh };
  readonly armL = new THREE.Group();
  readonly armR = new THREE.Group();
  private upperArmL = new THREE.Group();
  private upperArmR = new THREE.Group();
  readonly forearmL = new THREE.Group();
  readonly forearmR = new THREE.Group();
  readonly thighL = new THREE.Group();
  readonly thighR = new THREE.Group();
  private upperLegL = new THREE.Group();
  private upperLegR = new THREE.Group();
  readonly shinL = new THREE.Group();
  readonly shinR = new THREE.Group();
  private lowerLegL = new THREE.Group();
  private lowerLegR = new THREE.Group();
  readonly footL = new THREE.Group();
  readonly footR = new THREE.Group();

  private bubble: THREE.Sprite | null = null;
  private bubbleKey = '';
  /** The bubble is a task card: it hangs from its tail instead of floating. */
  private bubbleIsCard = false;
  private task: WorkerTask | undefined;
  /** Its todo list's progress (WorkerInfo.todos): a bar on its card. */
  private todos: TodoProgress | undefined;
  /** Its pull request, open or merged: its bubble is outlined (and labelled, while it rests) to match. */
  private pr: PrBadge | undefined;
  /** Its worktree was deleted outside the office (WorkerInfo.lost): its bubble says so until it's fixed. */
  private lost = false;
  private nameTag: THREE.Sprite | null = null;
  /** Its team's crown or comms kit and shoulder panels (WorkerInfo.team), on its body. */
  private kit = new TeamKit();
  /** Its team's accent, which outlines its name tag. */
  private teamAccent: string | undefined;
  /** How opaque its card and name tag are (see seenFrom). */
  private labelAlpha = 1;
  private name = '';
  private eyeMeshes: [THREE.Mesh, THREE.Mesh];
  private pupilGroups: [THREE.Group, THREE.Group];
  private browMeshes: [THREE.Mesh, THREE.Mesh];
  private mouthMesh: THREE.Mesh;
  private blinkAt = Math.random() * 4;
  /** Down from the wand rather than the gun: eyes shut, asleep (see die). */
  private asleep = false;
  status: WorkerStatus = 'starting';
  bouncing = false;
  /** You're close enough to read its card: it lands the hop it's in and stands still until you walk away. */
  held = false;
  private bounceT = 0;
  private spawnT = 0;
  private split: { from: THREE.Vector3; t: number } | null = null;
  /** Seconds left jumping for joy (its pull request just merged). */
  private cheerT = 0;
  /** Up on its desk dancing (a pull request merged): where, and how many seconds in. */
  private dancing: DancingState | null = null;
  /** Swish and flick lifts it briefly without changing its task or status. */
  private levitating: number | null = null;
  /** Sent home: the box of its things in its arms, how long since sent home, and how far into its stride it is. */
  private leaving: LeavingState | null = null;
  /** Shot: light out, face slack, flat where it fell while its session keeps running (see die). */
  private dead = false;
  /** Walking instead of standing, on its way out. */
  walking = false;
  /** Away from its seat on a visit (see visitors.ts): how it stands, in place of what its status acts out. */
  visitPose: VisitPose | null = null;
  /** What seat or plinth it occupies (`chair`, `beanbag`, `plinth`, or `null` for neutral standing). */
  private seat: WorkerSeat = null;
  /** 0 standing … 1 seated, eased smoothly as it hops off or back onto its chair. */
  private sitK = 0;
  /** A line it's saying on a visit, over its head in place of its card until `left` runs out. */
  private speech: { sprite: THREE.Sprite; text: string; visit: string; left: number } | null = null;
  /** Full-rate motion, rather than a hop enabled but held still beside its finished task card. */
  get animating(): boolean {
    if (this.dead) return false;
    return (
      this.walking ||
      this.visitPose !== null ||
      this.speech !== null ||
      this.stride > 0 ||
      this.spawnT < 1 ||
      this.split !== null ||
      !!this.dancing ||
      this.levitating !== null ||
      !!this.leaving ||
      this.cheerT > 0 ||
      this.twirlT >= 0 ||
      Math.abs(this.wantSit() - this.sitK) > 1e-3 ||
      this.status === 'working' ||
      this.status === 'needs_input' ||
      this.acts.size > 1 ||
      (this.bouncing && (!this.held || this.bounceT > 0))
    );
  }
  /** What its latest tool call was (see setAction), and what it's acting out right now. */
  private nextAction: WorkerAction | undefined;
  private action: WorkerAction | undefined;
  private actionT = 0;
  /** How much of each act is in its stance right now, blending from one to the next. */
  private acts = new Map<Act, number>();
  private stance = {} as Stance;
  private blend = {} as Stance;
  /** Seconds it has been waiting on you, for the jump / tap-its-foot cycle. */
  private waitT = 0;
  private turnY = 0;
  /** Seconds into its finishing spin, or -1. */
  private twirlT = -1;
  private papers: ReturnType<typeof papers>;
  private globe: ReturnType<typeof globe>;
  /** Beside its laptop, where the globe floats (see setPropSpot). */
  private spot = new THREE.Vector3(-1, 1.1, 1.3);
  private skin: THREE.MeshToonMaterial;
  /** How far through its stride it is, walking in. */
  private stride = 0;
  private sitPose = { y: 0, z: 0, lean: 0 };

  constructor(
    name: string,
    private color: string,
    /** A compact nameplate where wall panels already identify the worker (Mission Control). */
    private nameScale = 1,
  ) {
    const skin = (this.skin = toonUnique(color));
    this.root.add(this.body);
    const rig = buildProceduralWorkerRig(
      {
        body: this.body,
        chassis: this.chassis,
        rotor: this.rotor,
        head: this.head,
        headShell: this.headShell,
        armL: this.armL,
        armR: this.armR,
        upperArmL: this.upperArmL,
        upperArmR: this.upperArmR,
        forearmL: this.forearmL,
        forearmR: this.forearmR,
        thighL: this.thighL,
        thighR: this.thighR,
        upperLegL: this.upperLegL,
        upperLegR: this.upperLegR,
        shinL: this.shinL,
        shinR: this.shinR,
        lowerLegL: this.lowerLegL,
        lowerLegR: this.lowerLegR,
        footL: this.footL,
        footR: this.footR,
      },
      skin,
      STATUS_BULB.starting,
    );
    this.skinMesh = rig.skinMesh;
    this.bulb = rig.bulb;
    this.eyeMeshes = rig.eyeMeshes;
    this.pupilGroups = rig.pupilGroups;
    this.browMeshes = rig.browMeshes;
    this.mouthMesh = rig.mouthMesh;

    // What it acts out with: a clipboard notepad in its hands, and a globe beside its laptop.
    this.papers = papers();
    this.papers.group.position.set(0, 0.94, 0.364);
    this.papers.group.rotation.x = 0.54;
    this.body.add(this.papers.group);
    this.globe = globe();
    for (const prop of [this.papers.group, this.globe.group]) prop.visible = false;
    this.root.add(this.globe.group);

    this.body.add(this.kit.group);
    if (getWorkerModel()) this.fillModel();
    else registerWaitingWorker(this);

    this.setName(name);
  }

  /** Replaces the procedural stand-in meshes with the `droid-worker.glb` parts once loaded. */
  fillModel() {
    fillWorkerModel({
      skin: this.skin,
      skinMesh: this.skinMesh,
      chassis: this.chassis,
      rotor: this.rotor,
      headShell: this.headShell,
      upperArmL: this.upperArmL,
      upperArmR: this.upperArmR,
      forearmL: this.forearmL,
      forearmR: this.forearmR,
      upperLegL: this.upperLegL,
      upperLegR: this.upperLegR,
      lowerLegL: this.lowerLegL,
      lowerLegR: this.lowerLegR,
      footL: this.footL,
      footR: this.footR,
      pupilGroups: this.pupilGroups,
      eyeMeshes: this.eyeMeshes,
      browMeshes: this.browMeshes,
      mouthMesh: this.mouthMesh,
      bulbMesh: this.bulb.mesh,
    });
  }

  /** Assigns the seat or plinth this worker occupies, snapping directly into posture on spawn. */
  setSeat(seat: WorkerSeat) {
    this.seat = seat;
    if (!this.walking && !this.visitPose && !this.dancing && !this.leaving && !this.dead) {
      this.sitK = this.wantSit();
    }
  }

  private wantSit(): number {
    if (this.dead || !this.seat || this.seat === 'plinth') return 0;
    if (this.walking || this.visitPose !== null || this.dancing !== null) return 0;
    if (this.leaving) return this.leaving.elapsed >= 0.85 ? 0 : 1;
    return 1;
  }

  /** Where the globe floats, in its own space: beside its laptop, where the card over its head doesn't hide it. */
  setPropSpot(at: THREE.Vector3) {
    this.spot.copy(at);
  }

  /** What its latest tool call was, to act out while it's working. */
  setAction(action: WorkerAction | undefined) {
    this.nextAction = action;
  }

  /** A newly forked twin peels away from the source into its own seat. */
  splitFrom(from: THREE.Vector3) {
    this.split = { from: from.clone(), t: 0 };
    this.root.position.copy(from);
  }

  /** Just finished: a quick spin and a hop. */
  celebrate() {
    if (this.dead) return;
    this.twirlT = 0;
    this.cheer(1.2);
  }

  setName(name: string) {
    this.name = name;
    if (this.nameTag) {
      this.root.remove(this.nameTag);
      disposeSprite(this.nameTag);
    }
    this.nameTag = textSprite(name, { bg: '#0a0a0a', color: '#eeeeee', size: 36, border: this.teamAccent ?? '#2f2f2f' });
    this.nameTag.scale.multiplyScalar(this.nameScale);
    this.nameTag.position.y = 1.55;
    this.root.add(this.nameTag);
  }

  /** The team markings it wears: a crown for a lead, the comms kit for a subagent, shoulder panels for both. Its status never changes them. */
  setTeam(badge: TeamBadge | undefined) {
    this.kit.set(badge);
    this.kit.syncHead(this.head);
    if (badge?.accent === this.teamAccent) return;
    this.teamAccent = badge?.accent;
    this.setName(this.name);
  }

  /** What its markings show now: the crown, the comms kit, or none (also none until the kit's GLB has loaded). */
  get teamRole(): TeamBadge['role'] | undefined {
    return this.kit.role;
  }

  setStatus(status: WorkerStatus, bounce = false) {
    this.status = status;
    // Down on the floor, the session runs on but the light stays out and the bubble stays gone.
    if (this.dead) {
      this.bouncing = false;
      return;
    }
    this.bouncing = bounce;
    if (!this.dancing) this.paintBulb();
    this.drawBubble();
  }

  private paintBulb() {
    const c = STATUS_BULB[this.status] ?? '#8c8c8c';
    this.bulb.mat.color.set(c);
    this.bulb.mat.emissive.set(c).multiplyScalar(0.7);
  }

  /** Light out: shot, or on its way home. */
  private bulbOut() {
    this.bulb.mat.color.set(STATUS_BULB.exited);
    this.bulb.mat.emissive.set('#000000');
  }

  /** The bulb's size, 1 at rest. */
  private bulbScale(scale: number) {
    this.bulb.mesh.scale.setScalar(scale);
  }

  /** Jumps for joy, arms up, for a few seconds. */
  cheer(seconds = 3) {
    this.cheerT = seconds;
  }

  /** A harmless lift above its seat, easing up and back down at full size. */
  levitate(): boolean {
    if (this.dead || this.leaving || this.walking || this.visitPose || this.dancing || this.split || this.levitating !== null || isAsleep(this.status)) return false;
    this.levitating = 0;
    return true;
  }

  /**
   * Hops up on to `stage` (its desk), dances for a few seconds with its light flashing like a disco
   * ball, and hops back down into its seat. Asked again mid-dance, it stays up and dances on.
   */
  dance(stage: Stage) {
    if (this.leaving || this.dead || this.split || this.levitating !== null || this.visitPose) return;
    this.paintBulb();
    const d = this.dancing;
    if (!d) {
      this.dancing = { stage, t: 0 };
      // The dance has a twirl of its own, so a finishing spin it cut into doesn't play after it.
      this.twirlT = -1;
    } else if (d.t > DANCE.up + DANCE.moves) {
      // On its way down: back up from wherever it is in the air.
      d.t = DANCE.up * (1 - (d.t - DANCE.up - DANCE.moves) / DANCE.down);
    } else d.t = Math.min(d.t, DANCE.up);
  }

  /** Back in its seat at once, mid-dance, levitation or split (it's being sent home). */
  stopDancing() {
    if (!this.dancing && this.levitating === null && !this.split) return;
    this.dancing = null;
    this.levitating = null;
    this.settle();
  }

  /** What it's working on, shown on a card over its head in place of the status bubble. */
  setTask(task: WorkerTask | undefined) {
    this.task = task;
    this.drawBubble();
  }

  setPr(pr: PrBadge | undefined) {
    this.pr = pr;
    this.drawBubble();
  }

  setTodos(todos: TodoProgress | undefined) {
    this.todos = todos;
    this.drawBubble();
  }

  setLost(lost: boolean) {
    this.lost = lost;
    this.drawBubble();
  }

  private resetLimbs() {
    resetWorkerLimbs(this.limbRig());
  }

  /** Sent home: its light goes out, its face falls, and its things pop into a box in its arms. `farewell` goes over its head. */
  leave(farewell: string) {
    if (this.leaving) return;
    this.hush();
    this.visitPose = null;
    this.stopDancing();
    this.bouncing = false;
    this.cheerT = 0;
    this.bounceT = 0;
    this.twirlT = -1;
    for (const prop of [this.papers.group, this.globe.group]) prop.visible = false;
    this.resetLimbs();
    this.bulbOut();
    if (this.bubble) {
      this.root.remove(this.bubble);
      disposeSprite(this.bubble);
      this.bubble = null;
    }
    this.bubbleKey = 'leaving';
    this.bubbleIsCard = false;
    this.bubble = textSprite(farewell, { bg: '#0a0a0a', color: '#eeeeee', border: '#2f2f2f', size: 34 });
    this.root.add(this.bubble);
    // Sad downturned gaze, worried brows and flipped frown.
    for (const p of this.pupilGroups) p.position.y -= 0.014;
    this.browMeshes[0].position.y += 0.006;
    this.browMeshes[1].position.y += 0.006;
    this.browMeshes[0].rotation.z = 0.34;
    this.browMeshes[1].rotation.z = -0.34;
    this.mouthMesh.rotation.z = Math.PI;
    // Hugged to its waist/chest, arms cradling the sides.
    const box = boxOfStuff();
    box.position.set(0, 0.64, 0.29);
    box.scale.setScalar(0.001);
    this.body.add(box);
    this.leaving = { box, boxT: 0, elapsed: 0, stride: 0 };
  }

  /**
   * Says `text` on visit `visit`: a speech card over its head for `seconds`, in place of its status
   * card and name tag, which come back once it's done. `chip` says who says it and how (BYTE ASKS).
   */
  speak(text: string, chip: string, visit: string, seconds: number) {
    if (this.leaving || this.dead) return;
    this.hush();
    const sprite = cardSprite({
      chip: { text: chip, bg: CHIP_BG, color: this.color },
      title: '',
      body: text,
      bodyLines: 4,
      maxWidth: 360,
      bg: '#0a0a0a',
      border: this.color,
      color: '#ffffff',
      muted: '#eeeeee',
    });
    sprite.scale.multiplyScalar(SPEECH_SCALE);
    this.root.add(sprite);
    this.speech = { sprite, text, visit, left: seconds };
  }

  /** Stops saying what it was saying (on `visit`, if one is given), and its card shows again. */
  hush(visit?: string) {
    const s = this.speech;
    if (!s || (visit !== undefined && s.visit !== visit)) return;
    this.root.remove(s.sprite);
    disposeSprite(s.sprite);
    this.speech = null;
  }

  /** What it's saying on a visit right now, if anything. */
  get saying(): string | null {
    return this.speech?.text ?? null;
  }

  /** How far its body leans forward (radians), for checks. */
  get lean(): number {
    return this.body.rotation.x;
  }

  /** On its way out: says something else over its head in place of its farewell. */
  say(text: string) {
    if (!this.leaving) return;
    if (this.bubble) {
      this.root.remove(this.bubble);
      disposeSprite(this.bubble);
    }
    this.bubble = textSprite(text, { bg: '#0a0a0a', color: '#eeeeee', border: '#2f2f2f', size: 34 });
    this.root.add(this.bubble);
  }

  /**
   * Shot: its light goes out, its face goes slack and its bubble goes away. Its session runs on.
   * `asleep` (hit by the wand) shuts its eyes instead, fast asleep.
   */
  die(asleep = false) {
    if (this.dead) return;
    this.hush();
    this.visitPose = null;
    this.dead = true;
    this.asleep = asleep;
    this.sitK = 0;
    this.stopDancing();
    this.bouncing = false;
    this.cheerT = 0;
    this.bounceT = 0;
    this.twirlT = -1;
    for (const prop of [this.papers.group, this.globe.group]) prop.visible = false;
    this.body.position.set(0, 0, 0);
    this.body.rotation.set(0, 0, 0);
    this.body.scale.setScalar(1);
    this.resetLimbs();
    this.bulbOut();
    if (this.bubble) {
      this.root.remove(this.bubble);
      disposeSprite(this.bubble);
      this.bubble = null;
    }
    this.bubbleKey = 'dead';
    for (const p of this.pupilGroups) p.position.y = PUPIL_LOCAL_L.y - 0.016;
    this.mouthMesh.rotation.z = asleep ? 0 : Math.PI;
    this.mouthMesh.scale.set(0.65, 0.5, 1);
  }

  private drawBubble() {
    if (this.leaving || this.dead) return;
    const next = buildWorkerBubble({ status: this.status, bounce: this.bouncing, task: this.task, pr: this.pr, lost: this.lost, todos: this.todos }, this.bubbleKey);
    if (!next) return;
    this.bubbleKey = next.key;
    if (this.bubble) {
      this.root.remove(this.bubble);
      disposeSprite(this.bubble);
      this.bubble = null;
    }
    this.bubbleIsCard = next.isCard;
    this.bubble = next.sprite;
    if (this.bubble) this.root.add(this.bubble);
  }

  /** You're `d` metres from its head: its card and name tag fade out as you come up to it (see labelFade). */
  seenFrom(d: number) {
    this.labelAlpha = labelFade(d);
  }

  /**
   * Called every frame, since the card is redrawn whenever what it says changes. Opacity only:
   * `visible` belongs to whoever hides the labels outright (a heavenly ascent).
   */
  private fadeLabels() {
    // A line said on a visit stands in for the card and the name tag (its chip names who says it), and
    // stays readable from right beside it.
    const alpha = this.speech ? 0 : this.labelAlpha;
    if (this.bubble) this.bubble.material.opacity = alpha;
    if (this.nameTag) this.nameTag.material.opacity = alpha;
    if (this.speech) this.speech.sprite.material.opacity = Math.max(this.labelAlpha, 0.85);
  }

  private stepSit(dt: number): { y: number; z: number; lean: number } {
    const want = this.wantSit();
    this.sitK += (want - this.sitK) * Math.min(1, dt * 10);
    if (Math.abs(want - this.sitK) < 1e-3) this.sitK = want;
    const out = this.sitPose;
    if (this.seat === 'plinth') {
      out.y = -0.085;
      out.z = 0;
      out.lean = 0;
    } else if (this.seat === 'beanbag') {
      out.y = -0.44 * this.sitK;
      out.z = -0.02 * this.sitK;
      out.lean = -0.1 * this.sitK;
    } else {
      out.y = -0.436 * this.sitK;
      out.z = 0.025 * this.sitK;
      out.lean = 0;
    }
    return out;
  }

  private limbRig() {
    return {
      armL: this.armL,
      armR: this.armR,
      forearmL: this.forearmL,
      forearmR: this.forearmR,
      thighL: this.thighL,
      thighR: this.thighR,
      shinL: this.shinL,
      shinR: this.shinR,
      footL: this.footL,
      footR: this.footR,
      head: this.head,
      pupilGroups: this.pupilGroups,
      browMeshes: this.browMeshes,
      mouthMesh: this.mouthMesh,
      kit: this.kit,
    };
  }

  private motionRig(): WorkerMotionRig {
    return {
      ...this.limbRig(),
      root: this.root,
      body: this.body,
      rotor: this.rotor,
      bulbMat: this.bulb.mat,
      papersGroup: this.papers.group,
      globeGroup: this.globe.group,
      bubble: this.bubble,
      bubbleIsCard: this.bubbleIsCard,
      nameTag: this.nameTag,
      seat: this.seat,
      walking: this.walking,
      getSitK: () => this.sitK,
      setSitK: (v) => {
        this.sitK = v;
      },
      stepSit: (dt) => this.stepSit(dt),
      bulbScale: (scale) => this.bulbScale(scale),
      blink: (dt, lid) => this.blink(dt, lid),
    };
  }

  update(dt: number, t: number) {
    this.fadeLabels();
    if (this.leaving) return stepWorkerCarry(this.motionRig(), this.leaving, dt, t);
    if (this.dancing) {
      if (stepWorkerBoogie(this.motionRig(), this.dancing, dt, t)) {
        this.dancing = null;
        this.settle();
        this.update(0, t);
      }
      return;
    }
    if (this.dead) return this.flatline(dt);
    if (this.split) {
      this.split.t = Math.min(1, this.split.t + dt / 0.65);
      const p = this.split.t;
      this.root.position.copy(this.split.from).multiplyScalar(1 - p * p * (3 - 2 * p));
      this.root.position.y += Math.sin(p * Math.PI) * 0.35;
      if (p === 1) {
        this.root.position.set(0, 0, 0);
        this.split = null;
      }
    }
    if (this.levitating !== null) {
      this.levitating = Math.min(LEVITATE_TIME, this.levitating + dt);
      this.root.position.y = LEVITATE_HEIGHT * Math.sin((Math.PI * this.levitating) / LEVITATE_TIME) ** 2;
      if (this.levitating >= LEVITATE_TIME) {
        this.root.position.y = 0;
        this.levitating = null;
      }
    }
    const base = this.stepSit(dt);
    this.cheerT = Math.max(0, this.cheerT - dt);
    // Waiting on you: a couple of seconds of jumping, then arms crossed and a tapping foot, and round again.
    this.waitT = this.status === 'needs_input' ? this.waitT + dt : 0;
    const tapping = this.status === 'needs_input' && (this.held || this.waitT % WAIT_CYCLE >= WAIT_HOPS);
    // Jump up and down when done / waiting on a human (except while held or tapping), or cheering.
    if (!this.visitPose && (this.bouncing || this.cheerT > 0)) {
      const landAt = Math.ceil(this.bounceT / Math.PI) * Math.PI;
      this.bounceT += dt * 7;
      if ((this.held || tapping) && !this.cheerT && this.bounceT >= landAt) this.bounceT = 0;
    } else this.bounceT = 0;
    const hopping = this.bounceT > 0;
    // Pop-in when hired
    this.spawnT = Math.min(1, this.spawnT + dt * 2.5);
    const pop = this.spawnT < 1 ? 1 + Math.sin(this.spawnT * Math.PI) * 0.35 : 1;

    this.actionT += dt;
    if (this.nextAction !== this.action && this.actionT >= (this.action === 'failing' ? DESPAIR_MIN : ACT_MIN)) {
      this.action = this.nextAction;
      this.actionT = 0;
    }
    const sleeping = isAsleep(this.status);
    const act: Act = hopping ? 'up' : (this.visitPose ?? (this.bouncing && this.status === 'done' ? 'up' : this.status === 'needs_input' ? 'waiting' : this.status === 'working' ? (this.action ?? 'type') : 'rest'));
    const s = this.pose(act, dt, t);
    this.armL.rotation.set(s.armLx, 0, s.armLz);
    this.armR.rotation.set(s.armRx, 0, s.armRz);
    this.forearmL.rotation.set(s.forearmLx, 0, s.forearmLz);
    this.forearmR.rotation.set(s.forearmRx, 0, s.forearmRz);
    if (this.visitPose && this.walking) {
      // Two-joint arms swing naturally against the stride on the way over.
      const swing = Math.sin(this.stride) * 0.48;
      this.armL.rotation.x += swing;
      this.armR.rotation.x -= swing;
      this.forearmL.rotation.x -= Math.max(0, -swing) * 0.35;
      this.forearmR.rotation.x -= Math.max(0, swing) * 0.35;
    }
    this.armL.position.set(WORKER_PIVOTS.armL.x + s.reach * 0.045, WORKER_PIVOTS.armL.y - s.drop, WORKER_PIVOTS.armL.z + s.reach * 0.08);
    this.armR.position.set(WORKER_PIVOTS.armR.x - s.reach * 0.045, WORKER_PIVOTS.armR.y - s.drop + s.reach * 0.02, WORKER_PIVOTS.armR.z + s.reach * 0.09);

    const hopH = hopping ? Math.abs(Math.sin(this.bounceT)) : 0;
    applyWorkerLegs(this, this.seat, this.sitK, s.tap, s.kick, hopH);

    // Head, pupils, brows and cute smile expression.
    const sleepNod = sleeping ? 0.22 : 0;
    this.head.position.copy(WORKER_PIVOTS.neck);
    this.head.rotation.set(s.headX + sleepNod, s.headY, sleeping ? Math.sin(t * 1.2) * 0.06 : s.headZ);
    this.pupilGroups[0].position.set(PUPIL_LOCAL_L.x + s.lookX, PUPIL_LOCAL_L.y + s.look, PUPIL_LOCAL_L.z);
    this.pupilGroups[1].position.set(PUPIL_LOCAL_R.x + s.lookX, PUPIL_LOCAL_R.y + s.look, PUPIL_LOCAL_R.z);
    this.browMeshes[0].position.set(BROW_LOCAL_L.x, BROW_LOCAL_L.y + s.browLift, BROW_LOCAL_L.z);
    this.browMeshes[1].position.set(BROW_LOCAL_R.x, BROW_LOCAL_R.y + s.browLift, BROW_LOCAL_R.z);
    this.browMeshes[0].rotation.z = -s.browTilt;
    this.browMeshes[1].rotation.z = s.browTilt;
    const chattering = this.speech !== null && act !== 'talk';
    const mw = sleeping ? 0.5 : s.mouthW;
    const mh = sleeping ? 0.45 + Math.sin(t * 2) * 0.12 : chattering ? 0.55 + Math.abs(Math.sin(t * 13)) * 0.9 : s.mouthH;
    this.mouthMesh.scale.set(mw, mh, 1);
    this.mouthMesh.rotation.z = s.frown > 0.5 ? Math.PI : 0;
    this.kit.syncHead(this.head);

    if (!sleeping) {
      this.rotor.rotation.z -= dt * (this.status === 'working' ? 8.5 : 1.8);
    }
    this.body.rotation.x = base.lean + s.lean;
    let twirl = 0;
    if (this.twirlT >= 0) {
      this.twirlT += dt;
      twirl = ease(Math.min(1, this.twirlT / TWIRL_TIME)) * Math.PI * 2;
      if (this.twirlT >= TWIRL_TIME) this.twirlT = -1;
    }
    if (hopping) {
      this.body.position.set(0, base.y + hopH * 0.55, base.z);
      const squash = hopH < 0.15 ? 1 - (0.15 - hopH) * 1.4 : 1;
      this.body.scale.set(pop * (2 - squash), pop * squash, pop * (2 - squash));
      this.turnY = Math.sin(this.bounceT * 0.5) * 0.3;
    } else {
      this.body.position.set(0, base.y + (this.animating ? s.lift : 0), base.z);
      this.body.scale.setScalar(pop);
      this.turnY += (s.turn - this.turnY) * Math.min(1, dt * 6);
    }
    this.body.rotation.y = this.turnY + twirl;
    this.body.rotation.z = sleeping ? Math.sin(t * 1.5) * 0.05 : s.roll;
    this.props(t);
    this.blink(dt, sleeping ? 0.08 : s.lid);
    let bulbPulse = 1;
    if (this.status === 'needs_input') bulbPulse = 1 + Math.abs(Math.sin(t * 8)) * 0.45;
    this.bulbScale(bulbPulse);
    const hopLift = hopping ? hopH * 0.55 : 0;
    if (this.bubble) this.bubble.position.y = (this.bubbleIsCard ? 1.74 : 1.95) + hopLift + Math.sin(t * 3) * 0.03;
    if (this.nameTag) this.nameTag.position.y = 1.55 + hopLift;
    const said = this.speech;
    if (said) {
      said.sprite.position.y = 1.74 + hopLift + Math.sin(t * 3) * 0.03;
      said.left -= dt;
      if (said.left <= 0) this.hush();
    }
    // Walking uses a full three-joint leg stride.
    if (this.walking || this.stride) {
      this.stride = this.walking ? this.stride + dt * 9.5 : 0;
      const strideS = Math.sin(this.stride);
      applyWorkerStride(this, this.stride);
      this.body.position.y += Math.abs(strideS) * 0.045;
      this.body.rotation.z = strideS * 0.07;
      this.head.rotation.z -= strideS * 0.05;
      this.kit.syncHead(this.head);
    }
  }

  /** Eases toward `act`'s stance, out of whatever it was doing before. */
  private pose(act: Act, dt: number, t: number): Stance {
    const k = Math.min(1, dt * 8);
    // With nothing to ease out of, a first frame of zero length would leave the weights summing to 0
    // and the division below NaN; turnY keeps that NaN, so the body would never draw again.
    if (!this.acts.has(act)) this.acts.set(act, this.acts.size ? 0 : 1);
    const out = this.blend;
    for (const key of STANCE_KEYS) out[key] = 0;
    const seated = this.sitK > 0.5;
    let total = 0;
    for (const [a, w0] of this.acts) {
      const w = w0 + ((a === act ? 1 : 0) - w0) * k;
      if (a !== act && w < 0.01) {
        this.acts.delete(a);
        continue;
      }
      this.acts.set(a, w);
      const s = stanceOf(a, t, seated, this.stance);
      for (const key of STANCE_KEYS) out[key] += s[key] * w;
      total += w;
    }
    for (const key of STANCE_KEYS) out[key] /= total;
    return out;
  }

  /** The papers and the globe come and go with the act they belong to. */
  private props(t: number) {
    const show = (prop: THREE.Object3D, act: Act) => {
      const w = this.acts.get(act) ?? 0;
      prop.visible = w > 0.02;
      if (prop.visible) prop.scale.setScalar(Math.max(0.001, popIn(w)));
      return prop.visible;
    };
    show(this.papers.group, 'read');
    if (show(this.globe.group, 'web')) {
      this.globe.group.position.copy(this.spot).y += Math.sin(t * 2) * 0.03;
      this.globe.ball.rotation.y = t * 2.2;
      this.globe.ring.rotation.z = t * 0.6;
    }
  }

  /** Shot: flat where it fell, lids heavy, light out. Only the name tag stays up. */
  private flatline(dt: number) {
    if (this.asleep) {
      this.setOpticScaleY(0.08);
      return;
    }
    this.blinkAt -= dt;
    if (this.blinkAt < 0) this.blinkAt = 4 + Math.random() * 4;
    const shut = this.blinkAt < 0.4;
    this.setOpticScaleY(shut ? 0.1 : 0.38);
  }

  /** Back in its seat, standing straight, its light showing its status again. */
  private settle() {
    this.split = null;
    this.sitK = this.wantSit();
    const base = this.stepSit(0);
    this.root.position.set(0, 0, 0);
    this.root.rotation.set(0, 0, 0);
    this.body.position.set(0, base.y, base.z);
    this.body.rotation.set(base.lean, 0, 0);
    this.body.scale.setScalar(1);
    this.resetLimbs();
    applyWorkerLegs(this, this.seat, this.sitK, 0, 0);
    this.bulbScale(1);
    this.paintBulb();
  }

  private setOpticScaleY(sy: number) {
    for (const e of this.eyeMeshes) e.scale.y = sy;
    for (const p of this.pupilGroups) p.scale.y = sy;
  }

  /** `lid` narrows the eyes (1 = wide open) between blinks. */
  private blink(dt: number, lid = 1) {
    this.blinkAt -= dt;
    const blinking = this.blinkAt < 0.12 && this.blinkAt > 0;
    if (this.blinkAt < 0) this.blinkAt = 2 + Math.random() * 4;
    this.setOpticScaleY(blinking ? 0.08 : lid);
  }

  dispose() {
    this.hush();
    unregisterWaitingWorker(this);
    this.kit.dispose();
    if (this.bubble) disposeSprite(this.bubble);
    if (this.nameTag) disposeSprite(this.nameTag);
  }
}
