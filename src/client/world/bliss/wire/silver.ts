import * as THREE from 'three';
import { GAUGE, POINTS, wrap } from './bend';

const CAP = 4;

export const wireChunk = /* glsl */ `
uniform highp sampler2D tWire;
vec3 wireAt(int i) { return texelFetch(tWire, ivec2(clamp(i, 0, ${POINTS - 1}), 0), 0).xyz; }
vec3 acrossAt(int i) { return texelFetch(tWire, ivec2(clamp(i, 0, ${POINTS - 1}), 1), 0).xyz; }`;

function tube(every: number, sides: number) {
  const geometry = new THREE.BufferGeometry();
  const rings: [at: number, size: number, out: number][] = [];
  for (let i = CAP; i >= 1; i--) rings.push([0, Math.cos((i / CAP) * (Math.PI / 2)), -Math.sin((i / CAP) * (Math.PI / 2))]);
  for (let i = 0; i < POINTS - 1; i += every) rings.push([i, 1, 0]);
  rings.push([POINTS - 1, 1, 0]);
  for (let i = 1; i <= CAP; i++) rings.push([POINTS - 1, Math.cos((i / CAP) * (Math.PI / 2)), Math.sin((i / CAP) * (Math.PI / 2))]);
  const ring = new Float32Array(rings.length * sides * 4);
  rings.forEach(([at, size, out], r) => {
    for (let s = 0; s < sides; s++) ring.set([at, size, out, (s / sides) * Math.PI * 2], (r * sides + s) * 4);
  });
  const index = new Uint32Array((rings.length - 1) * sides * 6);
  for (let r = 0, n = 0; r < rings.length - 1; r++)
    for (let s = 0; s < sides; s++) {
      const a = r * sides + s;
      const b = r * sides + ((s + 1) % sides);
      index.set([a, b, a + sides, b, b + sides, a + sides], n);
      n += 6;
    }
  geometry.setAttribute('ring', new THREE.BufferAttribute(ring, 4));
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rings.length * sides * 3), 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

/**
 * The wire itself, polished. `around` is GLSL that defines `vec3 around(vec3 place, vec3 direction)`, the world it reflects,
 * and `vec3 finish(vec3 color, vec3 place, float facing, float mirrored)`.
 * `every` skips points along the wire, for one that is only seen from a distance.
 */
export function buildSilver(around: string, uniforms: Record<string, THREE.IUniform>, { every = 1, sides = 10 } = {}) {
  const places = new Float32Array(POINTS * 3);
  const data = new Float32Array(POINTS * 2 * 4);
  const across = data.subarray(POINTS * 4);
  const texture = new THREE.DataTexture(data, POINTS, 2, THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  const geometry = tube(every, sides);
  const rough = tube(every * 3, 6);
  const all = { ...uniforms, tWire: { value: texture }, uGlint: { value: new THREE.Vector3(0, 0, 0.5) }, uHot: { value: new THREE.Vector3() }, uHeat: { value: new THREE.Color('#ffb43c') } };
  const cast = (mirrored: boolean) => {
    const mesh = new THREE.Mesh(
      mirrored ? rough : geometry,
      new THREE.ShaderMaterial({
        uniforms: { ...all, uMirror: { value: mirrored ? -1 : 1 } },
        side: mirrored ? THREE.BackSide : THREE.FrontSide,
        vertexShader: /* glsl */ `
attribute vec4 ring;
uniform float uMirror;
varying vec3 vPlace, vNormal;
varying float vAlong;
${wireChunk}
void main() {
  vAlong = ring.x / ${POINTS - 1}.0;
  int i = int(ring.x + 0.5);
  vec3 at = wireAt(i);
  vec3 along = normalize(wireAt(i + 1) - wireAt(i - 1));
  vec3 side = acrossAt(i);
  vec3 up = cross(along, side);
  vec3 away = side * cos(ring.w) + up * sin(ring.w);
  vNormal = mat3(modelMatrix) * (away * max(ring.y, 0.001) + along * ring.z);
  vec4 place = modelMatrix * vec4(at + (away * ring.y + along * ring.z) * ${GAUGE.toFixed(4)}, 1.0);
  place.y *= uMirror;
  vNormal.y *= uMirror;
  vPlace = place.xyz;
  gl_Position = projectionMatrix * viewMatrix * place;
}`,
        fragmentShader: /* glsl */ `
varying vec3 vPlace, vNormal;
varying float vAlong;
uniform float uMirror;
uniform vec3 uGlint, uHot, uHeat;
${around}
void main() {
  vec3 place = vec3(vPlace.x, vPlace.y * uMirror, vPlace.z);
  vec3 eye = normalize(vPlace - cameraPosition);
  vec3 n = normalize(vNormal);
  eye.y *= uMirror;
  n.y *= uMirror;
  float facing = max(-dot(eye, n), 0.0);
  vec3 c = finish(around(place, reflect(eye, n)), place, facing, uMirror);
  float run = (abs(vAlong - uGlint.z) - uGlint.x) / 0.0035;
  c += vec3(2.0, 2.2, 2.5) * uGlint.y * exp(-run * run) * smoothstep(0.55, 0.95, facing);
  c = mix(c, uHeat * (1.5 + 1.1 * facing), uHot.z * smoothstep(uHot.x - 0.002, uHot.x + 0.002, vAlong) * smoothstep(uHot.y + 0.002, uHot.y - 0.002, vAlong));
  gl_FragColor = vec4(c, 1.0);
}`,
      }),
    );
    mesh.frustumCulled = false;
    return mesh;
  };
  const line = cast(false);
  const depth = new THREE.ShaderMaterial({
    uniforms: all,
    vertexShader: /* glsl */ `
attribute vec4 ring;
${wireChunk}
void main() {
  int i = int(ring.x + 0.5);
  vec3 along = normalize(wireAt(i + 1) - wireAt(i - 1));
  vec3 side = acrossAt(i);
  vec3 away = side * cos(ring.w) + cross(along, side) * sin(ring.w);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(wireAt(i) + (away * ring.y + along * ring.z) * ${GAUGE.toFixed(4)}, 1.0);
}`,
    fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
  });
  line.customDepthMaterial = depth;
  return {
    line,
    /** The same wire upside down, for the reflection in a polished floor. */
    mirrored: () => cast(true),
    /** Write the shape here, then `send` it. */
    places,
    /** A highlight running both ways: how far it has got along the wire (0 to 1), how bright it is, and where it set out. */
    glint: all.uGlint.value,
    /** A stretch of the wire that is alight: from, to (0 to 1) and how strongly. */
    hot: all.uHot.value,
    texture,
    send() {
      for (let i = 0; i < POINTS; i++) {
        data[i * 4] = places[i * 3];
        data[i * 4 + 1] = places[i * 3 + 1];
        data[i * 4 + 2] = places[i * 3 + 2];
      }
      wrap(places, across);
      texture.needsUpdate = true;
    },
    dispose() {
      texture.dispose();
      geometry.dispose();
      rough.dispose();
      depth.dispose();
      line.material.dispose();
    },
  };
}
