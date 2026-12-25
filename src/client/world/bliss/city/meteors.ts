import * as THREE from 'three';

/** From and to in degrees: round from north towards the east, and up. `at` and `long` are in seconds. */
export type Streak = { from: readonly [round: number, up: number]; to: readonly [round: number, up: number]; at: number; long: number; size: number };
export type Meteors = { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; update(time: number): void };

const across = ([round, up]: readonly [number, number]) => {
  const [turn, high] = [THREE.MathUtils.degToRad(round), THREE.MathUtils.degToRad(up)];
  return [Math.sin(turn) * Math.cos(high), Math.sin(high), -Math.cos(turn) * Math.cos(high)];
};

/** Shooting stars, behind everything that stands on the ground. */
export function buildMeteors(streaks: readonly Streak[]): Meteors {
  const STEPS = 40;
  const position: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= STEPS; i++) {
    position.push(i / STEPS, -1, 0, i / STEPS, 1, 0);
    if (i) index.push(i * 2 - 2, i * 2, i * 2 - 1, i * 2 - 1, i * 2, i * 2 + 1);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  const each = (values: number[]) => new THREE.InstancedBufferAttribute(new Float32Array(values), 3);
  geometry.setAttribute('aFrom', each(streaks.flatMap(({ from }) => across(from))));
  geometry.setAttribute('aTo', each(streaks.flatMap(({ to }) => across(to))));
  geometry.setAttribute('aWhen', each(streaks.flatMap(({ at, long, size }) => [at, long, size])));
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: { uNow: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
attribute vec3 aFrom, aTo, aWhen;
uniform float uNow;
varying float vBehind, vAcross, vGlow, vOld;
void main() {
  float since = uNow - aWhen.x;
  float head = clamp(since / aWhen.y, 0.0, 1.0);
  float s = position.x * head;
  vec3 d = normalize(mix(aFrom, aTo, s));
  vec3 side = normalize(cross(aTo - aFrom, d));
  vBehind = head - s;
  vAcross = position.y;
  vOld = max(0.0, since - s * aWhen.y);
  vGlow = aWhen.z * smoothstep(0.0, 0.08, s + 0.02) * step(0.0, since);
  float wide = 0.011 * aWhen.z;
  gl_Position = since < 0.0 || since > aWhen.y + 3.0 ? vec4(2.0, 2.0, 2.0, 1.0) : (projectionMatrix * mat4(mat3(viewMatrix)) * vec4((d + side * position.y * wide) * 1000.0, 1.0)).xyww;
}`,
      fragmentShader: /* glsl */ `
varying float vBehind, vAcross, vGlow, vOld;
void main() {
  float a = abs(vAcross);
  // White at the front, gold behind it, and a thread of smoke that hangs on for a couple of seconds.
  float hot = exp(-vBehind * 26.0) * exp(-vOld * 5.0);
  float tail = exp(-vOld * 2.6);
  float core = exp(-a * a * 60.0), soft1 = exp(-a * a * 7.0);
  vec3 c = vec3(1.0, 0.97, 0.9) * hot * (core * 9.0 + soft1 * 1.4) + vec3(1.0, 0.78, 0.42) * tail * (core * 2.2 + soft1 * 0.22) + vec3(0.42, 0.7, 1.0) * exp(-vOld * 1.1) * core * 0.24;
  gl_FragColor = vec4(c * vGlow * smoothstep(1.0, 0.75, a), 1.0);
}`,
    }),
  );
  mesh.frustumCulled = false;
  // After the sky, which is drawn after everything solid.
  mesh.renderOrder = 11;
  return { mesh, update: (time) => void (mesh.material.uniforms.uNow.value = time) };
}
