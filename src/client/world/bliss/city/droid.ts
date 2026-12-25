import * as THREE from 'three';
import { WORKER_PIVOTS as PIVOT } from '../../character/worker-model';
import { BONE, droidWhole } from '../../concert/crowd/droid';

type Turn = readonly [x: number, y: number, z: number];
/** Radians about each joint. The L side is at -x, and everybody faces +z. */
export type Joints = Partial<Record<'body' | 'head' | 'armL' | 'armR' | 'foreL' | 'foreR' | 'thighL' | 'thighR' | 'shinL' | 'shinR', Turn>> & {
  /** 1 open, 0 shut. */
  lids?: number;
  /** Metres the eyes slide across the face. */
  glance?: readonly [x: number, y: number];
};
export type Lighting = {
  /** World position of the lamp, and its colour at one metre. */
  uLampAt: { value: THREE.Vector3 };
  uLampColor: { value: THREE.Color };
  uLow: { value: THREE.Color };
  uHighlight: { value: THREE.Color };
  /** Light from the sky behind, along the edges. */
  uEdge: { value: THREE.Color };
  uEyes: { value: number };
};
export const lighting = (): Lighting => ({
  uLampAt: { value: new THREE.Vector3() },
  uLampColor: { value: new THREE.Color(0, 0, 0) },
  uLow: { value: new THREE.Color(0, 0, 0) },
  uHighlight: { value: new THREE.Color(0, 0, 0) },
  uEdge: { value: new THREE.Color(0, 0, 0) },
  uEyes: { value: 1 },
});

export type Droid = {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  pose(joints: Joints, beat: number): void;
  /** Where a hand is after `pose`, in the droid's own space. */
  hand(side: 'L' | 'R', into: THREE.Vector3): THREE.Vector3;
};

const HIPS = new THREE.Vector3(0, 0.68, 0);
const PALM = { L: new THREE.Vector3(-0.237, 0.43, 0.03), R: new THREE.Vector3(0.237, 0.43, 0.03) };

/** One office droid in full detail, for shots close enough to see its rivets. */
export function buildDroid(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation, light: Lighting): Droid {
  const bones = Array.from({ length: 15 }, () => new THREE.Matrix4());
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: { ...light, uBones: { value: bones }, uOwn: { value: new THREE.Color(color) }, uPulse: { value: 0 } },
      vertexShader: /* glsl */ `
attribute vec4 aPaint, aJoint;
uniform mat4 uBones[15];
uniform vec3 uOwn;
uniform float uPulse, uEyes;
varying vec3 vPaint, vEmit, vN, vAt;
varying float vGloss;
void main() {
  mat4 bone = uBones[int(aJoint.x + 0.5)];
  vec4 at = modelMatrix * bone * vec4(position, 1.0);
  vAt = at.xyz;
  vN = mat3(modelMatrix) * mat3(bone) * normal;
  vec3 own = aPaint.rgb / 255.0; own *= own;
  int kind = int(aPaint.a + 0.5);
  vPaint = kind == 1 || kind == 4 ? uOwn * own : kind == 2 ? vec3(0.55, 0.6, 0.68) : own;
  vEmit = kind == 3 ? vec3(0.62, 0.85, 1.0) * uEyes : kind == 4 ? uOwn * (0.5 + 1.6 * uPulse) : vec3(0.0);
  vGloss = kind == 1 ? 1.0 : 0.45;
  gl_Position = projectionMatrix * viewMatrix * at;
}`,
      fragmentShader: /* glsl */ `
varying vec3 vPaint, vEmit, vN, vAt;
varying float vGloss;
uniform vec3 uLampAt, uLampColor, uLow, uHighlight, uEdge;
void main() {
  vec3 n = normalize(vN);
  vec3 eye = normalize(cameraPosition - vAt);
  vec3 to = uLampAt - vAt;
  float far = length(to);
  to /= far;
  float wrap = max(0.0, (dot(n, to) + 0.18) / 1.18);
  vec3 lamp = uLampColor / (0.35 + far * far);
  vec3 c = vPaint * (mix(uLow, uHighlight, 0.5 + 0.5 * n.y) + lamp * wrap);
  c += lamp * vGloss * 0.5 * pow(max(0.0, dot(n, normalize(to + eye))), 50.0);
  float rim = pow(1.0 - max(0.0, dot(n, eye)), 2.6);
  c += uEdge * rim * (0.35 + 0.65 * smoothstep(-0.3, 0.7, n.y)) * (0.25 + vPaint);
  gl_FragColor = vec4(c + vEmit, 1.0);
}`,
    }),
  );
  mesh.frustumCulled = false;
  const euler = new THREE.Euler();
  const spin = new THREE.Matrix4();
  const about = (into: number, parent: THREE.Matrix4 | null, pivot: THREE.Vector3, turn: Turn = [0, 0, 0]) => {
    const m = bones[into].makeTranslation(pivot).multiply(spin.makeRotationFromEuler(euler.set(...turn)));
    m.multiply(spin.makeTranslation(-pivot.x, -pivot.y, -pivot.z));
    if (parent) m.premultiply(parent);
    return m;
  };
  return {
    mesh,
    pose({ body, head, armL, armR, foreL, foreR, thighL, thighR, shinL, shinR, lids = 1, glance = [0, 0] }, beat) {
      const trunk = about(BONE.body, null, HIPS, body);
      const skull = about(BONE.head, trunk, PIVOT.neck, head);
      about(BONE.foreL, about(BONE.armL, trunk, PIVOT.armL, armL), PIVOT.forearmL, foreL);
      about(BONE.foreR, about(BONE.armR, trunk, PIVOT.armR, armR), PIVOT.forearmR, foreR);
      const [left, right] = [about(BONE.shinL, about(BONE.thighL, null, PIVOT.thighL, thighL), PIVOT.shinL, shinL), about(BONE.shinR, about(BONE.thighR, null, PIVOT.thighR, thighR), PIVOT.shinR, shinR)];
      bones[BONE.footL].copy(left);
      bones[BONE.footR].copy(right);
      about(BONE.rotor, trunk, PIVOT.rotor, [0, 0, beat * 0.4]);
      const { y } = PIVOT.eyeL;
      bones[BONE.eye]
        .copy(skull)
        .multiply(spin.makeTranslation(glance[0], y + glance[1], 0))
        .multiply(spin.makeScale(1, Math.max(0.08, lids), 1))
        .multiply(spin.makeTranslation(0, -y, 0));
      mesh.material.uniforms.uPulse.value = Math.exp(-(beat - Math.floor(beat)) * 5);
    },
    hand: (side, into) => into.copy(PALM[side]).applyMatrix4(bones[side === 'L' ? BONE.foreL : BONE.foreR]),
  };
}

export { droidWhole };
