import * as THREE from 'three';

export type Eye = {
  mesh: THREE.Mesh;
  /** `open` 0 shut to 1 wide. `gold` 0 is the red machine eye, 1 the sun it turns out to be. */
  update(open: number, gold: number, pulse: number): void;
};

/** Skynet's eye on the horizon. It opens red, looks round, and turns out to be the sunrise. */
export function eye(radius: number): Eye {
  const uniforms = { uOpen: { value: 0 }, uGold: { value: 0 }, uPulse: { value: 0 } };
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(radius * 6, radius * 6),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: 'varying vec2 p; void main(){ p = (uv - 0.5) * 6.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec2 p; uniform float uOpen, uGold, uPulse;
        void main() {
          float r = length(p);
          float w = fwidth(r) + 0.004;
          float lid = sqrt(max(0.0, 1.0 - p.x * p.x)) * uOpen;
          float slit = smoothstep(w * 2.0, -w * 2.0, abs(p.y) - lid);
          float disc = smoothstep(w, -w, r - 1.0);
          float ring = exp(-pow((r - 0.62) * 9.0, 2.0)) + 0.5 * exp(-pow((r - 0.86) * 26.0, 2.0));
          float spokes = 0.75 + 0.25 * sin(atan(p.y, p.x) * 64.0);
          vec3 machine = vec3(0.10, 0.004, 0.0) + vec3(2.3, 0.10, 0.03) * (ring * spokes * 0.7 + exp(-r * r * 26.0) * 3.4);
          vec3 sun = mix(vec3(3.4, 2.3, 1.05), vec3(3.0, 1.25, 0.34), smoothstep(0.2, 1.0, r));
          vec3 c = mix(machine, sun, uGold);
          float body = disc * mix(slit, 1.0, uGold * step(0.999, uOpen));
          float halo = exp(-max(0.0, r - 0.9) * mix(2.4, 1.15, uGold)) * smoothstep(3.0, 1.6, r) * uOpen * (0.35 + 0.2 * uPulse);
          vec3 air = mix(vec3(0.9, 0.05, 0.03), vec3(1.15, 0.6, 0.2), uGold) * halo * (1.0 - body);
          gl_FragColor = vec4(c * body + air, max(body, halo * 0.55));
        }`,
    }),
  );
  mesh.renderOrder = -5;
  return {
    mesh,
    update(open, gold, pulse) {
      uniforms.uOpen.value = open;
      uniforms.uGold.value = gold;
      uniforms.uPulse.value = pulse;
    },
  };
}
