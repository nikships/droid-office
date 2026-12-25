import * as THREE from 'three';

/** One hour of the sky, and how thick the air is. */
export type Air = { zenith: string; azure: string; haze: string; nadir: string; sun: string; sunAt: readonly [number, number, number]; fog: number /** Overhead soft box, 0 to 1. */; box: number };
type Uniforms = Record<'uZenith' | 'uAzure' | 'uHaze' | 'uNadir' | 'uSun', { value: THREE.Color }> & {
  uSunAt: { value: THREE.Vector3 };
  uFog: { value: number };
  uBox: { value: number } /** Where the ride's own origin stands in the scene. */;
  uShift: { value: THREE.Vector3 };
  /** -1 where it is laid out facing the other way, 1 otherwise. */
  uFacing: { value: 1 | -1 };
};
export type Atmosphere = {
  uniforms: Uniforms /** From 0, as lit, to 1, everything as bright as everything else, so that nothing flickers as it rushes past. Null when the show has no need of it. */;
  even: { value: number } | null;
  set(from: Air, to?: Air, k?: number): void;
};

export function atmosphere(first: Air, soft = false): Atmosphere {
  const uniforms: Uniforms = {
    uZenith: { value: new THREE.Color() },
    uAzure: { value: new THREE.Color() },
    uHaze: { value: new THREE.Color() },
    uNadir: { value: new THREE.Color() },
    uSun: { value: new THREE.Color() },
    uSunAt: { value: new THREE.Vector3() },
    uFog: { value: 0 },
    uBox: { value: 1 },
    uShift: { value: new THREE.Vector3() },
    uFacing: { value: 1 },
  };
  const other = new THREE.Color();
  const aim = new THREE.Vector3();
  const set = (from: Air, to: Air = from, k = 0) => {
    for (const [slot, key] of [
      [uniforms.uZenith, 'zenith'],
      [uniforms.uAzure, 'azure'],
      [uniforms.uHaze, 'haze'],
      [uniforms.uNadir, 'nadir'],
      [uniforms.uSun, 'sun'],
    ] as const)
      slot.value.set(from[key]).lerp(other.set(to[key]), k);
    uniforms.uSunAt.value
      .set(...from.sunAt)
      .normalize()
      .lerp(aim.set(...to.sunAt).normalize(), k)
      .normalize();
    uniforms.uFog.value = from.fog + (to.fog - from.fog) * k;
    uniforms.uBox.value = from.box + (to.box - from.box) * k;
  };
  set(first);
  return { uniforms, even: soft ? { value: 0 } : null, set };
}

/** The sky, what glossy things see of it, and the candy they are made of. Colours are linear. */
export const GLOSS = /* glsl */ `
uniform vec3 uZenith, uAzure, uHaze, uNadir, uSun, uSunAt;
uniform float uFog, uBox;
vec3 heaven(vec3 d) {
  vec3 c = mix(uHaze, uAzure, smoothstep(-0.02, 0.34, d.y));
  c = mix(c, uZenith, smoothstep(0.24, 0.95, d.y));
  c = mix(c, uNadir, smoothstep(0.03, -0.42, d.y));
  float s = max(dot(d, uSunAt), 0.0);
  return c + uSun * (0.16 * pow(s, 6.0) + 0.3 * pow(s, 60.0));
}
vec3 studio(vec3 d) {
  vec3 c = heaven(d);
  // Something bright is always standing on the floor of a studio.
  c = mix(c, uHaze * 0.9 + uAzure * 0.25, smoothstep(-0.25, -0.8, d.y) * 0.7);
  if (d.y > 0.0) {
    vec2 p = d.xz / (d.y + 0.08);
    vec2 q = abs(p - vec2(-0.25, 0.1)) - vec2(0.42, 1.15);
    c += vec3(1.0, 0.99, 0.96) * uBox * 2.1 * smoothstep(0.07, -0.07, max(q.x, q.y));
  }
  float side = smoothstep(0.045, 0.0, abs(d.z * 0.8 + d.x * 0.6 - 0.35)) * smoothstep(-0.25, 0.05, d.y) * smoothstep(0.75, 0.4, d.y);
  c += vec3(0.8, 0.93, 1.0) * side * uBox * 0.9;
  return c + uSun * 7.0 * smoothstep(0.9965, 0.9985, dot(d, uSunAt));
}
vec3 candy(vec3 base, vec3 n, vec3 v, float metal) {
  float nv = clamp(dot(n, v), 0.0, 1.0);
  float edge = 1.0 - nv;
  float fresnel = 0.045 + 0.955 * edge * edge * edge * edge * edge;
  vec3 fill = mix(uNadir * 0.7 + uHaze * 0.25, uAzure * 0.5 + uHaze * 0.55, n.y * 0.5 + 0.5);
  // Pure blue light would turn lemon to mustard.
  fill = mix(fill, vec3(dot(fill, vec3(0.3, 0.5, 0.2))) * vec3(1.02, 1.0, 1.06), 0.78);
  vec3 body = base * (fill * 0.95 + uSun * 0.8 * smoothstep(-0.3, 1.0, dot(n, uSunAt)));
  // Light that went in the far side comes out more saturated at the rim.
  body += base * base * (0.18 + 0.75 * edge * edge) * (0.5 + 0.5 * uHaze);
  vec3 seen = studio(reflect(-v, n));
  return mix(body + seen * fresnel * 1.25, seen * mix(base, vec3(1.0), fresnel) * 1.05, metal);
}
vec3 distant(vec3 c, vec3 toEye) {
  float d = length(toEye);
  return mix(heaven(-toEye / d), c, exp(-pow(d * uFog, 1.35)));
}`;

/** Keeps the hue and most of the shape, and squeezes the brightness towards the middle. */
const evened = (shader: string) => /* glsl */ `uniform float uEven;
${shader.replace('void main()', 'void painted()')}
void main() {
  painted();
  float bright = max(dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.004);
  gl_FragColor.rgb *= pow(bright / 0.3, -uEven);
}`;

/**
 * A ride starts wherever the owner happens to stand, so nothing in it knows its place in the scene. Everything is laid
 * out, lit and seen from the ride's own origin.
 */
const SHIFTED = /* glsl */ `uniform vec3 uShift; uniform float uFacing;
#define viewMatrix mat4(viewMatrix[0] * uFacing, viewMatrix[1], viewMatrix[2] * uFacing, viewMatrix * vec4(uShift, 1.0))
#define cameraPosition ((cameraPosition - uShift) * vec3(uFacing, 1.0, uFacing))
`;
export const material = (air: Atmosphere, uniforms: Record<string, THREE.IUniform>, vertexShader: string, fragmentShader: string, options: THREE.ShaderMaterialParameters = {}) =>
  new THREE.ShaderMaterial({
    uniforms: { ...air.uniforms, ...uniforms, ...(air.even && { uEven: air.even }) },
    vertexShader: SHIFTED + vertexShader,
    fragmentShader: `${SHIFTED}${GLOSS}\n${air.even && options.blending !== THREE.AdditiveBlending ? evened(fragmentShader) : fragmentShader}`,
    ...options,
  });

/**
 * The same paint with a hole in it, which its shader cuts where `HOLED` is defined. One that throws pixels away keeps the
 * GPU from skipping whatever is hidden behind it, so it is only worn where there is a hole to see.
 */
export const holed = (paint: THREE.ShaderMaterial) => new THREE.ShaderMaterial({ uniforms: paint.uniforms, vertexShader: paint.vertexShader, fragmentShader: paint.fragmentShader, side: paint.side, defines: { HOLED: '' } });

/** Instances of one geometry, with everything that differs between them in named attributes. */
export function instanced(geometry: THREE.BufferGeometry, count: number, attributes: Record<string, readonly [data: Float32Array, size: number]>): THREE.InstancedBufferGeometry {
  const out = new THREE.InstancedBufferGeometry();
  out.index = geometry.index;
  for (const [name, attribute] of Object.entries(geometry.attributes)) out.setAttribute(name, attribute);
  for (const [name, [data, size]] of Object.entries(attributes)) out.setAttribute(name, new THREE.InstancedBufferAttribute(data, size));
  out.instanceCount = count;
  return out;
}

export function solid(geometry: THREE.BufferGeometry, paint: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, paint);
  mesh.frustumCulled = false;
  return mesh;
}

export const linear = (color: THREE.ColorRepresentation): [number, number, number] => new THREE.Color(color).toArray() as [number, number, number];

const SKY_NOISE = /* glsl */ `
float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.11369, 0.13787)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
float value(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 6; i++) { s += a * value(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }`;

/** Fair-weather clouds all round the sky, painted once: r is how much cloud, g how brightly it is lit. */
export function cloudscape(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const target = new THREE.WebGLRenderTarget(2048, 1024, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  target.texture.wrapS = THREE.RepeatWrapping;
  const paint = new THREE.ShaderMaterial({
    depthTest: false,
    vertexShader: 'varying vec2 vAt; void main() { vAt = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `varying vec2 vAt;
${SKY_NOISE}
float cloud(vec3 d) {
  vec3 p = d * vec3(3.2, 7.5, 3.2);
  p += 0.7 * vec3(fbm(p * 0.7), fbm(p * 0.7 + 9.0), fbm(p * 0.7 + 21.0));
  float body = fbm(p) + 0.25 * fbm(p * 4.0) - 0.12;
  float band = smoothstep(-0.12, 0.08, d.y) * smoothstep(0.85, 0.2, d.y);
  return smoothstep(0.56 - 0.05 * band, 0.8, body) * band;
}
void main() {
  float lon = (vAt.x - 0.5) * 6.28318531, lat = (vAt.y - 0.5) * 3.14159265;
  vec3 d = vec3(sin(lon) * cos(lat), sin(lat), -cos(lon) * cos(lat));
  float here = cloud(d);
  float above = cloud(normalize(d + vec3(-0.03, 0.06, 0.0)));
  gl_FragColor = vec4(here, clamp(1.0 - above * 0.75 + here * 0.1, 0.0, 1.0), 0.0, 1.0);
}`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), paint);
  quad.frustumCulled = false;
  const scene = new THREE.Scene().add(quad);
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.render(scene, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1));
  renderer.setRenderTarget(before);
  quad.geometry.dispose();
  paint.dispose();
  return target;
}

/** The whole sky as one ball that follows the camera. */
export function firmament(renderer: THREE.WebGLRenderer, air: Atmosphere) {
  const clouds = cloudscape(renderer);
  const uniforms = { tClouds: { value: clouds.texture }, uCloud: { value: 1 }, uDrift: { value: 0 }, uStars: { value: 0 }, uRays: { value: 0 }, uTurn: { value: 0 } };
  const mesh = solid(
    new THREE.SphereGeometry(1, 48, 32),
    material(
      air,
      uniforms,
      'varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
      /* glsl */ `varying vec3 vDir;
uniform sampler2D tClouds; uniform float uCloud, uDrift, uStars, uRays, uTurn;
float spark(vec2 p) { vec2 i = floor(p); vec2 h = fract(sin(vec2(dot(i, vec2(127.1, 311.7)), dot(i, vec2(269.5, 183.3)))) * 43758.5453); float d = length(fract(p) - 0.2 - 0.6 * h); return smoothstep(0.11 * h.x, 0.0, d) * step(0.55, h.y); }
void main() {
  vec3 d = normalize(vDir);
  vec3 c = heaven(d);
  vec2 at = vec2(atan(d.x, -d.z) / 6.28318531 + 0.5, asin(d.y) / 3.14159265 + 0.5);
  // The seam behind the sampled angle would otherwise pick the smallest mip.
  vec4 k = textureLod(tClouds, vec2(at.x + uDrift, at.y), 0.0);
  c += uStars * vec3(0.85, 0.93, 1.0) * spark(vec2(at.x * 260.0 * max(0.2, sqrt(1.0 - d.y * d.y)), at.y * 130.0)) * smoothstep(0.02, 0.3, d.y);
  float s = max(dot(d, uSunAt), 0.0);
  vec3 lit = mix(uAzure * 0.75 + uZenith * 0.2, uHaze * 0.9 + uSun * (0.35 + 0.5 * s * s), k.g);
  c = mix(c, lit, k.r * uCloud);
  if (uRays > 0.0) {
    vec3 right = normalize(cross(uSunAt, vec3(0.0, 1.0, 0.0)));
    float a = atan(dot(d, cross(right, uSunAt)), dot(d, right));
    float beam = 0.5 + 0.5 * sin(a * 14.0 + uTurn) + 0.35 * sin(a * 22.0 - uTurn * 1.7);
    c += uSun * uRays * smoothstep(0.35, 0.95, beam) * smoothstep(0.2, 0.98, s) * 0.5;
  }
  gl_FragColor = vec4(c + uSun * 5.0 * smoothstep(0.9992, 0.9996, s), 1.0);
}`,
      { side: THREE.BackSide, depthWrite: false },
    ),
  );
  mesh.renderOrder = 10;
  return { mesh, uniforms, dispose: () => clouds.dispose() };
}
