import * as THREE from 'three';
import { SHADE, type Matter } from './land';

const PAINT: Record<string, string> = { shell: '#ff5a08', silver: '#8d99ac', rubber: '#e4e8ee', globe: '#4f9df2', lamp: '#f6ffe8' };

/** The headliner before it was finished: the same body and the same dance, with every corner snapped to a grid. */
export function unfinished(performer: THREE.Object3D, m: Matter): { group: THREE.Group; snap: { value: number } } {
  const group = new THREE.Group();
  const snap = { value: 0 };
  const skins: THREE.SkinnedMesh[] = [];
  performer.traverse((node) => {
    if (node instanceof THREE.SkinnedMesh && node.name in PAINT) skins.push(node);
  });
  for (const skin of skins) {
    const mesh = new THREE.SkinnedMesh(
      skin.geometry,
      new THREE.ShaderMaterial({
        uniforms: {
          ...m,
          uSnap: snap,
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
        fragmentShader: /* glsl */ `
varying vec3 vN, vAt, vRest;
uniform vec3 uPaint, uShell; uniform float uGlobe, uTrim, uSnap;
${SHADE}
void main() {
  vec3 n = faceOf(vAt, vN);
  vec3 eye = normalize(cameraPosition - vAt);
  if (dot(n, eye) < 0.0) n = -n;
  vec3 paint = uGlobe > 0.5 && vRest.y < 1.5 ? vec3(0.13, 0.42, 0.04) : uPaint;
  // Snapped this coarsely, the trims would swallow the orange they sit on.
  if (uTrim > 0.5 && uSnap > 0.07 && vRest.y > 0.2) paint = uShell;
  vec3 c = shaded(paint, n, vAt) + paint * 0.16 * uShaded;
  c += (vec3(0.5) + 0.5 * uSunColor) * uShaded * 0.35 * pow(1.0 - max(0.0, dot(n, eye)), 3.0);
  gl_FragColor = vec4(c, 1.0);
}`,
      }),
    );
    mesh.bind(skin.skeleton, skin.bindMatrix);
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return { group, snap };
}
