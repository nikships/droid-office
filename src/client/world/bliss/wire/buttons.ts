import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { BUTTONS } from './outside';
import { matrixOf, type Stand } from './stand';
import { type Studio, studioChunk } from './studio';

export type Press = {
  /** 0 under the floor, 1 standing. */
  up: number;
  /** 0 out, 1 pushed all the way in. A spring may take it a little past either. */
  down: number;
  /** Light inside the plastic. */
  lit: number;
  /** Metres it has dropped since the floor went. */
  fallen?: number;
};

/** Two buttons of clear candy plastic, each as big as a door, standing on the studio's floor. */
export function buildButtons(studio: Studio, colors: { top: string; bottom: string; glow: string }) {
  const { width, height, apart, face, depth } = BUTTONS;
  const solid = new RoundedBoxGeometry(width, height, depth, 6, 0.17);
  const shell = new THREE.InstancedBufferGeometry();
  const plain = new RoundedBoxGeometry(width, height, depth, 2, 0.17);
  shell.setAttribute('position', plain.getAttribute('position'));
  shell.setIndex(plain.getIndex());
  shell.instanceCount = studio.casting.copies;
  const plastic = (mirror: 1 | -1) =>
    new THREE.ShaderMaterial({
      side: mirror < 0 ? THREE.BackSide : THREE.FrontSide,
      uniforms: {
        ...studio.uniforms,
        uTop: { value: new THREE.Color(colors.top) },
        uBottom: { value: new THREE.Color(colors.bottom) },
        uGlow: { value: new THREE.Color(colors.glow) },
        uLit: { value: 0 },
        uTime: { value: 0 },
        uFallen: { value: 0 },
        uMirror: { value: mirror },
      },
      vertexShader: /* glsl */ `
uniform float uMirror;
varying vec3 vPlace, vNormal, vLocal, vOwn;
void main() {
  vLocal = position;
  vOwn = normal;
  vNormal = mat3(modelMatrix) * normal * vec3(1.0, uMirror, 1.0);
  vec4 place = modelMatrix * vec4(position, 1.0);
  place.y *= uMirror;
  vPlace = place.xyz;
  gl_Position = projectionMatrix * viewMatrix * place;
}`,
      fragmentShader: /* glsl */ `
varying vec3 vPlace, vNormal, vLocal, vOwn;
uniform mat4 modelMatrix;
uniform vec3 uTop, uBottom, uGlow;
uniform float uLit, uMirror, uTime, uFallen;
${studioChunk}
float chance(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
// Bubbles rising inside, further in than the face, so they slide behind it as the camera moves.
float bubbles(vec2 at, float size, float speed) {
  at.y -= uTime * speed;
  vec2 cell = floor(at / size);
  vec2 p = fract(at / size) - 0.5;
  float r = 0.05 + 0.17 * chance(cell);
  p -= (vec2(chance(cell + 3.1), chance(cell + 7.7)) - 0.5) * (0.9 - 2.0 * r);
  float d = length(p) / r;
  float ring = smoothstep(1.0, 0.86, d) * (0.18 + 0.82 * smoothstep(0.45, 0.95, d));
  return step(0.55, chance(cell + 1.7)) * (ring + 1.4 * smoothstep(0.34, 0.1, length(p / r - vec2(-0.32, 0.38))));
}
void main() {
  vec3 place = vec3(vPlace.x, vPlace.y * uMirror, vPlace.z);
  if (place.y < 0.0 && uFallen < 0.001) discard;
  vec3 eye = normalize(vPlace - cameraPosition);
  vec3 n = normalize(vNormal);
  eye.y *= uMirror;
  n.y *= uMirror;
  vec2 q = vLocal.xy / vec2(${(width / 2).toFixed(3)}, ${(height / 2).toFixed(3)});
  float up = q.y * 0.5 + 0.5;
  // Light comes in at the top, crosses the plastic and pools at the bottom edge.
  vec3 c = mix(uBottom, uTop, smoothstep(0.0, 1.0, up));
  c += uGlow * 0.55 * exp(-up * 5.0) * (1.0 - 0.5 * q.x * q.x);
  vec3 inward = refract(eye, n, 0.72) * mat3(modelMatrix);
  vec2 slip = inward.xy / max(-inward.z, 0.3);
  if (vOwn.z > 0.5) c += uGlow * (0.5 * bubbles(vLocal.xy + slip * 0.18, 0.30, 0.10) + 0.28 * bubbles(vLocal.xy + slip * 0.42 + 5.0, 0.17, 0.06)) * (1.0 - 0.55 * up);
  float rim = smoothstep(0.72, 1.0, max(abs(q.x), abs(q.y)));
  c *= mix(1.0, 0.62, rim);
  // Lit from behind the face: a hot middle, and the light running out along every edge.
  c += uGlow * uLit * (1.1 * exp(-dot(q, q) * 2.2) + 0.22 + 0.9 * rim * step(0.5, vOwn.z));
  vec2 d = abs(vLocal.xy - vec2(0.0, ${(height * 0.27).toFixed(3)})) - vec2(${(width / 2 - 0.4).toFixed(3)}, ${(height * 0.17 - 0.24).toFixed(3)});
  float gel = 1.0 - smoothstep(0.20, 0.25, length(max(d, 0.0)));
  c = mix(c, vec3(1.0), gel * step(0.5, vOwn.z) * mix(0.04, 0.42, smoothstep(0.5, 1.0, up)));
  float facing = max(-dot(eye, n), 0.0);
  c = mix(c, around(place, reflect(eye, n)), 0.10 + 0.8 * pow(1.0 - facing, 3.0));
  if (uMirror < 0.0) c = mix(c, uPaper, smoothstep(0.0, 2.4, place.y) * 0.6);
  gl_FragColor = vec4(c, 1.0);
}`,
    });
  const shade = new THREE.ShaderMaterial({
    ...studio.casting.state,
    // The lit side of a convex solid covers its shadow exactly once, so the lamp's parts add up.
    side: THREE.FrontSide,
    uniforms: studio.uniforms,
    vertexShader: `${studio.casting.chunk}\nvoid main() { vec3 p = (modelMatrix * vec4(position, 1.0)).xyz; p.y = max(p.y, 0.0); gl_Position = onFloor(fallen(p)); }`,
    fragmentShader: 'varying vec2 vWeight; void main() { gl_FragColor = vec4(vWeight, 0.0, 1.0); }',
  });
  const group = new THREE.Group();
  const buttons = [-1, 1].map((side) => {
    const front = new THREE.Mesh(solid, plastic(1));
    const mirrored = new THREE.Mesh(solid, plastic(-1));
    const shadow = new THREE.Mesh(shell, shade);
    mirrored.renderOrder = -2;
    const all = [front, mirrored, shadow];
    for (const mesh of all) mesh.frustumCulled = false;
    group.add(front, mirrored);
    studio.casters.add(shadow);
    return { side, all, materials: [front.material, mirrored.material] };
  });
  const ground = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  return {
    group,
    update(presses: readonly [Press, Press], time: number, stand: Stand = { x: 0, z: 0, yaw: 0 }) {
      matrixOf(stand, ground);
      quaternion.setFromRotationMatrix(ground);
      for (const [i, { side, all, materials }] of buttons.entries()) {
        const { up, down, lit, fallen = 0 } = presses[i];
        for (const mesh of all) {
          mesh.visible = up > 0.001;
          mesh.position.set((side * apart) / 2, (height / 2 + 0.02) * up - (height / 2 + 0.3) * (1 - up) - fallen, face - depth / 2 - down * BUTTONS.travel).applyMatrix4(ground);
          mesh.quaternion.copy(quaternion);
        }
        for (const material of materials) {
          material.uniforms.uLit.value = lit;
          material.uniforms.uFallen.value = fallen;
          material.uniforms.uTime.value = time + side * 7;
        }
      }
    },
    dispose() {
      solid.dispose();
      shell.dispose();
      shade.dispose();
      for (const { materials } of buttons) for (const material of materials) material.dispose();
      group.clear();
    },
  };
}
