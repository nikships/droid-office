import * as THREE from 'three';
import type { Flight } from './flight';
import { instanced, material, solid, type Atmosphere } from './gloss';
import { turned } from './pipes';

export const BORE = 4.6;

/** The one pipe wide enough to fly through, laid along the camera's own path between two beats. */
export function tunnel(route: Flight, from: number, until: number, air: Atmosphere) {
  const clock = { uBeat: { value: 0 }, uKick: { value: 0 }, uShown: { value: 0 } };
  const rings = 150;
  const around = 48;
  const at: number[] = [];
  const normal: number[] = [];
  const along: number[] = [];
  const index: number[] = [];
  const here = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const frames: { at: THREE.Vector3; dir: THREE.Vector3; up: THREE.Vector3; side: THREE.Vector3 }[] = [];
  let metres = 0;
  for (let i = 0; i <= rings; i++) {
    const beat = from + ((until - from) * i) / rings;
    route.at(beat, here);
    route
      .at(beat + 0.02, ahead)
      .sub(route.at(beat - 0.02, side))
      .normalize();
    if (frames.length) metres += here.distanceTo(frames[i - 1].at);
    side.crossVectors(ahead, up.set(0, 1, 0)).normalize();
    up.crossVectors(side, ahead);
    frames.push({ at: here.clone(), dir: ahead.clone(), up: up.clone(), side: side.clone() });
    for (let k = 0; k <= around; k++) {
      const a = (k / around) * Math.PI * 2;
      const n = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
      at.push(here.x + n.x * BORE, here.y + n.y * BORE, here.z + n.z * BORE);
      normal.push(n.x, n.y, n.z);
      along.push(metres, k / around, i / rings);
      if (i < rings && k < around) {
        const v = i * (around + 1) + k;
        index.push(v, v + around + 1, v + 1, v + 1, v + around + 1, v + around + 2);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 3));
  geometry.setIndex(index);
  const wall = solid(
    geometry,
    material(
      air,
      { ...clock, uMetres: { value: metres } },
      /* glsl */ `attribute vec3 aAlong; varying vec3 vN, vP, vAlong;
void main() { vN = normal; vP = position; vAlong = aAlong; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
      /* glsl */ `varying vec3 vN, vP, vAlong; uniform float uBeat, uKick, uMetres;
void main() {
  vec3 toEye = cameraPosition - vP;
  vec3 v = normalize(toEye);
  bool inside = dot(vN, v) < 0.0;
  vec3 n = normalize(inside ? -vN : vN);
  if (!inside) { gl_FragColor = vec4(distant(candy(vec3(0.9, 0.95, 1.0), n, v, 0.0), toEye), 1.0); return; }
  // A stick of rock seen from the inside: three sweet stripes wound round the bore.
  float wound = fract(vAlong.y * 3.0 + vAlong.x / 34.0);
  float w = fwidth(wound) * 1.2;
  float a = smoothstep(0.0, w, wound) * smoothstep(0.34 + w, 0.34, wound);
  float b = smoothstep(0.5, 0.5 + w, wound) * smoothstep(0.62 + w, 0.62, wound);
  float bd = smoothstep(0.72, 0.72 + w, wound) * smoothstep(0.78 + w, 0.78, wound);
  vec3 base = mix(vec3(0.86, 0.93, 1.0), vec3(0.02, 0.13, 0.75), a);
  base = mix(base, vec3(0.1, 0.72, 0.9), b);
  base = mix(base, vec3(0.42, 0.78, 0.05), bd);
  float rib = abs(fract(vAlong.x / 4.5) - 0.5) * 2.0;
  n = normalize(n + v * 0.0 + (rib > 0.86 ? 0.55 : 0.0) * normalize(cross(n, vec3(1.0, 0.0, 0.0)).yzx));
  vec3 c = base * (0.34 + 0.4 * smoothstep(-0.4, 1.0, n.y));
  vec3 r = reflect(-v, n);
  float f = 0.07 + 0.93 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
  // Hoops of light run ahead of the camera, one to a half beat, and flare on the kick.
  float hoop = fract(vAlong.x / 17.0 - uBeat * 2.0);
  // It dims as it passes the lens, or it would fill the frame with white.
  float passing = smoothstep(4.0, 26.0, length(toEye));
  float lamp = passing * smoothstep(0.86, 0.97, hoop) * smoothstep(1.0, 0.985, hoop);
  float spread = exp(-abs(hoop - 0.95) * 9.0);
  c += base * spread * (0.25 + (0.4 + 0.7 * uKick) * passing) + vec3(0.75, 0.94, 1.0) * lamp * 2.6;
  float mouth = exp(-(uMetres - vAlong.x) / 26.0);
  c += (uAzure * 0.35 + base * 0.3) * mouth;
  c += studio(vec3(r.x, abs(r.y), r.z)) * f * 0.55;
  gl_FragColor = vec4(c, 1.0);
}`,
      { side: THREE.DoubleSide },
    ),
  );
  const group = new THREE.Group();
  const rim = turned(
    [
      [0, 1],
      [-0.1, 1.02],
      [-0.1, 1.2],
      [-0.05, 1.25],
      [0.28, 1.25],
      [0.33, 1.2],
      [0.33, 1],
    ],
    72,
  );
  const bolts = turned(
    [
      [-0.045, 0],
      [-0.045, 0.036],
      [-0.03, 0.046],
      [0.02, 0.05],
    ],
    6,
  );
  const ends = [frames[0], frames[rings]].map(({ at, dir, up, side }, i) => {
    const sign = i ? -1 : 1;
    return new THREE.Matrix4()
      .makeBasis(dir.clone().multiplyScalar(sign), up, side.clone().multiplyScalar(-sign))
      .scale(new THREE.Vector3(BORE, BORE, BORE))
      .setPosition(at);
  });
  const chrome = material(
    air,
    clock,
    /* glsl */ `attribute vec4 aX, aY, aZ; varying vec3 vN, vP;
void main() {
  vec4 p = vec4(position, 1.0);
  vP = vec3(dot(aX, p), dot(aY, p), dot(aZ, p));
  vN = normalize(vec3(dot(aX.xyz, normal), dot(aY.xyz, normal), dot(aZ.xyz, normal)));
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
    /* glsl */ `varying vec3 vN, vP;
void main() {
  vec3 toEye = cameraPosition - vP;
  gl_FragColor = vec4(distant(candy(vec3(0.86, 0.9, 0.96), normalize(vN), normalize(toEye), 1.0), toEye), 1.0);
}`,
  );
  const placed = (list: readonly THREE.Matrix4[]) => {
    const rows = [0, 1, 2].map((r) => new Float32Array(list.flatMap(({ elements: e }) => [e[r], e[r + 4], e[r + 8], e[r + 12]])));
    return { aX: [rows[0], 4], aY: [rows[1], 4], aZ: [rows[2], 4] } as const;
  };
  const studs = ends.flatMap((end) =>
    Array.from({ length: 16 }, (_, i) =>
      end
        .clone()
        .multiply(new THREE.Matrix4().makeRotationX((i / 16) * Math.PI * 2))
        .multiply(new THREE.Matrix4().makeTranslation(-0.1, 1.11, 0)),
    ),
  );
  group.add(wall, solid(instanced(rim, 2, placed(ends)), chrome), solid(instanced(bolts, studs.length, placed(studs)), chrome));
  return {
    group,
    update(beat: number, kick: number) {
      clock.uBeat.value = beat;
      clock.uKick.value = kick;
    },
  };
}
