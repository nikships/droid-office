import * as THREE from 'three';
import { linear, material, solid, type Atmosphere } from './gloss';
import { TURNS, type Way } from './way';

/** Half as wide as the owner's own ribbon is. */
export const SATIN = 2.7;
const FROM = TURNS.caught - 0.5;
const UNTIL = TURNS.through + 0.4;
const RINGS = 420;
const ACROSS = 12;
const STRIPES = ['#ff5f8f', '#fbfdff', '#fff04a', '#fbfdff', '#7fe3f5', '#2f6bff'];

/** The ribbon that catches the owner: it runs out ahead of them along the way, and frays into light behind. */
export function track(way: Way, air: Atmosphere) {
  const uniforms = { uBeat: { value: 0 }, uKick: { value: 0 }, uStripes: { value: STRIPES.map((color) => new THREE.Vector3(...linear(color))) } };
  const at: number[] = [];
  const normal: number[] = [];
  const along: number[] = [];
  const index: number[] = [];
  const here = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  for (let i = 0; i <= RINGS; i++) {
    const beat = THREE.MathUtils.lerp(FROM, UNTIL, i / RINGS);
    way.at(beat, here);
    way.speed(Math.min(beat, TURNS.through), dir).normalize();
    side.crossVectors(dir, up.set(0, 1, 0)).normalize();
    up.crossVectors(side, dir);
    for (let k = 0; k <= ACROSS; k++) {
      const s = (k / ACROSS) * 2 - 1;
      // Dished, so that it cradles whoever is on it.
      const p = here
        .clone()
        .addScaledVector(side, s * SATIN)
        .addScaledVector(up, 0.42 * s * s - 0.06);
      const n = up
        .clone()
        .addScaledVector(side, (-0.84 * s) / SATIN)
        .normalize();
      at.push(p.x, p.y, p.z);
      normal.push(n.x, n.y, n.z);
      along.push(beat, s);
      if (i < RINGS && k < ACROSS) {
        const v = i * (ACROSS + 1) + k;
        index.push(v, v + 1, v + ACROSS + 1, v + 1, v + ACROSS + 2, v + ACROSS + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 2));
  geometry.setIndex(index);
  const mesh = solid(
    geometry,
    material(
      air,
      uniforms,
      /* glsl */ `attribute vec2 aAlong; uniform float uBeat; varying vec3 vN, vP; varying vec2 vAlong;
void main() {
  vN = normal; vAlong = aAlong;
  // The end that is still flying whips about before it lies down.
  float loose = smoothstep(uBeat + 0.9, uBeat + 2.3, aAlong.x) + 0.7 * smoothstep(uBeat - 0.5, uBeat - 1.6, aAlong.x);
  vP = position + normal * loose * (1.6 * sin(aAlong.x * 5.0 - uBeat * 9.0) + 0.8 * aAlong.y * sin(aAlong.x * 7.0 - uBeat * 6.0));
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
      /* glsl */ `varying vec3 vN, vP; varying vec2 vAlong; uniform float uBeat, uKick; uniform vec3 uStripes[${STRIPES.length}];
void main() {
  float tip = uBeat + 2.5 - vAlong.x, tail = vAlong.x - uBeat + 1.7;
  float torn = abs(fract(vAlong.y * 9.0) - 0.5) * 0.3;
  if (tip < torn || tail < torn * 2.0) discard;
  vec3 toEye = cameraPosition - vP, v = normalize(toEye), n = normalize(vN);
  bool back = dot(n, v) < 0.0;
  if (back) n = -n;
  float s = clamp((vAlong.y * 0.5 + 0.5) * ${STRIPES.length}.0, 0.0, ${STRIPES.length}.0 - 0.001);
  int i = int(s);
  float w = fwidth(s) + 1e-4;
  vec3 skin = mix(uStripes[i], uStripes[min(i + 1, ${STRIPES.length - 1})], smoothstep(1.0 - w, 1.0, fract(s)));
  float seam = smoothstep(0.05 + w, 0.05, 1.0 - abs(vAlong.y));
  float sheen = pow(1.0 - abs(dot(n, normalize(v + uSunAt))), 2.0);
  // A pulse of light a beat runs out ahead along it.
  float run = fract(vAlong.x * 1.5 - uBeat * 2.5);
  // White is bright enough lying still. Lit like the rest, it would fill the view with nothing.
  float chalk = min(skin.r, min(skin.g, skin.b));
  vec3 c = candy(skin, n, v, 0.12) * (0.85 - 0.2 * chalk) + skin * (1.0 - 0.7 * chalk) * (0.28 + 0.7 * exp(-pow((run - 0.5) * 8.0, 2.0)) + 0.2 * uKick) + (skin * 0.5 + 0.5) * sheen * 0.16;
  c = mix(c, vec3(1.0, 0.97, 0.88) * (0.9 + 0.5 * uKick), seam);
  c += vec3(1.0, 0.95, 0.85) * (exp(-tip * 9.0) + exp(-tail * 7.0)) * 1.2;
  gl_FragColor = vec4(distant(back ? c * 0.75 : c, toEye), 1.0);
}`,
      { side: THREE.DoubleSide },
    ),
  );
  return {
    mesh,
    update(beat: number, kick: number) {
      uniforms.uBeat.value = beat;
      uniforms.uKick.value = kick;
      mesh.visible = beat > FROM - 2;
    },
  };
}
