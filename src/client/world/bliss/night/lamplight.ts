import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';
import { BED } from './way';

const MOTES = 260;
/** Metres round the bed that dust hangs in, and how high. */
const AIR = { wide: 7, high: 5.5 } as const;

/** What the one lamp in the dark does to the air: a halo, and dust that drifts up through it, warm by the bed and blue by the machine. */
export function lamplight() {
  const next = seeded(43);
  const uniforms = { clock: { value: 0 }, warm: { value: 0 }, cool: { value: 0 }, pixel: { value: 0.001 } };
  const halo = new THREE.Mesh(
    new THREE.PlaneGeometry(6.4, 6.4),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: 'varying vec2 vAt; void main() { vAt = position.xy / 3.2; vec4 p = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); p.xy += position.xy; p.z += 0.7; gl_Position = projectionMatrix * p; }',
      fragmentShader:
        'varying vec2 vAt; uniform float warm; void main() { float r = length(vAt); float a = 0.2 * exp(-r * r * 7.0) + 0.42 * exp(-r * r * 60.0); gl_FragColor = vec4(vec3(1.0, 0.5, 0.17) * a * warm * smoothstep(1.0, 0.7, r), 1.0); }',
    }),
  );
  const at = new Float32Array(MOTES * 3);
  const own = new Float32Array(MOTES * 2);
  for (let i = 0; i < MOTES; i++) {
    const [away, round] = [AIR.wide * Math.sqrt(next()), next() * Math.PI * 2];
    at.set([BED.x + 0.6 + away * Math.cos(round), next() * AIR.high, BED.z + 1.4 + 0.8 * away * Math.sin(round)], i * 3);
    own.set([next(), next()], i * 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(at, 3));
  geo.setAttribute('own', new THREE.BufferAttribute(own, 2));
  const motes = new THREE.Points(
    geo,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec2 own;
        varying vec3 vTint;
        uniform float clock, warm, cool, pixel;
        void main() {
          vec3 p = position;
          p.y = mod(p.y + clock * (0.1 + 0.16 * own.x), ${AIR.high.toFixed(1)});
          p.x += 0.35 * sin(clock * 0.5 + own.y * 40.0);
          p.z += 0.3 * cos(clock * 0.4 + own.x * 50.0);
          float near = exp(-0.16 * dot(p - vec3(${BED.x.toFixed(2)}, 0.9, ${BED.z.toFixed(2)}), p - vec3(${BED.x.toFixed(2)}, 0.9, ${BED.z.toFixed(2)})));
          float glint = pow(0.5 + 0.5 * sin(clock * (1.0 + 2.0 * own.y) + own.x * 60.0), 3.0);
          float ends = smoothstep(0.0, 0.5, p.y) * smoothstep(${AIR.high.toFixed(1)}, ${(AIR.high - 1).toFixed(1)}, p.y);
          vTint = (vec3(1.0, 0.56, 0.22) * near * 2.6 * warm + vec3(0.2, 0.55, 1.0) * 0.5 * cool) * (0.25 + glint) * ends;
          vec4 seen = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * seen;
          float size = (0.012 + 0.014 * own.x) / (max(0.4, -seen.z) * pixel);
          vTint *= min(1.0, size * size / 4.0) * smoothstep(0.4, 1.2, -seen.z);
          gl_PointSize = clamp(size, 2.0, 40.0);
        }`,
      fragmentShader: 'varying vec3 vTint; void main() { float r = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vTint * smoothstep(1.0, 0.1, r), 1.0); }',
    }),
  );
  motes.frustumCulled = halo.frustumCulled = false;
  halo.renderOrder = motes.renderOrder = 3;
  const group = new THREE.Group();
  group.add(halo, motes);
  return {
    group,
    /** `bulb` is where the lamp itself is. */
    show(time: number, bulb: THREE.Vector3, warm: number, cool: number, pixel: number) {
      group.visible = warm + cool > 0.004;
      halo.position.copy(bulb);
      uniforms.clock.value = time;
      uniforms.warm.value = warm;
      uniforms.cool.value = cool;
      uniforms.pixel.value = pixel;
    },
  };
}
