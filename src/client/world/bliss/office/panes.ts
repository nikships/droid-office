import * as THREE from 'three';
import { glazing } from '../../concert/office/light';
import { HEAVEN, type SkyDome } from './clouds';

/** Out of every window of this office there is the hill, whatever is really out there. */
export function windows(dome: SkyDome) {
  const glass = new THREE.ShaderMaterial({
    uniforms: dome,
    side: THREE.DoubleSide,
    vertexShader: 'varying vec3 vAt; void main() { vec4 at = modelMatrix * vec4(position, 1.0); vAt = at.xyz; gl_Position = projectionMatrix * viewMatrix * at; }',
    fragmentShader: /* glsl */ `
      varying vec3 vAt;
      uniform float hole;
      ${HEAVEN}
      float ridge(float a, float k, float s) { return sin(a * k + s) * 0.6 + sin(a * k * 2.3 + s * 1.7) * 0.25 + sin(a * k * 5.1 + s * 3.1) * 0.05; }
      void main() {
        vec3 d = normalize(vAt - cameraPosition);
        vec3 c = heaven(cameraPosition, d);
        float a = atan(d.z, d.x);
        vec3 lawn = mix(vec3(0.012, 0.03, 0.07), mix(vec3(0.18, 0.46, 0.06), vec3(0.3, 0.34, 0.05), sunrise), day);
        vec3 haze = mix(vec3(0.03, 0.07, 0.2), mix(vec3(0.42, 0.66, 0.95), vec3(1.0, 0.62, 0.36), sunrise), day);
        for (int i = 0; i < 3; i++) {
          float k = float(i);
          float top = 0.028 - k * 0.042 + ridge(a, 3.0 + k * 0.8, 1.3 + k * 2.4) * (0.03 + k * 0.01);
          float in_ = smoothstep(0.0, 0.003, top - d.y);
          float slope = clamp((top - d.y) * 7.0, 0.0, 1.0);
          // Cloud shadows lie on it, and the wind goes over it in long rows.
          vec2 field = cameraPosition.xz * 0.004 + d.xz / max(top - d.y + 0.03, 0.03) * 0.012 + k * 0.37;
          float shade = texture2D(layer, field + time * 0.0015).a, rows = texture2D(layer, field * vec2(5.0, 17.0) + time * 0.01).a;
          vec3 green = mix(lawn * 1.7, lawn * 0.75, slope) * (1.12 - 0.34 * shade) * (0.93 + 0.14 * rows);
          green += vec3(1.0, 0.6, 0.18) * sunrise * day * exp(-slope * 9.0) * pow(max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(sunAt.x, 0.0, sunAt.z))), 0.0), 5.0) * 0.9;
          c = mix(c, mix(green, haze, 0.55 - k * 0.24), in_);
        }
        gl_FragColor = vec4(c, 1.0 - hole);
      }`,
  });
  const group = new THREE.Group();
  group.add(...glazing(glass));
  return group;
}
