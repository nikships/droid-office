import * as THREE from 'three';
import type { Remaster } from '../remaster';
import type { Sky } from '../sky';
import type { Cue } from './score';

export type Host = {
  renderer: THREE.WebGLRenderer;
  remaster: Remaster;
  /** The live office. Null on the preview stage. */
  office: { scene: THREE.Scene; sky: Sky } | null;
  /** The owner's camera, for its aspect ratio and the pose the show leaves from. */
  camera: THREE.PerspectiveCamera;
  workers: readonly { name: string; color: string }[];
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
export type MakeAct<K> = (kit: K) => Act | Promise<Act>;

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
  | 'fold'
  /** The next act opens in a window that fills the screen. */
  | 'maximise'
  /** This act shrinks into a window and drops away. */
  | 'minimise'
  /** This act breaks into blocks and the next resolves out of them. */
  | 'pixels';

/** Frame an horizontal subject at any window shape: the fov is vertical at 16:9 and widens below it. */
export function lens(camera: THREE.PerspectiveCamera, fov: number) {
  const half = Math.tan(THREE.MathUtils.degToRad(fov / 2)) * Math.max(1, 1.6 / camera.aspect);
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(half));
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
