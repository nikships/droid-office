import * as THREE from 'three';
import { seeded } from '../../concert/crowd/seating';
import { HOURS_GLSL } from './hours';
import { BAY, STOREY, towers } from './plan';
import { HASH_GLSL } from './towers';

const COUNT = 7000;

/** The light out of every window that goes dark. It gets out, climbs over the street, and is a star by the time it is over the roofs. */
export function buildSparks(uniforms: Record<string, THREE.IUniform>): THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const random = seeded(404);
  // Only faces that can be seen from the avenue and the park.
  const faces = towers()
    .filter(({ tiers: [{ x, z }] }) => Math.abs(x) < 100 && z < -60 && z > -400)
    .flatMap((tower) => tower.tiers.flatMap((tier, t) => [0, tier.x < 0 ? 1 : 3, 2].map((side) => ({ tower, tier, side, street: t === 0 }))));
  const areas = faces.map(({ tier: { w, d, from, to }, side }) => (side % 2 ? d : w) * (to - from));
  const whole = areas.reduce((sum, area) => sum + area, 0);
  const [at, out, home, hub] = [[], [], [], []] as number[][];
  faces.forEach(({ tower, tier: { x, z, w, d, from, to }, side, street }, i) => {
    const long = side % 2 ? d : w;
    const bays = Math.round(long / BAY);
    for (let n = Math.round((COUNT * areas[i]) / whole); n > 0; n--) {
      const along = (Math.floor(random() * bays) + 0.5) * BAY - long / 2;
      const low = Math.round(from / STOREY) + (street ? 2 : 0);
      const storey = low + Math.floor(random() * (Math.round(to / STOREY) - low));
      const [nx, nz] = [
        [0, 1],
        [1, 0],
        [0, -1],
        [-1, 0],
      ][side];
      at.push(x + (nx * w) / 2 + Math.abs(nz) * along, (storey + 0.5) * STOREY, z + (nz * d) / 2 + Math.abs(nx) * along);
      out.push(nx, nz, random(), random());
      home.push(tower.id, side, storey, tower.storeys);
      hub.push(tower.tiers[0].x, tower.tiers[0].z, tower.late);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute('aOut', new THREE.Float32BufferAttribute(out, 4));
  geometry.setAttribute('aHome', new THREE.Float32BufferAttribute(home, 4));
  geometry.setAttribute('aHub', new THREE.Float32BufferAttribute(hub, 3));
  const points = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
attribute vec4 aOut, aHome;
attribute vec3 aHub;
uniform float uBeat, uTall, uKick;
varying vec3 vC;
${HASH_GLSL}
${HOURS_GLSL}
void main() {
  float age = uBeat - outAt(aHub, aHome.x, aHome.w, aHome.z) - 0.3 * aOut.z;
  vec2 shut = shutOf(aHome.x, aHome.y);
  age = max(age, shutAt(shut, aHome.z, uBeat) - 0.15 * aOut.z);
  if (age < 0.0 || age > 9.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; vC = vec3(0.0); return; }
  vec3 p = position;
  float free = 1.0 - exp(-age * 1.6);
  p.xz += aOut.xy * (0.4 + (3.0 + 9.0 * aOut.w) * free);
  p.xz += vec2(sin(age * 1.9 + aOut.z * 40.0), cos(age * 1.5 + aOut.w * 40.0)) * (0.5 + 1.1 * age) * free;
  p.y += (1.2 + 2.6 * aOut.z) * age + (0.9 + 1.8 * aOut.w) * age * age;
  vec4 v = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * v;
  float born = 1.0 + 2.5 * exp(-age * 3.0);
  float star = smoothstep(1.0, 6.0, age);
  gl_PointSize = clamp(mix(0.42, 0.7, star) * born * uTall * projectionMatrix[1][1] * 0.5 / max(1.0, -v.z), 2.2, 40.0);
  float flicker = 0.7 + 0.3 * sin(uBeat * (5.0 + 9.0 * aOut.w) + aOut.z * 60.0);
  vC = mix(vec3(1.0, 0.62, 0.24), vec3(0.72, 0.85, 1.0), star) * (0.9 + 0.5 * uKick * (1.0 - star)) * born * flicker * smoothstep(9.0, 6.5, age) * smoothstep(1.5, 5.0, -v.z);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vC;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float d = dot(q, q);
  if (d > 1.0) discard;
  gl_FragColor = vec4((vC * exp(-d * 5.0) * 1.3 + vC.r * vec3(1.0, 0.95, 0.85) * exp(-d * 40.0) * 2.0) * (1.0 - d), 1.0);
}`,
    }),
  );
  points.frustumCulled = false;
  points.renderOrder = 6;
  return points;
}
