import * as THREE from 'three';
import type { Remaster } from '../remaster';
import type { Sky } from '../sky';
import type { Colony } from './colony';
import type { Crowd } from './crowd';
import type { Performer } from './performer';
import type { Pyro } from './pyro';
import type { Cue } from './score';

/** Print colours of the record sleeve: wheat, poppy, two capsules and a white pill. */
export const PALETTE = {
  white: '#fff8ea',
  cream: '#f3e3c3',
  wheat: '#e2a94b',
  straw: '#b9782a',
  poppy: '#f0523a',
  red: '#c4141c',
  blue: '#12325f',
  sky: '#63b2dc',
  mint: '#9fd6bd',
  dusk: '#3a2350',
  ink: '#120d14',
  gold: '#ffc861',
  orange: '#ee6018',
} as const;

export type Host = {
  renderer: THREE.WebGLRenderer;
  remaster: Remaster;
  /** The live office. Null on the preview stage. */
  office: { scene: THREE.Scene; sky: Sky } | null;
  /** The owner's camera, for its aspect ratio and the pose the show leaves from. */
  camera: THREE.PerspectiveCamera;
  workers: readonly { name: string; color: string }[];
};

/** Things more than one act uses. Built once; the act being drawn adds the groups it wants. */
export type Kit = {
  host: Host;
  soft: boolean;
  colony: Colony;
  performer: Performer;
  crowd: Crowd;
  pyro: Pyro;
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
  ...over,
});

/** Where the owner may stand in "In the crowd" view. */
export type Standing = { position: THREE.Vector3; facing: THREE.Vector3; radius: number; gravity: number };

export type Act = {
  id: string;
  scene: THREE.Scene;
  look: Look;
  /** Pose everything for this instant. No state may survive between calls. */
  update(cue: Cue): void;
  /** Aim the camera. Aspect is already set; set position, orientation and fov. */
  camera(cue: Cue, camera: THREE.PerspectiveCamera): void;
  standing?(cue: Cue): Standing | null;
  /** Runs after the act's scene was drawn, to take guests back out of the live office. */
  drawn?(): void;
  dispose(): void;
};
export type MakeAct = (kit: Kit) => Act | Promise<Act>;

export type Wipe =
  | 'cut'
  | 'mix'
  /** Overexpose to white and back. */
  | 'white'
  /** A capsule opens in the middle of the frame, with the next act inside. */
  | 'pill'
  /** The same, out of a level white pill already in the middle of the frame. */
  | 'swell'
  /** The frame folds away like paper. */
  | 'fold';

/** Frame an horizontal subject at any window shape: the fov is vertical at 16:9 and widens below it. */
export function lens(camera: THREE.PerspectiveCamera, fov: number) {
  const half = Math.tan(THREE.MathUtils.degToRad(fov / 2)) * Math.max(1, 1.6 / camera.aspect);
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(half));
}

/** Release every geometry, material and texture under a root, except shared ones. */
export function release(root: THREE.Object3D, keep: ReadonlySet<unknown> = new Set()) {
  const found = new Set<{ dispose(): void }>();
  root.traverse((node) => {
    if (node instanceof THREE.InstancedMesh || node instanceof THREE.BatchedMesh) found.add(node);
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
