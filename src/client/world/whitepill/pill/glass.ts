import * as THREE from 'three';
import type { Kit } from '../act';
import { paintInTurns } from '../../concert/paint';
import { NO_LANDMARK, windowChunk } from './landmarks';
import { type Panorama, paintPanorama } from './panorama';

/** Radius of the pill floating in the middle of a capsule, as a fraction of the capsule around it. */
export const NEST = 0.11;
/** Metres between the camera and the middle of the capsules, whatever their size, so a lean always feels the same. */
const REACH = 40;
const DEPTH = 4;
/** Half the straight part of a capsule, in its radii. */
export const HALF = 1.5;

/** The weather inside one capsule. */
export type Weather = { zenith: string; horizon: string; light: string; cloud: string; shade: string };
type Rolled = Record<keyof Weather, THREE.Color[]>;

const vertex = /* glsl */ `
varying vec3 vRay;
void main() {
  vec4 view = inverse(projectionMatrix) * vec4(position.xy, 1.0, 1.0);
  vRay = mat3(inverse(viewMatrix)) * (view.xyz / view.w);
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`;

const fragment = /* glsl */ `
varying vec3 vRay;
uniform sampler2D tLand, tLandmarks, tClouds;
uniform float scale, pixel, drift, outside, porcelain, bend, veil, stars, caustic;
uniform vec3 sun, sunColor;
uniform float rib, open, joy, whither;
uniform float roll[${DEPTH}], landmark[${DEPTH}];
uniform vec3 zenith[${DEPTH}], horizon[${DEPTH}], light[${DEPTH}], cloud[${DEPTH}], shade[${DEPTH}];
const float HALF = ${HALF.toFixed(1)};
const float NEST = ${NEST.toFixed(3)};
const vec3 LAMP = vec3(-0.40, 0.80, 0.447);
${windowChunk}

float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.11369, 0.13787)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
vec2 equirect(vec3 d) { return vec2(atan(d.x, -d.z) / 6.28318531 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5); }
mat2 turn(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

/** Where a ray from outside enters a capsule of radius 1 lying along x, and how close it passed. */
float enter(vec3 ro, vec3 rd, out float gap) {
  // Closest approach of the ray to the capsule's spine, for a smooth silhouette.
  float a = 1.0 - rd.x * rd.x, b = ro.x - dot(ro, rd) * rd.x;
  float s = clamp(b / max(a, 1e-5), -HALF, HALF);
  vec3 away = ro - vec3(s, 0, 0);
  float along = -dot(away, rd);
  gap = along > 0.0 ? length(away + rd * along) - 1.0 : 1e3;
  float A = dot(rd.yz, rd.yz), B = dot(ro.yz, rd.yz), C = dot(ro.yz, ro.yz) - 1.0;
  float h = B * B - A * C;
  if (h > 0.0) {
    float t = (-B - sqrt(h)) / A;
    float x = ro.x + rd.x * t;
    if (abs(x) < HALF) return t;
    vec3 oc = ro - vec3(sign(x) * HALF, 0, 0);
    B = dot(rd, oc); h = B * B - dot(oc, oc) + 1.0;
    if (h > 0.0) return -B - sqrt(h);
  }
  return max(along, 0.0);
}
/** Where a ray from inside a capsule of the given radius reaches its wall. */
float leave(vec3 ro, vec3 rd, float r) {
  float A = max(dot(rd.yz, rd.yz), 1e-6), B = dot(ro.yz, rd.yz), C = dot(ro.yz, ro.yz) - r * r;
  float t = (-B + sqrt(max(B * B - A * C, 0.0))) / A;
  float x = ro.x + rd.x * t;
  if (abs(x) < HALF * r) return t;
  vec3 oc = ro - vec3(sign(rd.x) * HALF * r, 0, 0);
  B = dot(rd, oc);
  return -B + sqrt(max(B * B - dot(oc, oc) + r * r, 0.0));
}
vec3 normalAt(vec3 p) { return normalize(p - vec3(clamp(p.x, -HALF, HALF), 0, 0)); }
vec3 bearing(vec3 p) { return normalize(vec3(p.x * 0.62, p.y, p.z)); }

vec3 air(int i, vec3 d) {
  float up = clamp(d.y, 0.0, 1.0);
  vec3 c = mix(horizon[i], zenith[i], pow(smoothstep(-0.04, 0.95, up), 0.62));
  float near = max(dot(d, normalize(vec3(-0.45, 0.42, -0.79))), 0.0);
  return c + light[i] * (pow(near, 900.0) * 14.0 + pow(near, 40.0) * 0.35 + pow(near, 6.0) * 0.16);
}
/** The painted wall of capsule i, met at p. */
vec3 world(int i, vec3 p, float footprint) {
  vec3 d = bearing(p);
  vec2 uv = equirect(d);
  float lod = log2(max(footprint * 652.0, 1.0));
  vec3 c = air(i, d);
  vec4 far = textureLod(tClouds, uv + vec2(drift * 0.0016, 0.0), max(lod - 1.0, 0.0));
  c = mix(c, cloud[i], far.b * 0.32 * smoothstep(0.05, 0.4, d.y));
  c = mix(c, mix(shade[i], cloud[i] * 1.12, far.g), far.r * 0.94);
  vec4 ground = textureLod(tLand, uv, lod);
  if (landmark[i] >= 0.0) {
    vec2 at = ((uv - 0.5) * vec2(6.28318531, 3.14159265) - vec2(azimuth(landmark[i]), LEVEL)) / SPAN + 0.5;
    vec2 edge = smoothstep(vec2(0.0), vec2(0.07), at) * smoothstep(vec2(1.0), vec2(0.93), at);
    if (edge.x * edge.y > 0.0) {
      vec2 tile = vec2(mod(landmark[i], TILES.x), floor(landmark[i] / TILES.x));
      ground = mix(ground, textureLod(tLandmarks, (tile + at) / TILES, min(lod + 0.49, 5.0)), edge.x * edge.y);
    }
  }
  vec3 fields = ground.rgb / max(ground.a, 0.25) * light[i];
  if (caustic > 0.0 && d.y < 0.05) {
    // The pill overhead is a lens: a soft shadow with a bright folded line inside it.
    vec3 q = p + LAMP * dot(-p, LAMP);
    float off = length(q - vec3(clamp(q.x, -HALF * NEST, HALF * NEST), 0, 0)) / NEST;
    float ripple = textureLod(tClouds, p.xz * 0.9 + drift * 0.012, 2.0).g * textureLod(tClouds, p.zx * 1.3 - drift * 0.009, 2.0).g;
    fields *= 1.0 - 0.42 * smoothstep(1.35, 0.7, off);
    fields += light[i] * vec3(1.0, 0.86, 0.6) * caustic * (exp(-off * off * 9.0) * 1.7 + exp(-pow((off - 0.93) * 9.0, 2.0)) * 0.6) * (0.35 + ripple * 1.5);
  }
  return mix(c, fields, clamp(ground.a, 0.0, 1.0));
}
/** iq's ray and capsule, from a to b. Below 0 is a miss. */
float rod(vec3 ro, vec3 rd, vec3 a, vec3 b, float r) {
  vec3 ba = b - a, oa = ro - a;
  float baba = dot(ba, ba), bard = dot(ba, rd), baoa = dot(ba, oa);
  float A = baba - bard * bard, B = baba * dot(rd, oa) - baoa * bard, C = baba * dot(oa, oa) - baoa * baoa - r * r * baba;
  float h = B * B - A * C;
  if (h < 0.0) return -1.0;
  float t = (-B - sqrt(h)) / A, y = baoa + t * bard;
  if (y > 0.0 && y < baba) return t;
  vec3 oc = y <= 0.0 ? oa : ro - b;
  B = dot(rd, oc);
  h = B * B - dot(oc, oc) + r * r;
  return h > 0.0 ? -B - sqrt(h) : -1.0;
}
/** What is outside the glass: the night they came from, and whoever has been holding them all along. Radii of the capsule. */
vec3 holder(vec3 ro, vec3 rd) {
  ro.xz = turn(whither) * ro.xz; rd.xz = turn(whither) * rd.xz;
  float up = rd.y * 0.5 + 0.5;
  vec3 c = mix(vec3(0.022, 0.012, 0.045), vec3(0.24, 0.07, 0.10), exp(-abs(rd.y - 0.02) * 6.0)) + vec3(0.16, 0.06, 0.03) * pow(up, 6.0);
  // The lights of thirty thousand droids, out of focus.
  for (int k = 0; k < 3; k++) {
    vec2 q = equirect(rd) * vec2(40.0, 20.0) * (1.0 + 0.9 * float(k)), cell = floor(q);
    float dice = hash(vec3(cell, float(k) + 2.0));
    float far = length(fract(q) - 0.5 - 0.3 * (vec2(hash(vec3(cell, 5.0)), hash(vec3(cell, 9.0))) - 0.5));
    float size = 0.10 + 0.16 * hash(vec3(cell, 12.0));
    float hue = hash(vec3(cell, 7.0));
    vec3 tone = hue < 0.62 ? mix(vec3(1.0, 0.42, 0.12), vec3(1.0, 0.80, 0.48), hue * 1.6) : hue < 0.82 ? vec3(1.0, 0.16, 0.20) : vec3(0.25, 0.50, 1.0);
    // A field full of them below, and more on the land overhead.
    float crowded = smoothstep(0.30, -0.05, rd.y) * smoothstep(-0.95, -0.55, rd.y) + 0.55 * smoothstep(0.62, 0.85, rd.y);
    c += step(1.0 - 0.62 * crowded, dice) * smoothstep(size, size * 0.84, far) * (0.75 + 0.5 * smoothstep(size * 0.6, size * 0.95, far)) * tone * (0.55 + 0.28 * sin(drift * 2.0 + dice * 60.0));
  }
  const vec3 KEY = vec3(-0.42, 0.66, 0.62);
  const vec3 HEAD = vec3(0.3, 3.3, -8.2);
  const float BIG = 1.5;
  float nearest = 1e3, part = 0.0;
  vec3 n = vec3(0.0);
  float t = rod(ro, rd, HEAD - vec3(0.0, 0.72 * BIG, 0.0), HEAD + vec3(0.0, 0.72 * BIG, 0.0), 1.95 * BIG);
  if (t > 0.0) { nearest = t; part = 1.0; vec3 p = ro + rd * t - HEAD; n = normalize(p - vec3(0.0, clamp(p.y, -0.72 * BIG, 0.72 * BIG), 0.0)); }
  // Four fingers come up round the far side, and the palm is underneath.
  for (int k = 0; k < 4; k++) {
    float x = (float(k) - 1.5) * 1.02;
    vec3 a = vec3(x * 1.05, -1.65, -1.5), b = vec3(x, -0.62 + 0.10 * cos(x), -2.12), e = vec3(x * 0.92, 0.22 - 0.16 * x * x, -1.86);
    float u = rod(ro, rd, a, b, 0.40), w = rod(ro, rd, b, e, 0.37);
    if (u > 0.0 && u < nearest) { nearest = u; part = 2.0; vec3 p = ro + rd * u; n = normalize(p - a - (b - a) * clamp(dot(p - a, b - a) / dot(b - a, b - a), 0.0, 1.0)); }
    if (w > 0.0 && w < nearest) { nearest = w; part = 2.0; vec3 p = ro + rd * w; n = normalize(p - b - (e - b) * clamp(dot(p - b, e - b) / dot(e - b, e - b), 0.0, 1.0)); }
  }
  float palm = -(ro.y + 1.75) / min(rd.y, -1e-4);
  if (rd.y < 0.0 && palm < nearest && length((ro + rd * palm).xz - vec2(0.0, 0.6)) < 3.1) { nearest = palm; part = 3.0; vec3 p = ro + rd * palm; n = normalize(vec3(-p.x * 0.16, 1.0, -p.z * 0.16)); }
  if (part > 0.5) {
    float key = clamp(dot(n, KEY) * 0.75 + 0.25, 0.0, 1.0), rim = pow(1.0 - clamp(-dot(n, rd), 0.0, 1.0), 3.0);
    // It is lit by the little sky it holds.
    vec3 p = ro + rd * nearest;
    float glow = 1.0 / (0.6 + dot(p, p) * 0.32) * clamp(dot(n, normalize(-p)) * 0.6 + 0.4, 0.0, 1.0);
    c = vec3(0.92, 0.86, 0.80) * (vec3(0.17, 0.11, 0.17) + vec3(0.62, 0.42, 0.36) * key * key + horizon[0] * glow * 0.8) + vec3(1.0, 0.45, 0.2) * rim * 0.5;
    if (part < 1.5) {
      vec3 h = (p - HEAD) / BIG;
      vec2 eye = vec2(abs(h.x) - 0.62, h.y - 0.42);
      // They close, and open again as a smile.
      float shut = clamp(joy * 2.0, 0.0, 1.0), glad = clamp(joy * 2.0 - 1.0, 0.0, 1.0);
      float slot = length(vec2(eye.x, max(abs(eye.y) - 0.30 * (1.0 - shut), 0.0) * (1.0 + 3.0 * shut))) - 0.17;
      float arc = abs(length(eye + vec2(0.0, 0.14)) - 0.34) - 0.11 * glad + 0.4 * step(eye.y, -0.10);
      float lit = smoothstep(0.03, -0.03, joy < 0.5 ? slot : arc) * step(0.0, h.z);
      float line = exp(-pow((h.y + 0.62) / 0.045, 2.0));
      c = mix(c, vec3(1.0, 0.33, 0.05) * 1.9, max(lit, line * 0.9));
      c += vec3(1.0, 0.30, 0.05) * 0.16 * exp(-max(slot, 0.0) * 5.0) * step(0.0, h.z);
    }
  }
  return c;
}

/** Two banks of cloud hang inside the wall, so gliding past them has depth. */
vec4 floating(int i, vec3 ro, vec3 rd, float until, float r, float shift, float pace) {
  float t = leave(ro, rd, r);
  if (t <= 0.0 || t >= until || dot(ro.yz, ro.yz) > r * r) return vec4(0);
  vec3 p = ro + rd * t;
  vec4 s = textureLod(tClouds, equirect(bearing(p)) + vec2(shift + drift * pace, 0.02), log2(max(pixel * t * 420.0 / r, 1.0)));
  float a = s.r * 0.96 * smoothstep(0.0, 0.10, t) * smoothstep(0.02, 0.10, bearing(p).y);
  return vec4(mix(shade[i], cloud[i] * 1.16, s.g) * a, a);
}

vec3 space(vec3 rd, float fine) {
  vec3 c = vec3(0.010, 0.007, 0.020);
  float dust = textureLod(tClouds, turn(-0.5) * rd.xy * vec2(0.040, 0.075) + 0.3, 0.0).a * 0.65 + textureLod(tClouds, turn(0.7) * rd.xy * vec2(0.085, 0.17) + 0.6, 0.0).a * 0.35;
  c += vec3(0.050, 0.020, 0.062) * smoothstep(0.35, 0.95, dust) + vec3(0.008, 0.014, 0.034);
  if (fine > 0.0) {
    vec3 q = rd * 170.0, cell = floor(q);
    float pick = hash(cell);
    if (pick > 0.988) {
      float d = length(fract(q) - 0.5 - (vec3(hash(cell + 3.0), hash(cell + 5.0), hash(cell + 9.0)) - 0.5) * 0.5);
      c += mix(vec3(1.0, 0.86, 0.68), vec3(0.72, 0.84, 1.0), hash(cell + 1.0)) * smoothstep(0.17, 0.0, d) * (pick - 0.988) * 150.0 * stars;
    }
  }
  // The Earth fills the bottom of the frame.
  const vec3 EARTH = vec3(0.0, -0.9781, -0.2079);
  const float SIZE = 0.8910;
  float b = dot(rd, EARTH), edge = sqrt(max(1.0 - b * b, 0.0));
  float towards = max(dot(rd, sun), 0.0);
  float up = dot(sun, vec3(0.0, 0.2079, -0.9781));
  float limb = b > 0.0 ? edge - SIZE : 1.0;
  float glowing = pow(towards, 5.0);
  if (limb < 0.0) {
    float t = b - sqrt(max(SIZE * SIZE - 1.0 + b * b, 0.0));
    vec3 n = (rd * t - EARTH) / SIZE;
    float day = dot(n, sun);
    vec4 s = textureLod(tClouds, vec2(n.x, n.z) * 0.42 + 0.21, fine > 0.0 ? 0.0 : 4.0);
    vec4 s2 = textureLod(tClouds, vec2(n.z, n.x) * 0.9 + 0.4, fine > 0.0 ? 0.0 : 4.0);
    float land = smoothstep(0.50, 0.62, textureLod(tClouds, n.xz * 0.055 + 0.13, 0.0).a);
    vec3 ground = mix(vec3(0.010, 0.050, 0.110), vec3(0.10, 0.085, 0.045), land * 0.7);
    float cover = smoothstep(0.30, 0.95, s.b * 0.75 + s2.b * 0.55) * 0.9;
    ground = mix(ground, vec3(0.80, 0.76, 0.72), cover);
    float lit = smoothstep(-0.05, 0.35, day);
    vec3 dawn = mix(vec3(1.0, 0.36, 0.12), vec3(1.0, 0.95, 0.88), smoothstep(0.0, 0.35, day));
    c = ground * (dawn * lit * 1.15 + vec3(0.010, 0.014, 0.035));
    float town = hash(floor(vec3(n.xz * 420.0, 1.0)));
    c += vec3(1.0, 0.62, 0.25) * step(0.965, town) * land * (1.0 - cover) * (1.0 - smoothstep(-0.1, 0.02, day)) * 0.35 * step(0.5, fine);
    float skin = exp(limb * 13.0);
    c = mix(c, mix(vec3(0.10, 0.28, 0.62), vec3(1.0, 0.46, 0.18), glowing) * (0.12 + 1.4 * smoothstep(-0.25, 0.3, day + glowing * 0.4)), skin * 0.8);
  } else {
    float haze = exp(-limb * 44.0), thin = exp(-limb * 150.0);
    vec3 band = mix(vec3(0.05, 0.16, 0.42), vec3(1.0, 0.42, 0.13), clamp(glowing * 1.3, 0.0, 1.0));
    c += band * haze * (0.35 + 1.6 * glowing) + mix(vec3(0.25, 0.55, 1.0), vec3(1.0, 0.75, 0.42), glowing) * thin * (0.35 + 2.4 * glowing);
    c += sunColor * smoothstep(0.99985, 0.99994, towards) * 30.0;
  }
  float risen = smoothstep(-0.02, 0.05, up);
  c += sunColor * (pow(towards, 1400.0) * 5.0 + pow(towards, 160.0) * 0.7 + pow(towards, 18.0) * 0.12) * risen * (limb < 0.0 ? 0.35 : 1.0);
  return c;
}

/** Long studio lights, the kind that make a glass capsule look like one. */
float softbox(vec3 r, float below) {
  float top = smoothstep(0.60, 0.68, r.y) * (1.0 - smoothstep(0.86, 0.92, r.y)) * smoothstep(0.86, 0.60, abs(r.x));
  float low = smoothstep(-0.52, -0.46, r.y) * (1.0 - smoothstep(-0.40, -0.35, r.y)) * smoothstep(0.80, 0.50, abs(r.x));
  return top + low * 0.28 * below;
}

void main() {
  vec3 rd = normalize(vRay), ro = cameraPosition * scale;
  vec3 col = vec3(0.0), through = vec3(1.0);
  float reach = 0.0, unit = 1.0;
  bool inside = outside < 0.5;
  int level = 0;
  for (int pass = 0; pass <= ${DEPTH}; pass++) {
    // The next pane is the pill in the middle of this capsule or, from space, the first capsule itself.
    vec3 po = ro, pd = rd;
    float into = 1.0;
    if (inside) {
      into = NEST;
      po.xy = turn(roll[level]) * po.xy; pd.xy = turn(roll[level]) * pd.xy;
      po /= NEST;
    }
    float gap, t = enter(po, pd, gap);
    float wide = max(pixel * (reach + t * into) / (unit * into), 1e-5);
    float cover = clamp(0.5 - gap / wide, 0.0, 1.0);
    if (inside) {
      float wall = leave(ro, rd, 1.0);
      float until = cover > 0.5 ? t * NEST : wall;
      float cloudy = level == 0 ? 1.0 - 0.98 * open : 1.0;
      vec4 near = floating(level, ro, rd, until, 0.52, 0.37, 0.0060) * cloudy;
      col += through * near.rgb; through *= 1.0 - near.a;
      vec4 mid = floating(level, ro, rd, until, 0.78, 0.71, 0.0034) * cloudy;
      col += through * mid.rgb; through *= 1.0 - mid.a;
      if (cover < 1.0) {
        vec3 at = ro + rd * wall;
        vec3 seen = world(level, at, pixel * (reach + wall));
        if (level == 0 && rib > 0.0) {
          // The two halves of the capsule meet in a rolled lip that runs right round the sky, and the glaze above catches the light.
          float soft = pixel * (reach + wall) + 0.0015, across = (at.x - 0.02) / 0.05;
          float lip = smoothstep(-soft, soft, at.x - 0.02) * smoothstep(-soft, soft, 0.07 - at.x);
          float tuck = exp(-max(0.02 - at.x, 0.0) / 0.022) * (1.0 - smoothstep(-soft, soft, at.x - 0.02));
          float high = smoothstep(-0.12, 0.25, at.y);
          vec3 r = reflect(rd, -normalAt(at));
          seen = mix(seen, vec3(1.0, 0.97, 0.92) * light[0] * (1.0 + 0.2 * at.y + 0.45 * exp(-pow((across - 0.68) * 5.0, 2.0))), rib * lip * 0.92);
          seen *= 1.0 - rib * tuck * 0.35;
          seen += rib * high * softbox(r, 0.0) * 0.30 * light[0] * (1.0 - smoothstep(1.0, 1.5, abs(at.x)));
        }
        if (level == 0 && open > 0.0) {
          // Porcelain turns to glass from that lip outwards.
          float front = open * 3.4 - 0.4, edge = abs(at.x - 0.04);
          float clear_ = smoothstep(front, front - 0.5, edge);
          float grazing = pow(1.0 - clamp(dot(rd, normalAt(at)), 0.0, 1.0), 3.0);
          vec3 out_ = holder(ro, rd) * (1.0 - 0.4 * grazing) + seen * (0.012 + 0.13 * grazing) + softbox(reflect(rd, -normalAt(at)), 0.4) * 0.16 * (1.0 - smoothstep(1.0, 1.5, abs(at.x)));
          seen = mix(seen, out_, clear_) + vec3(1.0, 0.86, 0.6) * exp(-pow((edge - front + 0.25) / 0.06, 2.0)) * 0.9 * step(open, 0.999);
        }
        col += through * (1.0 - cover) * seen;
        through *= cover;
      }
    } else if (cover < 1.0) {
      col += through * (1.0 - cover) * space(rd, 1.0);
      through *= cover;
    }
    if (max(through.r, through.b) < 0.004) break;

    vec3 p = po + pd * t, n = normalAt(p);
    float facing = clamp(-dot(pd, n), 0.0, 1.0);
    float rim = 1.0 - facing;
    float f = 0.04 + 0.96 * pow(rim, 5.0);
    vec3 r = reflect(pd, n);
    vec3 around = inside ? mix(air(level, r), light[level] * vec3(0.55, 0.36, 0.14), smoothstep(0.02, -0.10, r.y)) : space(r, 0.0);
    float strength = pass == 0 ? bend : 1.0;
    // The cap overlaps the body of the capsule: two fine rings catch the light.
    float seam = exp(-pow((p.x - 0.10) / (0.012 + wide), 2.0)) * 0.55 + exp(-pow((p.x + 0.02) / (0.007 + wide * 0.7), 2.0)) * 0.35;
    float lamp = softbox(r, inside ? 1.0 : smoothstep(-0.1, 0.15, sun.y)) * (inside ? 0.85 : 1.0);
    vec3 shine = around * f + lamp * (0.10 + f) * vec3(1.0, 0.96, 0.88) * 1.7 + seam * (0.18 + 0.6 * f) * (around + 0.35);
    // A trace of colour where the wall is thickest.
    shine += (0.5 + 0.5 * cos(vec3(0.0, 2.1, 4.2) + facing * 17.0)) * pow(rim, 3.0) * facing * 0.42 * (around + 0.15);
    bool last = inside && level == ${DEPTH - 1};
    // Porcelain turns to glass from the seam outwards.
    float front = (1.0 - porcelain) * 3.4 - 0.4;
    float solid = last ? 1.0 : inside ? 0.0 : smoothstep(front - 0.35, front, abs(p.x - 0.04)) * smoothstep(0.0, 0.05, porcelain);
    if (!inside) shine += vec3(1.0, 0.9, 0.7) * solid * (1.0 - solid) * 2.4;
    if (solid > 0.0) {
      vec3 body;
      if (inside) {
        float wrap = clamp((dot(n, LAMP) + 0.35) / 1.35, 0.0, 1.0);
        body = vec3(1.0, 0.975, 0.93) * (light[level] * wrap * 0.92 + mix(horizon[level], zenith[level], 0.5 + 0.5 * n.y) * 0.62) * (1.0 - 0.45 * seam);
      } else {
        // Porcelain in a studio: a key from the upper left and, at dawn, gold from the Earth below with plum between.
        float dawn = smoothstep(0.15, -0.10, sun.y);
        float lit = pow(clamp((dot(n, normalize(vec3(-0.50, 0.70, 0.52))) + 0.25) / 1.25, 0.0, 1.0), 1.3);
        float under = pow(clamp(dot(n, normalize(vec3(0.0, -0.86, -0.18))) * 0.62 + 0.38, 0.0, 1.0), 2.6) * dawn;
        // The cap overlaps the body: a rolled lip that catches the key, and its shadow on the body beside it.
        float lip = exp(-pow((p.x - 0.055) / (0.014 + wide), 2.0));
        float tuck = exp(-max(0.03 - p.x, 0.0) / (0.045 + wide)) * step(p.x, 0.03);
        vec3 fill = mix(vec3(0.60, 0.56, 0.58), vec3(0.150, 0.110, 0.185), dawn) * (0.7 + 0.3 * n.y);
        body = vec3(1.0, 0.965, 0.91) * (lit * mix(0.62, 0.92, dawn) + fill) + sunColor * vec3(1.0, 0.62, 0.36) * dawn * (under * 0.85 + pow(rim, 3.5) * 0.55 * (0.35 + 0.65 * under));
        body = body * (1.0 - 0.55 * tuck) * mix(0.93, 1.0, step(0.03, p.x)) + lip * (0.10 + 0.55 * lit + 0.5 * under);
      }
      col += through * solid * (body + around * f * 0.7 + lamp * (0.16 + f) * 1.5);
      through *= 1.0 - solid;
    }
    if (last || max(through.r, through.b) < 0.004) { through = vec3(0.0); break; }
    col += through * shine * strength;
    through *= mix(vec3(1.0), (1.0 - f) * mix(vec3(1.0), vec3(0.80, 0.90, 0.92), pow(rim, 2.0)), strength);
    // Glass bends less the closer the eye is to it, so passing through a wall never jumps.
    pd = normalize(mix(pd, refract(pd, n, 0.84), strength));
    reach += t * unit * into; unit *= into;
    ro = p * 0.9995; rd = pd;
    if (inside) level++;
    inside = true;
  }
  col = mix(col, vec3(1.0, 0.975, 0.92) * 1.15, veil);
  gl_FragColor = vec4(max(col, 0.0), 1.0);
}`;

/** Metres from a point to the skin of the pill in the middle of a capsule `radius` metres in radius. */
export function nextPill({ x, y, z }: { x: number; y: number; z: number }, radius: number, roll: number): number {
  const along = Math.cos(roll) * x - Math.sin(roll) * y;
  const up = Math.sin(roll) * x + Math.cos(roll) * y;
  const r = NEST * radius;
  return Math.hypot(along - THREE.MathUtils.clamp(along, -HALF * r, HALF * r), up, z) - r;
}

const painted = new WeakMap<Kit, { panorama: Promise<Panorama>; uses: number }>();
/** The painted land and clouds, one set for the whole show. Give them back with `close`. */
export async function borrowPanorama(kit: Kit): Promise<{ panorama: Panorama; close(): void }> {
  const share = painted.get(kit) ?? { panorama: paintInTurns(kit.host.renderer, paintPanorama), uses: 0 };
  painted.set(kit, share);
  share.uses++;
  const panorama = await share.panorama;
  return {
    panorama,
    close() {
      if (--share.uses) return;
      panorama.dispose();
      painted.delete(kit);
    },
  };
}

export type Glass = {
  scene: THREE.Scene;
  /** `depth` counts walls: 0 is on the skin of the first capsule, 1 on the skin of the pill inside it, below 0 is space. */
  pose(camera: THREE.PerspectiveCamera, depth: number, tilt: number, side: number, rise: number): void;
  /** For an eye that goes where it likes inside capsule `level`, `radius` metres in radius with its middle on the origin. */
  roam(eye: THREE.Vector3, radius: number, level?: number): void;
  /** Weather of the capsule the camera is in, then of each one further in. */
  weather(at: (level: number) => Weather, depth: number): void;
  /** What stands in the fields of those same capsules, from `LANDMARK`. */
  landmarks(at: (level: number) => number, depth: number): void;
  uniforms: Record<string, THREE.IUniform>;
  dispose(): void;
};

/** Capsules inside capsules, for ever, in one screen-filling shader. */
export async function buildGlass(kit: Kit, rolls: (level: number) => number): Promise<Glass> {
  const { panorama, close } = await borrowPanorama(kit);
  const colors = () => Array.from({ length: DEPTH }, () => new THREE.Color());
  const sky: Rolled = { zenith: colors(), horizon: colors(), light: colors(), cloud: colors(), shade: colors() };
  const uniforms: Record<string, THREE.IUniform> = {
    tLand: { value: panorama.land },
    tLandmarks: { value: panorama.landmarks },
    tClouds: { value: panorama.clouds },
    scale: { value: 1 },
    pixel: { value: 0.001 },
    drift: { value: 0 },
    outside: { value: 0 },
    porcelain: { value: 0 },
    bend: { value: 1 },
    veil: { value: 0 },
    stars: { value: 1 },
    caustic: { value: 1 },
    /** 1 shows the lip where the two halves of the capsule meet, from inside. */
    rib: { value: 0 },
    /** 1 has turned the wall of the capsule to glass, and there is somebody outside. */
    open: { value: 0 },
    /** 1 has them smiling. */
    joy: { value: 0 },
    /** The way somebody inside is looking when they turn up, as a yaw, so they turn up there. */
    whither: { value: 0 },
    sun: { value: new THREE.Vector3(0, 0.3, -1).normalize() },
    sunColor: { value: new THREE.Color('#ffe2b0') },
    roll: { value: Array.from({ length: DEPTH }, () => 0) },
    landmark: { value: Array.from({ length: DEPTH }, () => NO_LANDMARK) },
  };
  for (const [key, value] of Object.entries(sky)) uniforms[key] = { value };
  const material = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, depthTest: false, depthWrite: false, uniforms });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  // It neither reads nor writes depth, so whatever was drawn before it would be gone.
  quad.renderOrder = -1;
  const size = new THREE.Vector2();
  quad.onBeforeRender = (renderer, _scene, camera) => {
    const target = renderer.getRenderTarget();
    const height = target ? target.viewport.w : renderer.getDrawingBufferSize(size).y;
    uniforms.pixel.value = (2 * Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov / 2))) / height;
  };
  const scene = new THREE.Scene();
  scene.add(quad);
  return {
    scene,
    uniforms,
    pose(camera, depth, tilt, side, rise) {
      const level = Math.max(0, Math.floor(depth));
      const distance = NEST ** (depth - level);
      uniforms.scale.value = distance / REACH;
      uniforms.outside.value = depth < 0 ? 1 : 0;
      // How far the eye is from the next pane it will meet, in radii of that pane.
      const clear = depth < 0 ? distance - 1 : distance / NEST - 1;
      uniforms.bend.value = THREE.MathUtils.smoothstep(clear, 0, 0.9);
      for (let i = 0; i < DEPTH; i++) uniforms.roll.value[i] = rolls(level + i + 1);
      camera.position.set(side * REACH, rise * REACH, REACH * Math.sqrt(Math.max(0, 1 - side * side - rise * rise)));
      camera.up.set(Math.sin(tilt), Math.cos(tilt), 0);
      camera.lookAt(0, 0, 0);
    },
    roam(eye, radius, level = 0) {
      uniforms.scale.value = 1 / radius;
      uniforms.outside.value = 0;
      for (let i = 0; i < DEPTH; i++) uniforms.roll.value[i] = rolls(level + i + 1);
      uniforms.bend.value = THREE.MathUtils.smoothstep(nextPill(eye, radius, rolls(level + 1)) / (NEST * radius), 0, 0.9);
    },
    weather(at, depth) {
      const level = Math.max(0, Math.floor(depth));
      for (let i = 0; i < DEPTH; i++) {
        const here = at(level + i);
        for (const key of Object.keys(sky) as (keyof Weather)[]) sky[key][i].set(here[key]);
      }
    },
    landmarks(at, depth) {
      const level = Math.max(0, Math.floor(depth));
      for (let i = 0; i < DEPTH; i++) uniforms.landmark.value[i] = at(level + i);
    },
    dispose() {
      quad.geometry.dispose();
      material.dispose();
      close();
    },
  };
}
