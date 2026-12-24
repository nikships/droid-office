import * as THREE from 'three';
import { EYE_HEIGHT, GRAVITY, HEIGHT, JUMP_V, RUN, STEP, WALK } from '../../player';
import { Spring } from '../spring';
import { clear, LENS, overhead, under, type Footing, type Solid, type Venue } from './venue';

/** What the owner's hands are asking for this frame. */
export type Input = {
  /** -1 to 1. */
  ahead: number;
  right: number;
  run: boolean;
  jump: boolean;
  /** Sinks while flying. */
  down: boolean;
  yaw: number;
  pitch: number;
};
export const STILL: Input = { ahead: 0, right: 0, run: false, jump: false, down: false, yaw: 0, pitch: 0 };

/**
 * Something the body just did, for its sound, its hands and the crowd. A landing and a launch are as strong as they are
 * fast, in the owner's own sizes a second: 6 comes down from an ordinary jump, 20 from high up.
 */
export type BodyCue = { kind: 'step' | 'jump' | 'land' | 'launch' | 'bump'; strength: number };

const FLY = 9;
const DASH = 16;
/** Metres a second a falling body settles at, and how fast it can slip sideways. */
const TERMINAL = 38;
const SLIP = 13;
/** How far under the last ground a body counts as fallen out of the world. */
const LOST = 24;
/** The most the ground can come up in one frame and still be ground, in owner sizes. */
const HEAVE = 1.4;
/** How hard a landing dips the view, and the most it can. */
const DIP = 0.1;
/** Radians the view tips when somebody in the air steers sideways. */
const TIP = 0.075;
const { clamp } = THREE.MathUtils;
const settle = (dt: number, rate: number) => 1 - Math.exp(-rate * dt);

/** The owner, during a show: the same legs as in the office, on whatever ground the place has. */
export class Body {
  /** The soles of the feet. */
  readonly pos = new THREE.Vector3();
  /** Metres a second, as it really moved over the last frame. */
  readonly velocity = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  grounded = true;
  moving = false;
  running = false;
  /** What the owner's hands ask for, also while something carries the body: a ride decides for itself what to make of it. */
  readonly wish = { ahead: 0, right: 0, jump: false };
  /** Which way the legs are being asked to go, at most 1 long, even while something carries the body: a ride can be steered by it. */
  readonly asked = new THREE.Vector3();
  /** Seconds since the feet left the ground. */
  air = 0;
  size = 1;
  /** Sizes between the feet and whatever is under them. Infinity over nothing, and on a ride. */
  over = 0;
  /** Counts through a stride, for hands and footsteps. */
  stride = 0;
  /** Cleared at the start of every step. */
  readonly cues: BodyCue[] = [];
  /** Where it last stood on something. */
  readonly safe = new THREE.Vector3();
  /** Times it had to be put back after falling out of the world. A place that ever does this is broken. */
  rescues = 0;
  /** How far moving ground and rides have carried it since it was put down. */
  readonly carried = new THREE.Vector3();
  /** What it stands on, when that is a solid. */
  on: Solid | null = null;
  /** What it stands on is made of, or did last. */
  footing: Footing = 'floor';
  mode: NonNullable<Venue['mode']> = 'walk';

  private rise = 0;
  private readonly push = new THREE.Vector3();
  private readonly glide = new THREE.Vector3();
  private readonly holding = new THREE.Vector3();
  private grip = 0;
  private held = false;
  private under = Number.NaN;
  private lift = 0;
  private bob = 0;
  private smooth = 0;
  private knock = 0;
  private clock = 0;
  private bank = 0;
  private widen = 0;
  private lens = 0;
  private readonly dip = new Spring(190, 20);
  private readonly before = new THREE.Vector3();
  private readonly foot: { y: number; on: Solid | null } = { y: 0, on: null };

  /** Reduced motion: nothing shakes, banks, dips or throws the owner hard. */
  constructor(readonly soft = false) {}

  /** In the air for good, and not just off the ground for a moment. */
  get flying() {
    return this.held || (this.mode !== 'walk' && !this.grounded);
  }

  /** Something is carrying it. */
  get riding() {
    return this.held;
  }

  /** Stand somewhere at once, at rest. */
  place(at: THREE.Vector3, yaw = this.yaw, size = this.size) {
    this.pos.copy(at);
    this.safe.copy(at);
    this.yaw = yaw;
    this.size = size;
    this.rise = this.air = this.smooth = this.bob = this.knock = this.lift = this.grip = 0;
    this.under = Number.NaN;
    this.held = false;
    this.grounded = true;
    this.push.set(0, 0, 0);
    this.glide.set(0, 0, 0);
    this.velocity.set(0, 0, 0);
    this.carried.set(0, 0, 0);
    this.dip.reset();
  }

  /** Move to the same spot in another place's metres, keeping every bit of speed. */
  shift(to: THREE.Matrix4, turn: number, scale: number) {
    this.pos.applyMatrix4(to);
    this.safe.applyMatrix4(to);
    this.holding.applyMatrix4(to);
    this.yaw += turn;
    for (const speed of [this.push, this.glide, this.velocity, this.carried]) speed.applyAxisAngle(UP, turn).multiplyScalar(scale);
    this.rise *= scale;
    this.smooth *= scale;
    this.size *= scale;
    this.under = Number.NaN;
  }

  /** Throws the body, whatever it was doing. Metres a second. */
  launch(x: number, y: number, z: number) {
    const calm = this.soft ? 0.45 : 1;
    this.push.set(x, 0, z).multiplyScalar(calm);
    this.glide.set(x, y, z).multiplyScalar(calm);
    this.rise = y * Math.sqrt(calm);
    this.grounded = false;
    this.held = false;
    this.under = Number.NaN;
    this.cues.push({ kind: 'launch', strength: Math.hypot(x, y, z) / this.size });
  }

  /** Shoves without lifting the feet: a shockwave, a shoulder. */
  shove(x: number, z: number) {
    const calm = this.soft ? 0.4 : 1;
    this.push.x += x * calm;
    this.push.z += z * calm;
  }

  /**
   * Carries the body to a point this frame. Call it every frame of the ride and move the point; the owner still looks
   * wherever they like. `grip` below 1 leaves them some slack. Let go by not calling it, and the speed of the ride is kept.
   */
  hold(at: THREE.Vector3, grip = 1) {
    this.holding.copy(at);
    this.grip = grip;
  }

  /** Rattles the view, about 1 for something very big landing very close. */
  shake(strength: number) {
    if (!this.soft) this.knock = Math.max(this.knock, strength);
  }

  step(dt: number, input: Input, venue: Venue) {
    this.cues.length = 0;
    this.yaw = input.yaw;
    this.pitch = input.pitch;
    if (dt <= 0) return;
    this.clock += dt;
    this.mode = venue.mode ?? 'walk';
    const size = venue.size ?? 1;
    this.size = size;
    this.before.copy(this.pos);
    const wanted = Math.hypot(input.ahead, input.right);
    this.wish.ahead = input.ahead;
    this.wish.right = input.right;
    this.wish.jump = input.jump;
    this.moving = wanted > 0;
    this.running = this.moving && input.run;
    const [s, c, share] = [Math.sin(this.yaw), Math.cos(this.yaw), 1 / Math.max(1, wanted)];
    this.asked.set(input.right * c - input.ahead * s, 0, -input.right * s - input.ahead * c).multiplyScalar(share);
    if (this.grip > 0) this.ride(dt);
    else {
      if (this.held) {
        // Off the ride with whatever speed it had.
        this.held = false;
        this.push.set(this.velocity.x, 0, this.velocity.z);
        this.glide.copy(this.velocity);
        this.rise = this.velocity.y;
        this.grounded = false;
      }
      if (this.mode === 'fly') this.fly(dt, input, venue, wanted);
      else if (this.mode === 'fall') this.fall(dt, input, venue, wanted);
      else this.walk(dt, input, venue, wanted);
    }
    this.fence(dt, venue);
    venue.keep?.(this.pos);
    if (this.pos.y < this.safe.y - LOST * size && venue.ground(this.pos.x, this.pos.z, this.pos.y) === -Infinity && this.mode === 'walk') this.rescue();
    if (!this.grounded) this.on = null;
    else this.footing = this.on?.footing ?? venue.footing ?? 'floor';
    this.over = this.grounded ? 0 : this.held || !Number.isFinite(this.foot.y) ? Infinity : (this.pos.y - this.foot.y) / size;
    this.velocity.copy(this.pos).sub(this.before).divideScalar(dt);
    this.grip = 0;
    this.air = this.grounded ? 0 : this.air + dt;
    this.sway(dt, input, venue);
  }

  /** Nobody falls out of the world: back to the last thing they stood on, dropping in from just above it. */
  private rescue() {
    this.rescues++;
    this.pos.copy(this.safe).y += 2.2 * this.size;
    this.before.copy(this.pos);
    this.rise = 0;
    this.push.set(0, 0, 0);
  }

  private ride(dt: number) {
    const k = this.grip >= 1 && this.held ? 1 : settle(dt, 4 + 14 * this.grip);
    this.carried.sub(this.pos);
    this.pos.lerp(this.holding, k);
    this.carried.add(this.pos);
    this.held = true;
    this.grounded = false;
    this.rise = 0;
    this.under = Number.NaN;
  }

  private walk(dt: number, input: Input, venue: Venue, wanted: number) {
    const { size } = this;
    const gravity = GRAVITY * (venue.gravity ?? 1) * size;
    const pace = wanted ? ((input.run ? RUN : WALK) * (venue.pace ?? 1) * size) / Math.max(1, wanted) : 0;
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    this.push.multiplyScalar(Math.exp(-dt * (this.grounded ? 7 : 0.3)));
    if (this.push.lengthSq() < 1e-4) this.push.set(0, 0, 0);
    let vx = (input.right * c - input.ahead * s) * pace + this.push.x + (venue.drift?.x ?? 0);
    let vz = (-input.right * s - input.ahead * c) * pace + this.push.z + (venue.drift?.z ?? 0);

    // Ground that comes up under the feet lifts them, and throws them when it stops.
    under(venue, this.pos.x, this.pos.z, this.pos.y, size, this.foot, HEAVE);
    const here = this.foot.y;
    if (this.grounded && Number.isFinite(here) && Number.isFinite(this.under)) {
      const speed = (here - this.under) / dt;
      // A smooth crest slows down faster than a body can long before it falls away, and the feet leave it there.
      if (this.lift > 3 * size && speed < this.lift - gravity * dt * 1.5) {
        this.rise = Math.min(this.lift, 26 * size) * (this.soft ? 0.5 : 1);
        this.grounded = false;
        this.cues.push({ kind: 'launch', strength: this.rise / size });
        this.lift = 0;
      } else if (here > this.pos.y - 1e-4) {
        this.lift = speed;
        this.pos.y = here;
      }
    }
    if (this.grounded && this.on?.moves) {
      vx += this.on.moves.x;
      vz += this.on.moves.z;
      this.carried.addScaledVector(this.on.moves, dt);
    }

    const steps = Math.min(8, Math.max(1, Math.ceil((Math.hypot(vx, vz) * dt) / (0.22 * size))));
    for (let i = 0; i < steps; i++) this.advance((vx * dt) / steps, (vz * dt) / steps, venue);

    under(venue, this.pos.x, this.pos.z, this.pos.y, size, this.foot);
    const ground = this.foot.y;
    if (this.grounded && input.jump) {
      this.rise = JUMP_V * Math.sqrt(size) * (venue.jump ?? 1) + Math.max(0, Math.min(this.lift, 12 * size)) * 0.6;
      this.grounded = false;
      this.cues.push({ kind: 'jump', strength: 1 });
    } else if (this.grounded && ground < this.pos.y && this.pos.y - ground <= (STEP + 0.05) * size) {
      const down = this.pos.y - ground;
      if (down > 0.06 * size) this.smooth += down;
      this.pos.y = ground;
      this.rise = 0;
    }
    if (!this.grounded || ground < this.pos.y - 1e-3) {
      this.pos.y += this.rise * dt - 0.5 * gravity * dt * dt;
      this.rise -= gravity * dt;
      const low = overhead(venue, this.pos.x, this.pos.z, this.before.y, size);
      if (this.pos.y + HEIGHT * size > low && this.rise > 0) {
        this.pos.y = low - HEIGHT * size;
        this.rise = 0;
        this.cues.push({ kind: 'bump', strength: 1 });
      }
      if (this.pos.y > ground + 0.02 * size) this.grounded = false;
    }
    this.land(ground);
    // The ground under where it now stands, so next frame's lift is the ground's own and not the slope's.
    under(venue, this.pos.x, this.pos.z, this.pos.y, size, this.foot, HEAVE);
    this.under = this.foot.y;
    const walking = this.moving && this.grounded;
    const was = Math.floor(this.stride / Math.PI);
    this.stride += walking ? dt * (input.run ? 14 : 11) : 0;
    if (walking && Math.floor(this.stride / Math.PI) !== was) this.cues.push({ kind: 'step', strength: input.run ? 1 : 0.6 });
  }

  private land(ground: number) {
    if (this.pos.y > ground) return;
    const hit = -this.rise / this.size;
    if (!this.grounded) {
      this.cues.push({ kind: 'land', strength: hit });
      if (hit > 3 && !this.soft) this.dip.velocity -= Math.min(2.2, hit * DIP);
    }
    // Somebody put down inside a hill comes up through it, and not in one frame.
    if (this.grounded) this.smooth -= Math.min(1.2 * this.size, ground - this.pos.y);
    this.pos.y = ground;
    this.rise = 0;
    this.grounded = true;
    this.on = this.foot.on;
    this.safe.copy(this.pos);
  }

  /** One short step across the ground: up a stair, round a post, never up a wall or off the edge of the world. */
  private advance(dx: number, dz: number, venue: Venue) {
    const { size } = this;
    const free = (x: number, z: number) => {
      under(venue, x, z, this.pos.y, size, this.foot);
      if (this.foot.y === -Infinity) return venue.edge === 'fall';
      return this.foot.y - this.pos.y <= STEP * size + 1e-3;
    };
    const { x, z } = this.pos;
    let [nx, nz] = [x + dx, z + dz];
    if (!free(nx, nz)) {
      if (free(nx, z)) nz = z;
      else if (free(x, nz)) nx = x;
      else [nx, nz] = [x, z];
    }
    const out = clear(venue, nx, nz, this.pos.y, HEIGHT * size, size);
    if (!out.touched || free(out.x, out.z)) {
      nx = out.x;
      nz = out.z;
    } else [nx, nz] = [x, z];
    this.pos.x = nx;
    this.pos.z = nz;
    if (!this.grounded) return;
    under(venue, nx, nz, this.pos.y, size, this.foot);
    const up = this.foot.y - this.pos.y;
    if (up <= 0 || up > STEP * size + 1e-3) return;
    // A slope is followed as it is; a stair is climbed smoothly.
    if (up > 0.06 * size) this.smooth -= up;
    this.pos.y = this.foot.y;
  }

  private fly(dt: number, input: Input, venue: Venue, wanted: number) {
    const top = (input.run ? DASH : FLY) * (venue.pace ?? 1) * this.size;
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    const level = Math.cos(this.pitch);
    const k = wanted ? top / Math.max(1, wanted) : 0;
    aim.set(input.right * c - input.ahead * s * level, input.ahead * Math.sin(this.pitch), -input.right * s - input.ahead * c * level).multiplyScalar(k);
    aim.y += (Number(input.jump) - Number(input.down)) * top * 0.7;
    this.glide.lerp(aim, settle(dt, wanted || input.jump || input.down ? 2.6 : 1.1));
    this.rise = this.glide.y;
    this.push.set(this.glide.x, 0, this.glide.z);
    this.float(dt, this.glide, venue);
  }

  private fall(dt: number, input: Input, venue: Venue, wanted: number) {
    const gravity = GRAVITY * (venue.gravity ?? 1) * this.size;
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    const k = wanted ? (SLIP * (input.run ? 1.6 : 1) * (venue.pace ?? 1) * this.size) / Math.max(1, wanted) : 0;
    aim.set((input.right * c - input.ahead * s) * k, 0, (-input.right * s - input.ahead * c) * k);
    this.push.lerp(aim, settle(dt, 2.2));
    const limit = TERMINAL * this.size * Math.sqrt(venue.gravity ?? 1);
    this.rise = Math.max(this.rise - gravity * dt, this.rise < -limit ? this.rise * Math.exp(-dt * 2) : -limit);
    this.glide.set(this.push.x, this.rise, this.push.z);
    this.float(dt, this.glide, venue);
  }

  /** Through the air at a speed, round what is solid and down onto what is under it. */
  private float(dt: number, speed: THREE.Vector3, venue: Venue) {
    const drift = venue.drift;
    this.pos.addScaledVector(speed, dt);
    if (drift) {
      this.pos.addScaledVector(drift, dt);
      this.carried.addScaledVector(drift, dt);
    }
    const out = clear(venue, this.pos.x, this.pos.z, this.pos.y, HEIGHT * this.size, this.size);
    this.pos.x = out.x;
    this.pos.z = out.z;
    this.grounded = false;
    this.under = Number.NaN;
    const [low, high] = venue.between ?? [-Infinity, Infinity];
    this.pos.y = clamp(this.pos.y, low, high);
    under(venue, this.pos.x, this.pos.z, Math.max(this.pos.y, this.before.y), this.size, this.foot);
    if (this.pos.y <= this.foot.y) this.land(this.foot.y);
  }

  private fence(dt: number, venue: Venue) {
    const { bounds } = venue;
    if (!bounds || this.held) return;
    const dx = this.pos.x - bounds.x;
    const dz = this.pos.z - bounds.z;
    const away = Math.hypot(dx, dz);
    if (away <= bounds.radius) return;
    // Somebody who came in from outside is drawn in at a walk. Nobody gets further out than they were.
    const before = Math.hypot(this.before.x - bounds.x, this.before.z - bounds.z);
    const to = Math.max(bounds.radius, before - WALK * 1.5 * this.size * dt);
    if (away <= to) return;
    const x = bounds.x + (dx / away) * to;
    const z = bounds.z + (dz / away) * to;
    // Never up against a wall and into it: there they simply stop.
    under(venue, x, z, this.pos.y, this.size, this.foot, Infinity);
    const stopped = this.grounded && this.foot.y > this.pos.y + STEP * this.size;
    this.pos.x = stopped ? this.before.x : x;
    this.pos.z = stopped ? this.before.z : z;
  }

  private sway(dt: number, input: Input, { lens = LENS, tip = this.mode === 'walk' ? 0 : TIP }: Venue) {
    const walking = this.moving && this.grounded && this.mode === 'walk';
    this.bob += ((walking ? Math.abs(Math.sin(this.stride)) * 0.035 : 0) - this.bob) * settle(dt, 18);
    this.smooth *= Math.exp(-dt * 16);
    this.dip.step(0, dt);
    this.knock *= Math.exp(-dt * 5);
    const fast = this.velocity.length() / this.size;
    const calm = this.soft ? 0 : 1;
    this.widen += (calm * clamp((fast - 9) * 0.34, 0, 12) - this.widen) * settle(dt, 3);
    this.lens += (lens - this.lens) * (this.lens ? settle(dt, 4) : 1);
    this.bank += (calm * -input.right * tip - this.bank) * settle(dt, 3.5);
  }

  /** Where the eyes are, and what they do besides look. */
  see(camera: THREE.PerspectiveCamera) {
    this.eye(camera.position);
    const t = this.clock;
    const a = this.knock * 0.012;
    camera.rotation.set(this.pitch + a * (Math.sin(t * 61) + 0.6 * Math.sin(t * 113 + 1)), this.yaw + a * (Math.sin(t * 73 + 2) + 0.6 * Math.sin(t * 137)), this.bank + a * 0.8 * Math.sin(t * 97 + 3), 'YXZ');
    // Vertical at 16:10, and wider below that so a narrow window still shows the sides.
    const tall = Math.tan(THREE.MathUtils.degToRad((this.lens || LENS) + this.widen) / 2) * Math.max(1, 1.2 / camera.aspect);
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(tall));
  }

  eye(out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.pos.x, this.pos.y + (EYE_HEIGHT + this.bob + this.dip.value) * this.size + this.smooth, this.pos.z);
  }
}
const UP = new THREE.Vector3(0, 1, 0);
const aim = new THREE.Vector3();
