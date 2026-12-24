import * as THREE from 'three';

/** Strands of light, points along each, and how many things on the dancers leave them. */
export const STRANDS = 168;
const ALONG = 640;
export const SOURCES = 6;
const SAMPLES = 512;
/** Metres per unit of the attractor: about 40 m from the floor to the top of its wings. */
const SCALE = 0.86;

/**
 * Lorenz's attractor, integrated: two orbits that never close and never leave each other.
 * Its axis of symmetry stands on the origin, so the wings rise from between the dancers.
 */
function attractor() {
  const data = new Float32Array(ALONG * STRANDS * 4);
  const flow = ([x, y, z]: readonly number[]) => [10 * (y - x), x * (28 - z) - y, x * y - (8 / 3) * z];
  const h = 0.0045;
  let p = [0.6, 0.9, 14];
  const step = () => {
    const move = (k: readonly number[], by: number) => p.map((v, i) => v + k[i] * by);
    const a = flow(p);
    const b = flow(move(a, h / 2));
    const c = flow(move(b, h / 2));
    const d = flow(move(c, h));
    p = p.map((v, i) => v + (h / 6) * (a[i] + 2 * b[i] + 2 * c[i] + d[i]));
  };
  for (let i = 0; i < 4000; i++) step();
  for (let i = 0; i < ALONG * STRANDS; i++) {
    step();
    step();
    data.set([p[0] * SCALE, p[2] * SCALE - 1.4, -p[1] * SCALE * 0.62, 1], i * 4);
  }
  return data;
}

const table = (data: Float32Array, width: number, height: number) => {
  const texture = new THREE.DataTexture(data as Float32Array<ArrayBuffer>, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
};

/** `trace` gives where each source is at a moment. It is asked once, up front, for the whole dance. */
export function buildLight(span: { from: number; to: number }, trace: (time: number, sources: THREE.Vector3[]) => void) {
  const paths = new Float32Array(SAMPLES * SOURCES * 4);
  const sources = Array.from({ length: SOURCES }, () => new THREE.Vector3());
  for (let i = 0; i < SAMPLES; i++) {
    trace(span.from + ((span.to - span.from) * i) / (SAMPLES - 1), sources);
    for (const [s, at] of sources.entries()) paths.set([at.x, at.y, at.z, 1], (s * SAMPLES + i) * 4);
  }
  const uniforms = {
    tPaths: { value: table(paths, SAMPLES, SOURCES) },
    tOrbit: { value: table(attractor(), ALONG, STRANDS) },
    uTime: { value: 0 },
    uSpan: { value: new THREE.Vector2(span.from, span.to) },
    /** 0 the dance, 1 the attractor. */
    uWind: { value: 0 },
    uLean: { value: 0 },
    uRush: { value: 0 },
    uBeat: { value: 0 },
    uGain: { value: 1 },
    /** Middle and radius of each globe. The light keeps off them, so there is always a face to look at. */
    uGlobes: { value: [new THREE.Vector4(), new THREE.Vector4()] },
    /** Size of a pixel at one metre, so no strand is ever thinner than it can be drawn. */
    uPixel: { value: 0.001 },
  };
  const geometry = new THREE.InstancedBufferGeometry();
  const strip = new Float32Array(ALONG * 2 * 3);
  const index = new Uint32Array((ALONG - 1) * 6);
  for (let i = 0; i < ALONG; i++) {
    strip.set([i, -1, 0, i, 1, 0], i * 6);
    if (i < ALONG - 1) index.set([i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2], i * 6);
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(strip, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.instanceCount = STRANDS;
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      vertexShader: /* glsl */ `
uniform highp sampler2D tPaths, tOrbit;
uniform float uTime, uWind, uLean, uRush, uBeat, uPixel;
uniform vec2 uSpan;
uniform vec4 uGlobes[2];
varying float vAcross, vLight;
varying vec3 vTint;
float chance(float n) { return fract(sin(n * 91.345) * 47453.5453); }
vec3 danced(float t, int source) {
  float x = clamp((t - uSpan.x) / (uSpan.y - uSpan.x), 0.0, 1.0) * ${SAMPLES - 1}.0;
  int i = int(x);
  return mix(texelFetch(tPaths, ivec2(i, source), 0).xyz, texelFetch(tPaths, ivec2(min(i + 1, ${SAMPLES - 1}), source), 0).xyz, fract(x));
}
vec3 place(float at, int id) {
  float u = at / ${ALONG - 1}.0;
  int source = id % ${SOURCES};
  float v = (float(id / ${SOURCES}) + 0.5) / ${Math.ceil(STRANDS / SOURCES)}.0 - 0.5;
  float t = min(uSpan.x + u * (uSpan.y - uSpan.x), uTime);
  float age = uTime - t;
  vec3 a = danced(t, source);
  // Light left hanging in the air drifts apart like silk let go.
  float loose = age / (0.5 + age);
  a += vec3(sin(t * 2.1 + v * 2.6 + float(source)), 1.6 * v + 0.35 * sin(t * 1.3 + v * 4.0), cos(t * 1.7 - v * 3.1)) * (0.03 * v + 0.42 * loose * vec3(0.8, 0.9, 0.8) * abs(v) * 2.0);
  a.y += 0.10 * age;
  float k = clamp(uWind * 1.6 - 0.6 * (1.0 - u), 0.0, 1.0);
  k = k * k * (3.0 - 2.0 * k);
  vec3 p = a;
  if (k > 0.0) {
    vec3 b = texelFetch(tOrbit, ivec2(int(at + 0.5), id), 0).xyz;
    float turn = (1.0 - k) * 3.4;
    b.xz = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * b.xz;
    p = mix(a, b, k * k);
  }
  float far = 0.35 + 0.65 * chance(float(id) + 3.0);
  p.z -= uLean * (0.30 * p.y + 0.012 * p.y * p.y);
  p.z -= uRush * far * (30.0 + 90.0 * u);
  p.xy = mix(p.xy, p.xy * 0.35 + vec2(0.0, 3.0), clamp(uRush * far - 0.25, 0.0, 1.0) * 0.7);
  return p;
}
void main() {
  int id = gl_InstanceID;
  float at = position.x;
  vec3 here = (viewMatrix * vec4(place(at, id), 1.0)).xyz;
  vec3 ahead = (viewMatrix * vec4(place(min(at + 1.0, ${ALONG - 1}.0), id), 1.0)).xyz;
  vec3 behind = (viewMatrix * vec4(place(max(at - 1.0, 0.0), id), 1.0)).xyz;
  vec3 along = ahead - behind;
  vec3 side = cross(along, here);
  float size = length(side);
  side = size > 1e-6 ? side / size : vec3(0.0);
  float away = max(-here.z, 0.05);
  float u = at / ${ALONG - 1}.0;
  float want = mix(0.013, 0.034, uWind) * (0.6 + 0.9 * chance(float(id) + 9.0));
  float wide = max(want, uPixel * away * 0.9);
  gl_Position = projectionMatrix * vec4(here + side * position.y * wide, 1.0);
  float t = uSpan.x + u * (uSpan.y - uSpan.x);
  float drawn = mix(step(t, uTime) * (0.09 + 0.45 * exp(-(uTime - t) * 1.6)) * smoothstep(0.0, 0.04, u), 1.0, smoothstep(0.0, 0.35, uWind));
  float pulse = fract(u * 2.0 - uTime * 0.42 + chance(float(id)));
  float flow = mix(1.0, 0.045 + 0.62 * pow(pulse, 9.0) + 0.16 * uBeat * pow(1.0 - abs(pulse * 2.0 - 1.0), 3.0), smoothstep(0.2, 0.9, uWind));
  float ends = smoothstep(0.0, 0.05, u) * smoothstep(1.0, 0.95, u);
  // While it is still small, all of it is in one place. Share the light out.
  float crowded = mix(1.0, 0.07, smoothstep(0.0, 0.16, uWind) * (1.0 - smoothstep(0.72, 1.0, uWind)));
  vLight = crowded * drawn * flow * mix(1.0, ends, uWind) * min(1.0, want / wide) * smoothstep(0.2, 1.4, away);
  for (int g = 0; g < 2; g++) {
    vec3 middle = (viewMatrix * vec4(uGlobes[g].xyz, 1.0)).xyz;
    float off = length(cross(normalize(here), middle)) / max(uGlobes[g].w, 0.01);
    vLight *= mix(mix(0.05, 1.0, smoothstep(0.95, 1.6, off)), 1.0, smoothstep(0.05, 0.3, uWind));
  }
  vec3 world = place(at, id);
  // One of them glows blue-white and the other tangerine, and each keeps a wing.
  float dancer = float((id % ${SOURCES}) / ${SOURCES / 2});
  float warm = mix(dancer, smoothstep(-5.0, 5.0, world.x), smoothstep(0.2, 1.0, uWind));
  vTint = mix(vec3(0.42, 0.72, 1.35), vec3(1.55, 0.50, 0.11), warm);
  vTint = mix(vTint, vec3(1.3, 1.2, 1.1), 0.45 * clamp(uRush, 0.0, 1.0));
  vAcross = position.y;
}`,
      fragmentShader: /* glsl */ `
uniform float uGain;
varying float vAcross, vLight;
varying vec3 vTint;
void main() {
  // Multisampling can carry vAcross a little past the edge, and a negative number has no power of six.
  float core = max(1.0 - vAcross * vAcross, 0.0);
  gl_FragColor = vec4((vTint + 0.25 * pow(core, 6.0)) * core * vLight * uGain, 1.0);
}`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return {
    mesh,
    uniforms,
    dispose() {
      uniforms.tPaths.value.dispose();
      uniforms.tOrbit.value.dispose();
      geometry.dispose();
      mesh.material.dispose();
    },
  };
}
