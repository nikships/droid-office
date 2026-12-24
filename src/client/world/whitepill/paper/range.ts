import * as THREE from 'three';
import { seeded } from '../stage/kit';
import { paperChunk } from './light';

/** Mountains folded out of the same paper as everything else, all the way round. */
export function buildRange(uniforms: Record<string, THREE.IUniform>) {
  const random = seeded(142);
  const position: number[] = [];
  const tone: number[] = [];
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const face = (shade: number) => {
    for (const [i, p] of [a, b, c].entries()) {
      p.toArray(position, position.length);
      tone.push(shade, i === 0 ? 1 : 0);
    }
  };
  for (const [ring, count, from, to, low, high] of [
    [0, 17, 175, 250, 20, 46],
    [1, 19, 300, 420, 50, 105],
    [2, 23, 520, 760, 90, 190],
  ] as const)
    for (let i = 0; i < count; i++) {
      const at = ((i + random() * 0.7) / count) * Math.PI * 2;
      const away = from + (to - from) * random();
      const tall = low + (high - low) * random() ** 1.4;
      const foot = tall * (0.95 + 0.5 * random());
      const [x, z] = [Math.sin(at) * away, Math.cos(at) * away];
      // Ridges and valleys by turns, like a paper hat half opened.
      const sides = 5 + Math.floor(random() * 3);
      const start = random() * 7;
      const shade = random();
      const rim = Array.from({ length: sides * 2 }, (_, k) => {
        const turn = start + (k / (sides * 2)) * Math.PI * 2;
        const out = foot * (k % 2 ? 0.52 : 1) * (0.82 + 0.36 * random());
        return [x + Math.sin(turn) * out, k % 2 ? -2 : -6, z + Math.cos(turn) * out] as const;
      });
      for (let k = 0; k < rim.length; k++) {
        a.set(x + (ring ? 6 : 2) * (random() - 0.5), tall, z);
        b.set(...rim[k]);
        c.set(...rim[(k + 1) % rim.length]);
        face((shade + (k % 2) * 0.5) % 1);
      }
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('aTone', new THREE.Float32BufferAttribute(tone, 2));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.DoubleSide,
      vertexShader: 'attribute vec2 aTone; varying vec3 vWorld, vFlat; varying vec2 vTone; void main() { vWorld = position; vFlat = normal; vTone = aTone; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
${paperChunk}
varying vec3 vWorld, vFlat; varying vec2 vTone;
void main() {
  vec3 n = normalize(vFlat), view = normalize(cameraPosition - vWorld);
  if (n.y < 0.0) n = -n;
  vec3 base = vTone.x < 0.34 ? vec3(0.03, 0.13, 0.32) : vTone.x < 0.62 ? vec3(0.6, 0.06, 0.035) : vTone.x < 0.8 ? vec3(0.86, 0.45, 0.09) : vec3(0.1, 0.36, 0.42);
  // The tip shows the white of the sheet, and a rule is printed every few metres up it.
  float high = vWorld.y, w = max(fwidth(high) / 9.0, 0.004);
  float rule = smoothstep(0.86 - w, 0.86 + w, fract(high / 9.0)) * smoothstep(0.35, 0.1, w);
  base = mix(base, vec3(0.93, 0.86, 0.73), max(smoothstep(0.62, 0.63, vTone.y), 0.75 * rule));
  gl_FragColor = vec4(airy(paper(vWorld, n, view, vWorld.xz * 0.3 + high * 0.2, base, 0.6 + 0.4 * smoothstep(-5.0, 40.0, high), 0.6), vWorld), 1.0);
}`,
    }),
  );
  mesh.frustumCulled = false;
  return mesh;
}
