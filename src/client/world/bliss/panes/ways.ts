/**
 * How a window can close. Each is a pure function of progress, 0 open to 1 gone, worked out in the
 * vertex shader: `p` is a point on the pane in metres with its middle at the origin and facing +z,
 * `R` turns the pane's own axes with the material, `H` is half its size, `u` one unit of trim.
 */
export const WAYS = {
  /** The title bar drops like a shutter, lands, and the bar snaps shut sideways. */
  slam: 0,
  /** In half, in half again, and away. */
  fold: 1,
  /** Rolls up from the bottom like a blind, and springs off the top. */
  roll: 2,
  /** One hit on the glass. */
  shatter: 3,
  /** The air goes out of it and it lies down. */
  deflate: 4,
  /** Down a plughole. */
  flush: 5,
  /** Torn off along the top like a page of a calendar. */
  tear: 6,
  /** Drawn down to a point behind the taskbar. */
  taskbar: 7,
  /** Taken by the wind like a leaf. */
  blow: 8,
  /** Blown up like a bubble until it bursts. */
  burst: 9,
  /** Falls flat on its back. */
  topple: 10,
  /** Swallowed by its own close button. */
  gulp: 11,
} as const;
/** The ways that leave broken glass. */
export const BREAKS: readonly number[] = [WAYS.shatter, WAYS.burst];
export type Way = keyof typeof WAYS;
export const EVERY_WAY = Object.keys(WAYS) as Way[];

export const CLOSE = /* glsl */ `
mat3 aboutX(float a) { float c = cos(a), s = sin(a); return mat3(1, 0, 0, 0, c, s, 0, -s, c); }
mat3 aboutY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0, -s, 0, 1, 0, s, 0, c); }
mat3 aboutZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0, -s, c, 0, 0, 0, 1); }
float land(float x) { return x < 0.7 ? pow(max(x, 0.0) / 0.7, 2.0) : 1.0 - 0.1 * sin((min(x, 1.0) - 0.7) / 0.3 * 3.14159265); }

/** Before the trim is laid out: the ways that change the size of the window itself. */
vec2 resize(int way, float k, vec2 H, float u) {
  if (way == 0) H.y = mix(H.y, min(H.y, u * 1.25), land(k / 0.72));
  return H;
}
void close(int way, float k, float seed, vec3 shard, vec2 H, vec2 whole, float u, inout vec3 p, inout mat3 R) {
  if (k <= 0.0) return;
  if (k >= 1.0) { p = vec3(0.0); return; }
  if (way == 0) {
    p.y += H.y - whole.y;
    float shut = smoothstep(0.76, 1.0, k);
    p.x *= 1.0 - shut * shut;
    p.y += sin(clamp((k - 0.5) / 0.26, 0.0, 1.0) * 3.14159265) * u * 0.25;
  } else if (way == 1) {
    float one = smoothstep(0.0, 0.42, k) * 3.0, two = smoothstep(0.36, 0.74, k) * 3.0, away = smoothstep(0.7, 1.0, k);
    if (p.x > 0.0) { R = aboutY(-one) * R; p = aboutY(-one) * p; }
    if (p.y > 0.0) { R = aboutX(two) * R; p = aboutX(two) * p; }
    p += vec3(H.x, H.y, 0.0) * 0.5 * smoothstep(0.3, 0.74, k);
    mat3 T = aboutZ(away * 2.4) * aboutX(-away * 1.2);
    R = T * R; p = T * (p * (1.0 - away * away)) + vec3(0.0, H.y * 1.2 * away * away, u * 6.0 * away);
  } else if (way == 2) {
    float up = smoothstep(0.0, 0.8, k), off = smoothstep(0.8, 1.0, k);
    up = mix(up, up * up, 0.45);
    float roll = up * 2.0 * H.y, s = p.y + H.y;
    float r = sqrt(u * u * 0.5 + roll * u * 0.16);
    if (s < roll) {
      float a = (roll - s) / r;
      float reach = r * (1.0 - 0.5 * (roll - s) / max(roll, 1e-4)) - p.z * 0.55;
      p.y = -H.y + roll - sin(a) * reach;
      p.z = r - cos(a) * reach;
      R = aboutX(-a) * R;
    }
    vec3 axis = vec3(0.0, H.y, r);
    mat3 T = aboutX(-off * 9.0);
    p = axis + T * (p - axis) * (1.0 - off * off); R = T * R;
    p.y += off * (1.0 - off) * H.y * 0.8;
  } else if (way == 3) {
    vec2 hit = vec2(sin(seed * 41.0), sin(seed * 67.0) * 0.6 + 0.2) * 0.45;
    float far = length(shard.xy - hit);
    float f = max(k * 1.12 - far * 0.07 - 0.03, 0.0);
    float r1 = fract(shard.z * 91.7), r2 = fract(shard.z * 347.3);
    vec3 c = vec3(shard.xy * H, 0.0);
    float big = max(H.x, H.y);
    // The slab comes apart as thin sheets, or each piece would show daylight between its front and its back.
    if (p.z < 0.0) p.z *= 1.0 - 0.85 * smoothstep(0.0, 0.1, k);
    vec3 drift = vec3((shard.xy - hit) * (0.5 + r1) * 1.3, 0.35 + 1.5 * r2) * big * (1.0 - exp(-f * 3.0)) + vec3(0.0, -big * 2.3 * f * f, 0.0);
    mat3 T = aboutX((r1 - 0.5) * 15.0 * f) * aboutY((r2 - 0.5) * 17.0 * f) * aboutZ((shard.z - 0.5) * 6.0 * f);
    p = c + T * (p - c) * (1.0 - smoothstep(0.55, 0.95, f)) * (1.0 - 0.05 * step(0.0001, f)) + drift;
    R = T * R;
  } else if (way == 4) {
    float puff = sin(min(k * 5.0, 1.0) * 3.14159265) * u * 0.8;
    vec2 q = p.xy / H;
    float late = 0.45 * (0.5 + 0.5 * sin(q.x * 2.6 + seed * 20.0));
    float w = clamp((k * 1.5 - 0.1 - late) / 0.75, 0.0, 1.0);
    w = w * w * (3.0 - 2.0 * w);
    float limp = w * (1.0 - w) * 4.0;
    p.z += puff * (1.0 - q.x * q.x) * (1.0 - q.y * q.y);
    p.z = mix(p.z, p.z * 0.25 + (q.y + 1.0) * 0.5 * H.y * 0.75, w);
    p.y = mix(p.y, -H.y + u * 0.3 + p.z * 0.04, w) + limp * sin(q.x * 9.0 + seed * 9.0) * u * 0.45;
    p.z += limp * sin(q.x * 7.0 + q.y * 5.0) * u * 0.8;
    p.x *= 1.0 + 0.06 * w - 0.1 * limp;
    R = aboutX(w * 1.45) * aboutY(limp * 0.35 * cos(q.x * 7.0)) * R;
    float gone = smoothstep(0.86, 1.0, k);
    p.xz *= 1.0 - gone; p.y = mix(p.y, -H.y, gone);
  } else if (way == 5) {
    float r = length(p.xy) / length(H), pull = k * k;
    float a = -(pull * 15.0) * (1.25 - 0.8 * r);
    float shrink = pow(max(1.0 - pull, 0.0), 1.0 + 1.4 * (1.0 - r));
    mat3 T = aboutZ(a);
    p = T * (p * vec3(shrink, shrink, max(1.0 - pull, 0.0)));
    p.z -= (1.0 - r * 0.6) * sin(min(k * 1.4, 1.0) * 1.5707963) * H.y * 1.5 * pull;
    R = T * R;
  } else if (way == 6) {
    float lift = smoothstep(0.0, 0.5, k), off = clamp((k - 0.42) / 0.58, 0.0, 1.0);
    float s = H.y - p.y, bend = lift * 2.3 / (2.0 * H.y) * (1.0 + 0.35 * p.x / H.x);
    float a = bend * s;
    vec3 hung = vec3(p.x, H.y - sin(a) / max(bend, 1e-4), (1.0 - cos(a)) / max(bend, 1e-4));
    R = aboutX(-a) * R;
    p = hung + R * vec3(0.0, 0.0, p.z);
    mat3 T = aboutZ(off * 1.9) * aboutX(-off * 3.4);
    vec3 pin = vec3(-H.x * 0.8, H.y * 0.6, 0.0);
    p = pin + T * (p - pin) * (1.0 - smoothstep(0.7, 1.0, off)) + vec3(1.6 * off, 1.5 * off - 1.9 * off * off, 2.0 * off) * H.y * 1.5;
    R = T * R;
  } else if (way == 7) {
    float q = (p.y + H.y) / (2.0 * H.y);
    float pinch = smoothstep(0.0, 0.55, k), down = smoothstep(0.22, 1.0, k);
    float fall = down * 2.5 * H.y;
    float y = p.y - fall, floorY = -H.y * 1.5;
    float low = clamp((H.y - y) / (2.5 * H.y), 0.0, 1.0);
    float wide = mix(1.0, 0.045, pinch * smoothstep(0.0, 1.0, low));
    p.x = p.x * wide + (seed - 0.5) * H.x * 1.2 * pinch * smoothstep(0.0, 1.0, low);
    p.y = max(mix(p.y, p.y - H.y * 0.5 * (1.0 - q), pinch * (1.0 - down)) - fall, floorY);
    p.z *= wide;
  } else if (way == 8) {
    float w = k * k, big = max(H.x, H.y);
    float flap = sin(p.x / H.x * 2.4 + k * 17.0 + seed * 9.0) * min(k * 3.0, 1.0);
    p.z += flap * H.x * 0.17;
    R = aboutY(-cos(p.x / H.x * 2.4 + k * 17.0 + seed * 9.0) * 0.38 * min(k * 3.0, 1.0)) * R;
    mat3 T = aboutY(w * (5.0 + 3.0 * seed)) * aboutX(-k * 1.1 - w * 5.0) * aboutZ((seed - 0.5) * 5.0 * k);
    p = T * p * (1.0 - smoothstep(0.75, 1.0, k)); R = T * R;
    p += vec3((seed - 0.5) * 3.0 * w, 1.1 * k * k + 0.35 * sin(k * 6.0) * k, 5.0 * w) * big;
  } else if (way == 9) {
    float grow = smoothstep(0.0, 0.5, k), pop = clamp((k - 0.5) / 0.5, 0.0, 1.0);
    vec2 q = p.xy / H;
    float dome = sqrt(max(1.0 - 0.5 * dot(q, q), 0.0));
    vec3 n = normalize(vec3(q * 0.75, dome));
    float size = mix(min(H.x, H.y), max(H.x, H.y), 0.6) * 1.12;
    vec3 round = n * size * vec3(1.0, 1.0, p.z < -u * 0.4 ? -0.8 : 1.0);
    p = mix(p, round, grow * 0.96) * (1.0 + 0.04 * sin(k * 40.0) * grow * (1.0 - step(0.0001, pop)));
    R = aboutY(q.x * grow * 0.9) * aboutX(-q.y * grow * 0.9) * R;
    if (pop > 0.0) {
      float r1 = fract(shard.z * 91.7);
      vec3 c = mix(vec3(shard.xy * H, 0.0), normalize(vec3(shard.xy * 0.75, sqrt(max(1.0 - 0.5 * dot(shard.xy, shard.xy), 0.0)))) * size, 0.96);
      p = c * (1.0 + (1.0 - exp(-pop * 5.0)) * (0.35 + r1 * 0.8)) + (p - c) * max(1.0 - pop * (1.6 + r1), 0.0) - vec3(0.0, pop * pop * H.y * 0.8, 0.0);
    }
  } else if (way == 10) {
    float a = land(k / 0.8) * 1.5533;
    vec3 hinge = vec3(0.0, -H.y, -u * 0.85);
    mat3 T = aboutX(-a);
    p = hinge + T * (p - hinge); R = T * R;
    float gone = smoothstep(0.86, 1.0, k);
    p.xz *= 1.0 - gone * gone; p.y = mix(p.y, -H.y, gone);
  } else {
    vec3 mouth = vec3(whole.x - u * 0.96, whole.y - u * 1.2, u * 0.4);
    float d = length((p - mouth).xy) / (2.0 * length(H));
    float w = clamp(k * 1.75 - d * 0.62, 0.0, 1.0);
    w = w * w * (3.0 - 2.0 * w);
    float a = w * (1.0 - w) * 2.4;
    p = mouth + aboutZ(a) * (p - mouth) * (1.0 - w);
    p.z += sin(w * 3.14159265) * u * 2.2;
    float last = smoothstep(0.92, 1.0, k);
    p = mix(p, mouth, last);
    R = aboutZ(a) * R;
  }
}`;
