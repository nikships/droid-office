/** Things from earlier acts, in the order the show met them. Each index is a tile of the painted atlas. */
export const LANDMARK = { clock: 0, capsules: 1, castle: 2, branch: 3, fortyTwo: 4, booster: 5 } as const;
export const NO_LANDMARK = -1;
export const TILES = { across: 3, down: 2, size: 896 } as const;

/** Which part of the horizon a landmark's tile covers. Shared by the painter and by the glass that looks it up. */
export const windowChunk = /* glsl */ `
const vec2 TILES = vec2(${TILES.across}.0, ${TILES.down}.0);
const vec2 SPAN = vec2(0.98);
const float LEVEL = 0.04;
float azimuth(float mark) { return mod(mark, 2.0) < 0.5 ? 0.44 : -0.52; }`;

/** Distance to landmark `mark`, standing on y = 0 and facing +z. `kind` picks its paint in `paintOf`. */
export const landmarkChunk = /* glsl */ `
float box(vec3 p, vec3 b, float r) { vec3 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r; }
float plate(vec2 p, vec2 b) { vec2 q = abs(p) - b; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0); }
float drum(vec3 p, float r, float h) { vec2 q = vec2(length(p.xz) - r, abs(p.y) - h); return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0); }
float cone(vec3 p, float r, float h) { return max((length(p.xz) - r * (1.0 - p.y / h)) * h / sqrt(h * h + r * r), -p.y); }
float rod(vec3 p, vec3 a, vec3 b, float r) { vec3 q = p - a, e = b - a; return length(q - e * clamp(dot(q, e) / dot(e, e), 0.0, 1.0)) - r; }
float stroke(vec2 p, vec2 a, vec2 b, float r) {
  vec2 e = normalize(b - a), q = p - (a + b) * 0.5;
  return plate(vec2(dot(q, e), dot(q, vec2(-e.y, e.x))), vec2(length(b - a) * 0.5, r));
}
void add(inout float d, inout float kind, float other, float paint) { if (other < d) { d = other; kind = paint; } }

float clockTower(vec3 q, inout float kind) {
  float d = box(q - vec3(0, 2.15, 0), vec3(1.12, 1.95, 0.55), 0.22);
  d = max(d, -box(q - vec3(0, 1.25, 0.55), vec3(0.62, 0.10, 0.22), 0.02));
  kind = 14.0;
  add(d, kind, box(q - vec3(0, 0.14, 0), vec3(1.36, 0.14, 0.78), 0.04), 6.0);
  vec3 f = q - vec3(0, 2.98, 0.55);
  add(d, kind, drum(f.xzy, 0.88, 0.10), 7.0);
  add(d, kind, drum(f.xzy, 0.76, 0.125), 10.0);
  // Five o'clock.
  add(d, kind, rod(f, vec3(0, 0, 0.16), vec3(0, 0.60, 0.16), 0.035), 6.0);
  add(d, kind, rod(f, vec3(0, 0, 0.16), vec3(0.20, -0.35, 0.16), 0.05), 6.0);
  add(d, kind, box(q - vec3(0.04, 1.58, 0.56), vec3(0.42, 0.42, 0.02), 0.01), 12.0);
  return d;
}
float capsulePair(vec3 q, inout float kind) {
  float side = q.x < 0.0 ? -1.0 : 1.0;
  vec3 p = vec3(abs(q.x) - 1.02, q.y, q.z);
  p.xy = mat2(0.9968, -0.0799, 0.0799, 0.9968) * p.xy;
  bool cap = p.y > 2.0;
  p.y -= clamp(p.y, 0.86, 3.5);
  kind = cap ? (side < 0.0 ? 4.0 : 5.0) : 8.0;
  return length(p) - (cap ? 0.84 : 0.80);
}
float castle(vec3 q, inout float kind) {
  kind = 3.0;
  float d = max(box(q - vec3(0, 0.75, 0), vec3(1.65, 0.75, 1.05), 0.02), -box(q - vec3(0, 1.4, 0), vec3(1.50, 0.5, 0.90), 0.02));
  vec3 teeth = vec3(mod(q.x + 0.15, 0.30) - 0.15, q.y - 1.56, abs(q.z) - 0.975);
  d = min(d, max(box(teeth, vec3(0.08, 0.10, 0.075), 0.01), abs(q.x) - 1.55));
  d = max(d, -max(plate(vec2(q.x, q.y - 0.3), vec2(0.30, 0.42)), -q.z));
  d = max(d, -max(length(vec2(q.x, q.y - 0.72)) - 0.30, -q.z));
  add(d, kind, box(q - vec3(0, 0.5, 0.80), vec3(0.32, 0.50, 0.02), 0.0), 6.0);
  vec3 t = vec3(abs(q.x) - 1.65, q.y, abs(q.z) - 1.05);
  add(d, kind, drum(t - vec3(0, 1.15, 0), 0.40, 1.15), 3.0);
  add(d, kind, drum(t - vec3(0, 2.26, 0), 0.47, 0.10), 3.0);
  add(d, kind, cone(t - vec3(0, 2.36, 0), 0.52, 1.10), 5.0);
  vec3 k = q - vec3(0, 0, -0.1);
  add(d, kind, drum(k - vec3(0, 1.6, 0), 0.70, 1.6), 3.0);
  add(d, kind, drum(k - vec3(0, 3.12, 0), 0.80, 0.14), 3.0);
  add(d, kind, cone(k - vec3(0, 3.26, 0), 0.86, 1.35), 4.0);
  add(d, kind, rod(k, vec3(0, 4.5, 0), vec3(0, 5.0, 0), 0.02), 7.0);
  add(d, kind, box(k - vec3(0.24, 4.86, 0), vec3(0.22, 0.12, 0.015), 0.0), 7.0);
  float window = max(box(vec3(abs(k.x) - 0.26, k.y - 2.45, k.z - 0.66), vec3(0.075, 0.20, 0.12), 0.05), -k.z);
  add(d, kind, window, 6.0);
  return d;
}
/** The history of every bad ending, and the one line that leaves it. */
float branches(vec3 q, inout float kind) {
  kind = 6.0;
  float d = rod(q, vec3(0, 0, 0), vec3(0, 2.7, 0), 0.115);
  d = min(d, min(rod(q, vec3(0, 0.55, 0), vec3(-0.85, 1.25, 0.1), 0.095), rod(q, vec3(-0.85, 1.25, 0.1), vec3(-0.85, 3.1, 0.1), 0.095)));
  d = min(d, min(rod(q, vec3(-0.85, 1.7, 0.1), vec3(-1.65, 2.35, -0.1), 0.08), rod(q, vec3(-1.65, 2.35, -0.1), vec3(-1.65, 3.5, -0.1), 0.08)));
  d = min(d, min(rod(q, vec3(0, 0.95, 0), vec3(1.65, 2.1, -0.2), 0.08), rod(q, vec3(1.65, 2.1, -0.2), vec3(1.65, 2.8, -0.2), 0.08)));
  d = min(d, min(length(q - vec3(0, 2.7, 0)), min(length(q - vec3(-0.85, 3.1, 0.1)), min(length(q - vec3(-1.65, 3.5, -0.1)), length(q - vec3(1.65, 2.8, -0.2))))) - 0.21);
  d = min(d, min(length(q - vec3(0, 0.55, 0)), min(length(q - vec3(-0.85, 2.2, 0.1)), length(q - vec3(0, 1.9, 0)))) - 0.17);
  float gold = min(rod(q, vec3(0, 1.35, 0.05), vec3(0.8, 2.0, 0.15), 0.11), rod(q, vec3(0.8, 2.0, 0.15), vec3(0.8, 4.35, 0.15), 0.11));
  gold = min(gold, min(length(q - vec3(0, 1.35, 0.05)) - 0.19, min(length(q - vec3(0.8, 2.65, 0.15)), length(q - vec3(0.8, 3.45, 0.15))) - 0.20));
  gold = min(gold, length(q - vec3(0.8, 4.45, 0.15)) - 0.34);
  add(d, kind, gold, 7.0);
  return d;
}
float fortyTwo(vec3 q, inout float kind) {
  kind = 9.0;
  vec2 p = q.xy;
  float d = plate(p - vec2(-0.72, 1.85), vec2(0.25, 1.85));
  d = min(d, stroke(p, vec2(-0.80, 3.55), vec2(-1.95, 1.36), 0.24));
  d = min(d, plate(p - vec2(-1.12, 1.22), vec2(1.02, 0.24)));
  vec2 a = p - vec2(1.12, 2.68);
  bool bowl = a.y > 0.0 || (a.x > 0.0 && a.y > -0.45);
  d = min(d, (bowl ? abs(length(a) - 0.76) : min(length(a + vec2(0.76, 0)), length(a - vec2(0.615, -0.447)))) - 0.25);
  d = min(d, stroke(p, vec2(1.735, 2.233), vec2(0.40, 0.35), 0.25));
  d = min(d, plate(p - vec2(1.12, 0.24), vec2(1.02, 0.24)));
  vec2 w = vec2(d, abs(q.z) - 0.36);
  return min(max(w.x, w.y), 0.0) + length(max(w, 0.0));
}
float booster(vec3 q, inout float kind) {
  kind = 11.0;
  float d = box(q - vec3(0, 0.22, 0), vec3(2.05, 0.18, 1.25), 0.03);
  add(d, kind, box(q - vec3(-1.75, 0.62, -0.75), vec3(0.18, 0.24, 0.35), 0.02), 8.0);
  add(d, kind, box(q - vec3(1.75, 0.62, -0.75), vec3(0.18, 0.24, 0.35), 0.02), 8.0);
  add(d, kind, drum(q - vec3(0, 2.72, 0), 0.36, 1.82), 13.0);
  add(d, kind, cone(vec3(q.x, 0.98 - q.y, q.z), 0.26, 0.6), 6.0);
  vec3 a = abs(q);
  if (a.z > a.x) a = a.zyx;
  add(d, kind, rod(vec3(a.x, q.y, a.z), vec3(0.34, 1.55, 0), vec3(1.02, 0.46, 0), 0.07), 6.0);
  add(d, kind, drum(vec3(a.x - 1.04, q.y - 0.44, a.z), 0.16, 0.04), 6.0);
  add(d, kind, box(vec3(a.x - 0.56, q.y - 4.12, a.z), vec3(0.19, 0.035, 0.17), 0.01), 6.0);
  return d;
}
float landmark(int mark, vec3 q, inout float kind) {
  if (mark == ${LANDMARK.clock}) return clockTower(q, kind);
  if (mark == ${LANDMARK.capsules}) return capsulePair(q, kind);
  if (mark == ${LANDMARK.castle}) return castle(q, kind);
  if (mark == ${LANDMARK.branch}) return branches(q, kind);
  if (mark == ${LANDMARK.fortyTwo}) return fortyTwo(q, kind);
  return booster(q, kind);
}
/** Paint for a landmark's surface at q. a is how glossy it is. */
vec4 paintOf(float kind, vec3 q) {
  if (kind < 3.5) return vec4(vec3(0.92, 0.82, 0.64) * (0.94 + 0.10 * step(0.5, fract(q.y * 3.2))), 0.0);
  if (kind < 4.5) return vec4(0.76, 0.075, 0.045, 0.8);
  if (kind < 5.5) return vec4(0.035, 0.13, 0.42, 1.0);
  if (kind < 6.5) return vec4(0.045, 0.030, 0.055, 0.35);
  if (kind < 7.5) return vec4(1.35, 0.78, 0.16, 0.7);
  if (kind < 8.5) return vec4(0.93, 0.90, 0.84, 0.8);
  if (kind < 9.5) return vec4(vec3(0.97, 0.93, 0.86) * (0.90 + 0.10 * step(0.0, sin(q.x * 3.1 + q.y * 2.3))), 0.0);
  if (kind < 10.5) {
    vec2 f = q.xy - vec2(0, 2.98);
    float turn = atan(f.x, f.y) / 0.52359878, r = length(f);
    float tick = step(abs(turn - floor(turn + 0.5)) * 0.5236 * r, 0.028) * step(0.56, r) * step(r, 0.69);
    return vec4(mix(vec3(0.95, 0.89, 0.76), vec3(0.05, 0.03, 0.06), tick), 0.15);
  }
  if (kind < 11.5) {
    float r = length(q.xz);
    float ring = step(abs(r - 0.92), 0.045) + step(abs(r - 0.70), 0.02);
    float edge = step(1.90, abs(q.x)) * step(0.5, fract((q.x + q.z) * 3.0));
    return vec4(mix(vec3(0.17, 0.16, 0.20), vec3(0.95, 0.85, 0.62), clamp(ring + edge, 0.0, 1.0) * step(0.38, q.y)), 0.1);
  }
  if (kind > 13.5) return vec4(0.075, 0.33, 0.27, 0.6);
  if (kind > 12.5) {
    vec3 white = mix(vec3(0.30, 0.25, 0.23), vec3(0.93, 0.90, 0.84), smoothstep(1.0, 2.5, q.y + 0.25 * sin(q.x * 14.0)));
    return vec4(mix(white, vec3(0.045, 0.03, 0.055), step(3.62, q.y) * step(q.y, 3.98)), 0.6);
  }
  float line = step(0.6, fract(q.y * 9.0)) * step(abs(q.x - 0.04), 0.33);
  return vec4(mix(vec3(0.96, 0.90, 0.76), vec3(0.55, 0.30, 0.22), line * 0.7), 0.0);
}`;
