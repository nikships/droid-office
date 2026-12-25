import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { type Page, pageChunk } from './page';
import { BUTTONS, sideOf } from './sketch';

export type Press = {
  /** 0 under the page, 1 standing on it. A spring may take it a little past. */
  up: number;
  /** 0 out, 1 all the way in. */
  down: number;
  /** Light inside the plastic. */
  lit: number;
  /** Metres it has dropped since the page went. */
  fallen: number;
};
/** Green for Yes and blue for Also yes: the deep of the plastic, its lit side, and the light in it. */
export const COLOURS = [
  { deep: '#067a4b', pale: '#2fd48a', glow: '#a6ffd2' },
  { deep: '#0a3fc4', pale: '#2f8dff', glow: '#a8dcff' },
] as const;

/** How high the top of a button is over the page. */
export const topOf = ({ up, down, fallen }: Press) => BUTTONS.high * up - (BUTTONS.high * 0.12 + 0.3) * (1 - up) - BUTTONS.travel * down - fallen;

/** Two buttons of clear candy plastic lying on the page, as big as houses. */
export function buildPads(page: Page) {
  const { width, high, long } = BUTTONS;
  const solid = new RoundedBoxGeometry(width, high, long, 8, 0.75);
  const shell = new THREE.InstancedBufferGeometry();
  shell.setAttribute('position', solid.getAttribute('position'));
  shell.setIndex(solid.getIndex());
  shell.instanceCount = page.casting.copies;
  const plastic = ({ deep, pale, glow }: (typeof COLOURS)[number], mirror: 1 | -1) =>
    new THREE.ShaderMaterial({
      side: mirror < 0 ? THREE.BackSide : THREE.FrontSide,
      uniforms: {
        ...page.uniforms,
        uDeep: { value: new THREE.Color(deep) },
        uPale: { value: new THREE.Color(pale) },
        uGlow: { value: new THREE.Color(glow) },
        uLit: { value: 0 },
        uTime: { value: 0 },
        uFallen: { value: 0 },
        uMirror: { value: mirror },
      },
      vertexShader: /* glsl */ `
uniform float uMirror;
varying vec3 vPlace, vNormal, vLocal;
void main() {
  vLocal = position;
  vNormal = normal * vec3(1.0, uMirror, 1.0);
  vec4 place = modelMatrix * vec4(position, 1.0);
  place.y *= uMirror;
  vPlace = place.xyz;
  gl_Position = projectionMatrix * viewMatrix * place;
}`,
      fragmentShader: /* glsl */ `
varying vec3 vPlace, vNormal, vLocal;
uniform vec3 uDeep, uPale, uGlow;
uniform float uLit, uMirror, uTime, uFallen;
${pageChunk}
// Bubbles rising inside, further in than the skin, so they slide behind it as the eye moves.
float bubbles(vec2 at, float size, float speed) {
  at.y += uTime * speed;
  vec2 cell = floor(at / size);
  vec2 p = fract(at / size) - 0.5;
  float r = 0.05 + 0.17 * chance2(cell);
  p -= (vec2(chance2(cell + 3.1), chance2(cell + 7.7)) - 0.5) * (0.9 - 2.0 * r);
  float d = length(p) / r;
  float ring = smoothstep(1.0, 0.86, d) * (0.18 + 0.82 * smoothstep(0.45, 0.95, d));
  return step(0.55, chance2(cell + 1.7)) * (ring + 1.4 * smoothstep(0.34, 0.1, length(p / r - vec2(-0.32, -0.38))));
}
void main() {
  vec3 place = vec3(vPlace.x, vPlace.y * uMirror, vPlace.z);
  if (place.y < 0.0 && uFallen < 0.001) discard;
  vec3 eye = normalize(vPlace - cameraPosition);
  vec3 n = normalize(vNormal);
  eye.y *= uMirror;
  n.y *= uMirror;
  float top = smoothstep(0.5, 0.95, n.y);
  vec2 q = vLocal.xz / vec2(${(width / 2).toFixed(3)}, ${(long / 2).toFixed(3)});
  float up = vLocal.y / ${high.toFixed(3)} + 0.5;
  // Light comes in at the top, crosses the plastic and pools at the foot of the far side.
  vec3 c = mix(uDeep, uPale, mix(0.15 + 0.5 * up, 0.55 + 0.45 * q.y, top));
  c += uGlow * 0.4 * exp(-up * 4.0) * (1.0 - top);
  vec3 inward = refract(eye, n, 0.72);
  vec2 slip = inward.xz / max(-inward.y, 0.35);
  c += uGlow * top * (0.36 * bubbles(vLocal.xz + slip * 0.6, 1.1, 0.25) + 0.2 * bubbles(vLocal.xz + slip * 1.3 + 5.0, 0.6, 0.15));
  float side = max(abs(q.x), abs(q.y));
  float rim = smoothstep(0.86, 1.0, side) * top;
  c = mix(c, uGlow * 0.9, rim * 0.35);
  // Lit from inside: a hot middle, and the light running out along every edge.
  c += uGlow * uLit * (0.95 * exp(-dot(q, q) * 2.0) * top + 0.3 + 0.8 * rim);
  vec2 d = abs(vLocal.xz - vec2(0.0, ${(-long * 0.27).toFixed(3)})) - vec2(${(width / 2 - 1.1).toFixed(3)}, ${(long * 0.17 - 0.5).toFixed(3)});
  float gel = 1.0 - smoothstep(0.42, 0.5, length(max(d, 0.0)));
  c = mix(c, vec3(1.0), gel * top * mix(0.34, 0.04, smoothstep(-0.95, -0.2, q.y)));
  float facing = max(-dot(eye, n), 0.0);
  c = mix(c, around(place, reflect(eye, n)), 0.07 + 0.55 * pow(1.0 - facing, 4.0));
  c *= 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.9, place.y)) * step(uFallen, 0.001);
  if (uMirror < 0.0) c = mix(c, uPaper, smoothstep(0.0, 6.0, place.y) * 0.6);
  gl_FragColor = vec4(c, 1.0);
}`,
    });
  const shade = new THREE.ShaderMaterial({
    ...page.casting.state,
    // The lit side of a convex solid covers its shadow exactly once, so the lamp's parts add up.
    side: THREE.FrontSide,
    uniforms: page.uniforms,
    vertexShader: `${page.casting.chunk}\nvoid main() { vec3 p = (modelMatrix * vec4(position, 1.0)).xyz; p.y = max(p.y, 0.0); gl_Position = onFloor(fallen(p)); }`,
    fragmentShader: page.casting.fragmentShader,
  });
  const group = new THREE.Group();
  const buttons = COLOURS.map((colour, i) => {
    const front = new THREE.Mesh(solid, plastic(colour, 1));
    const mirrored = new THREE.Mesh(solid, plastic(colour, -1));
    const shadow = new THREE.Mesh(shell, shade);
    mirrored.renderOrder = -2;
    const all = [front, mirrored, shadow];
    for (const mesh of all) {
      mesh.frustumCulled = false;
      mesh.position.set(sideOf(i), 0, BUTTONS.z);
    }
    group.add(front, mirrored);
    page.casters.add(shadow);
    return { all, materials: [front.material, mirrored.material] };
  });
  return {
    group,
    update(presses: readonly Press[], time: number) {
      for (const [i, { all, materials }] of buttons.entries()) {
        const { up, lit, fallen } = presses[i];
        for (const mesh of all) {
          mesh.visible = up > 0.001;
          mesh.position.y = topOf(presses[i]) - high / 2;
        }
        for (const material of materials) {
          material.uniforms.uLit.value = lit;
          material.uniforms.uFallen.value = fallen;
          material.uniforms.uTime.value = time + i * 7;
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
