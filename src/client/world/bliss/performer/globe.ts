import * as THREE from 'three';

/** What the little place inside the glass is doing. All of it is a uniform, so the weather can turn in a frame. */
export const skyUniforms = () => ({
  /** Takes a point in the world into the globe, where it is a unit sphere. */
  intoGlobe: { value: new THREE.Matrix4() },
  clock: { value: 0 },
  storm: { value: 0 },
  night: { value: 0 },
  /** 0 the sun is behind the hill, 1 it is out and singing. */
  sun: { value: 0 },
  rainbow: { value: 0 },
  /** How bright the place is against the room it stands in. */
  shine: { value: 1 },
  /** Lightning, 0 to 1. */
  flash: { value: 0 },
});
export type SkyUniforms = ReturnType<typeof skyUniforms>;

/** Four soft octaves that repeat, so that nothing in the shader has to make noise. */
export function noiseTexture(): THREE.DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const lattice = (seed: number, x: number, y: number, n: number) => {
    const s = Math.sin((((x % n) + n) % n) * 127.1 + (((y % n) + n) % n) * 311.7 + seed * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const value = (seed: number, u: number, v: number, n: number) => {
    const x = u * n;
    const y = v * n;
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [f, g] = [smooth(x - i), smooth(y - j)];
    const row = (k: number) => lattice(seed, i, j + k, n) * (1 - f) + lattice(seed, i + 1, j + k, n) * f;
    return row(0) * (1 - g) + row(1) * g;
  };
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++)
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let o = 0, n = 4, a = 0.5; o < 4; o++, n *= 2, a *= 0.5) sum += a * value(c * 9 + o, i / size, j / size, n);
        data[(j * size + i) * 4 + c] = Math.round((sum / 0.9375) * 255);
      }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

// The place is a real three-dimensional diorama: a ray bends into the glass, meets a hill, or passes
// between cumulus clouds built of round puffs, and ends on the sky at the back of the globe.
export const PLACE = /* glsl */ `
uniform sampler2D grain;
uniform float clock, storm, night, sun, rainbow, shine, flash;
const int PUFFS = 19;
vec4 puff(int i) {
  if (i == 0) return vec4(-0.30, 0.00, 0.00, 0.150); if (i == 1) return vec4(-0.14, 0.05, 0.02, 0.180);
  if (i == 2) return vec4(0.03, 0.01, -0.02, 0.150); if (i == 3) return vec4(0.15, -0.03, 0.03, 0.100);
  if (i == 4) return vec4(-0.42, -0.04, 0.02, 0.090); if (i == 5) return vec4(-0.02, -0.05, 0.08, 0.110);
  if (i == 6) return vec4(-0.12, 0.00, 0.00, 0.120); if (i == 7) return vec4(0.02, 0.04, 0.01, 0.140);
  if (i == 8) return vec4(0.15, 0.00, -0.02, 0.110); if (i == 9) return vec4(0.25, -0.03, 0.00, 0.070);
  if (i == 10) return vec4(-0.22, 0.00, 0.00, 0.120); if (i == 11) return vec4(-0.05, 0.06, 0.00, 0.160);
  if (i == 12) return vec4(0.12, 0.02, 0.03, 0.140); if (i == 13) return vec4(0.26, -0.03, 0.00, 0.090);
  if (i == 14) return vec4(-0.33, -0.04, 0.02, 0.070); if (i == 15) return vec4(-0.09, 0.00, 0.00, 0.090);
  if (i == 16) return vec4(0.03, 0.03, 0.00, 0.110); if (i == 17) return vec4(0.14, 0.00, 0.01, 0.080);
  return vec4(0.03, -0.04, 0.05, 0.080);
}
/** Each cloud goes round the hill at its own height. */
vec4 cloudAt(int c) {
  float a = clock * (0.10 + 0.012 * float(c)) + storm * 1.4 + float(c) * 1.62 + (c == 0 ? 0.75 : 0.0);
  float r = c == 1 ? 0.56 : c == 3 ? 0.30 : 0.60;
  float h = c == 0 ? 0.30 : c == 1 ? 0.47 : c == 2 ? 0.18 : 0.66;
  return vec4(r * sin(a), h - 0.05 * storm, r * cos(a), a);
}
float land(vec2 p) {
  vec2 q = (p - vec2(-0.13, -0.10)) / vec2(0.56, 0.52);
  vec2 far = (p - vec2(0.62, -0.42)) / vec2(0.36, 0.44);
  return -0.42 + 0.47 * exp(-dot(q, q)) + 0.17 * exp(-dot(far, far)) + 0.012 * sin(p.x * 9.0 + 1.0) * cos(p.y * 7.0);
}
vec3 skyAt(vec3 q, vec3 sunAt) {
  float up = clamp(q.y * 1.02 + 0.10, 0.0, 1.0);
  vec3 day = mix(vec3(0.50, 0.76, 1.0), vec3(0.020, 0.155, 0.72), pow(up, 0.62));
  vec3 dark = mix(vec3(0.030, 0.075, 0.24), vec3(0.002, 0.007, 0.045), pow(up, 0.7));
  vec3 rain = mix(vec3(0.24, 0.31, 0.38), vec3(0.030, 0.050, 0.085), pow(up, 0.6));
  vec3 c = mix(mix(day, rain, storm), dark, night);
  float near = max(dot(q, sunAt), 0.0);
  float out_ = sun * (1.0 - night) * (1.0 - 0.8 * storm);
  // The sun has flat paper rays that turn, like a sun in a picture book.
  vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), sunAt));
  vec3 top = cross(sunAt, side);
  vec2 s = vec2(dot(q, side), dot(q, top));
  float r = length(s) * step(0.0, dot(q, sunAt));
  float beam = atan(s.y, s.x) * 14.0 / 6.2831853 + clock * 0.35;
  float ray = smoothstep(0.32, 0.18, abs(fract(beam) - 0.5)) * smoothstep(0.50 + 0.16 * sun, 0.20, r) * smoothstep(0.17, 0.2, r);
  c += vec3(1.0, 0.68, 0.26) * (0.55 * pow(near, 7.0) + 0.45 * pow(near, 40.0)) * (0.25 + 0.75 * out_) * (1.0 - night) * (1.0 - 0.85 * storm);
  c = mix(c, vec3(1.35, 0.90, 0.24), ray * out_ * 0.62);
  c = mix(c, vec3(2.3, 1.75, 0.75), smoothstep(0.155, 0.142, r) * step(0.0, dot(q, sunAt)) * (1.0 - night) * (1.0 - 0.9 * storm));
  // A crescent moon hangs where the sun was.
  float moon = smoothstep(0.150, 0.138, r) * smoothstep(0.122, 0.138, length(s - vec2(0.085, 0.045))) * step(0.0, dot(q, sunAt));
  c += night * (1.0 - storm) * (vec3(1.5, 1.42, 1.15) * moon + vec3(0.10, 0.15, 0.30) * pow(near, 9.0));
  vec2 cell = vec2(atan(q.x, -q.z) * 11.0, q.y * 13.0);
  vec2 id = floor(cell);
  vec4 h = fract(sin(vec4(dot(id, vec2(12.98, 78.2)), dot(id, vec2(39.3, 11.1)), dot(id, vec2(73.1, 52.2)), dot(id, vec2(26.6, 41.7)))) * 43758.5);
  float star = smoothstep(0.10 + 0.10 * h.z, 0.0, length(fract(cell) - 0.2 - 0.6 * h.xy)) * step(0.35, h.w) * (0.55 + 0.45 * sin(clock * (1.5 + 2.0 * h.x) + h.y * 40.0));
  c += night * (1.0 - storm) * star * (0.6 + 1.6 * h.z * h.z) * mix(vec3(0.75, 0.87, 1.0), vec3(1.0, 0.86, 0.62), h.x) * smoothstep(-0.05, 0.2, q.y);
  float bow = length((q - vec3(0.10, -0.26, -0.80)).xy * vec2(1.0, 1.05));
  float band = (bow - 0.60) / 0.17;
  vec3 hue = clamp(abs(fract(vec3(band * 0.8) + vec3(0.0, 0.667, 0.333)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
  c += rainbow * hue * smoothstep(0.0, 0.16, band) * smoothstep(1.0, 0.84, band) * smoothstep(0.2, -0.2, q.z) * 0.75;
  return c;
}
vec3 placeAt(vec3 p, vec3 d) {
  // By night the moon has this place, high over the hill and clear of the clouds.
  vec3 sunAt = normalize(mix(vec3(0.34, mix(0.02, 0.50, sun), -0.80), vec3(-0.01, 0.43, -0.90), night));
  vec3 lamp = normalize(vec3(-0.35, 0.80, 0.52));
  float leave = -2.0 * dot(p, d);
  // March over the hill, then settle on it.
  float before = 0.0, hit = -1.0;
  for (int i = 1; i <= 22; i++) {
    float t = leave * float(i) / 22.0;
    vec3 q = p + d * t;
    if (q.y < land(q.xz)) { hit = t; break; }
    before = t;
  }
  float away = leave;
  vec3 c;
  vec3 light = mix(mix(vec3(1.0, 0.95, 0.82) * (1.0 + 0.25 * sun), vec3(0.42, 0.50, 0.56), storm), vec3(0.10, 0.17, 0.34), night) + flash * vec3(0.8, 0.85, 1.0);
  if (hit > 0.0) {
    for (int i = 0; i < 5; i++) {
      float t = 0.5 * (before + hit);
      vec3 q = p + d * t;
      if (q.y < land(q.xz)) hit = t; else before = t;
    }
    away = hit;
    vec3 q = p + d * hit;
    vec2 e = vec2(0.012, 0.0);
    vec3 n = normalize(vec3(land(q.xz - e.xy) - land(q.xz + e.xy), 2.0 * e.x, land(q.xz - e.yx) - land(q.xz + e.yx)));
    float broad = texture2D(grain, q.xz * 0.55 + 0.02 * clock).r;
    float blades = texture2D(grain, vec2(q.x * 5.5, q.z * 1.9 + q.y * 3.0)).g;
    vec3 green = mix(vec3(0.045, 0.21, 0.012), vec3(0.25, 0.50, 0.040), smoothstep(0.25, 0.8, broad * 0.55 + blades * 0.55));
    // Wind runs up the slope.
    green = mix(green, vec3(0.62, 0.82, 0.13), 0.55 * smoothstep(0.58, 0.8, texture2D(grain, q.xz * vec2(0.7, 1.4) + vec2(-0.11, 0.05) * clock).b));
    float shade = 1.0;
    for (int k = 0; k < 4; k++) { vec4 at = cloudAt(k); vec2 o = q.xz + lamp.xz * 0.35 - at.xz; shade *= 1.0 - 0.36 * smoothstep(0.30, 0.05, length(o)); }
    c = green * light * (0.42 + 0.95 * max(dot(n, lamp), 0.0)) * shade;
    c += green * vec3(1.0, 0.85, 0.3) * sun * pow(max(dot(n, normalize(sunAt + vec3(0.0, 0.35, 0.0))), 0.0), 2.0) * 0.5 * (1.0 - night) * (1.0 - storm);
    // The far side is hazy, which makes the place big.
    c = mix(c, mix(mix(vec3(0.40, 0.70, 0.98), vec3(0.20, 0.27, 0.33), storm), vec3(0.02, 0.05, 0.16), night), 0.42 * smoothstep(0.9, 2.0, hit));
  } else c = skyAt(p + d * leave, sunAt) + flash * vec3(0.35, 0.40, 0.55);

  float cover = 1.0, weight = 1e-4;
  vec3 fluff = vec3(0.0);
  for (int i = 0; i < PUFFS; i++) {
    int k = i < 6 ? 0 : i < 10 ? 1 : i < 15 ? 2 : 3;
    vec4 at = cloudAt(k);
    vec4 b = puff(i);
    float swell = 1.0 + 0.30 * storm;
    vec3 along = vec3(cos(at.w), 0.0, -sin(at.w));
    vec3 o = at.xyz + (along * b.x + vec3(0.0, b.y, 0.0) + vec3(sin(at.w), 0.0, cos(at.w)) * b.z) * swell;
    vec3 v = p - o;
    float mid = -dot(v, d);
    vec3 near = v + d * mid;
    float r = b.w * swell;
    float fuzz = texture2D(grain, near.xy * 1.9 + vec2(float(i) * 0.37 + clock * 0.012, near.z * 1.9)).a - 0.5;
    r *= 1.0 + 0.55 * fuzz;
    float inside = 1.0 - dot(near, near) / (r * r);
    if (inside <= 0.0 || mid < 0.0) continue;
    float t = mid - r * sqrt(inside);
    float a = smoothstep(0.0, 0.42, inside) * smoothstep(away + 0.04, away - 0.05, t);
    vec3 n = (v + d * t) / r;
    float lit = smoothstep(-0.55, 0.85, dot(n, lamp) + 0.55 * fuzz);
    vec3 white = mix(mix(vec3(0.34, 0.50, 0.80), vec3(0.16, 0.20, 0.26), storm), mix(vec3(0.98, 0.98, 0.97), vec3(0.42, 0.46, 0.52), storm), lit);
    white = mix(white, mix(vec3(0.020, 0.035, 0.10), vec3(0.13, 0.19, 0.36), lit), night) + flash * vec3(0.7, 0.75, 0.95) * lit;
    white += vec3(1.0, 0.62, 0.22) * 0.5 * sun * pow(max(dot(d, sunAt), 0.0), 4.0) * (1.0 - inside) * (1.0 - night) * (1.0 - storm);
    float w = a * exp(-3.5 * t);
    fluff += white * w; weight += w; cover *= 1.0 - a;
  }
  c = mix(fluff / weight, c, cover);
  float wet = smoothstep(0.35, 0.8, storm);
  if (wet > 0.0) for (int k = 0; k < 3; k++) {
    // Rain hangs in three curtains between the glass and the hill.
    vec3 q = p + d * leave * (0.10 + 0.22 * float(k));
    vec2 g = vec2(atan(q.x, q.z) * (9.0 + 3.0 * float(k)) + q.y * 0.6, q.y * 1.5 + clock * (2.6 + 0.4 * float(k)));
    float id = floor(g.x);
    float h = fract(sin(id * 91.7 + float(k) * 17.0) * 43758.5);
    float drop = fract(g.y + h * 7.0);
    c += wet * vec3(0.55, 0.68, 0.85) * (0.55 + 0.45 * shine) * smoothstep(0.10, 0.02, abs(fract(g.x) - 0.2 - 0.6 * h)) * smoothstep(0.55, 0.95, drop) * smoothstep(1.0, 0.97, drop) * 0.7;
  }
  return c;
}`;

/** Everything the glass itself adds: it bends the ray, thickens at the rim and holds a second, upside-down highlight. */
export const GLASS = /* glsl */ `
vec3 eye = normalize(vGlobe - vGlobeEye);
vec3 skin = normalize(vGlobe);
vec3 bent = refract(eye, skin, 1.0 / 1.09);
float face = max(-dot(eye, skin), 0.0);
vec3 inner = placeAt(skin * 0.985, bent);
float rim = pow(1.0 - face, 3.0);
inner *= mix(vec3(1.0), vec3(0.42, 0.72, 0.88), rim * 0.8);
inner += vec3(0.35, 0.72, 0.95) * pow(1.0 - face, 5.0) * 0.55 * (1.0 - 0.75 * night);
vec3 back = skin - bent * 2.0 * dot(skin, bent);
inner += vec3(1.0, 0.97, 0.9) * 0.30 * smoothstep(0.978, 0.996, dot(back, normalize(vec3(0.42, -0.62, -0.66)))) * (1.0 - night);
// A few pixels across, it has to stay a round blue head over an orange body.
float small = smoothstep(0.05, 0.2, fwidth(vGlobe.y)) * 0.75;
vec3 gist = mix(mix(vec3(0.05, 0.28, 0.95), vec3(0.16, 0.42, 0.04), smoothstep(-0.35, -0.5, skin.y)), vec3(0.01, 0.03, 0.14), night);
inner = mix(inner, mix(gist, vec3(0.13, 0.17, 0.22), storm), small);
totalEmissiveRadiance += inner * shine;`;
