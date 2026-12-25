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
 * Something the body just did, for its sound, its hands and the crowd. A landing, a bounce and a launch are as strong as
 * they are fast, in the owner's own sizes a second: 6 comes down from an ordinary jump, 20 from high up.
 */
export type BodyCue = { kind: 'step' | 'jump' | 'land' | 'launch' | 'bounce' | 'bump'; strength: number };

/** How quickly the legs get to the speed they are asked for, and how quickly they stop, each second. */
const START = 13;
const STOP = 15;
/** What steering in the air can add to their speed in a second, in owner sizes a second. */
const STEER = 26;
/** Share of its sideways speed the air takes from a thrown body in a second. */
export const AIR = 0.3;
/** Seconds a jump can be asked for too soon, before the feet are down, and too late, after they ran off an edge. */
const EARLY = 0.13;
const LATE = 0.1;
/** Seconds after touching a wall in which a jump kicks away from it, and how often without coming down. */
const KICK = 0.18;
const KICKS = 2;
/** Faster than this into a wall, in owner sizes a second, and they come back off it. Nobody runs that fast. */
const THROWN = 9;
/** Landing faster than this is felt: they roll on out of it, or have to straighten up. */
const HARD = 11;
/** How quickly a ride takes hold of somebody who was not on it yet, each second, and from how many sizes away. Further off it is a cut. */
const CATCH = 11;
const REACH = 16;
/** The eyes come after the feet up a step, down one or into a place, but never faster than this many sizes a second. */
const AFTER = 6.5;
const ROLL = 0.62;

const FLY = 9;
const DASH = 16;
/** Metres a second a falling body settles at, and how fast it can slip sideways. */
const TERMINAL = 38;
const SLIP = 13;
/** Sizes a second. Ground that sinks no faster than this takes the feet down with it, and faster than this it is gone. */
const GIVES = 28;
/** How soon a fall is forgotten, in metres a second squared. */
const SETTLES = 60;
/** How far under the last ground a body counts as fallen out of the world. */
const LOST = 24;
/** The most the ground can come up in one frame and still be ground, in owner sizes. */
const HEAVE = 1.4;
/** How hard a landing dips the view, and the most it can. */
const DIP = 0.1;
/** Radians the view tips when somebody in the air steers sideways. */
const TIP = 0.075;
const { clamp, lerp } = THREE.MathUtils;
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
  /**
   * What the owner's hands ask for, also while something carries the body: a ride decides for itself what to make of it.
   * `way` is where the legs would go in the place's own axes, at most 1 long. `hop` is the jump key going down, and not
   * still being held from before.
   */
  readonly wish = { ahead: 0, right: 0, run: false, jump: false, hop: false, way: new THREE.Vector3() };
  /** Seconds since the feet left the ground. */
  air = 0;
  size = 1;
  /** Sizes between the feet and whatever is under them. Infinity over nothing, and on a ride. */
  over = 0;
  /** Counts through a stride, for hands and footsteps. */
  stride = 0;
  /** Cleared at the start of every step. */
  readonly cues: BodyCue[] = [];
  /** Thrown by the place since the last step, which is when it is felt and heard. */
  private thrown: BodyCue | null = null;
  /** Where it last stood on something. */
  readonly safe = new THREE.Vector3();
  /** Times it had to be put back after falling out of the world. A place that ever does this is broken. */
  rescues = 0;
  /** Times a ride started too far away to take hold of them, and they were simply put on it. */
  cuts = 0;
  /** How far moving ground and rides have carried it since it was put down. */
  readonly carried = new THREE.Vector3();
  /** What it stands on, when that is a solid. */
  on: Solid | null = null;
  /** What it stands on is made of, or did last. */
  footing: Footing = 'floor';
  mode: NonNullable<Venue['mode']> = 'walk';

  /** 0 to 1, how far down they are on their heels, sliding. */
  sliding = 0;

  private rise = 0;
  /** Metres a second over the ground that the legs make. Only on foot. */
  private readonly legs = new THREE.Vector3();
  /** What is left over from a throw, a shove or a jump. In the air it is all there is. */
  private readonly push = new THREE.Vector3();
  /** What the floor under them does. */
  private readonly floor = new THREE.Vector3();
  /** What the floor did that they jumped off. In the air they steer against that, or they would drop behind a train at once. */
  private readonly left = new THREE.Vector3();
  private readonly glide = new THREE.Vector3();
  private readonly wall = { x: 0, z: 0, ago: Infinity };
  private touched: Solid | null = null;
  private pressing = false;
  /** Seconds since the jump key went down, until something came of it. */
  private asked = Infinity;
  /** They left the ground by a jump of their own, or by running off an edge, and not because something threw them. */
  private leapt = false;
  private slipped = false;
  private kicks = 0;
  private steep = 0;
  private climb = 0;
  /** How much of a hard landing is still in the legs. */
  private heavy = 0;
  /** Seconds into a roll. */
  private rolled = Infinity;
  private rollSide = 1;
  private facing = 0;
  private turn = 0;
  private bumped = -Infinity;
  private readonly holding = new THREE.Vector3();
  /** How far from the ride they were when it took hold of them, and how long ago that was. */
  private readonly short = new THREE.Vector3();
  private caught = Infinity;
  /** In a new place since the last step. */
  private fresh = false;
  private grip = 0;
  /** Share of the office's gravity that pulls them down on foot here. */
  private weight = 1;
  private held = false;
  /** On a ride until the last step, however they came off it. */
  private rode = false;
  private under = Number.NaN;
  private lift = 0;
  private bob = 0;
  private smooth = 0;
  /** How far the eyes still are to the side of the feet. */
  private readonly aside = new THREE.Vector3();
  /** Metres the ground under them has come up this frame, and as much of that as it did the frame before as well. */
  private rose = 0;
  private heaved = 0;
  /** Metres a second they were on their way down a moment ago. */
  private sinks = 0;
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
    this.sliding = this.kicks = this.steep = this.climb = this.heavy = this.turn = this.rose = this.heaved = this.sinks = 0;
    this.asked = this.rolled = this.wall.ago = Infinity;
    this.leapt = this.slipped = false;
    this.facing = yaw;
    this.under = Number.NaN;
    this.held = this.rode = false;
    this.thrown = null;
    this.caught = Infinity;
    this.grounded = true;
    this.legs.set(0, 0, 0);
    this.floor.set(0, 0, 0);
    this.left.set(0, 0, 0);
    this.push.set(0, 0, 0);
    this.glide.set(0, 0, 0);
    this.velocity.set(0, 0, 0);
    this.carried.set(0, 0, 0);
    this.aside.set(0, 0, 0);
    this.dip.reset();
  }

  /** Move to the same spot in another place's metres, keeping every bit of speed. */
  shift(to: THREE.Matrix4, turn: number, scale: number) {
    this.pos.applyMatrix4(to);
    this.safe.applyMatrix4(to);
    this.holding.applyMatrix4(to);
    this.yaw += turn;
    this.facing += turn;
    this.wall.ago = Infinity;
    // The next place has its own ride, and they are never quite where it starts.
    this.caught = Infinity;
    this.fresh = true;
    for (const speed of [this.legs, this.floor, this.left, this.push, this.glide, this.velocity, this.carried, this.aside]) speed.applyAxisAngle(UP, turn).multiplyScalar(scale);
    this.rise *= scale;
    this.climb *= scale;
    this.rose *= scale;
    this.sinks *= scale;
    this.smooth *= scale;
    this.size *= scale;
    this.under = Number.NaN;
  }

  /** Throws the body, whatever it was doing. Metres a second. */
  launch(x: number, y: number, z: number) {
    const calm = this.soft ? 0.45 : 1;
    this.leave();
    this.push.set(x, 0, z).multiplyScalar(calm);
    this.glide.set(x, y, z).multiplyScalar(calm);
    this.rise = y * Math.sqrt(calm);
    this.kicks = 0;
    this.held = false;
    this.under = Number.NaN;
    this.thrown = { kind: 'launch', strength: Math.hypot(x, y, z) / this.size };
  }

  /**
   * Throws the body so that it comes down at `to`, rising `high` metres above the higher of the two ends on the way. For
   * places on foot. Whoever steers on the way lands somewhere else.
   */
  lob(to: THREE.Vector3, high = 2 * this.size) {
    const { pos } = this;
    const pull = GRAVITY * this.weight * this.size;
    const top = Math.max(pos.y, to.y) + high * (this.soft ? 0.5 : 1);
    const up = Math.sqrt(2 * pull * (top - pos.y));
    const time = up / pull + Math.sqrt((2 * (top - to.y)) / pull);
    // What the air takes off them by the time they are down.
    const share = AIR / (1 - Math.exp(-AIR * time));
    const [x, z] = [(to.x - pos.x) * share, (to.z - pos.z) * share];
    this.launch(0, 0, 0);
    this.push.set(x, 0, z);
    this.glide.set(x, up, z);
    this.rise = up;
    this.thrown = { kind: 'launch', strength: Math.hypot(x, up, z) / this.size };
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
    if (this.thrown) this.cues.push(this.thrown);
    this.thrown = null;
    this.clock += dt;
    const mode = venue.mode ?? 'walk';
    if (mode !== this.mode && this.mode === 'walk') {
      this.push.add(this.legs);
      this.legs.set(0, 0, 0);
      this.glide.copy(this.push).setY(this.rise);
    }
    this.mode = mode;
    this.asked = input.jump && !this.pressing ? 0 : this.asked + dt;
    this.wish.hop = input.jump && !this.pressing;
    this.pressing = input.jump;
    this.wall.ago += dt;
    const size = venue.size ?? 1;
    this.size = size;
    if (this.fresh) this.arrive(venue);
    this.before.copy(this.pos);
    const wanted = Math.hypot(input.ahead, input.right);
    this.wish.ahead = input.ahead;
    this.wish.right = input.right;
    this.wish.run = input.run;
    this.wish.jump = input.jump;
    this.moving = wanted > 0;
    this.running = this.moving && input.run;
    const [s, c, share] = [Math.sin(this.yaw), Math.cos(this.yaw), 1 / Math.max(1, wanted)];
    this.wish.way.set(input.right * c - input.ahead * s, 0, -input.right * s - input.ahead * c).multiplyScalar(share);
    if (this.grip > 0) this.ride(dt);
    else {
      if (this.held) {
        // Off the ride with whatever speed it had.
        this.held = false;
        this.leave();
        this.push.set(this.velocity.x, 0, this.velocity.z);
        this.glide.copy(this.velocity);
        this.rise = this.velocity.y;
      }
      sent.copy(this.push);
      if (this.mode === 'fly') this.fly(dt, input, venue, wanted);
      else if (this.mode === 'fall') this.fall(dt, input, venue);
      else this.walk(dt, input, venue);
      if (this.rode) this.clamber(dt);
    }
    this.fence(dt, venue);
    if (venue.keep) {
      const { x, z } = this.pos;
      venue.keep(this.pos);
      if (!this.held) this.stop(x - this.pos.x, z - this.pos.z);
    }
    // The fence and a place's own boundary can push them across a stair. Measure lift at the same spot next frame.
    if (this.mode === 'walk' && !this.held) {
      under(venue, this.pos.x, this.pos.z, this.pos.y, size, this.foot, HEAVE);
      this.under = this.foot.y;
    }
    if (this.pos.y < this.safe.y - LOST * size && venue.ground(this.pos.x, this.pos.z, this.pos.y) === -Infinity && this.mode === 'walk') this.rescue();
    if (!this.grounded) this.on = null;
    else this.footing = this.on?.footing ?? venue.footing ?? 'floor';
    this.over = this.grounded ? 0 : this.held || !Number.isFinite(this.foot.y) ? Infinity : (this.pos.y - this.foot.y) / size;
    this.velocity.copy(this.pos).sub(this.before).divideScalar(dt);
    this.grip = 0;
    this.air = this.grounded ? 0 : this.air + dt;
    this.sway(dt, input, venue);
  }

  /** Two places were joined where the owner stood a moment ago, and they may have come up or down since. On foot they arrive on the ground. */
  private arrive(venue: Venue) {
    this.fresh = false;
    this.on = null;
    if (!this.grounded || this.mode !== 'walk' || this.grip > 0) return;
    const { y } = under(venue, this.pos.x, this.pos.z, this.pos.y, this.size, this.foot, HEAVE);
    if (Math.abs(y - this.pos.y) > HEAVE * this.size) return;
    this.smooth += this.pos.y - y;
    this.pos.y = y;
  }

  /** Nobody falls out of the world: back to the last thing they stood on, dropping in from just above it. */
  private rescue() {
    this.rescues++;
    this.pos.copy(this.safe).y += 2.2 * this.size;
    this.before.copy(this.pos);
    this.rise = 0;
    this.legs.set(0, 0, 0);
    this.push.set(0, 0, 0);
  }

  private ride(dt: number) {
    this.carried.sub(this.pos);
    if (this.grip < 1) {
      this.caught = Infinity;
      this.pos.lerp(this.holding, settle(dt, 4 + 14 * this.grip));
    } else {
      if (!this.held || this.caught === Infinity) {
        // They were going somewhere, and would stand still for a frame if they were caught right where they are.
        this.short.copy(this.pos).addScaledVector(this.velocity, dt).sub(this.holding);
        if (this.short.length() > REACH * this.size) {
          this.cuts++;
          // How far a cut takes them is not a speed.
          this.carried.add(this.pos).sub(this.holding);
          this.before.copy(this.holding);
          this.short.set(0, 0, 0);
        }
        this.caught = 0;
      }
      this.caught += dt;
      const k = CATCH * this.caught;
      this.pos.copy(this.holding).addScaledVector(this.short, (1 + k) * Math.exp(-k));
    }
    this.carried.add(this.pos);
    this.held = this.rode = true;
    this.grounded = false;
    this.legs.set(0, 0, 0);
    this.rise = 0;
    this.under = Number.NaN;
  }

  /** A ride goes through things. Whoever lets go inside one is put out at its side at once, and the eyes glide there. */
  private clamber(dt: number) {
    this.rode = false;
    aim.copy(this.pos).sub(this.before).addScaledVector(sent, -dt).setY(0);
    if (aim.length() < 0.3 * this.size) return;
    this.aside.sub(aim);
    // How far they are put out is not a speed.
    this.before.add(aim);
  }

  /** Off the ground, with the speed of the legs and of whatever they stood on. */
  private leave(how: 'jump' | 'edge' | 'thrown' = 'thrown') {
    if (this.grounded) this.push.add(this.legs).add(this.floor);
    this.left.copy(how === 'thrown' ? NOWHERE : this.floor);
    this.legs.set(0, 0, 0);
    this.floor.set(0, 0, 0);
    this.grounded = false;
    this.leapt = how === 'jump';
    this.slipped = how === 'edge';
    this.lift = this.climb = 0;
  }

  /** Takes away the speed that goes a certain way, because there is something there. Says how much it was. */
  private stop(x: number, z: number, back = 0): number {
    const far = Math.hypot(x, z);
    if (far < 1e-9 * this.size) return 0;
    const [nx, nz] = [x / far, z / far];
    const own = Math.max(0, this.legs.x * nx + this.legs.z * nz);
    const thrown = Math.max(0, this.push.x * nx + this.push.z * nz);
    this.legs.x -= nx * own;
    this.legs.z -= nz * own;
    this.push.x -= nx * (thrown + back * (own + thrown));
    this.push.z -= nz * (thrown + back * (own + thrown));
    return own + thrown;
  }

  /** Up against something, by this many metres a second. */
  private meet(x: number, z: number, solid: Solid | null) {
    const lost = Math.hypot(x, z);
    if (lost < 0.05 * this.size) return;
    const into = Math.max(0, ((this.legs.x + this.push.x) * x + (this.legs.z + this.push.z) * z) / lost) / this.size;
    const back = solid && !this.grounded ? (solid.bounce ?? (into > THROWN ? 0.35 : 0)) * (this.soft ? 0.5 : 1) : 0;
    this.stop(x, z, back);
    if (!solid || into <= 0) return;
    Object.assign(this.wall, { x: -x / lost, z: -z / lost, ago: 0 });
    if (into < 5.5 || this.clock - this.bumped < 0.3) return;
    this.bumped = this.clock;
    this.cues.push(solid.bounce && back ? { kind: 'bounce', strength: into } : { kind: 'bump', strength: Math.min(1.2, into / 13) });
    if (into > THROWN) this.shake(Math.min(0.5, into / 60));
  }

  private walk(dt: number, input: Input, venue: Venue) {
    const { size } = this;
    const gravity = GRAVITY * (venue.gravity ?? 1) * size;
    this.weight = venue.gravity ?? 1;
    const top = (input.run ? RUN : WALK) * (venue.pace ?? 1) * size;
    const slick = clamp((this.on ? (this.on.slick ?? venue.slick) : venue.slick) ?? 0, 0, 1);

    // Ground that comes up under the feet lifts them, and throws them when it stops.
    under(venue, this.pos.x, this.pos.z, this.pos.y, size, this.foot, HEAVE);
    const here = this.foot.y;
    const rose = Number.isFinite(here) && Number.isFinite(this.under) ? here - this.under : 0;
    this.sinks = Math.max(0, -this.velocity.y, this.sinks - SETTLES * size * dt);
    this.heaved = Math.max(0, Math.min(rose, this.rose));
    this.rose = rose;
    if (this.grounded && Number.isFinite(here) && Number.isFinite(this.under)) {
      const speed = (here - this.under) / dt;
      // A smooth crest slows down faster than a body can long before it falls away, and the feet leave it there.
      if (this.lift > 3 * size && speed < this.lift - gravity * dt * 1.5) {
        this.rise = Math.min(this.lift, 26 * size) * (this.soft ? 0.5 : 1);
        this.leave();
        this.cues.push({ kind: 'launch', strength: this.rise / size });
      } else if (here > this.pos.y - 1e-4 * size) {
        this.lift = speed;
        this.pos.y = here;
        this.carried.y += here - this.under;
      } else if (speed < 0 && (!this.on?.moves || this.on === this.foot.on) && this.under - here <= Math.max(STEP, GIVES * dt) * size && this.pos.y - here <= (Math.max(STEP, GIVES * dt) + 0.05) * size) {
        // Ground that gives way takes the eyes down with it. If it is gone from one frame to the next it was a stair, and they glide.
        const gone = this.under - here - this.sinks * dt;
        if (gone > 0.06 * size) this.smooth += gone;
        this.pos.y += here - this.under;
        this.carried.y += here - this.under;
        this.lift = 0;
      }
    }
    if (this.grounded) this.tread(dt, top, slick, gravity, venue);
    else this.steer(dt, top);
    const { x, y, z } = this.pos;
    const vx = this.legs.x + this.push.x + this.floor.x + (venue.drift?.x ?? 0);
    const vz = this.legs.z + this.push.z + this.floor.z + (venue.drift?.z ?? 0);
    const steps = Math.min(8, Math.max(1, Math.ceil((Math.hypot(vx, vz) * dt) / (0.22 * size))));
    this.touched = null;
    // On the way up they are over a slope by the end of a frame that they would run into at the start of it.
    const rising = this.grounded ? 0 : Math.max(0, this.rise * dt);
    for (let i = 0; i < steps; i++) this.advance((vx * dt) / steps, (vz * dt) / steps, venue, rising);
    this.meet(vx - (this.pos.x - x) / dt, vz - (this.pos.z - z) / dt, this.touched);

    under(venue, this.pos.x, this.pos.z, this.pos.y, size, this.foot);
    let ground = this.foot.y;
    // The feet already climbed the stair this frame. A jump off its top starts there, not another stride above it.
    const climbed = this.grounded && this.pos.y > y + 0.06 * size;
    const jumped = this.jump(venue);
    if (!jumped && this.grounded && ground < this.pos.y && this.pos.y - ground <= (STEP + 0.05) * size) {
      const down = this.pos.y - ground;
      if (down > 0.06 * size) this.smooth += down;
      this.pos.y = ground;
      this.rise = 0;
    }
    if (this.grounded) this.follow(dt, slick, gravity, Math.hypot(this.pos.x - x, this.pos.z - z));
    if (!this.grounded || ground < this.pos.y - 1e-3 * size) {
      // Letting go of the key on the way up makes it a small jump.
      const pull = gravity * (this.leapt && this.rise > 0 && !input.jump ? 2 : 1);
      const flight = jumped && climbed ? 0 : dt;
      this.pos.y += this.rise * flight - 0.5 * pull * flight * flight;
      this.rise = Math.max(this.rise - pull * flight, -1.3 * TERMINAL * size);
      // Only what was over the head before: something that slides in at the side of it pushes them out sideways instead.
      const low = overhead(venue, this.pos.x, this.pos.z, this.before.y + (HEIGHT - 0.4) * size, size);
      if (this.pos.y + HEIGHT * size > low && this.rise > 0) {
        this.pos.y = low - HEIGHT * size;
        this.rise = 0;
        this.cues.push({ kind: 'bump', strength: 1 });
      }
      if (this.grounded && this.pos.y > ground + 0.02 * size) this.leave('edge');
    }
    if (venue.impact && !this.grounded && !this.foot.on && this.rise < 0 && this.pos.y <= ground) {
      const left = Math.min(dt, (ground - this.pos.y) / -this.rise);
      venue.impact(this.pos, -this.rise / size, left);
      ground = venue.ground(this.pos.x, this.pos.z, this.pos.y);
    }
    if (!(climbed && jumped)) this.land(ground, venue);
    const pace = this.legs.length() / size;
    const walking = this.moving && this.grounded && this.sliding < 0.5 && pace > 0.5;
    const was = Math.floor(this.stride / Math.PI);
    this.stride += walking ? dt * (5 + 1.2 * Math.min(pace, 9)) : 0;
    if (walking && Math.floor(this.stride / Math.PI) !== was) this.cues.push({ kind: 'step', strength: input.run ? 1 : 0.6 });
  }

  /** What the legs and the floor make of a frame on foot. */
  private tread(dt: number, top: number, slick: number, gravity: number, venue: Venue) {
    const { way } = this.wish;
    const dry = 1 - 0.94 * slick;
    // Uphill is a little slower, down a little faster, and a hard landing has to be stood up from.
    aim.copy(way).multiplyScalar(top * clamp(1 - 0.2 * this.steep, 0.82, 1.12) * (1 - this.heavy));
    this.legs.lerp(aim, settle(dt, (this.moving ? START : STOP) * dry));
    this.push.multiplyScalar(Math.exp(-dt * lerp(7, 0.25, slick)));
    if (slick > 0) {
      const { x, y, z } = this.pos;
      const e = 0.25 * this.size;
      const gx = (venue.ground(x + e, z, y) - venue.ground(x - e, z, y)) / (2 * e);
      const gz = (venue.ground(x, z + e, y) - venue.ground(x, z - e, y)) / (2 * e);
      const pull = (gravity * slick * dt) / (1 + gx * gx + gz * gz);
      if (Number.isFinite(pull) && !this.on) {
        this.push.x -= gx * pull;
        this.push.z -= gz * pull;
      }
    } else if (this.push.lengthSq() < 1e-4 * this.size * this.size) this.push.set(0, 0, 0);
    this.flow(this.on);
    this.carried.addScaledVector(this.floor, dt);
  }

  /** How fast the floor goes that they stand on. */
  private flow(on: Solid | null) {
    this.floor.set(0, 0, 0);
    if (!on) return;
    const { moves, turns = 0 } = on;
    if (moves) this.floor.set(moves.x, 0, moves.z);
    this.floor.x += turns * (this.pos.z - on.z);
    this.floor.z -= turns * (this.pos.x - on.x);
  }

  /** Steering in the air bends the way they go and slows it, and never makes them faster than they could run. */
  private steer(dt: number, top: number) {
    const { push, left } = this;
    const { way } = this.wish;
    push.sub(left).multiplyScalar(Math.exp(-dt * (this.leapt && !this.moving ? 2.2 : AIR)));
    if (this.moving) {
      const share = way.length();
      const [nx, nz] = [way.x / share, way.z / share];
      const along = push.x * nx + push.z * nz;
      const across = Math.exp(-dt * 2.5);
      const more = along < top * share ? Math.min(top * share - along, STEER * this.size * dt) : 0;
      push.set((push.x - nx * along) * across + nx * (along + more), 0, (push.z - nz * along) * across + nz * (along + more));
    }
    push.add(left);
  }

  /** Whether they jump now: off the ground, off an edge they have only just run over, or off a wall. */
  private jump(venue: Venue): boolean {
    const { size, wall } = this;
    const up = JUMP_V * size * (venue.jump ?? 1);
    // Whatever has hold of the feet keeps them, or a held key would let go of ground that sinks.
    if (this.grounded && up <= 0) return false;
    const late = this.slipped && this.air < LATE && this.asked < LATE;
    if (this.grounded ? this.pressing || this.asked < EARLY : late) {
      const lifted = Math.max(0, Math.min(this.lift, 12 * size)) * 0.6;
      this.leave('jump');
      this.rise = up + lifted;
    } else if (!this.grounded && wall.ago < KICK && this.asked < EARLY && this.kicks < KICKS) {
      this.stop(-wall.x, -wall.z);
      this.push.x += wall.x * 4.8 * size;
      this.push.z += wall.z * 4.8 * size;
      this.rise = Math.max(this.rise, Math.min(up, JUMP_V * size) * (0.92 - 0.17 * this.kicks));
      this.leapt = true;
      this.kicks++;
      wall.ago = Infinity;
    } else return false;
    this.asked = Infinity;
    this.cues.push({ kind: 'jump', strength: 1 });
    return true;
  }

  /** How steep the way is under the feet, and off the lip of a slide. */
  private follow(dt: number, slick: number, gravity: number, gone: number) {
    const climb = (this.pos.y - this.before.y) / dt;
    if (slick > 0.3 && this.climb > 2.5 * this.size && climb < this.climb - Math.max(3 * gravity * dt, this.size)) {
      const { climb: rise } = this;
      this.leave();
      this.rise = rise;
      this.cues.push({ kind: 'launch', strength: rise / this.size });
      return;
    }
    this.climb = climb;
    this.steep += ((gone > 0.5 * this.size * dt ? clamp((climb * dt) / gone, -1, 1) : 0) - this.steep) * settle(dt, 10);
  }

  /** Down onto something, unless they are still above it. `skimming` was down there already. */
  private land(ground: number, venue: Venue, skimming = this.grounded) {
    if (this.pos.y > ground) return;
    const { size } = this;
    const hit = -this.rise / size;
    if (!skimming) {
      const spring = (this.foot.on ? this.foot.on.bounce : venue.bounce) ?? 0;
      const back = hit * spring * (this.soft ? 0.5 : 1);
      if (back > 2) {
        const up = this.pressing ? Math.max(back, JUMP_V) * 1.18 : back;
        this.pos.y = ground;
        this.rise = Math.min(up, 26) * size;
        this.glide.y = this.rise;
        this.leapt = this.slipped = false;
        this.kicks = 0;
        this.asked = Infinity;
        this.cues.push({ kind: 'bounce', strength: hit });
        return;
      }
      this.cues.push({ kind: 'land', strength: hit });
      if (hit > 3 && !this.soft) this.dip.velocity -= Math.min(2.2, hit * DIP);
      if (hit > HARD && !this.soft) {
        if (this.moving || this.push.length() > 3 * size) {
          this.rolled = 0;
          this.rollSide = this.push.x * Math.cos(this.yaw) - this.push.z * Math.sin(this.yaw) < 0 ? 1 : -1;
        } else this.heavy = Math.min(0.8, 0.25 + (hit - HARD) / 16);
      }
      if (this.mode === 'walk') {
        // As much of it as legs can run stays in the legs. The rest is a skid.
        this.flow(this.foot.on);
        this.push.sub(this.floor);
        this.legs.copy(this.push).clampLength(0, RUN * (venue.pace ?? 1) * size);
        this.push.sub(this.legs);
      }
    }
    // Somebody put down inside a hill comes up through it, and not in one frame.
    if (this.grounded) this.smooth -= Math.min(1.2 * size, ground - this.pos.y);
    // Whoever comes down just under an edge is put up on it, and the eyes glide there. Ground that is on its way up takes them along.
    else if (!skimming) this.smooth -= clamp(ground - this.before.y - this.heaved, 0, 1.2 * size);
    this.pos.y = ground;
    this.rise = 0;
    this.kicks = 0;
    this.grounded = true;
    this.on = this.foot.on;
    this.safe.copy(this.pos);
  }

  /** One short step across the ground: up a stair, round a post, never up a wall or off the edge of the world. */
  private advance(dx: number, dz: number, venue: Venue, rising: number) {
    const { size } = this;
    const free = (x: number, z: number) => {
      under(venue, x, z, this.pos.y, size, this.foot);
      if (this.foot.y === -Infinity) return venue.edge === 'fall';
      return this.foot.y - this.pos.y - rising <= (STEP + 1e-3) * size;
    };
    const { x, z } = this.pos;
    let [nx, nz] = [x + dx, z + dz];
    if (!free(nx, nz)) {
      if (free(nx, z)) nz = z;
      else if (free(x, nz)) nx = x;
      else [nx, nz] = [x, z];
    }
    if (!this.grounded) this.duck(nx, nz, venue);
    const out = clear(venue, nx, nz, this.pos.y, HEIGHT * size, size);
    if (out.on) this.touched = out.on;
    if (!out.touched || free(out.x, out.z)) {
      nx = out.x;
      nz = out.z;
    } else [nx, nz] = [x, z];
    this.pos.x = nx;
    this.pos.z = nz;
    if (!this.grounded) return;
    under(venue, nx, nz, this.pos.y, size, this.foot);
    const up = this.foot.y - this.pos.y;
    if (up <= 0 || up > (STEP + 1e-3) * size) return;
    // A slope is followed as it is; a stair is climbed smoothly.
    if (up > 0.06 * size) this.smooth -= up;
    this.pos.y = this.foot.y;
  }

  /** In the air, whatever they are a little way into with their head sends them down, unless it is nearer to go out at its side. */
  private duck(x: number, z: number, venue: Venue) {
    const { pos, size } = this;
    const lid = overhead(venue, x, z, pos.y + (HEIGHT - 0.4) * size, size) - (HEIGHT + 1e-3) * size;
    const deep = pos.y - lid;
    if (deep <= 0) return;
    const out = clear(venue, x, z, pos.y, HEIGHT * size, size);
    if (Math.hypot(out.x - x, out.z - z) <= deep || under(venue, x, z, pos.y, size, this.foot).y > lid) return;
    pos.y = lid;
    this.rise = Math.min(this.rise, 0);
  }

  private fly(dt: number, input: Input, venue: Venue, wanted: number) {
    const steep = input.ahead > 0 ? -Math.sin(this.pitch) : 0;
    const top = (input.run ? DASH : FLY) * (venue.pace ?? 1) * this.size * (1 + (steep > 0 ? 0.8 : 0.25) * steep);
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    const level = Math.cos(this.pitch);
    const k = wanted ? top / Math.max(1, wanted) : 0;
    aim.set(input.right * c - input.ahead * s * level, input.ahead * Math.sin(this.pitch), -input.right * s - input.ahead * c * level).multiplyScalar(k);
    aim.y += (Number(input.jump) - Number(input.down)) * top * 0.7;
    const { glide } = this;
    const [was, want] = [glide.length(), aim.length()];
    glide.lerp(aim, settle(dt, want > 0 ? 2.6 : 1.1));
    if (want > 0 && was > want) {
      // Speed won in a dive lasts a while once they level out, as long as they carry on the same way.
      const now = glide.length();
      const kept = want + (was - want) * Math.exp(-0.8 * dt);
      const same = Math.max(0, glide.dot(aim) / Math.max(1e-9, now * want));
      glide.setLength(lerp(now, Math.max(now, kept), same));
    }
    this.float(dt, glide, venue);
  }

  private fall(dt: number, input: Input, venue: Venue) {
    const gravity = GRAVITY * (venue.gravity ?? 1) * this.size;
    // Arms in and head first, or spread out flat.
    const [drop, across] = input.run ? [1.35, 1.25] : input.jump ? [0.55, 1.15] : [1, 1];
    aim.copy(this.wish.way).multiplyScalar(SLIP * across * (venue.pace ?? 1) * this.size);
    this.push.lerp(aim, settle(dt, 2.4));
    const limit = TERMINAL * this.size * Math.sqrt(venue.gravity ?? 1) * drop;
    this.rise = Math.max(this.rise - gravity * drop * dt, this.rise < -limit ? Math.min(-limit, this.rise * Math.exp(-dt * 2)) : -limit);
    this.glide.set(this.push.x, this.rise, this.push.z);
    this.float(dt, this.glide, venue);
  }

  /** Through the air at a speed, round what is solid and down onto what is under it. */
  private float(dt: number, speed: THREE.Vector3, venue: Venue) {
    const { drift } = venue;
    const { size } = this;
    this.heaved = this.rose = this.sinks = 0;
    this.rise = speed.y;
    this.push.set(speed.x, 0, speed.z);
    this.pos.addScaledVector(speed, dt);
    if (drift) {
      this.pos.addScaledVector(drift, dt);
      this.carried.addScaledVector(drift, dt);
    }
    const { x, z } = this.pos;
    // At this speed they are well below a roof one frame after being above it, and still came down on it, not into its side.
    under(venue, x, z, Math.max(this.pos.y, this.before.y), size, this.foot);
    const roof = this.foot.on ? this.foot.y : -Infinity;
    if (roof < this.pos.y) this.duck(x, z, venue);
    const out = clear(venue, x, z, Math.max(this.pos.y, roof), HEIGHT * size, size);
    this.pos.x = out.x;
    this.pos.z = out.z;
    const skimming = this.grounded;
    this.grounded = false;
    this.under = Number.NaN;
    this.meet((x - out.x) / dt, (z - out.z) / dt, out.on);
    const [low, high] = venue.between ?? [-Infinity, Infinity];
    this.pos.y = clamp(this.pos.y, low, high);
    under(venue, this.pos.x, this.pos.z, Math.max(this.pos.y, this.before.y), size, this.foot);
    if (this.pos.y <= this.foot.y) this.land(this.foot.y, venue, skimming);
    speed.set(this.push.x, this.rise, this.push.z);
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
    this.stop(dx, dz);
    const x = bounds.x + (dx / away) * to;
    const z = bounds.z + (dz / away) * to;
    // Never up against a wall and into it: there they simply stop.
    under(venue, x, z, this.pos.y, this.size, this.foot, Infinity);
    const stopped = (this.grounded ? this.foot.y : venue.ground(x, z, this.pos.y)) - this.pos.y > STEP * this.size;
    this.pos.x = stopped ? this.before.x : x;
    this.pos.z = stopped ? this.before.z : z;
    if (!this.grounded) return;
    // Down a stair and back again is up it again, or they would go down it once more every frame, and only the eyes up.
    if (stopped) under(venue, this.before.x, this.before.z, this.before.y, this.size, this.foot);
    const up = this.foot.y - this.pos.y;
    // A stair they are led up or down is a stair, not ground that moved under them.
    if (Math.abs(up) <= 0.06 * this.size || up < -STEP * this.size) return;
    this.smooth -= up;
    this.pos.y = this.foot.y;
  }

  private sway(dt: number, input: Input, venue: Venue) {
    const { lens = LENS, tip = this.mode === 'walk' ? 0 : TIP } = venue;
    const calm = this.soft ? 0 : 1;
    const fast = this.velocity.length() / this.size;
    const pace = this.legs.length() / this.size;
    const walking = this.grounded && this.mode === 'walk' && this.sliding < 0.5;
    this.bob += ((walking ? calm * Math.abs(Math.sin(this.stride)) * 0.035 * Math.min(1, pace / WALK) : 0) - this.bob) * settle(dt, 18);
    const most = AFTER * this.size * dt;
    this.smooth -= clamp(this.smooth * settle(dt, 16), -most, most);
    this.aside.multiplyScalar(1 - settle(dt, 9));
    this.dip.step(0, dt);
    this.knock *= Math.exp(-dt * 5);
    this.heavy *= Math.exp(-dt * 3.5);
    this.rolled += dt;
    const slick = (this.on ? (this.on.slick ?? venue.slick) : venue.slick) ?? 0;
    this.sliding += ((this.grounded && slick > 0.3 && fast > 2.5 ? 1 : 0) - this.sliding) * settle(dt, 7);
    this.widen += (calm * (clamp((fast - 5) * 0.9, 0, 3) + clamp((fast - 9) * 0.34, 0, 12)) - this.widen) * settle(dt, 3);
    this.lens += (lens - this.lens) * (this.lens ? settle(dt, 4) : 1);
    const turned = Math.atan2(Math.sin(this.yaw - this.facing), Math.cos(this.yaw - this.facing)) / dt;
    this.facing = this.yaw;
    this.turn += (clamp(turned, -4, 4) - this.turn) * settle(dt, 9);
    // They lean into a turn: a hint of it running, properly in the air.
    const lean = this.mode === 'fly' && !this.grounded ? 0.065 * Math.min(1, fast / FLY) : 0.011 * Math.min(1.5, fast / RUN);
    this.bank += (calm * (this.held ? 0 : this.turn * lean - input.right * tip) - this.bank) * settle(dt, 3.5);
  }

  /** How far through a roll, as something that goes from 0 up to 1 and back. */
  private get curled() {
    return this.rolled < ROLL ? Math.sin((Math.PI * this.rolled) / ROLL) : 0;
  }

  /** Where the eyes are, and what they do besides look. */
  see(camera: THREE.PerspectiveCamera) {
    this.eye(camera.position);
    const t = this.clock;
    const a = this.knock * 0.012;
    const { curled } = this;
    camera.rotation.set(
      clamp(this.pitch - 0.26 * curled, -1.56, 1.56) + a * (Math.sin(t * 61) + 0.6 * Math.sin(t * 113 + 1)),
      this.yaw + a * (Math.sin(t * 73 + 2) + 0.6 * Math.sin(t * 137)),
      this.bank + 0.15 * this.rollSide * curled + a * 0.8 * Math.sin(t * 97 + 3),
      'YXZ',
    );
    // Vertical at 16:10, and wider below that so a narrow window still shows the sides.
    const tall = Math.tan(THREE.MathUtils.degToRad((this.lens || LENS) + this.widen) / 2) * Math.max(1, 1.2 / camera.aspect);
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(tall));
  }

  eye(out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.pos.x + this.aside.x, this.pos.y + (EYE_HEIGHT + this.bob + this.dip.value - 0.6 * this.curled - 0.45 * this.sliding * (1 - this.curled)) * this.size + this.smooth, this.pos.z + this.aside.z);
  }
}
const UP = new THREE.Vector3(0, 1, 0);
const aim = new THREE.Vector3();
const sent = new THREE.Vector3();
const NOWHERE = new THREE.Vector3();
