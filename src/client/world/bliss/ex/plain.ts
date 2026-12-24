import * as THREE from 'three';
import { GRAIN } from './grain';

const DUSK = /* glsl */ `
vec3 dusk(vec3 d) {
  float up = max(d.y, 0.0);
  vec3 c = mix(vec3(0.090, 0.260, 0.780), vec3(0.006, 0.022, 0.110), pow(up, 0.42));
  c += vec3(0.38, 0.66, 1.00) * exp(-up * 15.0) * (0.55 + 0.45 * smoothstep(0.6, -1.0, d.z));
  c += vec3(0.80, 0.93, 1.00) * exp(-up * 60.0) * 0.55 * smoothstep(0.3, -1.0, d.z);
  return c;
}`;

/** A plain of dark blue glass with nothing on it to the horizon, under the light of a screen that has just been switched on. */
export function buildPlain(grain: THREE.Texture) {
  const uniforms = {
    uGrain: { value: grain },
    /** Rings running out from where something hit the glass: x, z, seconds since, strength. */
    uHits: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, -1, 0)) },
    /** The mouth of the bin, where there is no glass. */
    uHole: { value: new THREE.Vector3(0, 0, 0) },
  };
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1500, 32, 24),
    new THREE.ShaderMaterial({
      uniforms: { uGrain: { value: grain } },
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: 'varying vec3 vAt; void main() { vAt = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
      fragmentShader: `varying vec3 vAt;\n${GRAIN}\n${DUSK}
      void main() {
        vec3 d = normalize(vAt);
        vec2 p = d.xz / (abs(d.y) + 0.12);
        float veil = smoothstep(0.48, 0.80, nFbm(p * vec2(0.5, 1.6) + 3.0)) * smoothstep(0.02, 0.2, d.y);
        gl_FragColor = vec4(dusk(vec3(d.x, abs(d.y), d.z)) + vec3(0.10, 0.20, 0.46) * veil, 1.0);
      }`,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  const glass = new THREE.Mesh(
    new THREE.CircleGeometry(900, 96).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `
      varying vec3 vW; uniform vec4 uHits[4]; uniform vec3 uHole;
      ${GRAIN}
      ${DUSK}
      void main() {
        if (uHole.z > 0.0 && distance(vW.xz, uHole.xy) < uHole.z) discard;
        vec3 eye = normalize(vW - cameraPosition);
        vec2 p = vW.xz;
        vec2 tilt = (vec2(nNoise(p * 0.10), nNoise(p * 0.10 + 7.0)) - 0.5) * 0.012;
        float ring = 0.0;
        for (int i = 0; i < 4; i++) {
          vec4 h = uHits[i];
          if (h.z < 0.0 || h.w <= 0.0) continue;
          vec2 from = p - h.xy;
          float d = length(from);
          float front = d - h.z * 62.0;
          float wave = exp(-front * front * 0.05) * h.w * exp(-h.z * 1.7) / (1.0 + d * 0.012);
          tilt += from / max(d, 0.1) * sin(front * 0.9) * wave * 0.20;
          ring += wave * (0.5 + 0.5 * cos(front * 0.9));
        }
        vec3 n = normalize(vec3(tilt.x, 1.0, tilt.y));
        vec3 r = reflect(eye, n);
        r.y = abs(r.y);
        float f = 0.05 + 0.95 * pow(1.0 - clamp(dot(-eye, n), 0.0, 1.0), 4.0);
        // Joints between panes thirty metres across, so the plain has a size.
        vec2 pane = abs(fract(p / 30.0 + 0.5) - 0.5) * 30.0;
        float aa = max(fwidth(p.x), fwidth(p.y));
        float joint = 1.0 - smoothstep(0.05, 0.05 + aa * 1.5 + 0.03, min(pane.x, pane.y));
        vec3 body = mix(vec3(0.006, 0.024, 0.115), vec3(0.012, 0.050, 0.210), nFbm(p * 0.03));
        vec3 c = mix(body, dusk(r) * 0.85, f);
        c += vec3(0.16, 0.38, 0.85) * joint * 0.30 * exp(-length(vW - cameraPosition) * 0.008);
        c += vec3(0.35, 0.72, 1.0) * ring * 0.55;
        gl_FragColor = vec4(c, 1.0 - mix(0.20, 0.55, f));
      }`,
    }),
  );
  glass.renderOrder = 1;
  return { dome, glass, uniforms };
}
