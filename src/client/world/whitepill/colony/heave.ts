import * as THREE from 'three';

/**
 * What moves the land itself: rings running out from a point, and blocks of field that stand up out of it. Positions are
 * flat ones, as given to `landAt` before the valley rises. Shaders repeat `HEAVE_GLSL`, so keep both in step.
 */
export type Heave = {
  /** Where the rings start. */
  x: number;
  z: number;
  /** Metres from the crest of a ring to where the land is level again. */
  width: number;
  /** At most `MAX_RINGS`. */
  rings: readonly { radius: number; height: number }[];
  /** At most `MAX_BLOCKS`, side by side along x with their middle at `x`. Whatever stands on one goes up with it. */
  blocks?: { x: number; z: number; width: number; depth: number; heights: readonly number[] };
};
export const MAX_RINGS = 8;
export const MAX_BLOCKS = 17;

export function ringsAt({ x: fromX, z: fromZ, width, rings }: Heave, x: number, z: number): number {
  const d = Math.hypot(x - fromX, z - fromZ);
  let y = 0;
  for (const { radius, height } of rings) {
    const e = (d - radius) / width;
    const k = Math.max(0, 1 - e * e);
    y += height * k * k;
  }
  return y;
}

export function blocksAt({ blocks }: Heave, x: number, z: number): number {
  if (!blocks || Math.abs(z - blocks.z) > blocks.depth / 2) return 0;
  return blocks.heights[Math.floor((x - blocks.x) / blocks.width + blocks.heights.length / 2)] ?? 0;
}

/** Metres the land at x, z has been lifted. */
export const heaveAt = (heave: Heave, x: number, z: number) => ringsAt(heave, x, z) + blocksAt(heave, x, z);

/** Shared by everything that stands on the land, so one call to `setHeave` moves it all. */
export const HEAVE = {
  /** Where the rings start, their width, and whether there are any. */
  heaveFrom: { value: new THREE.Vector4(0, 0, 1, 0) },
  /** Radius and height. */
  heaveRings: { value: Array.from({ length: MAX_RINGS }, () => new THREE.Vector2()) },
  /** Middle, width of one block, and depth. */
  heaveBlocks: { value: new THREE.Vector4(0, 0, 1, 0) },
  heaveHeights: { value: new Array<number>(MAX_BLOCKS).fill(0) },
  heaveCount: { value: 0 },
};

let current: Heave | null = null;
let highest = 0;

export function setHeave(heave: Heave | null) {
  current = heave;
  const rings = heave?.rings ?? [];
  const blocks = heave?.blocks;
  highest = 0;
  HEAVE.heaveFrom.value.set(heave?.x ?? 0, heave?.z ?? 0, heave?.width ?? 1, rings.length ? 1 : 0);
  HEAVE.heaveRings.value.forEach((ring, i) => {
    ring.set(rings[i]?.radius ?? 0, rings[i]?.height ?? 0);
    highest = Math.max(highest, ring.y);
  });
  HEAVE.heaveBlocks.value.set(blocks?.x ?? 0, blocks?.z ?? 0, blocks?.width ?? 1, blocks?.depth ?? 0);
  HEAVE.heaveCount.value = blocks?.heights.length ?? 0;
  for (let i = 0; i < MAX_BLOCKS; i++) HEAVE.heaveHeights.value[i] = blocks?.heights[i] ?? 0;
  highest += Math.max(0, ...HEAVE.heaveHeights.value);
}

/** How far the land being drawn is lifted at x, z, and the most it is lifted anywhere. */
export const lifted = (x: number, z: number) => (current ? heaveAt(current, x, z) : 0);
export const liftedMost = () => highest;

export const HEAVE_GLSL = /* glsl */ `
uniform vec4 heaveFrom, heaveBlocks;
uniform vec2 heaveRings[${MAX_RINGS}];
uniform float heaveHeights[${MAX_BLOCKS}];
uniform float heaveCount;
float ringsAt(vec2 p) {
  if (heaveFrom.w < 0.5) return 0.0;
  float d = distance(p, heaveFrom.xy);
  float y = 0.0;
  for (int i = 0; i < ${MAX_RINGS}; i++) {
    float e = (d - heaveRings[i].x) / heaveFrom.z;
    float k = max(0.0, 1.0 - e * e);
    y += heaveRings[i].y * k * k;
  }
  return y;
}
float blocksAt(vec2 p) {
  if (heaveCount < 0.5 || abs(p.y - heaveBlocks.y) > heaveBlocks.w * 0.5) return 0.0;
  float i = floor((p.x - heaveBlocks.x) / heaveBlocks.z + heaveCount * 0.5);
  return i < 0.0 || i >= heaveCount ? 0.0 : heaveHeights[int(i)];
}
float heaveAt(vec2 p) { return ringsAt(p) + blocksAt(p); }
`;
