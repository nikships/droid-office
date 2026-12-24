import * as THREE from 'three';
import { type Studio, studioChunk } from './studio';

const BLADES = 15000;
const REACH = 4.4;
const JOINTS = 5;

/** The first real grass: it comes up through the studio's white floor and spreads from under the swing. */
export function buildGrass(studio: Studio) {
  const geometry = new THREE.InstancedBufferGeometry();
  const blade: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= JOINTS; i++) {
    blade.push(-1, i / JOINTS, 0, 1, i / JOINTS, 0);
    if (i < JOINTS) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(blade, 3));
  geometry.setIndex(index);
  geometry.instanceCount = BLADES;
  const uniforms = {
    ...studio.uniforms,
    /** Metres the grass has reached. */
    uReach: { value: 0 },
    /** The draught of the swing going over. */
    uDraught: { value: 0 },
    uTime: { value: 0 },
  };
  const edgeChunk = /* glsl */ `
uniform float uReach, uDraught, uTime;
float ragged(vec2 at) { float a = atan(at.y * 1.35, at.x); return length(at * vec2(1.0, 1.35)) * (1.0 + 0.10 * sin(a * 3.0 + 1.0) + 0.07 * sin(a * 7.0) + 0.04 * sin(a * 13.0 + 2.0)); }`;
  const grass = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
${edgeChunk}
varying float vUp, vKind;
varying vec3 vPlace;
float chance(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
void main() {
  float id = float(gl_InstanceID);
  float a = id * 2.39996323;
  vec2 root = vec2(cos(a), sin(a) / 1.35) * sqrt((id + 0.5) / ${BLADES}.0) * ${REACH.toFixed(2)};
  root += (vec2(chance(id), chance(id + 0.5)) - 0.5) * 0.07;
  float up = smoothstep(0.0, 0.55, uReach - ragged(root));
  up *= 1.0 + 0.35 * sin(min(up, 1.0) * 3.14159);
  vKind = chance(id + 0.27);
  float high = (0.11 + 0.17 * vKind) * up;
  float turn = chance(id + 0.71) * 6.2831853;
  vec2 lean = vec2(cos(turn), sin(turn)) * (0.35 + 0.5 * chance(id + 0.9));
  lean.y += uDraught * 1.5 * exp(-root.x * root.x * 1.2) + 0.15 * sin(uTime * 2.4 + root.x * 1.7);
  float t = position.y;
  vUp = t;
  vec3 p = vec3(root.x, 0.0, root.y);
  p.xz += lean * high * t * t;
  p.y += high * t * (1.0 - 0.16 * t);
  p.xz += vec2(-sin(turn), cos(turn)) * position.x * 0.0085 * (1.0 - t * t * 0.92) * step(0.001, up);
  vPlace = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying float vUp, vKind;
varying vec3 vPlace;
${studioChunk}
void main() {
  vec3 c = mix(vec3(0.016, 0.085, 0.012), mix(vec3(0.13, 0.42, 0.03), vec3(0.42, 0.72, 0.06), vKind), vUp);
  // The sun is low and behind it, so the tips are lit through.
  c += vec3(0.50, 0.46, 0.04) * vUp * vUp * 0.55;
  c *= 1.0 - 0.55 * min(shadeAt(vPlace.xz).x, 1.0);
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
  );
  const soil = new THREE.Mesh(
    new THREE.PlaneGeometry(REACH * 2.4, REACH * 2.4).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: 'varying vec3 vPlace; void main() { vPlace = position + vec3(0.0, 0.004, 0.0); gl_Position = projectionMatrix * viewMatrix * vec4(vPlace, 1.0); }',
      fragmentShader: `varying vec3 vPlace;\n${edgeChunk}\nvoid main() { gl_FragColor = vec4(0.045, 0.17, 0.018, 0.94 * smoothstep(0.02, 0.5, uReach - ragged(vPlace.xz))); }`,
    }),
  );
  soil.renderOrder = 1;
  for (const mesh of [grass, soil]) mesh.frustumCulled = false;
  const group = new THREE.Group();
  group.add(soil, grass);
  return {
    group,
    update(reach: number, draught: number, time: number) {
      group.visible = reach > 0;
      uniforms.uReach.value = reach;
      uniforms.uDraught.value = draught;
      uniforms.uTime.value = time;
    },
    dispose() {
      for (const mesh of [grass, soil]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      group.clear();
    },
  };
}
