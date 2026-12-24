import * as THREE from 'three';
import type { Fittings } from './set';

const HINGE = new THREE.Vector3(0, 0.5, 0.13);
/** Where the rider sits, and where its tail grows, seen from the mouse, which looks along +z. */
const SADDLE = new THREE.Vector3(0, 0.655, -0.2);
const NOSE = new THREE.Vector3(0, 0.16, 1.2);
const HEEL = new THREE.Vector3(0, 0, -0.9);

/** Where a hand was a moment ago, still warm: palm on the heel, fingers down the buttons, thumb over the side. */
const PRINT = /* glsl */ `
float digit(vec2 p, vec2 a, vec2 b, float r) { vec2 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0)) - r; }
float print(vec3 at) {
  vec2 p = at.xz;
  float d = length((p - vec2(0.0, -0.36)) / vec2(1.0, 1.15)) - 0.30;
  d = min(d, digit(p, vec2(-0.25, 0.10), vec2(-0.33, 0.56), 0.062));
  d = min(d, digit(p, vec2(-0.09, 0.14), vec2(-0.12, 0.86), 0.066));
  d = min(d, digit(p, vec2(0.08, 0.14), vec2(0.11, 0.90), 0.066));
  d = min(d, digit(p, vec2(0.24, 0.10), vec2(0.32, 0.72), 0.062));
  d = min(d, digit(p, vec2(0.30, -0.30), vec2(0.52, 0.12), 0.080));
  return d;
}`;

export type Gait = {
  /** How warm the last hand to hold it has left it, 0 to 1. */
  warmth?: number;
  /** Where its heel is, and which way it looks. */
  at: THREE.Vector3;
  yaw: number;
  /** Nose up, about the heel. */
  rear?: number;
  roll?: number;
  /** How angry the light under it is, 0 asleep to 1. */
  fury: number;
  /** Buttons thrown open, 0 to 1. */
  flare?: number;
  wheel?: number;
};
/** The mouse, which is a bull. */
export function buildMouse(set: Pick<Fittings, 'prop' | 'material'>) {
  const body = set.prop('mouse', ['pearl', 'gel', 'dark', 'led'], () => undefined);
  const [left, right] = (['clickL', 'clickR'] as const).map((name) => {
    const button = set.prop(name, ['pearl'], (o) => o.position.copy(HINGE));
    body.add(button);
    return button;
  });
  const warm = { value: 0 };
  const skin = (offset: THREE.Vector3) => {
    const material = set.material.pearl.clone();
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { warm, offset: { value: offset } });
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;\nuniform vec3 offset;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position + offset;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vAt;\nuniform float warm;\n${PRINT}`).replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
        if (warm > 0.001) {
          // It shrinks from the edges as it cools.
          float d = print(vAt) + 0.09 * (1.0 - warm);
          float heat = smoothstep(0.02, -0.045, d) * smoothstep(0.0, 0.35, warm) * (0.45 + 0.55 * warm) * smoothstep(0.12, 0.3, vAt.y);
          totalEmissiveRadiance += mix(vec3(0.75, 0.02, 0.30), vec3(1.0, 0.20, 0.26), heat) * heat;
          diffuseColor.rgb *= 1.0 - 0.92 * heat;
        }`,
      );
    };
    material.customProgramCacheKey = () => 'bliss-warm';
    return material;
  };
  const whole = skin(new THREE.Vector3());
  (body.children[0] as THREE.Mesh).material = whole;
  for (const button of [left, right]) (button.children[0] as THREE.Mesh).material = skin(HINGE);
  const wheel = set.prop('wheel', ['rubber'], (o) => o.position.set(0, 0.425, 0.62));
  body.add(wheel);
  const glow = new THREE.PointLight('#ff2010', 0, 3.2, 1.6);
  glow.position.set(0, 0.09, 0.4);
  body.add(glow);
  const led = set.material.led.color;
  const red = new THREE.Color('#ff1206');
  const heel = new THREE.Vector3();
  const saddle = new THREE.Object3D();
  saddle.position.copy(SADDLE);
  body.add(saddle);
  const nose = new THREE.Vector3();
  return {
    body,
    /** World position of the root of its tail after `pose`. */
    nose,
    saddle,
    /** The lamp in its belly. Hide it in a scene that can't afford another light. */
    glow,
    pose({ at, yaw, rear = 0, roll = 0, fury, flare = 0, wheel: turn = 0, warmth = 0 }: Gait) {
      body.rotation.set(-rear, yaw, roll, 'YXZ');
      body.position.copy(at).sub(heel.copy(HEEL).applyEuler(body.rotation));
      left.rotation.set(-0.42 * flare, 0, 0.16 * flare);
      right.rotation.set(-0.42 * flare, 0, -0.16 * flare);
      warm.value = warmth;
      wheel.rotation.x = turn;
      led.copy(red).multiplyScalar(0.1 + 4.2 * fury);
      glow.intensity = 6 * fury;
      body.updateMatrixWorld(true);
      body.localToWorld(nose.copy(NOSE));
    },
  };
}
