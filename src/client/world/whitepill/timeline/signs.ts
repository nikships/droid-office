import * as THREE from 'three';
import { painted } from '../stage/kit';
import { ENDINGS } from './endings';
import { NIGHT } from './night';

/** What an ending was called when somebody committed it, hanging under it on a luggage label. */
export type Sign = { at: THREE.Vector3; height: number; tile: number; s: number; away: number };

const WIDE = 1400;
const HIGH = 96;
const MONO = '"SF Mono", Menlo, Consolas, monospace';

export function buildSigns(signs: readonly Sign[], uniforms: Record<string, THREE.IUniform>) {
  const lines = [...ENDINGS.map(({ bad }) => bad), ...ENDINGS.map(({ good }) => good)];
  const map = painted(WIDE, HIGH * lines.length, (c) => {
    c.font = `600 48px ${MONO}`;
    c.textBaseline = 'middle';
    for (const [i, text] of lines.entries()) {
      const good = i >= ENDINGS.length;
      const width = c.measureText(text).width + 84;
      const y = HIGH * (i + 0.5);
      c.fillStyle = good ? '#ffc95c' : '#0b070c';
      c.strokeStyle = good ? '#fff0bd' : '#ff5a3c';
      c.lineWidth = 4;
      c.beginPath();
      c.roundRect((WIDE - width) / 2, y - 38, width, 76, 16);
      c.fill();
      c.stroke();
      c.fillStyle = good ? '#2a1405' : '#ffb59a';
      c.textAlign = 'center';
      c.fillText(text, WIDE / 2, y + 3);
    }
  });
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.attributes.position);
  geometry.setAttribute('uv', quad.attributes.uv);
  geometry.setAttribute('iAt', new THREE.InstancedBufferAttribute(Float32Array.from(signs.flatMap(({ at, height }) => [...at.toArray(), height])), 4));
  geometry.setAttribute('iTile', new THREE.InstancedBufferAttribute(Float32Array.from(signs.flatMap(({ tile, s, away }) => [tile, s, away])), 3));
  const material = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uMap: { value: map } },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
${NIGHT}
attribute vec4 iAt; attribute vec3 iTile; varying vec2 vUv; varying float vNear; uniform float uTime;
void main() {
  vUv = vec2(uv.x, 1.0 - (iTile.x + step(0.5, goodAt(iTile.y, iTile.z)) * ${ENDINGS.length.toFixed(1)} + 1.0 - uv.y) / ${lines.length.toFixed(1)});
  vec3 at = iAt.xyz; at.y += 0.10 * sin(uTime * 1.6 + iTile.y * 9.0);
  vec4 view = viewMatrix * vec4(at, 1.0);
  // Gone before it can fill the lens.
  vNear = smoothstep(1.2, 2.6, -view.z) * smoothstep(75.0, 45.0, -view.z);
  view.xy += position.xy * vec2(${(WIDE / HIGH).toFixed(3)}, 1.0) * iAt.w;
  gl_Position = projectionMatrix * view;
}`,
    fragmentShader: 'varying vec2 vUv; varying float vNear; uniform sampler2D uMap; void main() { vec4 t = texture2D(uMap, vUv); if (t.a * vNear < 0.01) discard; gl_FragColor = vec4(t.rgb * 1.05, t.a * vNear); }',
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return mesh;
}
