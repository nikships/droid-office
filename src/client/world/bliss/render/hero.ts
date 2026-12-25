import * as THREE from 'three';
import { LIGHT_GLSL } from '../hill/light';
import { COLORS_GLSL } from './field';

const PAINT: Record<string, string> = { shell: '#ff5a08', silver: '#8d99ac', rubber: '#e4e8ee', globe: '#4f9df2', lamp: '#f6ffe8' };
/** Metres of the grid its corners are snapped to at each level. */
const GRID = [0.17, 0.17, 0.115, 0.078, 0.046, 0.022] as const;
/** From here on it is itself. */
export const ITSELF = 5.6;

/** The headliner before it was finished: the same body and the same dance, as blocky and as colourful as the ground it runs on. */
export function unfinished(performer: THREE.Object3D, light: Record<string, THREE.IUniform>) {
  const group = new THREE.Group();
  const snap = { value: 0 };
  const level = { value: 0 };
  const skins: THREE.SkinnedMesh[] = [];
  performer.traverse((node) => {
    if (node instanceof THREE.SkinnedMesh && node.name in PAINT) skins.push(node);
  });
  for (const skin of skins) {
    const mesh = new THREE.SkinnedMesh(
      skin.geometry,
      new THREE.ShaderMaterial({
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
uniform float uSnap;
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
  if (uLevel < 2.5) c = paint * (0.9 + 0.5 * max(0.0, n.y));
  gl_FragColor = vec4(inColors(c, uLevel, floor(vRest.xy / 0.05)), 1.0);
}`,
      }),
    );
    mesh.bind(skin.skeleton, skin.bindMatrix);
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return {
    group,
    show(at: number) {
      level.value = at;
      snap.value = GRID[Math.floor(at + 0.5)] ?? 0;
    },
  };
}
