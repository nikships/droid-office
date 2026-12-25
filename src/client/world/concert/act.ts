import * as THREE from 'three';
import type { Look as Avatar } from '../../../shared/avatar';
import type { Sound } from '../../sound/concert/kinds';
import type { Collider } from '../office';
import type { Remaster } from '../remaster';
import type { Sky } from '../sky';
import type { Owner } from './owner';
import type { Prompt } from './prompt';
import type { Cue } from './score';
import type { Arrival, Gate, Spot as Doorstep } from './seam';
import type { Venue } from './venue';

/** What can be heard over the song: the owner's own body and hands, and the big moments of each place. */
export type { Sound };
/** What the owner's hands are doing. 'free' is walking about, as in the office. */
export type Grip = 'free' | 'fly' | 'fall' | 'hang' | 'hold' | 'steer' | 'push';
/** Something real for the hands to be on. They stay on it wherever the owner looks, and let go when it is out of reach. */
export type Handle = {
  grip: Extract<Grip, 'hang' | 'hold' | 'steer' | 'push'>;
  /** Midway between the hands, in the place's own metres. The hub, for a wheel. */
  at: THREE.Vector3;
  /** The way somebody faces who has hold of it, as the owner's yaw is. */
  yaw: number;
  /** Between the hands, in the owner's sizes: 0.36 unless given. */
  apart?: number;
  /** How far a wheel is turned, in radians, clockwise. */
  roll?: number;
  /**
   * For 'hold': a rope or a post for each hand, instead of one rail across. When it leans, the way up it. With `apart`
   * under 0.15 it is a single rope, one hand over the other.
   */
  upright?: boolean | THREE.Vector3;
  /** A click works the thing itself, a stamp or a lever, so the hands go with it and do not reach out. */
  works?: boolean;
  /** Only this hand is on it, right at `at`, and the other does what it did. */
  hand?: 'left' | 'right';
};

/**
 * What there is of the owner when they look down. Left out, their legs do what the body does: walk, tuck up on a jump,
 * trail behind in flight, stand on whatever carries them.
 */
export type Self = {
  /** 'sit' has their feet out in front, 'hang' has them swinging, and 'away' is for wherever there is something else to see. */
  pose?: 'free' | 'sit' | 'hang' | 'away';
  /** For 'sit', where their soles would be if they sat up straight, while they lean out of the seat. */
  seat?: THREE.Vector3;
  /** False where the ground answers a landing in its own way, and no dust should fly. */
  dust?: boolean;
};

/** A place kept for one of the owner's friends: a seat on a ride, a spot on a stage. */
export type Spot = {
  at: THREE.Vector3;
  /** The way they face, as the owner's yaw is. */
  yaw: number;
  /** Against their size in the office. The owner's own unless given. */
  size?: number;
  /** 0 still running along with the owner, 1 there. Ramp it, and they get in and out by themselves. 1 unless given. */
  settled?: number;
  /** How much of their name shows over them, for somebody who is hiding or has something behind them worth seeing. 1 unless given. */
  named?: number;
  /**
   * 'stand' dances, 'sit' is on something with their feet off the ground, 'floor' cross-legged on the ground, 'lie' on their back on it, 'hang' has both hands on something overhead, 'hold' on something in front. 'cling' has them on
   * whatever is at `at`, with the rest streaming out behind like a flag. 'kneel' is on one knee before somebody, a hand on their heart.
   */
  pose?: 'stand' | 'sit' | 'floor' | 'lie' | 'hang' | 'hold' | 'cling' | 'fly' | 'kneel';
  /** For 'cling': how far their feet are thrown up above level, in radians. For 'lie': how far they have rolled over, to the left. For 'kneel': how low they bow their head, 0 to 1. */
  tip?: number;
};

export type Host = {
  renderer: THREE.WebGLRenderer;
  remaster: Remaster;
  /** Active pixels for sizing particles and choosing mips, not the plate's allocation or the packed page. */
  readonly plateHeight: number;
  /** The live office. Null on the preview stage. */
  office: { scene: THREE.Scene; sky: Sky; colliders: readonly Collider[] } | null;
  /** The owner's camera, for its aspect ratio. */
  camera: THREE.PerspectiveCamera;
  workers: readonly { name: string; color: string }[];
  /** The colour of the owner's own jumper, for what they see of it. */
  shirt?: string;
  /** Their skin and hair, for a place where somebody sees them from outside. */
  avatar?: Avatar;
  /** Plays a sound for something the owner just did. Call it from `play` and `press` only: `update` also runs in rehearsal. */
  sound(kind: Sound, strength?: number, at?: THREE.Vector3): void;
  /** Set while the show is rehearsed and a draw may leave things out. A picture painted once and kept has to be painted again after it. */
  readonly rehearsing?: boolean;
  /**
   * Paints a picture while a place is built, without holding up the office for its shaders or for the card. `run` is
   * called twice, the first time with nothing drawn, so it has to do the same thing both times and put back what it moved.
   */
  picture(run: () => void): Promise<void>;
  /** Only links the shaders of a picture, by painting it with nothing drawn: `await host.warm(() => paint(renderer).dispose())`. For one that is painted later on, or can be painted only once. */
  warm(run: () => void): Promise<void>;
};
/** What a show is given to be built with. The rest of `Host` is the director's own. */
export type Given = Omit<Host, 'rehearsing' | 'picture' | 'warm' | 'plateHeight'>;

/** The light of a place leaving it for one point, in eight waves, a beat apart. */
export type Ebb = {
  /** Where the light goes. */
  to: THREE.Vector3;
  /** The beat as it is there. Every wave has been further out first, `reach` metres for a whole beat. The last passes on beat -1. */
  beat: number;
  reach: number;
  /** What is left of the light, from before the first wave to after the last. */
  left: readonly number[];
  /** What the first wave throws on whatever it passes, and the last. */
  glow: readonly [THREE.Color, THREE.Color];
  /** What comes back from where it all went. */
  held: THREE.Color;
};

/** How the finished frame is graded. Acts may change it per frame. */
export type Look = {
  exposure: number;
  /** 0 leaves the office's own grade alone, 1 is the show's film curve. */
  film: number;
  bloom: number;
  bloomThreshold: number;
  /** Multiplies the frame; use for sunset warmth or moonlight. */
  tint: THREE.Color;
  saturation: number;
  vignette: number;
  grain: number;
  /** Pixels of red/blue split at the frame edge, on impacts only. */
  split: number;
  /** The light that falls on the owner's own hands, white for the office at noon. */
  hands: THREE.Color;
  /** What their hands and sleeves are made of here, null for what they always are. Made with the place, and raw, or its first picture has to wait for it to link. */
  handsOf: THREE.Material | null;
  ebb: Ebb | null;
};
export const look = (over: Partial<Look> = {}): Look => ({
  exposure: 1,
  film: 1,
  bloom: 0.5,
  bloomThreshold: 1,
  tint: new THREE.Color(1, 1, 1),
  saturation: 1.08,
  vignette: 0.28,
  grain: 0.035,
  split: 0,
  hands: new THREE.Color(1, 1, 1),
  handsOf: null,
  ebb: null,
  ...over,
});

/**
 * A place the owner walks into while the song plays. They look, move and act for themselves from the first beat to the
 * last: a place may carry their body or throw it, and never turns their head.
 */
export type Act = {
  id: string;
  scene: THREE.Scene;
  /** Can be drawn through a narrow, off-centre lens. Not for a scene that samples the full view, such as a mirror. */
  windowed?: boolean;
  /** A view to warm on one of the two full-size plates if this place opens the show. */
  preview?: { time: number; yaw: number };
  /** An unbroken box of depth-writing walls, floor and ceiling, while the place has one. */
  enclosure?(cue: Cue): THREE.Box3 | null;
  look: Look;
  /** Where somebody stands who comes from nowhere: the first frame of the show, or a jump in the set list. */
  spawn(cue: Cue): Arrival;
  /** Where somebody stands who comes out of the place before. Left out, `spawn`. */
  arrive?(cue: Cue, owner: Owner): Arrival;
  /** What the owner can stand on, swim through and bump into right now. Must not need `update` to have run. */
  venue(cue: Cue, owner: Owner): Venue;
  /** The thing worth looking at right now. Seams bring it to wherever the owner is looking. */
  focus(cue: Cue, out: THREE.Vector3, owner: Owner): THREE.Vector3;
  /** How many metres across it is, if it is big. The owner's friends keep all of it clear. */
  wide?(cue: Cue, owner: Owner): number;
  /** Runs once a frame while the owner is here, before their body moves: carry them, throw them, note what they set off. */
  play?(cue: Cue, owner: Owner, dt: number): void;
  /** A click. Return false to let them throw something instead. */
  press?(cue: Cue, owner: Owner): boolean;
  /** A few words on what a key or a click would do right now, or null. Also asked about a moment a little later, to see whether there is time to read them. */
  prompt?(cue: Cue, owner: Owner): Prompt | null;
  /** Set false where only the place's own prompts belong on screen. */
  hints?: boolean;
  /**
   * What their hands hold or do. Left out or null, they follow the body: 'free' on foot, 'fly' and 'fall' in the air.
   * Say where the thing is with a `Handle`, and the hands are on it.
   */
  grip?(cue: Cue, owner: Owner): Grip | Handle | null;
  /** What they see of themselves when they look down. */
  self?(cue: Cue, owner: Owner): Self | null;
  /**
   * Where the owner's friends are, when running along with them won't do: a spot each, in their order, null for whoever
   * still runs along, or 'away' while nobody can come. Left out, they find their own way on the ground of `venue`.
   */
  squad?(cue: Cue, owner: Owner): readonly (Spot | null)[] | 'away' | null;
  /** How much of the friend with this number has turned up: 0 not yet, 1 all of them. They spring up out of the ground. Left out, everybody is here. */
  joins?(cue: Cue, friend: number): number;
  /** The instant they are at, for a place that stops the clock: they stop with it, in the middle of a step. Left out, now. */
  instant?(cue: Cue): Cue;
  /**
   * Where a ride will have the soles of the owner's feet when their body crosses into the next place. Left out, they
   * are taken to go straight on at the speed they have.
   */
  leaves?(cue: Cue, owner: Owner): THREE.Vector3;
  /**
   * The spot here that the next place's arrival lies on, for a way out that moves: a door that comes to them. Asked every
   * frame until they cross, and the next place goes along with it. Where they are at that moment is where they arrive.
   */
  doorstep?(cue: Cue, owner: Owner): Doorstep;
  /** Reshapes the seam out of this place. `gate` arrives with the usual shape for `progress`, 0 to 1. */
  gate?(cue: Cue, owner: Owner, progress: number, gate: Gate): void;
  /** Pose everything for this instant, from the cue and the owner alone. No state may survive between calls. */
  update(cue: Cue, owner: Owner): void;
  /** Runs after the act's scene was drawn, to take guests back out of the live office. */
  drawn?(): void;
  dispose(): void;
};
export type MakeAct<K> = (kit: K) => Act | Promise<Act>;

/**
 * For a place in the live office, whose scene the rehearsal shares with the office itself: while the show is rehearsed,
 * nothing under `roots` is left out for being behind the camera, or it would be compiled in the middle of the song. Call
 * the answer from `update`.
 */
export function unculled(host: Host, ...roots: readonly THREE.Object3D[]): () => void {
  const culled: THREE.Object3D[] = [];
  for (const root of roots) root.traverse((node) => void (node.frustumCulled && culled.push(node)));
  let whole = false;
  return () => {
    if (whole === !!host.rehearsing) return;
    whole = !!host.rehearsing;
    for (const node of culled) node.frustumCulled = !whole;
  };
}

/** Release every geometry, material and texture under a root, except shared ones. */
export function release(root: THREE.Object3D, keep: ReadonlySet<unknown> = new Set()) {
  const found = new Set<{ dispose(): void }>();
  root.traverse((node) => {
    if (node instanceof THREE.InstancedMesh || node instanceof THREE.BatchedMesh || node instanceof THREE.Light) found.add(node);
    if (!(node instanceof THREE.Mesh || node instanceof THREE.Points || node instanceof THREE.Line || node instanceof THREE.Sprite)) return;
    found.add(node.geometry);
    for (const material of [node.material].flat() as THREE.Material[]) {
      found.add(material);
      const uniforms = (material as THREE.ShaderMaterial).uniforms ?? {};
      for (const value of [...Object.values(material), ...Object.values(uniforms).map((u) => u.value)]) if (value instanceof THREE.Texture) found.add(value);
    }
  });
  for (const item of found) if (!keep.has(item)) item.dispose();
  root.clear();
}
