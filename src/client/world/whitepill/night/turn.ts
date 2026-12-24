import * as THREE from 'three';
import type { Gate } from '../../concert/seam';
import { clamp01, mix } from '../stage/kit';

/** Metres from the eye to the fold of the page, how round the fold is, and how much of the page has come over at most. */
const AWAY = 40;
const ROUND = 7;
const OVER = 27;
const TALL = 150;
/** How far to either side of whoever watches the fold begins and ends: more than anybody can see. */
const SWEEP = 1.75;
const LEANS = 0.2;

/** The night is printed on a page, and somebody turns it over from right to left. Everything to the right of the fold is the next page. */
export function buildTurn() {
  const long = 40;
  const position: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= long; i++) for (const y of [-1, 1]) position.push(i / long, y, 0);
  for (let i = 0; i < long; i++) index.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  const uniforms = { uOver: { value: 0 } };
  // To the left of the fold, along it, and ahead, all from the eye. The roll comes first, then what has come over, then its shadow on the night.
  const vertex = /* glsl */ `
uniform float uOver;
varying vec2 vPage; varying float vRoll, vShade;
void main() {
  float s = position.x;
  vec3 p;
  #ifdef SHADOW
    p = vec3(${ROUND.toFixed(1)} + uOver * 0.94 + s * 13.0, 0.0, ${AWAY.toFixed(1)});
    vPage = vec2(0.0); vRoll = 0.0; vShade = 1.0 - s;
  #else
    float roll = min(1.0, s / 0.5), flat1 = max(0.0, (s - 0.5) / 0.5);
    float a = roll * 1.5707963;
    p = vec3(${ROUND.toFixed(1)} * (1.0 - cos(a)), 0.0, ${AWAY.toFixed(1)} - ${ROUND.toFixed(1)} * sin(a));
    p.x += flat1 * uOver;
    p.z += 5.0 * flat1 * flat1;
    vPage = vec2(uOver * (1.0 - flat1) + ${ROUND.toFixed(1)} * (1.5707963 - a), position.y * ${TALL.toFixed(1)});
    vRoll = roll; vShade = flat1;
  #endif
  p.y = position.y * ${TALL.toFixed(1)};
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(p, 1.0);
}`;
  const page = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.DoubleSide,
      transparent: true,
      depthFunc: THREE.AlwaysDepth,
      vertexShader: vertex,
      fragmentShader: /* glsl */ `
varying vec2 vPage; varying float vRoll, vShade;
float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float soft(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y); }
void main() {
  // From the free edge inwards.
  vec2 p = vPage;
  float fibre = 0.6 * soft(p * vec2(0.5, 2.3)) + 0.4 * soft(p.yx * vec2(1.1, 6.0) + 7.0);
  vec3 base = vec3(0.84, 0.74, 0.58) * (0.9 + 0.16 * fibre);
  // The heart that is printed on the other side shows through, and so do the lines it was drawn with.
  vec2 q = (p - vec2(15.0, 5.0)) / 10.5;
  q.y -= 0.62 * sqrt(abs(q.x)) - 0.12;
  float d = length(q * vec2(1.0, 1.12)) - 0.92;
  float w = fwidth(d);
  base = mix(base, vec3(0.78, 0.36, 0.3), 0.55 * smoothstep(w, -w, d) + 0.25 * smoothstep(0.05, 0.02, abs(d)));
  float line = abs(fract(p.y / 4.6) - 0.5) * 4.6;
  base = mix(base, vec3(0.32, 0.5, 0.62), 0.4 * smoothstep(0.09, 0.03, line));
  base = mix(base, vec3(0.7, 0.2, 0.16), 0.55 * smoothstep(0.14, 0.05, abs(p.x - 3.2)));
  // The morning on the next page comes round the fold and through it. What has come over lies in the night.
  float bend = 1.0 - vRoll;
  vec3 sun = vec3(1.5, 0.98, 0.56) * (0.16 + 1.25 * exp(-vRoll * 5.0) + 0.22 * vRoll * (1.0 - vRoll) * 4.0);
  vec3 night = vec3(0.32, 0.36, 0.56) * (0.45 + 0.4 * smoothstep(0.3, 1.0, vRoll) + 0.25 * vShade);
  vec3 c = base * (sun * (1.0 - 0.55 * vShade) + night);
  c += base * base * vec3(1.5, 0.62, 0.22) * exp(-bend * bend * 2.0) * 0.16 * (1.0 - vShade);
  c *= 1.0 - 0.25 * smoothstep(0.985, 1.0, vShade);
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
  );
  const shadow = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      defines: { SHADOW: 1 },
      side: THREE.DoubleSide,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      vertexShader: vertex,
      fragmentShader: 'varying float vShade; varying vec2 vPage; varying float vRoll; void main() { gl_FragColor = vec4(0.004, 0.006, 0.02, 0.72 * vShade * vShade); }',
    }),
  );
  shadow.renderOrder = 998;
  page.renderOrder = 999;
  page.frustumCulled = shadow.frustumCulled = false;
  const group = new THREE.Group().add(shadow, page);
  group.matrixAutoUpdate = false;
  group.visible = false;
  const left = new THREE.Vector3();
  const along = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  return {
    group,
    /** The fold goes past whichever way they are looking, and the plane between the two pages goes through their eye with it. */
    turn(eye: THREE.Vector3, yaw: number, progress: number, gate: Gate) {
      const k = clamp01((progress - 0.06) / 0.84);
      const eased = mix(k, k * k * (3 - 2 * k), 0.6);
      const way = yaw + mix(-SWEEP, SWEEP, eased);
      const lean = LEANS * (1 - eased * 1.4);
      ahead.set(-Math.sin(way), 0, -Math.cos(way));
      left.set(-Math.cos(way) * Math.cos(lean), -Math.sin(lean), Math.sin(way) * Math.cos(lean));
      along.crossVectors(ahead, left);
      group.matrix.makeBasis(left, along, ahead).setPosition(eye);
      group.matrixWorldNeedsUpdate = true;
      uniforms.uOver.value = mix(5, OVER, Math.min(1, k * 2.2));
      // Before the fold comes into view the next page is out of reach, and once it has gone by there is nothing else.
      const [before, after] = [clamp01(progress / 0.06), clamp01((1 - progress) / 0.1)];
      gate.normal.copy(left);
      gate.at.copy(eye).addScaledVector(left, before < 1 ? -60 * (1 / Math.max(before, 1e-3) - 1) : 60 * (1 / Math.max(after, 1e-3) - 1));
      gate.glow.setRGB(1, 0.68, 0.36).multiplyScalar(0.8);
      gate.width = 0.22;
    },
  };
}
