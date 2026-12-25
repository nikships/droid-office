import * as THREE from 'three';
import { LIGHT_GLSL } from '../hill/light';
import { COLORS_GLSL } from './field';

const PAINT: Record<string, string> = { shell: '#ff5a08', silver: '#8d99ac', rubber: '#e4e8ee', globe: '#4f9df2', lamp: '#f6ffe8' };
/** Metres of the grid its corners are snapped to at each level. */
const GRID = [0.13, 0.13, 0.13, 0.1, 0.06, 0.042] as const;
/** From here on it is itself. */
export const ITSELF = 5.6;

/** The headliner before it was finished: the same body and the same dance, in whatever the ground it runs on is made of. */
export function unfinished(performer: THREE.Object3D, light: Record<string, THREE.IUniform>) {
  const group = new THREE.Group();
  const snap = { value: 0 };
  const level = { value: 0 };
  const skins: THREE.SkinnedMesh[] = [];
  const wires: THREE.SkinnedMesh[] = [];
  performer.traverse((node) => {
    if (node instanceof THREE.SkinnedMesh && node.name in PAINT) skins.push(node);
  });
  for (const skin of skins) {
    const made = (wire: boolean) =>
      new THREE.ShaderMaterial({
        wireframe: wire,
        defines: wire ? { WIRE: 1 } : {},
        uniforms: {
          ...light,
          uSnap: snap,
          uLevel: level,
          uPaint: { value: new THREE.Color(PAINT[skin.name]) },
          uGlobe: { value: skin.name === 'globe' ? 1 : 0 },
          uShell: { value: new THREE.Color(PAINT.shell) },
          uTrim: { value: skin.name === 'silver' || skin.name === 'rubber' ? 1 : 0 },
        },
        side: THREE.DoubleSide,
        vertexShader: /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
varying vec3 vN, vAt, vRest;
uniform float uSnap, uLevel;
void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  vec3 transformed = uSnap > 0.0 ? (floor(position / uSnap) + 0.5) * uSnap : position;
  vRest = transformed;
  #include <skinning_vertex>
  vec4 at = modelMatrix * vec4(transformed, 1.0);
  vAt = at.xyz;
  vN = mat3(modelMatrix) * objectNormal;
  gl_Position = projectionMatrix * viewMatrix * at;
  #ifdef WIRE
  gl_Position.z -= 0.0015 * gl_Position.w;
  #endif
  // The same shiver as the ground has.
  if (uLevel > 4.5) gl_Position.xy = floor(gl_Position.xy / gl_Position.w * vec2(224.0, 140.0) + 0.5) / vec2(224.0, 140.0) * gl_Position.w;
}`,
        fragmentShader: /* glsl */ `#define IN_VERTEX
varying vec3 vN, vAt, vRest;
uniform vec3 uPaint, uShell; uniform float uGlobe, uTrim, uSnap, uLevel;
${LIGHT_GLSL}
${COLORS_GLSL}
void main() {
  vec3 n = normalize(cross(dFdx(vAt), dFdy(vAt)));
  vec3 eye = normalize(cameraPosition - vAt);
  if (dot(n, eye) < 0.0) n = -n;
  vec3 paint = uGlobe > 0.5 && vRest.y < 1.5 ? vec3(0.13, 0.42, 0.04) : uPaint;
  // Snapped this coarsely, the trims would swallow the orange they sit on.
  if (uTrim > 0.5 && uSnap > 0.07 && vRest.y > 0.2) paint = uShell;
  vec3 c = paint * (lightOn(n, 1.0) * 0.8 + 0.22);
  c += sunColor * 0.2 * pow(1.0 - max(0.0, dot(n, eye)), 3.0);
  // Few colours leave no room for shade on it: it has to stay the orange one.
  if (uLevel < 3.5) c = paint * (uLevel < 2.5 ? 1.0 : 0.72 + 0.62 * max(0.0, dot(n, normalize(vec3(0.4, 0.8, 0.5)))));
  c = inColors(c, uLevel, floor(vRest.xy / 0.05));
  if (uLevel > 1.5 && uLevel < 2.5) c *= n.y < -0.1 || abs(n.x) > 0.8 ? 0.62 : 1.0;
  if (uLevel > 3.5) {
    // Painted on in squares, and then, once it has corners, a stretched photograph of paint.
    vec3 cell = floor(vRest / (uLevel < 4.5 ? 0.055 : 0.02));
    c *= 0.82 + 0.36 * fract(sin(dot(cell, vec3(12.98, 78.23, 37.72))) * 43758.5);
    if (uLevel > 4.5) c = early(c);
  }
  #ifdef WIRE
  c = mix(uShell, uPaint, 0.3) * 1.5;
  #endif
  gl_FragColor = vec4(c, 1.0);
}`,
      });
    for (const wire of [false, true]) {
      const mesh = new THREE.SkinnedMesh(skin.geometry, made(wire));
      mesh.bind(skin.skeleton, skin.bindMatrix);
      mesh.frustumCulled = false;
      group.add(mesh);
      if (wire) wires.push(mesh);
    }
  }
  return {
    group,
    show(at: number) {
      level.value = at;
      snap.value = GRID[Math.floor(at + 0.5)] ?? 0;
      for (const mesh of wires) mesh.visible = at >= 0.5 && at < 1.5;
    },
  };
}
