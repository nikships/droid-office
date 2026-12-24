import * as THREE from 'three';

/** The plane is this many doors wide and high. The rest of it is the light spilling out. */
const WIDE = 9;
const HIGH = 3;

/** A bright door, standing open by a crack. Its foot is on the origin and it faces +z. */
export function doorway({ wide, high }: { wide: number; high: number }) {
  const uniforms = { uOpen: { value: 0 }, uFlood: { value: 0 }, uShown: { value: 1 }, uLight: { value: 1 } };
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(wide * WIDE, high * HIGH).translate(0, (high * HIGH) / 2, 0),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      fog: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      vertexShader: 'varying vec2 vAt; void main() { vAt = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
varying vec2 vAt;
uniform float uOpen, uFlood, uShown, uLight;
void main() {
  vec2 half_ = vec2(${(wide / 2).toFixed(2)} * uOpen, ${(high / 2).toFixed(2)});
  vec2 p = vAt - vec2(0.0, half_.y);
  vec2 d = abs(p) - half_;
  float outside = length(max(d, 0.0));
  float inside = smoothstep(0.02, -0.02, max(d.x, d.y));
  // Beams through the gap, fanned by its two edges.
  float fan = atan(p.x, p.y + half_.y * 1.8);
  float beams = 0.6 + 0.4 * sin(fan * 23.0) * sin(fan * 9.0 + 1.0);
  vec3 spill = vec3(0.7, 0.86, 1.1) * (0.5 * exp(-outside * 1.6) + 0.12 * exp(-outside * 0.45)) * beams * uShown;
  spill += vec3(0.42, 0.74, 1.0) * uFlood * 0.22 * exp(-outside * 0.16);
  spill *= smoothstep(${((wide * WIDE) / 2).toFixed(1)}, ${((wide * WIDE) / 3).toFixed(1)}, abs(vAt.x)) * smoothstep(${(high * HIGH).toFixed(1)}, ${((high * HIGH) / 2).toFixed(1)}, vAt.y);
  gl_FragColor = vec4((spill + vec3(3.0, 2.95, 2.8) * inside * uShown) * uLight * smoothstep(0.0, 0.01, uOpen), 1.0);
}`,
    }),
  );
  mesh.renderOrder = 3;
  let only: THREE.WebGLRenderTarget | null = null;
  mesh.onBeforeRender = (renderer) => {
    uniforms.uShown.value = !only || renderer.getRenderTarget() === only ? 1 : 0;
    mesh.material.uniformsNeedUpdate = true;
  };
  return {
    mesh,
    /** Leaves the door itself only in what this mirror shows, and its haze in the air as well. */
    mirrored(target: THREE.WebGLRenderTarget | null) {
      only = target;
    },
    /** How far open it is, 0 to 1, how far its light hangs in the air, and how bright all of it is. */
    show(open: number, flood: number, light = 1) {
      uniforms.uLight.value = light;
      uniforms.uOpen.value = Math.min(1, open);
      uniforms.uFlood.value = flood;
    },
    dispose() {
      mesh.geometry.dispose();
      mesh.material.dispose();
    },
  };
}
