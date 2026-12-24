import * as THREE from 'three';
import { START } from './arc';
import { billow, CLOUD_GLSL, dice, mound, REACHED_GLSL } from './bank';
import { AIR, SUNSET } from './dusk';

/** Rows of billows up the side of the bank that everybody swings off: how high, how big, and how far apart. Metres. */
const ROWS = [
  { high: 2, size: 7.4, apart: 8.6 },
  { high: 9, size: 6.6, apart: 8 },
  { high: 16.5, size: 6, apart: 7.4 },
  { high: 23.5, size: 5.2, apart: 6.8 },
  { high: 28.5, size: 4.2, apart: 6.2 },
] as const;
const ALONG = 118;
/** Half the width of the way out, which stays low and small so that nobody swings into it. */
const WAY = 17;

/** Where the side of the bank is `high` metres up. */
function side(x: number, high: number): number {
  let out = -110;
  let into: number = START.z;
  for (let i = 0; i < 24; i++) {
    const z = (out + into) / 2;
    if (mound(x, z) > high) into = z;
    else out = z;
  }
  return into;
}

/** The billows, as middles and sizes. */
export function billows() {
  const all: { at: THREE.Vector3; size: number; roll: number }[] = [];
  ROWS.forEach(({ high, size, apart }, row) => {
    for (let x = -ALONG, i = 0; x < ALONG; i++) {
      const [a, b, c, d] = [0, 1, 2, 3].map((k) => dice(i, k + row * 7, 61));
      const inWay = Math.abs(x) < WAY;
      const across = size * (0.72 + 0.6 * a) * (inWay ? 0.62 : 1);
      const up = high + (b - 0.5) * 3.4;
      if (!inWay || up < 22) all.push({ at: new THREE.Vector3(x, up, side(x, up) + across * (0.42 + 0.3 * c)), size: across, roll: d * 6.28 });
      x += apart * (0.7 + 0.6 * d) * (inWay ? 0.62 : 1);
    }
  });
  return all;
}

/** The side of the cloud, seen by whoever looks back: billows heaped on billows, sun on their heads and the street under their feet. */
export function buildFace(texture: THREE.Texture) {
  const all = billows();
  const mesh = new THREE.InstancedMesh(
    billow(13),
    new THREE.ShaderMaterial({
      uniforms: { uSun: { value: SUNSET }, uAir: { value: AIR.air }, uHigh: { value: AIR.high }, tCurls: { value: texture } },
      vertexShader:
        'varying vec3 vAt, vN; varying float vDeep; void main() { vec4 w = instanceMatrix * vec4(position, 1.0); vAt = w.xyz; vN = normalize(mat3(instanceMatrix) * normal); vDeep = length(position); gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `
varying vec3 vAt, vN;
varying float vDeep;
uniform sampler2D tCurls;
${CLOUD_GLSL}
${REACHED_GLSL}
void main() {
  vec3 to = vAt - cameraPosition;
  float far = length(to);
  vec3 n = normalize(vN);
  vec3 share = n * n; share /= share.x + share.y + share.z;
  vec3 bump = vec3(0.0); float high = 0.0;
  for (int i = 0; i < 2; i++) {
    float size = i == 0 ? 0.075 : 0.26, much = i == 0 ? 0.6 : 0.4 * (1.0 - smoothstep(20.0, 70.0, far));
    if (much < 0.01) continue;
    vec3 a = texture2D(tCurls, vAt.xz * size).rgb, b = texture2D(tCurls, vAt.xy * size).rgb, c = texture2D(tCurls, vAt.zy * size).rgb;
    bump += much * (share.y * vec3(a.x - 0.5, 0.0, a.y - 0.5) + share.z * vec3(b.x - 0.5, b.y - 0.5, 0.0) + share.x * vec3(0.0, c.y - 0.5, c.x - 0.5));
    high += much * dot(share, vec3(c.z, a.z, b.z));
  }
  n = normalize(n - bump * 2.2);
  float crease = clamp(smoothstep(1.0, 0.8, vDeep) + 0.6 * (0.55 - high), 0.0, 1.0);
  vec3 c = cloudy(n, to / far, crease, 0.78 * reached(vAt, high), clamp(vAt.y / 30.0, 0.0, 1.0));
  c += footlit(vAt, n) * (1.0 - 0.6 * crease);
  c = mix(c, uAir + vec3(0.2, 0.09, 0.05), 0.6 * (1.0 - exp(-max(0.0, far - 30.0) / 300.0)));
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
    all.length,
  );
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const euler = new THREE.Euler();
  all.forEach(({ at, size, roll }, i) => mesh.setMatrixAt(i, m.compose(at, q.setFromEuler(euler.set(roll, roll * 1.7, 0)), new THREE.Vector3(size, size * 0.88, size))));
  mesh.frustumCulled = false;
  return mesh;
}
