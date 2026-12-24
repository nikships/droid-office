import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DUSK_GLSL } from './dusk';

/** Of a swing for somebody 1.7 m tall, standing on it: half the way between the ropes, how far in front of the feet they hang, and the seat's depth. */
export const SEAT = { half: 0.37, ahead: 0.4, deep: 0.44 } as const;
const RINGS = 72;
const SIDES = 6;

/** Polished wire at dusk: the sky it stands in, the lit city under it, and the sun down one side. */
const SILVER = /* glsl */ `
${DUSK_GLSL}
vec3 silver(vec3 n, vec3 eye) {
  vec3 back = reflect(eye, n);
  vec3 c = duskAt(normalize(vec3(back.x, abs(back.y) + 0.02, back.z))) * mix(vec3(1.0, 0.72, 0.5) * 0.7, vec3(1.25), smoothstep(-0.25, 0.1, back.y));
  c += vec3(1.0, 0.62, 0.3) * 0.32 * smoothstep(0.1, -0.7, back.y);
  float facing = max(0.0, -dot(n, eye));
  return c * mix(0.55, 1.25, smoothstep(0.1, 0.8, facing)) + vec3(0.05, 0.05, 0.09);
}`;

export type Hung = {
  /** Midway between the ropes where they meet the seat, and which way is up along them. */
  at: THREE.Vector3;
  top: THREE.Vector3;
  size: number;
  /** 0 taut, 1 hanging in loops. */
  slack: number;
  /** Metres the ends of the ropes have come away from the seat and up. */
  loose: number;
  /** A pulse of light on its way up: metres from the seat, and how bright. */
  pulse?: readonly [number, number];
};

/** Every rope and every seat, in two draw calls. */
export function buildRopes(count: number, sky: { tDusk: THREE.IUniform }) {
  const tube = new THREE.InstancedBufferGeometry();
  const ring = new Float32Array((RINGS + 1) * SIDES * 2);
  for (let r = 0; r <= RINGS; r++) for (let s = 0; s < SIDES; s++) ring.set([r / RINGS, (s / SIDES) * Math.PI * 2], (r * SIDES + s) * 2);
  const index: number[] = [];
  for (let r = 0; r < RINGS; r++)
    for (let s = 0; s < SIDES; s++) {
      const [a, b] = [r * SIDES + s, r * SIDES + ((s + 1) % SIDES)];
      index.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
    }
  tube.setAttribute('position', new THREE.BufferAttribute(new Float32Array((RINGS + 1) * SIDES * 3), 3));
  tube.setAttribute('ring', new THREE.BufferAttribute(ring, 2));
  tube.setIndex(index);
  const from = new THREE.InstancedBufferAttribute(new Float32Array(count * 2 * 4), 4);
  const to = new THREE.InstancedBufferAttribute(new Float32Array(count * 2 * 4), 4);
  const how = new THREE.InstancedBufferAttribute(new Float32Array(count * 2 * 4), 4);
  for (const attribute of [from, to, how]) attribute.setUsage(THREE.DynamicDrawUsage);
  tube.setAttribute('aFrom', from);
  tube.setAttribute('aTo', to);
  tube.setAttribute('aHow', how);
  tube.instanceCount = count * 2;
  const time = { value: 0 };
  const ropes = new THREE.Mesh(
    tube,
    new THREE.ShaderMaterial({
      uniforms: { ...sky, uTime: time },
      vertexShader: /* glsl */ `
attribute vec2 ring;
attribute vec4 aFrom, aTo, aHow;
uniform float uTime;
varying vec3 vN, vAt;
varying float vUp, vFade;
varying vec2 vPulse;
vec3 along(float up, float all, vec3 way, vec3 side, vec3 out1) {
  // Loops low down, where there is nothing left to pull it straight, and none at all where it comes out of the cloud.
  float free = aHow.x * exp(-up / 26.0), seed = aHow.w;
  float lift = aHow.y * exp(-up / 9.0);
  vec3 p = aFrom.xyz + way * (up + lift);
  float a = up * 0.42 + seed + uTime * 0.7, b = up * 0.31 - seed * 2.0 - uTime * 0.5;
  // Straight as far as the hands that still have hold of it.
  float gone = min(1.0, aHow.y), over = max(0.0, up - 1.5 * (1.0 - gone));
  float from = 1.0 - exp(-over * over / (over + 0.6) * mix(0.7, 4.0, gone));
  return p + (side * sin(a) + out1 * cos(b)) * free * 1.25 * from - way * free * from * 1.1 * (0.5 + 0.5 * sin(up * 0.21 + seed));
}
void main() {
  vec3 line = aTo.xyz - aFrom.xyz;
  float all = length(line);
  vec3 way = line / all;
  vec3 side = normalize(cross(way, vec3(0.0, 0.0, 1.0)) + vec3(1e-4, 0.0, 0.0)), out1 = cross(side, way);
  // Most of the bends are near the seat, so most of the rings are.
  float k = ring.x * ring.x * all;
  vec3 at = along(k, all, way, side, out1), next = along(k + 0.05, all, way, side, out1);
  vec3 run = normalize(next - at);
  vec3 u = normalize(cross(run, vec3(0.0, 0.0, 1.0)) + vec3(1e-4, 0.0, 0.0)), v = cross(u, run);
  vN = u * cos(ring.y) + v * sin(ring.y);
  // Never thinner than the picture can show without it crawling.
  float far = distance(at, cameraPosition);
  float thick = aFrom.w, seen = max(thick, far * 0.00075);
  vFade = min(1.0, 0.35 + thick / seen);
  vUp = k; vPulse = vec2(aTo.w, aHow.z);
  vAt = at + vN * seen;
  gl_Position = projectionMatrix * viewMatrix * vec4(vAt, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vN, vAt;
varying float vUp, vFade;
varying vec2 vPulse;
${SILVER}
void main() {
  vec3 eye = normalize(vAt - cameraPosition);
  vec3 c = silver(normalize(vN), eye) * vFade;
  float run = (vUp - vPulse.x) / 1.6;
  c += vec3(1.0, 0.9, 0.72) * 3.0 * vPulse.y * exp(-run * run);
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
  );
  ropes.frustumCulled = false;

  // The seat is the same wire, wound: a frame with strands across it, and a turn round the foot of each rope.
  const parts: THREE.BufferGeometry[] = [];
  const bent = (points: THREE.Vector3[], closed: boolean, radius: number, steps: number) => {
    const geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, closed, 'catmullrom', 0.12), steps, radius, 8, closed);
    geometry.deleteAttribute('uv');
    parts.push(geometry);
  };
  const { half, deep } = SEAT;
  const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const corner = 0.05;
  const [l, r, f, b] = [-half, half, 0, deep];
  bent([v3(l + corner, 0, f), v3(0, 0, f), v3(r - corner, 0, f), v3(r, 0, f + corner), v3(r, 0, b - corner), v3(r - corner, 0, b), v3(0, 0, b), v3(l + corner, 0, b), v3(l, 0, b - corner), v3(l, 0, f + corner)], true, 0.02, 90);
  for (let i = 1; i < 8; i++) {
    const z = f + (deep * i) / 8;
    bent([v3(l, 0, z), v3(l * 0.5, -0.012, z), v3(0, -0.016, z), v3(r * 0.5, -0.012, z), v3(r, 0, z)], false, 0.012, 16);
  }
  for (const x of [l, r]) {
    const turns = Array.from({ length: 31 }, (_, i) => v3(x + Math.cos(i * 0.9) * 0.03, 0.01 + i * 0.0065, f + Math.sin(i * 0.9) * 0.03));
    bent(turns, false, 0.009, 120);
  }
  const seat = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  const seats = new THREE.InstancedMesh(
    seat,
    new THREE.ShaderMaterial({
      uniforms: sky,
      vertexShader: 'varying vec3 vN, vAt; void main() { vec4 w = instanceMatrix * vec4(position, 1.0); vAt = w.xyz; vN = mat3(instanceMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `varying vec3 vN, vAt; ${SILVER} void main() { gl_FragColor = vec4(silver(normalize(vN), normalize(vAt - cameraPosition)), 1.0); }`,
    }),
    count,
  );
  seats.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  seats.frustumCulled = false;

  const up = new THREE.Vector3();
  const right = new THREE.Vector3();
  const back = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const none = new THREE.Matrix4().makeScale(0, 0, 0);
  const X = new THREE.Vector3(1, 0, 0);
  return {
    ropes,
    seats,
    set(i: number, hung: Hung | null) {
      if (!hung) {
        for (const side of [0, 1]) {
          from.setXYZW(i * 2 + side, 0, -900, 0, 0);
          to.setXYZW(i * 2 + side, 0, -899, 0, 0);
          how.setXYZW(i * 2 + side, 0, 0, 0, 0);
        }
        seats.setMatrixAt(i, none);
        return;
      }
      const { at, top, size, slack, loose, pulse = [0, 0] } = hung;
      up.subVectors(top, at).normalize();
      right.copy(X).addScaledVector(up, -up.x).normalize();
      back.crossVectors(right, up);
      for (const side of [0, 1]) {
        const out = (side ? 1 : -1) * SEAT.half * size;
        from.setXYZW(i * 2 + side, at.x + right.x * out, at.y + right.y * out, at.z + right.z * out, 0.021 * Math.sqrt(size));
        to.setXYZW(i * 2 + side, top.x + out, top.y, top.z, pulse[0]);
        how.setXYZW(i * 2 + side, slack, loose, pulse[1], i * 2.4 + side * 1.3);
      }
      seats.setMatrixAt(i, m.makeBasis(right, up, back).scale(back.setScalar(size)).setPosition(at));
    },
    commit(now: number) {
      time.value = now;
      for (const attribute of [from, to, how, seats.instanceMatrix]) attribute.needsUpdate = true;
    },
    dispose: () => seats.dispose(),
  };
}
