import * as THREE from 'three';
import { seeded } from '../stage/kit';
import { DARK, paperChunk } from './light';

const MOST = 30;
type Point = readonly [x: number, y: number, z: number];

/** Folded from one square: a neck, a tail, a keel and two wings, with its beak towards -z. A wing is as long as 1.3. */
function folded() {
  const out: number[] = [];
  const leaf = (...points: Point[]) => {
    for (let i = 2; i < points.length; i++) out.push(...points[0], ...points[i - 1], ...points[i]);
  };
  for (const side of [-1, 1]) {
    const x = 0.09 * side;
    leaf([x, 0.12, -0.34], [0, -0.3, 0], [x, 0.12, 0.34]);
    leaf([x, 0.12, -0.34], [x, 0.12, 0.34], [0, 0.26, 0]);
    leaf([0, -0.2, -0.12], [x, 0.12, -0.34], [0, 0.72, -0.86]);
    leaf([0, 0.72, -0.86], [x * 0.7, 0.6, -0.8], [0, 0.52, -1.14]);
    leaf([0, -0.2, 0.12], [x, 0.12, 0.34], [0, 0.66, 1.02]);
    // Each wing has a fold along the middle of it.
    leaf([x, 0.12, -0.36], [1.3 * side, 0.2, -0.16], [0.7 * side, 0.27, 0.03], [x, 0.24, 0]);
    leaf([x, 0.24, 0], [0.7 * side, 0.27, 0.03], [1.3 * side, 0.2, -0.16], [x, 0.12, 0.36]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return geometry;
}

const FLOCK = (() => {
  const random = seeded(1000);
  return Array.from({ length: MOST }, (_, i) => ({
    away: 13 + 33 * ((i % 10) / 10) + 3 * random(),
    high: 15 + 21 * random(),
    from: random() * Math.PI * 2,
    way: i % 4 === 3 ? -1 : 1,
    pace: 5 + 3 * random(),
    size: 1.5 + 1.7 * random(),
    beat: random(),
  }));
})();
const TONES = ['#efe0c2', '#b3151c', '#efe0c2', '#1d4685', '#e0a13c', '#2f7d96'].map((tone) => new THREE.Color(tone));

/** A thousand of them make a wish come true. Here are the first thirty, going round whoever has come in. */
export function buildCranes(uniforms: Record<string, THREE.IUniform>) {
  const geometry = folded();
  const [tones, flaps] = [new Float32Array(MOST * 3), new THREE.InstancedBufferAttribute(new Float32Array(MOST), 1)];
  for (let i = 0; i < MOST; i++) TONES[i % TONES.length].toArray(tones, i * 3);
  flaps.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aTone', new THREE.InstancedBufferAttribute(tones, 3));
  geometry.setAttribute('aFlap', flaps);
  const vertexShader = /* glsl */ `
attribute vec3 aTone; attribute float aFlap;
varying vec3 vWorld, vPlace, vTone;
void main() {
  vec3 p = position;
  float out1 = max(0.0, abs(p.x) - 0.09), a = aFlap * (0.7 + 0.5 * out1);
  p.x = sign(p.x) * (min(abs(p.x), 0.09) + out1 * cos(a));
  p.y += out1 * sin(a);
  vec4 world = instanceMatrix * vec4(p, 1.0);
  vWorld = world.xyz; vPlace = position; vTone = aTone;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;
  const mesh = new THREE.InstancedMesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.DoubleSide,
      vertexShader,
      fragmentShader: /* glsl */ `
${paperChunk}
varying vec3 vWorld, vPlace, vTone;
void main() {
  vec3 view = normalize(cameraPosition - vWorld), n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  if (dot(n, view) < 0.0) n = -n;
  // Waves along the wings, as on the paper that is sold for this.
  vec2 q = vec2(vPlace.x, vPlace.z) * 5.0;
  q.x += mod(floor(q.y), 2.0) * 0.5;
  float ring = abs(length(vec2(fract(q.x) - 0.5, fract(q.y))) - 0.38);
  float soft = max(fwidth(q.x), 0.02);
  vec3 base = mix(vTone, mix(vec3(0.93, 0.85, 0.7), vec3(0.62, 0.05, 0.04), step(0.6, vTone.g)), (1.0 - smoothstep(0.05, 0.05 + soft, ring)) * step(0.12, abs(vPlace.x)) * (1.0 - smoothstep(0.2, 0.7, soft)) * 0.85);
  gl_FragColor = vec4(airy(paper(vWorld, n, view, vPlace.xz * 2.0, base, 1.0, 0.0), vWorld), 1.0);
}`,
    }),
    MOST,
  );
  const caster = new THREE.InstancedMesh(geometry, new THREE.ShaderMaterial({ side: THREE.DoubleSide, vertexShader, fragmentShader: DARK }), MOST);
  caster.instanceMatrix = mesh.instanceMatrix;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = caster.frustumCulled = false;
  const at = new THREE.Vector3();
  const lean = new THREE.Euler(0, 0, 0, 'YXZ');
  const turn = new THREE.Quaternion();
  const size = new THREE.Vector3();
  const pose = new THREE.Matrix4();
  return {
    mesh,
    caster,
    /** Round a point, a stroke of the wings to a beat. `startled` is the seconds since something went off beside one of them. */
    update(middle: THREE.Vector3, time: number, beat: number, startled: (at: THREE.Vector3) => number) {
      for (const [i, { away, high, from, way, pace, size: big, beat: late }] of FLOCK.entries()) {
        const a = from + (way * time * pace) / away;
        const wave = (beat + late) * Math.PI;
        at.set(middle.x + Math.sin(a) * away, middle.y + high + 1.6 * Math.sin(time * 0.6 + from) - 0.25 * big * Math.sin(wave), middle.z + Math.cos(a) * away);
        const since = startled(at);
        const shock = since < 2.5 ? Math.exp(-since * 1.8) : 0;
        at.y += 7 * shock * (1 - Math.exp(-since * 7));
        lean.set(0.12 * Math.cos(wave), a + (way > 0 ? -Math.PI / 2 : Math.PI / 2), way * 0.3 + (since < 2.5 ? Math.PI * 4 * (1 - Math.exp(-since * 2.6)) : 0));
        mesh.setMatrixAt(i, pose.compose(at, turn.setFromEuler(lean), size.setScalar(big)));
        flaps.setX(i, 0.12 + 0.62 * Math.sin(wave * (since < 1.2 ? 4 : 1)));
      }
      mesh.instanceMatrix.needsUpdate = flaps.needsUpdate = true;
    },
  };
}
