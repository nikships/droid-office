import * as THREE from 'three';
import { ease } from '../../concert/performer/pose';

/** 0 open, 1 shut. Blinks fall at uneven moments that depend on nothing but the time. */
export function blinkAt(time: number): number {
  const every = 2.7;
  const n = Math.floor(time / every);
  const seed = Math.sin(n * 127.1 + 3.7) * 43758.5453;
  const at = (n + 0.15 + 0.6 * (seed - Math.floor(seed))) * every;
  const shut = (t: number) => ease(t, -0.07, 0) * (1 - ease(t, 0.03, 0.15));
  const double = Math.floor(seed) % 4 === 0 ? shut(time - at - 0.26) : 0;
  return Math.max(shut(time - at), double);
}

export const eyeUniforms = () => ({
  look: { value: new THREE.Vector2() },
  /** 1 is shut. */
  lids: { value: 0 },
  /** 1 squints the eyes into two happy arcs. */
  joy: { value: 0 },
  /** 1 is wide open with surprise. */
  wide: { value: 0 },
});
export type EyeUniforms = ReturnType<typeof eyeUniforms>;

/** Where the middle of an eye is, in the units below, and how far it goes to either side and up when it looks that way. */
export const EYE_AT = { x: 0.58, glanceX: 0.24, glanceY: 0.16 } as const;

// Two small upright pills of amber light, let straight into the white glaze. They are drawn
// rather than textured so they stay crisp when the headliner is 170 metres tall.
// Units are decimetres along the shell from between the eyes.
export const EYES = /* glsl */ `
varying vec2 vShell;
uniform vec2 look;
uniform float lids, joy, wide;
float eyeDistance(vec2 p) {
  float side = p.x < 0.0 ? -1.0 : 1.0;
  vec2 q = p - vec2(side * ${EYE_AT.x}, 0.0) - look * vec2(${EYE_AT.glanceX}, ${EYE_AT.glanceY});
  float open = 1.0 - lids;
  float grow = 1.0 + 0.24 * wide;
  float r = mix(0.044, 0.165 * grow, open);
  vec2 pill = max(abs(q) - vec2(0.125 * lids, 0.225 * grow * open), 0.0);
  float upright = length(pill) - r;
  vec2 k = vec2(abs(q.x), q.y + 0.12);
  float arc = (k.y > 0.0 ? abs(length(k) - 0.225) : length(k - vec2(0.225, 0.0))) - 0.08;
  return mix(upright, arc, joy);
}`;
export const EYE_GLAZE = /* glsl */ `
float eye = eyeDistance(vShell);
float eyeEdge = max(fwidth(eye), 1e-5);
float lit = 1.0 - smoothstep(-eyeEdge, eyeEdge, eye);
// A hairline seam round each light, like the seams between the panels.
diffuseColor.rgb *= 1.0 - vec3(0.1, 0.2, 0.28) * (1.0 - smoothstep(0.012, 0.012 + max(eyeEdge, 0.01), eye)) * (1.0 - lit);
diffuseColor.rgb *= 1.0 - lit;`;
export const EYE_LIGHT = /* glsl */ `
totalEmissiveRadiance += lit * mix(vec3(0.85, 0.085, 0.0), vec3(1.25, 0.2, 0.0), smoothstep(0.0, -0.12, eye));
totalEmissiveRadiance += (1.0 - lit) * vec3(0.3, 0.1, 0.01) * exp(-max(eye, 0.0) * 13.0);`;
/** Sunlight glancing off the glaze would bleach the amber, so the lights themselves are nearly matt. */
export const EYE_GLASS = /* glsl */ `
material.clearcoat *= 1.0 - 0.85 * lit;
material.specularColor *= 1.0 - 0.85 * lit;
material.specularColorBlended *= 1.0 - 0.85 * lit;`;
