import * as THREE from 'three';
import { HEAVE } from '../colony/heave';
import { LAND_GLSL } from '../crowd/land';
import { seeded } from '../../concert/crowd/seating';

export const TONES = 4;
/** How many of the owner's pills the rig can be answering at once. */
export const ANSWERS = 6;
/** Shared by every effect; the pyro writes them once a frame. */
export const rigUniforms = () => ({
  ...HEAVE,
  uTime: { value: 0 },
  uBeat: { value: 0 },
  uSpb: { value: 0.48 },
  uKick: { value: 0 },
  uClap: { value: 0 },
  uSoft: { value: 0 },
  uSince: { value: -1000 },
  uSinceBeat: { value: -1000 },
  uCenter: { value: new THREE.Vector3() },
  /** Fireworks and pills go up from here, on a rig `uSkySpan` across. */
  uSky: { value: new THREE.Vector3() },
  uSkySpan: { value: 24 },
  uSkyScale: { value: 1 },
  uSpan: { value: 24 },
  uLand: { value: 1 },
  /** How much bigger than a 24 m rig this one is, for everything measured in metres. */
  uScale: { value: 1 },
  uLight: { value: 1 },
  uTones: { value: Array.from({ length: TONES }, () => new THREE.Color()) },
  /** Whether the kick played on each of the last three beats, by beat number modulo three. */
  uFired: { value: new THREE.Vector3() },
  uBeams: { value: 0 },
  uLasers: { value: 0 },
  uJets: { value: 0 },
  uConfetti: { value: 0 },
  uFireworks: { value: 0 },
  uBurst: { value: 0 },
  /** Where each pill burst, and on which beat. */
  uBurstAt: { value: Array.from({ length: ANSWERS }, () => new THREE.Vector4(0, 0, 0, -1000)) },
  /** Where its shell opens, and a number to deal its shape from. */
  uAnswer: { value: Array.from({ length: ANSWERS }, () => new THREE.Vector4()) },
  /** What every lamp is pointed at, and how firmly. */
  uAimed: { value: new THREE.Vector4() },
});
export type RigUniforms = ReturnType<typeof rigUniforms>;

export const RIG_GLSL = /* glsl */ `${LAND_GLSL}
#ifndef PI
#define PI 3.14159265
#endif
uniform float uTime, uBeat, uSpb, uKick, uClap, uSoft, uSince, uSinceBeat, uSpan, uScale, uLight;
uniform float uBeams, uLasers, uJets, uConfetti, uFireworks, uBurst;
uniform vec3 uCenter, uSky, uFired;
uniform float uSkySpan, uSkyScale;
uniform vec3 uTones[${TONES}];
uniform vec4 uBurstAt[${ANSWERS}], uAnswer[${ANSWERS}], uAimed;
const vec4 GONE = vec4(2.0, 2.0, 2.0, 1.0);
float hash1(float n) { return fract(sin(n * 127.1 + 11.7) * 43758.5453); }
vec3 hash3(float n) { return vec3(hash1(n), hash1(n + 41.3), hash1(n + 87.9)); }
vec3 eyeAt() { return (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz; }
// One pixel, in metres, at this distance. Nothing thinner is drawn, only dimmer.
float pixelAt(float far) { return 2.0 * far / (projectionMatrix[1][1] * 1000.0); }
vec4 toClip(vec3 p) { return projectionMatrix * modelViewMatrix * vec4(p, 1.0); }
`;

/** Copies of a small shape, each with its number and four dice. */
export function copies(shape: THREE.BufferGeometry, count: number, seed: number): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = shape.index;
  for (const [name, attribute] of Object.entries(shape.attributes)) geometry.setAttribute(name, attribute);
  const random = seeded(seed);
  geometry.setAttribute(
    'aId',
    new THREE.InstancedBufferAttribute(
      Float32Array.from({ length: count }, (_, i) => i),
      1,
    ),
  );
  geometry.setAttribute('aDice', new THREE.InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, random), 4));
  geometry.instanceCount = count;
  return geometry;
}

export function glowing(uniforms: RigUniforms, vertexShader: string, fragmentShader: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `${RIG_GLSL}\nattribute float aId; attribute vec4 aDice;\n${vertexShader}`,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    blending: THREE.AdditiveBlending,
  });
}

export function piece(geometry: THREE.BufferGeometry, material: THREE.Material, order: number): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = order;
  return mesh;
}

/** A unit strip: x is -1 to 1 across, y is 0 to 1 along. */
export const strip = (along = 1) => new THREE.PlaneGeometry(2, 1, 1, along).translate(0, 0.5, 0);
