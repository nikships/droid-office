import * as THREE from 'three';
import type { PaintBox, Patch } from '../abundance/paint';

/** One stone, in the metres of the site it belongs to. */
export type Brick = {
  site: number;
  x: number;
  y: number;
  z: number;
  yaw?: number;
  /** Turned about the way it faces, as in an arch. */
  roll?: number;
  size: readonly [number, number, number];
  /** Seconds after its site is begun that it lands. */
  after: number;
  tint: THREE.ColorRepresentation;
};

/** A place where stones are put on top of each other. */
export type Site = { x: number; z: number; yaw: number; since: number; base: number };

export const SITES = 24;

const DECLARE = /* glsl */ `
attribute vec4 iPlace, iLook, iSize; attribute vec3 iTint;
uniform vec4 uSite[${SITES}]; uniform float uBase[${SITES}]; uniform float uTime;
mat2 swing(float a) { float s = sin(a), c = cos(a); return mat2(c, -s, s, c); }`;
const BEND = /* glsl */ `{
  int site = int(iLook.x + 0.5);
  vec4 at = uSite[site];
  // It comes down on its own from over the wall, hits, and gives once.
  float since = uTime - at.w - iLook.y;
  float k = clamp(since / 0.46 + 1.0, 0.0, 1.0);
  float left = 1.0 - k;
  float hit = since > 0.0 ? exp(-since * 11.0) : 0.0;
  transformed *= iSize.xyz * (k > 0.0 ? min(1.0, k * 5.0) : 0.0);
  transformed.y *= 1.0 - 0.16 * hit;
  float over = left * (2.0 + 3.0 * iSize.w);
  transformed.yz = swing(over) * transformed.yz;
  objectNormal.yz = swing(over) * objectNormal.yz;
  transformed.xy = swing(-iLook.w) * transformed.xy;
  objectNormal.xy = swing(-iLook.w) * objectNormal.xy;
  transformed.xz = swing(iPlace.w) * transformed.xz;
  objectNormal.xz = swing(iPlace.w) * objectNormal.xz;
  transformed += iPlace.xyz;
  transformed.xz *= 1.0 + left * 1.4;
  transformed.y += 9.0 * (1.0 - k * k) + 0.16 * abs(sin(since * 17.0)) * (since > 0.0 ? exp(-since * 9.0) : 0.0);
  transformed.xz = swing(at.z) * transformed.xz + at.xy;
  objectNormal.xz = swing(at.z) * objectNormal.xz;
  transformed.y += uBase[site];
}`;

/** Real stones, thousands of them, each thrown into its place by one clock on the graphics card. */
export function buildBricks(box: PaintBox, stone: THREE.BufferGeometry, bricks: readonly Brick[], shadow = true) {
  const places = new Float32Array(bricks.length * 4);
  const looks = new Float32Array(bricks.length * 4);
  const sizes = new Float32Array(bricks.length * 4);
  const tints = new Float32Array(bricks.length * 3);
  const color = new THREE.Color();
  bricks.forEach((brick, i) => {
    places.set([brick.x, brick.y, brick.z, brick.yaw ?? 0], i * 4);
    looks.set([brick.site, brick.after, 0, brick.roll ?? 0], i * 4);
    sizes.set([...brick.size, (i * 0.618) % 1], i * 4);
    color.set(brick.tint).toArray(tints, i * 3);
  });
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(stone.index);
  for (const [name, attribute] of Object.entries(stone.attributes)) geometry.setAttribute(name, attribute);
  geometry.setAttribute('iPlace', new THREE.InstancedBufferAttribute(places, 4));
  geometry.setAttribute('iLook', new THREE.InstancedBufferAttribute(looks, 4));
  geometry.setAttribute('iSize', new THREE.InstancedBufferAttribute(sizes, 4));
  geometry.setAttribute('iTint', new THREE.InstancedBufferAttribute(tints, 3));
  geometry.instanceCount = bricks.length;
  const spots = Array.from({ length: SITES }, () => new THREE.Vector4(0, 0, 0, Infinity));
  const bases = new Float32Array(SITES);
  const clock = { value: 0 };
  const patch: Patch = {
    key: 'gift-bricks',
    uniforms: { uSite: { value: spots }, uBase: { value: bases }, uTime: clock },
    declare: DECLARE,
    bend: BEND,
    dye: 'vPaint.rgb *= iTint; vGrainAt += fract(iPlace.xyz * 0.371 + iSize.w);',
  };
  const mesh = new THREE.Mesh(geometry, box.paint(patch));
  mesh.customDepthMaterial = box.depth(patch);
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return {
    mesh,
    /** Where each site is this frame, or null while nothing is built there. */
    set(time: number, sites: readonly (Site | null)[]) {
      clock.value = time;
      for (let i = 0; i < SITES; i++) {
        const site = sites[i];
        spots[i].set(site?.x ?? 0, site?.z ?? 0, site?.yaw ?? 0, site ? site.since : 1e6);
        bases[i] = site?.base ?? 0;
      }
    },
  };
}
