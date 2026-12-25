import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { bands } from '../../concert/paint';
import { LANDMARK, landmarkChunk, TILES, windowChunk } from './landmarks';

const vertex = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const noise = /* glsl */ `
varying vec2 vUv;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float hash3(vec3 p) { p = fract(p * vec3(0.1031, 0.11369, 0.13787)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
float value(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float value3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
vec3 direction(vec2 uv) {
  float lon = (uv.x - 0.5) * 6.28318531, lat = (uv.y - 0.5) * 3.14159265;
  return vec3(sin(lon) * cos(lat), sin(lat), -cos(lon) * cos(lat));
}`;

// A valley of fields, a river and a cream town, seen from its middle. rgb is lit colour, a is land.
// With LANDMARKS it paints the atlas instead: the same valley through six windows, each with something standing in it.
const land = /* glsl */ `
${noise}
#ifdef LANDMARKS
${windowChunk}
${landmarkChunk}
const float FOOT = -1.25;
int mark;
vec2 site, facing;
vec3 local(vec3 p) { vec2 q = p.xz - site; return vec3(dot(q, vec2(facing.y, -facing.x)), p.y - FOOT, dot(q, facing)); }
#endif
const vec3 SUN = vec3(-0.52, 0.56, 0.644);
float ground(vec2 p) {
  float r = length(p);
  float hills = value(p * 0.21 + 3.0) * 1.7 + value(p * 0.52 + 9.0) * 0.55;
  float h = -1.35 + hills * smoothstep(1.5, 16.0, r) + smoothstep(14.0, 44.0, r) * 1.9 * value(p * 0.09 + 21.0);
#ifdef LANDMARKS
  h = mix(FOOT, h, smoothstep(2.4, 4.6, length(p - site)));
#endif
  return h;
}
float river(vec2 p) {
  float d = abs(p.x - 2.4 * sin(p.y * 0.34 + 0.6) - 0.9 * sin(p.y * 0.83));
#ifdef LANDMARKS
  // The booster comes down on a ship, so it gets a lake.
  if (mark == ${LANDMARK.booster}) d = min(d, max(length((p - site) * vec2(0.8, 1.0)) - 2.3 + 0.35 * sin(atan(p.y - site.y, p.x - site.x) * 3.0), 0.0));
#endif
  return d;
}
float solid(vec3 p, out float kind) {
  kind = 0.0;
  float d = 1e3;
  vec2 cell = floor(p.xz / 1.1), local = (fract(p.xz / 1.1) - 0.5) * 1.1;
  float pick = hash(cell), size = 0.55 + 0.6 * hash(cell + 7.0);
  vec2 middle = (cell + 0.5) * 1.1;
  float base = ground(middle), stream = river(middle);
  float r = length(middle);
  float town = smoothstep(0.52, 0.66, value(middle * 0.23 + 40.0)) * step(4.6, r);
#ifdef LANDMARKS
  if (length(middle - site) < 3.1) stream = 0.0;
#endif
  if (stream > 0.95 && r > 1.6 && r < 30.0) {
    vec3 q = vec3(local.x, p.y - base, local.y);
    if (town > 0.5 && pick < 0.62) {
      // Domes on a low drum, and one bell tower in five.
      // Towers keep their distance: the foreground belongs to the landmarks.
      if (pick < 0.5 || r < 13.0) {
        d = length((q - vec3(0, 0.10 * size, 0)) * vec3(1.0, 1.12, 1.0)) - 0.27 * size;
        d = min(d, max(length(q.xz) - 0.29 * size, abs(q.y) - 0.10 * size));
      } else {
        vec3 w = abs(q - vec3(0, 0.42 * size, 0)) - vec3(0.085, 0.42, 0.085) * size;
        d = length(max(w, 0.0)) + min(max(w.x, max(w.y, w.z)), 0.0);
        vec3 arch = abs(q - vec3(0, 0.70 * size, 0)) - vec3(0.045, 0.09, 0.2) * size;
        d = max(d, -max(arch.x, max(arch.y, arch.z)));
        float peak = (max(abs(q.x), abs(q.z)) + (q.y - 1.06 * size) * 0.52) * 0.85;
        d = min(d, max(peak, 0.83 * size - q.y));
      }
      kind = 1.0;
    } else if (pick > 0.70) {
      // Cypresses and round orchard trees.
      bool tall = pick > 0.88;
      vec3 k = tall ? vec3(3.4, 0.85, 3.4) : vec3(2.2);
      vec3 c = q - vec3(0, (tall ? 0.42 : 0.2) * size, 0);
      d = (length(c * k) - 0.42 * size) / k.x;
      kind = 2.0;
    }
  }
  return d;
}
float map(vec3 p, out float kind) {
  float g = (p.y - ground(p.xz)) * 0.72;
  float s = solid(p, kind);
#ifdef LANDMARKS
  vec3 q = local(p);
  float near = length(q - vec3(0, 2.4, 0)) - 3.5, other = 0.0;
  float m = near > 0.5 ? near : landmark(mark, q, other) * 0.9;
  if (m < s) { s = m; kind = other; }
#endif
  if (g < s) { kind = 0.0; return g; }
  return s;
}
float shade(vec3 p) {
  float lit = 1.0, t = 0.06, kind;
  for (int i = 0; i < 34; i++) { float d = map(p + SUN * t, kind); lit = min(lit, 9.0 * d / t); t += clamp(d, 0.04, 0.5); if (lit < 0.01 || t > 9.0) break; }
  return clamp(lit, 0.0, 1.0);
}
vec3 fields(vec2 p, float far) {
  float river0 = river(p);
  vec2 q = mat2(0.86, 0.5, -0.5, 0.86) * p + (value(p * 0.3) - 0.5) * 1.3;
  vec2 size = vec2(2.7, 1.9), cell = floor(q / size), f = fract(q / size);
  float id = hash(cell + 3.0);
  vec3 c = id < 0.46 ? vec3(0.78, 0.46, 0.10) : id < 0.62 ? vec3(0.62, 0.36, 0.08) : id < 0.80 ? vec3(0.27, 0.46, 0.18) : id < 0.90 ? vec3(0.80, 0.13, 0.06) : vec3(0.82, 0.68, 0.40);
  float along = hash(cell + 11.0) > 0.5 ? q.x : q.y;
  c *= 1.0 + 0.20 * sin(along * 46.0) * exp(-far * 0.14);
  c *= 0.84 + 0.32 * value(p * 7.0);
  float hedge = min(min(f.x, 1.0 - f.x) * size.x, min(f.y, 1.0 - f.y) * size.y);
  c = mix(vec3(0.10, 0.23, 0.10), c, smoothstep(0.03, 0.07, hedge));
#ifdef LANDMARKS
  if (mark != ${LANDMARK.booster}) c = mix(vec3(0.86, 0.75, 0.54), c, smoothstep(2.30, 2.36, length(p - site)));
#endif
  c = mix(vec3(0.80, 0.68, 0.46), c, smoothstep(0.50, 0.58, river0));
  return c;
}
/** Colour and coverage of the land in one direction. */
vec4 look(vec3 rd) {
  vec3 ro = vec3(0.0, 0.55, 0.0);
  float t = 0.1, kind = 0.0;
  bool hit = false;
#ifdef LANDMARKS
  const float CEILING = 0.6;
#else
  const float CEILING = 0.16;
#endif
  if (rd.y < CEILING) for (int i = 0; i < 260; i++) {
    float d = map(ro + rd * t, kind);
    if (d < 0.0007 * t) { hit = true; break; }
    t += d;
    if (t > 58.0) break;
  }
#ifdef LANDMARKS
  if (!hit) return vec4(0.0);
#else
  if (!hit) return vec4(0.62, 0.55, 0.42, 0.0);
#endif
  vec3 p = ro + rd * t;
  float k;
  vec2 e = vec2(0.0012 * t + 0.0015, 0.0);
  vec3 n = normalize(vec3(map(p + e.xyy, k) - map(p - e.xyy, k), map(p + e.yxy, k) - map(p - e.yxy, k), map(p + e.yyx, k) - map(p - e.yyx, k)));
  vec3 c;
  float gloss = 0.0;
#ifdef LANDMARKS
  if (kind > 2.5) { vec4 paint = paintOf(kind, local(p)); c = paint.rgb; gloss = paint.a; }
  else
#endif
  if (kind > 1.5) c = mix(vec3(0.07, 0.20, 0.09), vec3(0.22, 0.36, 0.10), value3(p * 9.0));
  else if (kind > 0.5) c = vec3(0.94, 0.84, 0.66);
  else {
    c = fields(p.xz, t);
    float water = 1.0 - smoothstep(0.42, 0.47, river(p.xz));
    if (water > 0.0) { n = normalize(mix(n, vec3(0, 1, 0), water)); c = mix(c, vec3(0.10, 0.33, 0.46) * (0.9 + 0.2 * value(p.xz * vec2(3.0, 14.0))), water); gloss = water; }
  }
  float sun = max(dot(n, SUN), 0.0) * shade(p + n * 0.02);
  vec3 lit = c * (sun * vec3(1.75, 1.42, 1.02) + (0.5 + 0.5 * n.y) * vec3(0.34, 0.42, 0.56) + max(-n.y, 0.0) * 0.1);
  lit += gloss * pow(max(dot(reflect(rd, n), SUN), 0.0), 60.0) * 3.0;
  float haze = 1.0 - exp(-t * t * 0.00075);
  lit += gloss * vec3(0.30, 0.42, 0.48) * pow(1.0 - max(-rd.y, 0.0), 5.0);
#ifdef LANDMARKS
  if (kind > 2.5) {
    // A sky to reflect, with one long window in it.
    vec3 r = reflect(rd, n);
    float f = 0.04 + 0.96 * pow(1.0 - max(dot(-rd, n), 0.0), 5.0);
    float lamp = smoothstep(0.30, 0.36, r.y) * smoothstep(0.80, 0.72, r.y) * smoothstep(0.75, 0.55, abs(r.x));
    lit += gloss * (f * mix(vec3(0.9, 0.7, 0.45), vec3(0.75, 0.9, 1.0), smoothstep(-0.1, 0.5, r.y)) + lamp * vec3(0.50, 0.48, 0.44));
  }
#endif
  return vec4(lit, 1.0 - 0.82 * haze);
}
void main() {
#ifdef LANDMARKS
  vec2 tile = min(floor(vUv * TILES), TILES - 1.0);
  mark = int(tile.x + tile.y * TILES.x);
  float az = azimuth(float(mark));
  site = 8.8 * vec2(sin(az), -cos(az));
  facing = -normalize(site);
  vec4 sum = vec4(0.0);
  // Silhouettes stand against the sky here, so they are worth four rays each.
  for (int i = 0; i < 4; i++) {
    vec2 jitter = vec2(float(i & 1), float(i >> 1)) - 0.5;
    vec2 at = fract(clamp(vUv * TILES - tile, 0.0, 0.99999)) + jitter * 0.5 / ${TILES.size}.0 - 0.5;
    vec2 angle = vec2(az, LEVEL) + at * SPAN;
    sum += look(vec3(sin(angle.x) * cos(angle.y), sin(angle.y), -cos(angle.x) * cos(angle.y)));
  }
  gl_FragColor = sum * 0.25;
#else
  gl_FragColor = look(direction(vUv));
#endif
}`;

// Cumulus: heaps of round heads on a flat base. r is density, g how much sun
// reaches it, b fine wisps, a a soft noise for space and the sea.
const clouds = /* glsl */ `
${noise}
float billow(vec3 p) {
  float sum = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { sum += a * value3(p); p = p * 2.03 + 7.1; a *= 0.5; }
  return sum;
}
void main() {
  vec3 d = direction(vUv);
  float lon = vUv.x * 6.28318531, lat = (vUv.y - 0.5) * 3.14159265;
  float rough = billow(d * 11.0) - 0.48, fine = billow(d * 34.0) - 0.48;
  float density = 0.0, light = 0.0, front = -1.0;
  for (int c = 0; c < 34; c++) {
    float id = float(c);
    float far = hash(vec2(id, 3.0));
    float size = mix(0.055, 0.20, pow(far, 1.6));
    vec2 at = vec2((id + hash(vec2(id, 1.0))) / 34.0 * 6.28318531, mix(0.07, 0.80, pow(hash(vec2(id, 2.0)), 1.35)) + size * 0.5);
    vec2 q = vec2(mod(lon - at.x + 3.14159265, 6.28318531) - 3.14159265, lat - at.y);
    q.x *= cos(lat);
    if (abs(q.x) > size * 3.4 || abs(q.y) > size * 1.8) continue;
    for (int k = 0; k < 13; k++) {
      float n = float(k), u = (n + 0.5) / 13.0 * 2.0 - 1.0;
      float heap = 1.0 - u * u;
      vec2 o = vec2(u * 2.1 + (hash(vec2(id, n + 10.0)) - 0.5) * 0.5, (hash(vec2(id, n + 30.0)) * 0.95 - 0.1) * heap) * size;
      float r = size * (0.26 + 0.40 * heap * (0.6 + 0.6 * hash(vec2(id, n + 50.0))));
      vec2 e = (q - o) / r;
      float reach = 1.0 + rough * 0.75 + fine * 0.55;
      float inside = reach - length(e);
      // Heads are cut level at the base of the cloud.
      float base = smoothstep(-0.36, -0.16, q.y / size + rough * 0.5);
      float cover = smoothstep(0.0, 0.20, inside) * base;
      float z = sqrt(max(reach * reach - dot(e, e), 0.0));
      float height = z * r + n * 0.0001 + far * 0.02;
      float before = smoothstep(0.0, 0.5, density);
      density = max(density, cover);
      if (cover > 0.02 && height > front) {
        front = height;
        vec3 normal = normalize(vec3(e, z + 0.15));
        float lit = clamp(dot(normal, normalize(vec3(-0.45, 0.80, 0.35))) * 0.42 + 0.58 + rough * 0.8 + fine * 0.6, 0.0, 1.0);
        lit *= 0.50 + 0.50 * smoothstep(-0.35, 0.65, q.y / size);
        // Neighbouring heads melt together instead of meeting in a crease.
        light = mix(light, lit, max(smoothstep(0.0, 0.62, inside) * base, 1.0 - before));
      }
    }
  }
  float wisps = smoothstep(0.46, 0.78, billow(vec3(d.x * 3.0, d.y * 12.0, d.z * 3.0) + 11.0));
  gl_FragColor = vec4(density, light, wisps, value(vUv * vec2(64.0, 32.0)));
}`;

export type Panorama = { land: THREE.Texture; landmarks: THREE.Texture; clouds: THREE.Texture; dispose(): void };

/** Paint the inside of every capsule once, so playback only pays for looking it up. */
export function* paintPanorama(renderer: THREE.WebGLRenderer): Generator<void, Panorama> {
  const quad = new FullScreenQuad();
  function* paint(fragmentShader: string, width: number, height = width / 2, defines: Record<string, string> = {}) {
    const target = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      wrapS: THREE.RepeatWrapping,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
    });
    const material = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader, defines, depthTest: false, depthWrite: false });
    quad.material = material;
    yield* bands(renderer, quad, target, 128);
    material.dispose();
    return target;
  }
  const fields = yield* paint(land, 4096);
  const landmarks = yield* paint(land, TILES.across * TILES.size, TILES.down * TILES.size, { LANDMARKS: '' });
  const sky = yield* paint(clouds, 2048);
  quad.dispose();
  return { land: fields.texture, landmarks: landmarks.texture, clouds: sky.texture, dispose: () => void (fields.dispose(), landmarks.dispose(), sky.dispose()) };
}
