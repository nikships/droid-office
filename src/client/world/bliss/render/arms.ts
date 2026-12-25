import * as THREE from 'three';
import { COLORS_GLSL } from './field';
import { ITSELF } from './hero';

/** Metres of the grid their corners are snapped to at each level. */
const GRID = [0.02, 0.02, 0.016, 0.012, 0.009, 0.005] as const;

/**
 * The owner's own gloves and sleeves before they were finished. They are drawn by whoever draws the hands, with other
 * lights and another camera, so this has to be raw: then it is one and the same program there as on the hidden thing in the
 * place that gets it linked.
 */
export function unfinishedArms() {
  const uniforms = {
    uPaint: { value: new THREE.Color() },
    uSkinned: { value: 0 },
    uLevel: { value: 0 },
    uSnap: { value: 0 },
  };
  const material = new THREE.RawShaderMaterial({
    uniforms,
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `precision highp float; precision highp int;
in vec3 position; in vec4 skinIndex, skinWeight;
out vec3 vAt, vRest;
uniform mat4 modelViewMatrix, projectionMatrix, bindMatrix, bindMatrixInverse;
uniform highp sampler2D boneTexture;
uniform float uSkinned, uLevel, uSnap;
mat4 boneAt(float i) {
  int wide = textureSize(boneTexture, 0).x, j = int(i) * 4;
  int x = j % wide, y = j / wide;
  return mat4(texelFetch(boneTexture, ivec2(x, y), 0), texelFetch(boneTexture, ivec2(x + 1, y), 0), texelFetch(boneTexture, ivec2(x + 2, y), 0), texelFetch(boneTexture, ivec2(x + 3, y), 0));
}
void main() {
  vRest = (floor(position / uSnap) + 0.5) * uSnap;
  vec4 at = vec4(vRest, 1.0);
  if (uSkinned > 0.5) {
    vec4 bound = bindMatrix * at;
    at = bindMatrixInverse * (boneAt(skinIndex.x) * bound * skinWeight.x + boneAt(skinIndex.y) * bound * skinWeight.y + boneAt(skinIndex.z) * bound * skinWeight.z + boneAt(skinIndex.w) * bound * skinWeight.w);
  }
  vec4 seen = modelViewMatrix * vec4(at.xyz, 1.0);
  vAt = seen.xyz;
  gl_Position = projectionMatrix * seen;
  // The same shiver as the ground has.
  if (uLevel > 4.5) gl_Position.xy = floor(gl_Position.xy / gl_Position.w * vec2(224.0, 140.0) + 0.5) / vec2(224.0, 140.0) * gl_Position.w;
}`,
    fragmentShader: /* glsl */ `precision highp float; precision highp int;
in vec3 vAt, vRest;
out vec4 color;
uniform vec3 uPaint; uniform float uLevel;
${COLORS_GLSL.replaceAll('gl_FragColor', 'color')}
void main() {
  vec3 n = normalize(cross(dFdx(vAt), dFdy(vAt)));
  if (dot(n, vAt) > 0.0) n = -n;
  float light = max(dot(n, normalize(vec3(-0.25, 0.85, 0.45))), 0.0);
  // With so few colours there is no black, so the gloves are the white ones everybody had.
  float dark = step(dot(uPaint, vec3(0.3, 0.6, 0.1)), 0.06);
  vec3 c;
  if (uLevel < 0.5) c = SIXTEEN[0];
  else if (uLevel < 1.5) {
    vec3 at = abs(fract(vRest / 0.016 + 0.5) - 0.5) * 0.016;
    c = wired(min(at.x, min(at.y, at.z)), length(fwidth(vRest)) * 0.6, 0.016, 1.0);
  } else if (uLevel < 3.5) {
    c = mix(uPaint, vec3(0.95), dark);
    c = uLevel < 2.5 ? (dark > 0.5 ? (light > 0.12 ? FOUR[2] : FOUR[0]) : (light > 0.3 ? FOUR[3] : SIXTEEN[0])) : inColors(c * (0.3 + 0.8 * light), uLevel, floor(gl_FragCoord.xy * 0.25));
  } else {
    // Painted in squares, and then a stretched photograph of cloth.
    vec3 cell = floor(vRest / (uLevel < 4.5 ? 0.012 : 0.006));
    c = (uPaint + 0.035 * dark) * (0.45 + 0.85 * light) * (0.68 + 0.64 * fract(sin(dot(cell, vec3(12.98, 78.23, 37.72))) * 43758.5));
    if (uLevel > 4.5) c = early(c);
  }
  color = vec4(mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)), 1.0);
}`,
  });
  material.onBeforeRender = (_renderer, _scene, _camera, _geometry, object) => {
    const own = (object as THREE.Mesh).material as THREE.Material & { color?: THREE.Color };
    if (own.color) uniforms.uPaint.value.copy(own.color);
    uniforms.uSkinned.value = object instanceof THREE.SkinnedMesh ? 1 : 0;
    material.uniformsNeedUpdate = true;
  };
  const linked = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.1), material);
  linked.visible = false;
  return {
    linked,
    /** What to draw them in at a level, or null once they are their own. */
    at(level: number): THREE.Material | null {
      const whole = Math.floor(level + 0.5);
      uniforms.uLevel.value = whole;
      uniforms.uSnap.value = GRID[whole] ?? 1;
      return level >= ITSELF - 0.1 || whole >= GRID.length ? null : material;
    },
  };
}
