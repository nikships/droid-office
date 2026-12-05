import * as THREE from 'three';
import { HAIR_COLORS, HAIR_STYLES, SKIN_TONES, type Look } from '../../../shared/avatar';
import { EMOTE_BY_ID, type Emote, type EmoteId } from '../../../shared/emotes';
import type { CarriedIssue } from '../../../shared/protocol';
import { HIPS } from '../../player';
import { OpenBook } from '../book';
import { HeldCard } from '../card';
import { disposeGun, Muzzle, magnum, SPIN_AT, setCylinder } from '../gun';
import type { GunPose } from '../gun-motion';
import { disposeSprite, mesh, textSprite, toon, toonUnique } from '../toon';
import { boot, personKit } from './crew-kit';

export type Pose = 'stand' | 'walk' | 'sit' | 'type';

/** How long reaching out to use something takes, in seconds. */
export const REACH_TIME = 0.42;

/** 0 → 1 → 0 over a reach (p = 0..1): a quick jab out, a beat at full stretch, an easy return. */
export function reachCurve(p: number): number {
  if (p <= 0 || p >= 1) return 0;
  if (p < 0.28) return 1 - (1 - p / 0.28) ** 3;
  if (p < 0.5) return 1;
  const u = (p - 0.5) / 0.5;
  return 1 - u * u * (3 - 2 * u);
}

/** 0 → 1 → 0 over an emote `t` seconds into it: eased in quickly, out a little slower at the end. */
export function emoteEnvelope(t: number, seconds: number): number {
  const k = THREE.MathUtils.clamp(Math.min(t / 0.18, (seconds - t) / 0.3), 0, 1);
  return k * k * (3 - 2 * k);
}

/** Overshoots 1 a little on the way there (p = 0..1), for things that pop in. */
export function popCurve(p: number): number {
  const u = Math.min(1, p) - 1;
  return 1 + 2.7 * u * u * u + 1.7 * u * u;
}

const v1 = new THREE.Vector3();
const q1 = new THREE.Quaternion();
/** Where a person's fist holds the gun's grip, at the end of the arm. */
const PERSON_GUN_MOUNT = new THREE.Vector3(0, -0.38, 0);

/** A chibi cartoon person — used for every human in the office. Forward is +z. */
export class Person {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private legL: THREE.Object3D;
  private legR: THREE.Object3D;
  private armL: THREE.Object3D;
  private armR: THREE.Object3D;
  private shirt: THREE.MeshToonMaterial;
  private skin: THREE.MeshToonMaterial;
  private hairMat: THREE.MeshToonMaterial;
  private hair = new THREE.Group();
  /** Their Factory crew kit (lanyard, card, patches) and work boots. */
  private crew: THREE.Group;
  private boots: THREE.Mesh[];
  private look: Look;
  private label: THREE.Sprite | null = null;
  private head: THREE.Group;
  private walkPhase = 0;
  private reachT = -1;
  /** An issue card off the board, held out in front in both hands. */
  private card: HeldCard;
  private cardHolder = new THREE.Group();
  /** A book off the bookshelf, open in both hands while they read (see read). */
  private book: OpenBook | null = null;
  private bookHolder = new THREE.Group();
  pose: Pose = 'stand';
  /** The emote being played, how far into it (seconds), and its emoji over their head. */
  private emoting: { emote: Emote; t: number; pop: THREE.Sprite; size: THREE.Vector2 } | null = null;
  /** A thumb up and a pointing finger on the right hand, out only for those emotes. */
  private thumb: THREE.Mesh;
  private finger: THREE.Mesh;
  /** How much higher (meters) an emote's emoji pops up, to clear a bubble over their head. */
  emojiLift = 0;
  /** Hips this high above the feet while sitting (on the seat), or null on their feet. */
  private hips: number | null = null;
  /** The last seat's, so getting up eases back down from it. */
  private seatHips = HIPS;
  /** 0 standing … 1 sitting, eased between so sitting down and getting up take a moment. */
  private sitK = 0;
  /** Holding on to the ladder (see setGrip). */
  private grip: 'ladder' | null = null;
  /**
   * A .44 Magnum or the wand in the right fist (see setGunPose): where the fist holds it, the pivot
   * it spins round on the trigger finger, the prop and its muzzle flash, and the pose it's in.
   */
  private gun: { mount: THREE.Group; wrist: THREE.Group; pivot: THREE.Group; prop: THREE.Group; muzzle: Muzzle; pose: Readonly<GunPose> } | null = null;

  constructor(name: string, color: string, look: Look) {
    this.look = { ...look };
    this.shirt = toonUnique(color);
    const skin = (this.skin = toonUnique(SKIN_TONES[look.skin]));
    this.hairMat = toonUnique(HAIR_COLORS[look.hair]);
    this.hairMat.side = THREE.DoubleSide;
    const pants = toon('#1e1e1e');
    const ink = toon('#1d1d1d');

    this.root.add(this.body);
    // Torso
    this.body.add(mesh(new THREE.CapsuleGeometry(0.26, 0.28, 6, 12), this.shirt, 0, 0.72, 0));
    this.crew = personKit();
    this.body.add(this.crew);
    // Head
    const head = (this.head = new THREE.Group());
    head.position.y = 1.32;
    head.add(mesh(new THREE.SphereGeometry(0.34, 20, 16), skin));
    head.add(this.hair);
    this.buildHair();
    for (const sx of [-1, 1]) {
      head.add(mesh(new THREE.SphereGeometry(0.055, 10, 8), ink, sx * 0.12, 0.02, 0.3));
      head.add(mesh(new THREE.SphereGeometry(0.05, 10, 8), toon('#ff9f9f'), sx * 0.2, -0.08, 0.27));
    }
    const smile = mesh(new THREE.TorusGeometry(0.06, 0.015, 6, 12, Math.PI), ink, 0, -0.08, 0.32);
    smile.rotation.z = Math.PI;
    head.add(smile);
    this.body.add(head);

    const limb = (len: number, r: number, mat: THREE.Material, x: number, y: number) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, y, 0);
      pivot.add(mesh(new THREE.CapsuleGeometry(r, len, 4, 8), mat, 0, -len / 2 - r / 2, 0));
      this.body.add(pivot);
      return pivot;
    };
    this.legL = limb(0.22, 0.1, pants, -0.12, HIPS);
    this.legR = limb(0.22, 0.1, pants, 0.12, HIPS);
    this.boots = [boot(), boot()];
    this.legL.add(this.boots[0]);
    this.legR.add(this.boots[1]);
    this.armL = limb(0.24, 0.08, this.shirt, -0.33, 0.9);
    this.armR = limb(0.24, 0.08, this.shirt, 0.33, 0.9);
    for (const arm of [this.armL, this.armR]) arm.add(mesh(new THREE.SphereGeometry(0.085, 12, 10), skin, 0, -0.38, 0));
    // Between the hands when both arms are out in front (see update), its front to whoever they walk up to.
    const holder = this.cardHolder;
    holder.position.set(0, 0.8, 0.36);
    holder.rotation.x = -0.1;
    this.body.add(holder);
    this.card = new HeldCard(holder, 0.46);
    // Held out at chest height, turned round and tipped up so the pages face their eyes, top edge
    // away from them, with the hands on its bottom corners.
    this.bookHolder.position.set(0, 1, 0.48);
    this.bookHolder.rotation.set(0.85, Math.PI, 0);
    this.bookHolder.scale.setScalar(1.25);
    this.body.add(this.bookHolder);
    // Along the arm (the fist's -y) the finger points; the thumb sticks out of the front of the fist,
    // which is up once the arm is out in front.
    this.thumb = mesh(new THREE.CapsuleGeometry(0.035, 0.07, 4, 8).rotateX(Math.PI / 2), skin, 0, -0.38, 0.1);
    this.finger = mesh(new THREE.CapsuleGeometry(0.03, 0.09, 4, 8), skin, 0, -0.5, 0.02);
    for (const m of [this.thumb, this.finger]) {
      m.visible = false;
      this.armL.add(m);
    }

    this.setLabel(name);
  }

  setColor(color: string) {
    this.shirt.color.set(color);
  }

  get skinColor(): string {
    return SKIN_TONES[this.look.skin];
  }

  setLook(look: Look) {
    const restyle = look.style !== this.look.style;
    this.look = { ...look };
    this.hairMat.color.set(HAIR_COLORS[look.hair]);
    if (restyle) this.buildHair();
    this.dress();
  }

  /** The skin and hair. */
  private dress() {
    this.skin.color.set(SKIN_TONES[this.look.skin]);
    this.hair.visible = true;
  }

  /** Hair is a set of shapes on the head (whose center is 0,0,0; the face looks down +z). */
  private buildHair() {
    for (const o of this.hair.children) (o as THREE.Mesh).geometry.dispose();
    this.hair.clear();
    const m = this.hairMat;
    const add = (geo: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, rz = 0) => {
      const part = mesh(geo, m, x, y, z);
      part.rotation.set(rx, 0, rz);
      this.hair.add(part);
      return part;
    };
    const cap = () => add(new THREE.SphereGeometry(0.355, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.45), 0, 0.02, -0.02, -0.25);
    switch (HAIR_STYLES[this.look.style]) {
      case 'Short':
        cap();
        break;
      case 'Long': {
        cap();
        // A curtain down the back, open at the front so the face shows.
        // Around the head from ear to ear the back way, leaving the face open (phi = π/2 is the face).
        const back = add(new THREE.SphereGeometry(0.37, 20, 14, Math.PI * 0.93, Math.PI * 1.14, Math.PI * 0.3, Math.PI * 0.5), 0, -0.06, -0.03);
        back.scale.set(1.02, 1.35, 1);
        break;
      }
      case 'Bun':
        cap();
        add(new THREE.SphereGeometry(0.14, 14, 12), 0, 0.3, -0.2);
        break;
      case 'Spiky':
        cap();
        // Two rows of spikes fanned out over the crown.
        for (const [row, n, z, tilt] of [
          [0, 5, 0.08, 0.35],
          [1, 4, -0.12, -0.3],
        ] as const) {
          for (let i = 0; i < n; i++) {
            const a = -0.85 + (i / (n - 1)) * 1.7;
            const spike = add(new THREE.ConeGeometry(0.1, 0.3, 8), Math.sin(a) * 0.24, 0.33 - Math.abs(a) * 0.08 - row * 0.02, z);
            spike.rotation.set(tilt, 0, -a * 0.9);
          }
        }
        break;
      case 'Curly': {
        // Little puffs spread over the top and back of the head, leaving the face clear.
        const n = 70;
        for (let i = 0; i < n; i++) {
          const y = 1 - (i / (n - 1)) * 2;
          const r = Math.sqrt(1 - y * y);
          const th = i * 2.39996;
          const px = Math.cos(th) * r;
          const pz = Math.sin(th) * r;
          if (y < -0.15 || (pz > 0.35 && y < 0.55)) continue;
          add(new THREE.SphereGeometry(0.1, 8, 6), px * 0.36, y * 0.36 + 0.04, pz * 0.36 - 0.02);
        }
        break;
      }
      case 'Ponytail': {
        cap();
        add(new THREE.SphereGeometry(0.075, 10, 8), 0, 0.12, -0.34);
        const tail = add(new THREE.CapsuleGeometry(0.085, 0.3, 6, 10), 0, -0.1, -0.42, 0.35);
        tail.scale.set(1, 1, 0.8);
        break;
      }
      case 'Bald':
        break;
    }
  }

  setLabel(name: string) {
    if (this.label) {
      this.root.remove(this.label);
      disposeSprite(this.label);
    }
    this.label = textSprite(name, { bg: '#0a0a0a', color: '#eeeeee', border: '#2f2f2f', size: 40 });
    this.label.position.y = 2.0;
    this.root.add(this.label);
  }

  showLabel(v: boolean) {
    if (this.label) this.label.visible = v;
  }

  /** Reach out with the right hand, as if pressing or grabbing something in front of you. */
  reach() {
    this.reachT = 0;
  }

  /** Carries an issue card in both hands, or puts it down (null). */
  carry(card: CarriedIssue | null | undefined) {
    this.card.set(card);
  }

  /** Opens a book in both hands and reads it, turning the pages (or closes it). A card they carry waits. */
  read(on: boolean) {
    if (on === !!this.book) return;
    if (on) {
      this.book = new OpenBook();
      this.bookHolder.add(this.book.group);
    } else if (this.book) {
      this.bookHolder.remove(this.book.group);
      this.book.dispose();
      this.book = null;
    }
    this.cardHolder.visible = !on;
  }

  /** Turns a page of the book they're reading now. */
  turnPage() {
    this.book?.turn();
  }

  /** Waves, gives a thumbs up, claps…: the gesture, with its emoji popping up over their head. */
  emote(id: EmoteId) {
    const emote = EMOTE_BY_ID.get(id);
    if (!emote) return;
    this.endEmote();
    const pop = textSprite(emote.emoji, { size: 72 });
    const size = new THREE.Vector2(pop.scale.x, pop.scale.y);
    pop.scale.set(0.001, 0.001, 1);
    this.root.add(pop);
    this.emoting = { emote, t: 0, pop, size };
    this.thumb.visible = id === 'thumbs';
    this.finger.visible = id === 'point';
  }

  /** The emote playing now, if any. */
  get emoteId(): EmoteId | null {
    return this.emoting?.emote.id ?? null;
  }

  private endEmote() {
    const e = this.emoting;
    if (!e) return;
    this.root.remove(e.pop);
    disposeSprite(e.pop);
    this.emoting = null;
    this.thumb.visible = this.finger.visible = false;
  }

  /**
   * Poses the emote over whatever the arms were doing (walking, sitting),
   * `k` of the way. The dance's bounce and steps only happen with both feet on the floor (`still`).
   */
  private emoteStep(dt: number, still: number) {
    const e = this.emoting!;
    e.t += dt;
    const { seconds, id } = e.emote;
    if (e.t >= seconds) return this.endEmote();
    const k = emoteEnvelope(e.t, seconds);
    const u = e.t;
    const pose = (arm: THREE.Object3D, x: number, z: number) => {
      arm.rotation.x = THREE.MathUtils.lerp(arm.rotation.x, x, k);
      arm.rotation.z = THREE.MathUtils.lerp(arm.rotation.z, z, k);
    };
    // Forward is +z, so the character's right arm is the one on -x (armL), as in reach.
    switch (id) {
      case 'wave':
        pose(this.armL, -0.35, -2.55 + Math.sin(u * 12) * 0.35);
        this.head.rotation.z = -0.1 * k;
        break;
      case 'thumbs':
        // Out in front, with a little pump that settles.
        pose(this.armL, -1.75 - Math.exp(-u * 3) * Math.sin(u * 14) * 0.25, 0.2);
        this.head.rotation.z = -0.08 * k;
        break;
      case 'clap': {
        // Both hands out in front, meeting in the middle about three times a second.
        const c = 0.5 - 0.5 * Math.cos(u * 19);
        pose(this.armL, -1.25, 0.3 + 0.42 * c);
        pose(this.armR, -1.25, -0.3 - 0.42 * c);
        this.body.position.y += Math.abs(Math.sin(u * 9.5)) * 0.02 * k * still;
        break;
      }
      case 'dance': {
        // Two beats a second: arms up by turns, a hop on every beat, hips swaying, a knee up.
        const b = u * Math.PI * 2;
        const s = Math.sin(b);
        pose(this.armL, -0.3, THREE.MathUtils.lerp(-0.35, -2.7, (s + 1) / 2));
        pose(this.armR, -0.3, THREE.MathUtils.lerp(0.35, 2.7, (1 - s) / 2));
        const m = k * still;
        this.body.position.y += Math.abs(Math.sin(b)) * 0.08 * m;
        this.body.rotation.z = s * 0.12 * m;
        this.body.rotation.y = Math.sin(b / 2) * 0.45 * m;
        this.legL.rotation.x = THREE.MathUtils.lerp(this.legL.rotation.x, -Math.max(0, s) * 0.7, m);
        this.legR.rotation.x = THREE.MathUtils.lerp(this.legR.rotation.x, -Math.max(0, -s) * 0.7, m);
        this.head.rotation.z = -s * 0.1 * k;
        break;
      }
      case 'point':
        // Arm straight out at whatever you face, with a jab to start.
        pose(this.armL, -1.6 - Math.exp(-u * 4) * Math.sin(u * 16) * 0.15, 0.05);
        break;
      case 'facepalm':
        // Hand to the face, head down and shaking slowly.
        pose(this.armL, -2.4, 0.62);
        this.body.rotation.x += 0.1 * k;
        this.head.rotation.x += 0.3 * k;
        this.head.rotation.y = Math.sin(u * 5) * 0.15 * k;
        break;
    }
    // The emoji pops in over their head, rises a little, wobbles, and fades at the end.
    const pop = popCurve(u / 0.3);
    e.pop.scale.set(e.size.x * pop, e.size.y * pop, 1);
    e.pop.position.y = 2.42 + this.emojiLift + Math.min(u, 1.5) * 0.12;
    e.pop.material.rotation = Math.sin(u * 7) * 0.12;
    e.pop.material.opacity = THREE.MathUtils.clamp((seconds - u) / 0.4, 0, 1);
  }

  /** Sits down with the hips `hips` above the feet, on a couch or a chair, or gets up (null). */
  sit(hips: number | null) {
    this.hips = hips;
    if (hips !== null) this.seatHips = hips;
    this.pose = hips === null ? 'stand' : 'sit';
  }

  /**
   * On the ladder, hand over hand as they climb, or neither.
   */
  setGrip(grip: 'ladder' | null) {
    this.grip = grip;
  }

  /** Takes it out of the scene and frees its sprites (its materials are shared). */
  dispose() {
    this.root.removeFromParent();
    if (this.label) disposeSprite(this.label);
    this.endEmote();
  }

  /**
   * A .44 Magnum in the right fist, posed (see GunMotion: drawn, holstered,
   * mid-trick), or away in its holster (null). The arm swings up to aim as it draws.
   */
  setGunPose(pose: Readonly<GunPose> | null) {
    if (this.gun && !pose) {
      disposeGun(this.gun.prop);
      this.gun.mount.removeFromParent();
      this.gun = null;
      if (!pose) {
        this.armL.rotation.set(0, 0, 0);
        this.finger.visible = this.emoting?.emote.id === 'point';
      }
    }
    if (!pose) return;
    if (this.gun) {
      this.gun.pose = pose;
      return;
    }
    const mount = new THREE.Group();
    mount.position.copy(PERSON_GUN_MOUNT);
    // The muzzle down the arm, out of the fist: aiming the arm aims the gun.
    mount.rotation.x = Math.PI / 2;
    // The wrist turns the gun round the grip; the pivot spins it on the trigger finger.
    const wrist = new THREE.Group();
    const pivot = new THREE.Group();
    pivot.position.copy(SPIN_AT);
    const prop = magnum();
    const muzzle = new Muzzle();
    prop.position.copy(SPIN_AT).negate();
    prop.add(muzzle.group);
    pivot.add(prop);
    wrist.add(pivot);
    mount.add(wrist);
    this.armL.add(mount);
    this.gun = { mount, wrist, pivot, prop, muzzle, pose };
  }

  /** Fires it: a flash at the muzzle (the recoil is the pose's kick). */
  fire(superShot = false) {
    this.gun?.muzzle.fire(superShot);
  }

  /** Where the gun's muzzle is, or null with the gun holstered. */
  muzzleTip(out: THREE.Vector3): THREE.Vector3 | null {
    if (!this.gun) return null;
    return this.gun.muzzle.group.localToWorld(out.set(0, 0, 0.12));
  }

  /**
   * The gun's pose over whatever the right arm was doing: the hand's place swings the arm (up,
   * and across the body), its turn is the wrist's, and the gun spins, turns and flies off the
   * fist as in first person. Holstered, the arm hangs and the gun slips into the hip.
   */
  private gunStep(dt: number) {
    const g = this.gun!;
    const p = g.pose;
    const out = p.out;
    const lerp = THREE.MathUtils.lerp;
    // Forward is +z, so the character's right arm is the one on -x (armL), as in reach.
    const arm = this.armL;
    arm.rotation.x = lerp(arm.rotation.x, -1.55 - p.y * 2.6 - p.z * 1.6 - p.kick * 0.55, out);
    arm.rotation.z = lerp(arm.rotation.z, 0.12 - p.x * 2.4 + p.z * 1.8, out);
    arm.rotation.y = 0;
    g.prop.scale.setScalar(THREE.MathUtils.smoothstep(out, 0.02, 0.3) || 0.001);
    g.wrist.rotation.set(-p.pitch, p.yaw, -p.roll);
    g.mount.position.copy(PERSON_GUN_MOUNT);
    g.mount.position.y -= 0.035 * p.finger;
    if (p.lift) g.mount.position.add(v1.set(0, p.lift * 1.7, 0).applyQuaternion(q1.copy(arm.quaternion).invert()));
    g.pivot.rotation.set(p.spin, p.turn, p.tilt);
    setCylinder(g.prop, p.crane, p.cylinder);
    this.finger.visible = p.finger > 0.5;
    // The other hand comes over to spin the cylinder.
    if (p.left > 0) {
      this.armR.rotation.x = lerp(this.armR.rotation.x, -1.45 - p.palm * 0.12, p.left);
      this.armR.rotation.z = lerp(this.armR.rotation.z, -0.6, p.left);
    }
    // Looking down at it while it's brought in close.
    const look = THREE.MathUtils.clamp(p.z / 0.1, 0, 1.6);
    this.head.rotation.x += 0.22 * look;
    this.head.rotation.y -= 0.3 * look;
    g.muzzle.update(dt);
  }

  /** `pace` speeds up the walk cycle for someone walking faster than usual. */
  update(dt: number, _t: number, moving: boolean, airborne: boolean, pace = 1) {
    const target = moving ? 1 : 0;
    this.walkPhase += dt * 11 * target * pace;
    const swing = Math.sin(this.walkPhase) * 0.7 * target;
    if (airborne) {
      this.legL.rotation.x = -0.5;
      this.legR.rotation.x = 0.3;
      this.armL.rotation.z = -2.4;
      this.armR.rotation.z = 2.4;
      this.armL.rotation.x = this.armR.rotation.x = 0;
    } else {
      this.legL.rotation.x = swing;
      this.legR.rotation.x = -swing;
      this.armL.rotation.x = -swing;
      this.armR.rotation.x = swing;
      this.armL.rotation.z = THREE.MathUtils.lerp(this.armL.rotation.z, -0.1, 0.3);
      this.armR.rotation.z = THREE.MathUtils.lerp(this.armR.rotation.z, 0.1, 0.3);
    }
    this.sitK += ((this.hips === null ? 0 : 1) - this.sitK) * Math.min(1, dt * 10);
    const sit = this.sitK > 0.001 ? this.sitK : 0;
    if (sit) {
      // Legs out over the edge of the seat, hands in the lap.
      for (const leg of [this.legL, this.legR]) leg.rotation.x = THREE.MathUtils.lerp(leg.rotation.x, -1.35, sit);
      for (const arm of [this.armL, this.armR]) arm.rotation.x = THREE.MathUtils.lerp(arm.rotation.x, -0.55, sit);
    }
    if (this.book) {
      // Both arms out in front, hands under the book's bottom corners.
      this.armL.rotation.set(-1.5, 0, 0.32);
      this.armR.rotation.set(-1.5, 0, -0.32);
      this.book.update(dt);
    } else if (this.card.held) {
      // Both arms out in front, hands on the card's edges: they don't swing while they walk.
      this.armL.rotation.set(-1.25, 0, 0.3);
      this.armR.rotation.set(-1.25, 0, -0.3);
    }
    let reach = 0;
    if (this.reachT >= 0) {
      this.reachT += dt;
      reach = reachCurve(this.reachT / REACH_TIME);
      // Forward is +z, so the character's right arm is the one on -x.
      this.armL.rotation.x = THREE.MathUtils.lerp(this.armL.rotation.x, -1.65, reach);
      this.armL.rotation.z = THREE.MathUtils.lerp(this.armL.rotation.z, 0.22, reach);
      if (this.reachT >= REACH_TIME) this.reachT = -1;
    }
    // Lean into the reach a little.
    this.body.rotation.x = reach * 0.12;
    this.body.rotation.z = 0;
    if (this.grip === 'ladder') {
      const c = Math.sin(this.walkPhase);
      this.armL.rotation.set(-2.55 + c * 0.35, 0, -0.12);
      this.armR.rotation.set(-2.55 - c * 0.35, 0, 0.12);
      this.legL.rotation.set(-0.55 - c * 0.45, 0, 0);
      this.legR.rotation.set(-0.55 + c * 0.45, 0, 0);
      this.body.rotation.x = -0.08;
    }
    this.body.position.y = moving && !airborne ? Math.abs(Math.sin(this.walkPhase)) * 0.06 : 0;
    // Down onto (or up onto) the seat: the hips go where it puts them.
    if (sit) this.body.position.y = THREE.MathUtils.lerp(this.body.position.y, this.seatHips - HIPS, sit);

    // Reading, they look down into the book.
    this.head.rotation.x = this.book ? 0.32 : 0;
    this.head.rotation.y = this.head.rotation.z = 0;
    this.body.rotation.y = this.body.rotation.z = 0;
    if (this.emoting) this.emoteStep(dt, moving || airborne ? 0 : 1 - sit);
    if (this.gun) this.gunStep(dt);
  }
}
