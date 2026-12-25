import * as THREE from 'three';
import { inTurns, soon } from '../turns';

/** What a crowd stands on, told twice: once to the shaders and once to the culling. */
export type Ground = {
  /**
   * Defines `vec3 onLand(vec3 p)`, which lifts a point `p.y` above flat ground onto the real one, and `float leanAt(float x)`,
   * the roll of the ground there. Must read `uniform float uLand`, 0 for a flat floor. With `lawn`, `vec2 slopeAt(vec2 p)` too.
   */
  glsl: string;
  uniforms: Record<string, THREE.IUniform>;
  /** `onLand` on the CPU. */
  stand(x: number, y: number, z: number): [number, number, number];
  /** How far the real ground at x, z lies above the shader's. */
  uneven(x: number, z: number): number;
  /** For ground that moves: how far `onLand` lifts x, z right now, which `stand` leaves out. */
  lifted?(x: number, z: number): number;
  /** The most it is lifted anywhere right now. */
  liftedMost?(): number;
  /** Places nobody far away stands in, such as a river. */
  barred?(x: number, z: number): boolean;
  /** Changes whenever the ground does. */
  version(): number;
  /** The crowd can also lie down, stroll in and run. */
  lawn?: true;
  dispose(): void;
};

export type HeightAt = (x: number, z: number) => number;
const CELLS = 512;
const SPAN = 512;
type Survey = { texture: THREE.DataTexture; heights: Float32Array; version: number };

const measured = new WeakMap<HeightAt, { heights: Float32Array; half: Uint16Array }>();
function* measure(heightAt: HeightAt): Generator<void, { heights: Float32Array; half: Uint16Array }> {
  const known = measured.get(heightAt);
  if (known) return known;
  const heights = new Float32Array(CELLS * CELLS);
  const half = new Uint16Array(CELLS * CELLS);
  for (let j = 0; j < CELLS; j++) {
    for (let i = 0; i < CELLS; i++) {
      const y = heightAt(((i + 0.5) / CELLS - 0.5) * SPAN, ((j + 0.5) / CELLS - 0.5) * SPAN);
      half[j * CELLS + i] = THREE.DataUtils.toHalfFloat(y);
      heights[j * CELLS + i] = THREE.DataUtils.fromHalfFloat(half[j * CELLS + i]);
    }
    yield;
  }
  const made = { heights, half };
  measured.set(heightAt, made);
  return made;
}
/** Measures a ground between the office's frames, so that the crowd built on it afterwards needn't stop for it. */
export const readyGround = (heightAt: HeightAt) => inTurns(measure(heightAt));

/** A hill that comes up under them: its middle, how far its foot is from there, and how high it stands now. */
export type Swell = { at: { x: number; z: number }; radius: number; high: number };

/** A ground given by a height function. `use` swaps in another; each is surveyed once, the first time it is used. `swell` moves it. */
export function surveyed(first: HeightAt): Ground & { use(heightAt: HeightAt): void; swell(hill: Swell | undefined): void } {
  const maps = new Map<HeightAt, Survey>();
  const survey = (heightAt: HeightAt): Survey => {
    const { heights, half } = soon(measure(heightAt));
    const texture = new THREE.DataTexture(half, CELLS, CELLS, THREE.RedFormat, THREE.HalfFloatType);
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return { texture, heights, version: maps.size };
  };
  let heightAt = first;
  let map: Survey = survey(first);
  maps.set(first, map);
  const uHeights = { value: map.texture };
  const uSwell = { value: new THREE.Vector4(0, 0, 1, 0) };
  const mapped = (x: number, z: number) => {
    const at = (v: number) => THREE.MathUtils.clamp((v / SPAN + 0.5) * CELLS - 0.5, 0, CELLS - 1.001);
    const u = at(x);
    const v = at(z);
    const i = Math.floor(u);
    const k = Math.floor(v) * CELLS + i;
    const { heights } = map;
    const across = (from: number) => heights[from] + (heights[from + 1] - heights[from]) * (u - i);
    return across(k) + (across(k + CELLS) - across(k)) * (v - Math.floor(v));
  };
  return {
    lawn: true,
    glsl: /* glsl */ `
uniform highp sampler2D uHeights;
uniform float uLand;
uniform vec4 uSwell;
float swellOn(vec2 p) {
  vec2 to = (p - uSwell.xy) / uSwell.z;
  float k = max(1.0 - dot(to, to), 0.0);
  return uSwell.w * k * k * k;
}
float heightOn(vec2 p) { return textureLod(uHeights, p / ${SPAN.toFixed(1)} + 0.5, 0.0).r + swellOn(p); }
vec3 onLand(vec3 p) { return uLand < 0.5 ? p : vec3(p.x, p.y + heightOn(p.xz), p.z); }
float leanAt(float x) { return 0.0; }
vec2 slopeAt(vec2 p) { return uLand * vec2(heightOn(p + vec2(0.6, 0.0)) - heightOn(p - vec2(0.6, 0.0)), heightOn(p + vec2(0.0, 0.6)) - heightOn(p - vec2(0.0, 0.6))) / 1.2; }
`,
    uniforms: { uHeights, uSwell },
    stand: (x, y, z) => [x, y + heightAt(x, z), z],
    uneven: (x, z) => heightAt(x, z) - mapped(x, z),
    lifted(x, z) {
      const { x: cx, y: cz, z: radius, w: high } = uSwell.value;
      return high * Math.max(0, 1 - ((x - cx) ** 2 + (z - cz) ** 2) / radius ** 2) ** 3;
    },
    liftedMost: () => uSwell.value.w,
    swell: (hill) => void uSwell.value.set(hill?.at.x ?? 0, hill?.at.z ?? 0, hill?.radius ?? 1, hill?.high ?? 0),
    version: () => map.version,
    use(next) {
      if (next === heightAt) return;
      map = maps.get(next) ?? survey(next);
      heightAt = next;
      maps.set(next, map);
      uHeights.value = map.texture;
    },
    dispose() {
      for (const { texture } of maps.values()) texture.dispose();
      maps.clear();
    },
  };
}
