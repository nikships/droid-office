import * as THREE from 'three';
import { PALETTE } from '../act';
import { DEPTHS, FACES, LAYERS, type Library, ROOMS, TITLES } from './rooms';
import { CLOSE } from './ways';
import { TRIM } from './shape';

export const GUSTS = 4;
/** How many times its own height away a room turns from a place into a picture. */
export const CARD = { near: 9, far: 10.5 } as const;
/** `cards` can only draw windows further off than that, and is a fraction of the work. */
export type Finish = 'clear' | 'cards' | 'solid';
export const AIR = /* glsl */ `
vec3 air(vec3 v) {
  vec3 c = v.y > 0.0 ? mix(haze, zenith, pow(v.y, 0.7)) : mix(haze, ground, smoothstep(0.72, 1.0, -v.y));
  float s = max(dot(v, sun), 0.0);
  return c + sunColor * hazeSun * (pow(s, 8.0) * 0.45 + pow(s, 60.0) * 0.8);
}`;

const vertex = /* glsl */ `
attribute vec2 anchor;
attribute vec3 paint;
/** Middle of the piece of glass this belongs to, a number for it, and how far this is from its edge. */
attribute vec4 shard;
/** Half width, half height, metres per unit of trim, room. */
attribute vec4 plan;
/** Way, progress (or, when takes is set, the second it starts to close), how far the close button is pressed, seed. */
attribute vec4 state;
/** Title row, brightness of the room. */
attribute vec2 extra;
/** Light from the rooms round about, falling on the frame. */
attribute vec3 spill;
uniform float choice[4];
uniform float time, takes;
/** Where a window has just closed, and how many seconds ago. */
uniform vec4 gusts[${GUSTS}];
varying vec3 vSpill;
varying vec3 vWorld, vNormalW, vRay, vPaint;
varying vec2 vHole;
varying vec4 vPlan;
varying vec3 vState;
varying vec2 vExtra;
varying float vLift;
varying vec2 vBroken;
${CLOSE}
void main() {
  vec2 whole = plan.xy;
  float u = plan.z, k = clamp(state.y, 0.0, 1.0), pressed = state.z;
  if (takes > 0.0) {
    k = clamp((time - state.y) / takes, 0.0, 1.0);
    pressed = smoothstep(state.y - 0.1, state.y, time);
    // Thousands of windows, most of them gone or out of sight: don't work out where their corners would be.
    vec4 middle = projectionMatrix * viewMatrix * modelMatrix * vec4(instanceMatrix[3].xyz, 1.0);
    float reach = (length(whole) + 3.0) * 1.6;
    vec2 edge = vec2(middle.w) + reach * vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * 1.5;
    if (k >= 1.0 || middle.w < -reach || (k <= 0.0 && any(greaterThan(abs(middle.xy), edge)))) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  }
  int way = int(state.x + 0.5);
  vec2 H = resize(way, k, whole, u);
  vec3 p = vec3(anchor * H + position.xy * u, position.z * u);
  float part = floor(paint.x + 0.5);
  if (extra.x < -1.5 && (part == 2.0 || part == 3.0)) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  if (part == 2.0) p.z -= pressed * 0.2 * u * step(0.35, position.z);
  vLift = 0.0;
  if (part == 6.0) { int i = int(fract(paint.x) * 10.0 + 0.5); vLift = choice[i]; p.z -= choice[i] * 0.42 * u * step(0.0, position.z); }
  // Where in the room this is: a shutter crops it, so it is measured from the sill.
  vHole = vec2(p.x + whole.x - u * ${TRIM.border.toFixed(3)}, p.y + H.y - u * ${TRIM.border.toFixed(3)}) / vec2(2.0 * whole.x - u * ${(TRIM.border * 2).toFixed(3)}, 2.0 * whole.y - u * ${(TRIM.border + TRIM.title).toFixed(3)});
  mat3 R = mat3(1.0);
  close(way, k, state.w, shard.xyz, H, whole, u, p, R);
  mat4 M = modelMatrix * instanceMatrix;
  vec2 swing = vec2(0.0);
  for (int i = 0; i < ${GUSTS}; i++) {
    vec3 to = gusts[i].xyz - M[3].xyz;
    float d = length(to), late = gusts[i].w - d / 42.0;
    if (gusts[i].w < 0.0 || late <= 0.0) continue;
    // Air rushes into the gap: everything near leans towards it, then rocks back to rest.
    float a = 0.95 * exp(-d / 13.0) * exp(-2.7 * late) * sin(min(late * 9.0, 1.5708) + max(late - 0.1745, 0.0) * 7.0);
    vec3 pull = to / max(d, 1e-3);
    swing += a * vec2(dot(pull, normalize(M[2].xyz)), dot(pull, normalize(M[0].xyz)));
  }
  if (swing.x != 0.0 || swing.y != 0.0) {
    vec3 hinge = vec3(0.0, whole.y, 0.0);
    mat3 T = aboutX(-swing.x) * aboutZ(swing.y * 0.6);
    p = hinge + T * (p - hinge); R = T * R;
  }
  vSpill = spill;
  vec4 world = M * vec4(p, 1.0);
  mat3 turn = mat3(normalize(M[0].xyz), normalize(M[1].xyz), normalize(M[2].xyz)) * R;
  vWorld = world.xyz;
  vNormalW = turn * normal;
  vRay = (world.xyz - cameraPosition) * turn;
  vPaint = paint; vPlan = plan; vExtra = extra;
  vState = vec3(k, pressed, state.w);
  vBroken = vec2(way == 3 ? smoothstep(0.0, 0.1, k) : way == 9 ? smoothstep(0.48, 0.56, k) : 0.0, shard.w);
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const fragment = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray tRooms;
uniform sampler2D tTitles, tPicture;
varying vec3 vSpill;
uniform vec3 sun, sunColor, zenith, horizon, ground, haze;
uniform float span, fog, glow, time, kick, pixel, hazeSun;
uniform float depths[${ROOMS.length}];
varying vec3 vWorld, vNormalW, vRay, vPaint;
varying vec2 vHole;
varying vec4 vPlan;
varying vec3 vState;
varying vec2 vExtra;
varying float vLift;
varying vec2 vBroken;

vec3 around(vec3 r) {
  vec3 c = r.y > 0.0 ? mix(horizon, zenith, pow(r.y, 0.55)) : mix(horizon, ground, smoothstep(0.0, 0.5, -r.y));
  // A long soft box over the left shoulder: the highlight on a gel button.
  float box = smoothstep(0.38, 0.6, r.y) * smoothstep(1.0, 0.84, r.y) * smoothstep(0.85, 0.45, abs(r.x + 0.15));
  return c + sunColor * (pow(max(dot(r, sun), 0.0), 260.0) * 7.0 + box * 0.5);
}
/** The air between here and there: pale along the horizon, deep above and below, bright towards the sun. */
${AIR}
vec4 tile(int room, int face, vec2 uv, float lod) { return textureLod(tRooms, vec3(uv.x, 1.0 - uv.y, float(room * ${LAYERS} + face)), lod); }

/** Past here nobody can see into a room, and one picture of it does. */
#define CARD_NEAR ${CARD.near.toFixed(1)}
#define CARD_FAR ${CARD.far.toFixed(1)}
vec3 card(int room, vec2 uv, float away) { return tile(room, ${FACES}, uv, log2(max(pixel * 256.0 * away, 1.0))).rgb; }
#ifndef CARDS
/** A ray through the opening of a box that is one high and as deep as the room is. */
vec3 inside(int room, vec2 uv, vec3 ray, float wide, float away) {
  float D = depths[room];
  // The mine goes on: the same gallery, six times over.
  bool mine = room == 3;
  float deep = mine ? D * 6.0 : D;
  vec3 d = vec3(ray.x / wide, ray.y, max(-ray.z, 1e-4));
  vec3 inv = 1.0 / (d + vec3(1e-6));
  vec2 side = max(-uv * inv.xy, (1.0 - uv) * inv.xy);
  float back = deep * inv.z, t = min(back, min(side.x, side.y));
  vec3 hit = vec3(uv, 0.0) + d * t;
  float unit = length(ray), grain = pixel * 256.0, z = fract(hit.z / D);
  // Which wall it lands on is worked out first, so that there is only one place that reads a picture of one.
  int face = t == back ? 0 : t == side.x ? (d.x < 0.0 ? 1 : 2) : d.y < 0.0 ? 3 : 4;
  vec2 at = face == 0 ? hit.xy : face == 1 ? vec2(z, hit.y) : face == 2 ? vec2(1.0 - z, hit.y) : face == 3 ? vec2(hit.x, z) : vec2(hit.x, 1.0 - z);
  vec3 front = vec3(0.0);
  float through = 1.0;
  #ifdef CLOSE_UP
  int count = mine ? 12 : 4;
  for (int i = 0; i < count; i++) {
    int which = i & 3;
    float s = (float(i / 4) + 0.22 + 0.2 * float(which)) * D * inv.z;
    if (s >= t || through < 0.02) break;
    vec2 q = uv + d.xy * s;
    // What stands in a room keeps time with the song.
    q.y -= mine ? 0.0 : kick * 0.014 * (0.4 + 0.6 * float(which & 1)) * step(0.02, q.y);
    q.x += room == 6 || room == 5 || room == 8 ? 0.008 * sin(time * 1.3 + float(which) * 2.1) : 0.0;
    vec4 l = tile(room, 5 + which, clamp(q, 0.0, 1.0), log2(max(grain * (away + s * unit), 1.0)));
    front += through * l.rgb * (mine ? exp(-s * d.z * 0.34) : 1.0);
    through *= 1.0 - l.a;
  }
  #else
  float hop = mine ? 0.0 : kick * 0.01, first = 0.32 * D * inv.z, second = 0.72 * D * inv.z;
  if (first < t) {
    vec2 q = uv + d.xy * first;
    vec4 l = tile(room, ${FACES + 1}, clamp(q - vec2(0.0, hop * step(0.02, q.y)), 0.0, 1.0), log2(max(grain * (away + first * unit), 1.0)));
    front = l.rgb;
    through = 1.0 - l.a;
  }
  if (second < t) {
    vec2 q = uv + d.xy * second;
    vec4 l = tile(room, ${FACES + 2}, clamp(q - vec2(0.0, hop * step(0.02, q.y)), 0.0, 1.0), log2(max(grain * (away + second * unit), 1.0)));
    front += through * l.rgb;
    through *= 1.0 - l.a;
  }
  #endif
  if (through < 0.02) return front;
  vec3 wall = tile(room, face, at, log2(max(grain * (away + t * unit), 1.0)) + (face == 0 ? 0.0 : 0.6)).rgb;
  return front + through * wall * (mine ? exp(-hit.z * 0.34) * (face == 0 ? 0.12 : 1.0) : 1.0);
}
#endif

void main() {
  vec3 N = normalize(vNormalW), V = normalize(vWorld - cameraPosition);
  if (dot(N, V) > 0.0) N = -N;
  float part = floor(vPaint.x + 0.5), u = vPlan.z, distance = length(vWorld - cameraPosition);
  float facing = clamp(-dot(N, V), 0.0, 1.0), rim = pow(1.0 - facing, 4.0);
  vec3 R = reflect(V, N), sky = around(R);
  float lit = clamp(dot(N, sun) * 0.6 + 0.4, 0.0, 1.0);
  vec3 fill = mix(ground, zenith, N.y * 0.5 + 0.5) * 0.6 + horizon * 0.25;
  vec3 light = sunColor * lit * 0.75 + fill;
  // Trim smaller than a pixel would sparkle, so its gloss fades with distance.
  float fine = clamp(u / max(pixel * distance, 1e-5) * 0.25, 0.0, 1.0);
  vec3 c;
  #ifdef SEE_THROUGH
  if (part == 5.0 && int(floor(vPlan.w + 0.5)) == -2 && min(vHole.x, vHole.y) > 0.0 && max(vHole.x, vHole.y) < 1.0) discard;
  #endif
  if (part == 4.0) {
    int room = int(floor(vPlan.w + 0.5));
    // A shader that may discard can't skip hidden windows, so only panes with an open one pay for it.
    #ifdef SEE_THROUGH
    if (room == -2) discard;
    #endif
    vec2 uv = clamp(vHole, 0.0, 1.0);
    vec2 size = vec2(2.0 * vPlan.x - u * ${(TRIM.border * 2).toFixed(3)}, 2.0 * vPlan.y - u * ${(TRIM.border + TRIM.title).toFixed(3)});
    vec3 ray = normalize(vRay);
    int tileAt = -10 - room;
    vec2 crop = tileAt < 0 ? uv : (vec2(float(tileAt % 4), float(3 - tileAt / 4)) + clamp(uv, 0.004, 0.996)) / 4.0;
    #ifdef CARDS
    c = card(room, uv, distance / size.y);
    #else
    float flat_ = smoothstep(CARD_NEAR, CARD_FAR, distance / size.y);
    c = room < 0 ? texture2D(tPicture, crop).rgb : flat_ >= 1.0 ? card(room, uv, distance / size.y) : inside(room, uv, ray, size.x / size.y, distance / size.y);
    if (room >= 0 && flat_ > 0.0 && flat_ < 1.0) c = mix(c, card(room, uv, distance / size.y), flat_);
    #endif
    c *= glow * vExtra.y;
    // The frame throws a shadow into its own opening.
    vec2 e = min(uv, 1.0 - uv) * size / u;
    if (room >= 0) c *= mix(1.0, 0.55 + 0.45 * smoothstep(0.0, 1.1, min(e.x, e.y * mix(1.0, 0.6, step(0.5, uv.y)))), fine);
    // Two slanting bars of sky on the glass.
    float slant = uv.x * size.x / size.y + uv.y * 0.55;
    float sheen = smoothstep(0.32, 0.34, slant) * smoothstep(0.66, 0.64, slant) + 0.7 * smoothstep(0.71, 0.73, slant) * smoothstep(0.81, 0.79, slant);
    if (room >= 0) c += sky * (0.03 + 0.75 * rim + 0.045 * sheen);
  } else if (part == 1.0) {
    float y = vPaint.z;
    vec3 deep = vec3(0.012, 0.075, 0.52), mid = vec3(0.028, 0.19, 0.86), high = vec3(0.24, 0.56, 1.0);
    c = mix(mix(deep, mid, smoothstep(0.0, 0.55, y)), high, smoothstep(0.5, 0.98, y) * 0.75);
    // Gel is lit from within along its lower edge.
    c += vec3(0.03, 0.26, 0.55) * exp(-pow((y - 0.13) / 0.1, 2.0)) * 0.8;
    c *= 0.55 + light * 0.55;
    c = mix(c, c * 0.72 + vec3(0.3, 0.5, 0.85) * 0.5, smoothstep(0.53, 0.57, y) * smoothstep(0.95, 0.85, y) * 0.55);
    if (vExtra.x >= 0.0) {
      vec2 t = vec2((vPaint.y * 2.0 * vPlan.x / u - 0.75) / 13.0, (y - 0.5) * 1.18 + 0.5);
      float room = 2.0 * vPlan.x / u - 5.2;
      vec4 ink = texture2D(tTitles, vec2(t.x, 1.0 - (vExtra.x + 1.0 - t.y) / ${TITLES.length.toFixed(1)}));
      ink *= step(0.005, t.x) * step(t.x, 0.995) * step(0.03, t.y) * step(t.y, 0.97) * step(t.x * 13.0, room);
      c = c * (1.0 - ink.a) + ink.rgb * 1.05;
    }
    c += sky * (0.05 + 0.7 * rim) * mix(0.3, 1.0, fine);
  } else if (part == 2.0 || part == 3.0) {
    bool red = part == 2.0;
    vec2 q = vPaint.yz - 0.5;
    vec3 base = red ? mix(vec3(0.56, 0.035, 0.012), vec3(1.0, 0.16, 0.055), vPaint.z) : mix(vec3(0.02, 0.15, 0.72), vec3(0.12, 0.42, 1.0), vPaint.z);
    base += (red ? vec3(0.55, 0.12, 0.03) : vec3(0.02, 0.22, 0.4)) * exp(-pow((vPaint.z - 0.18) / 0.14, 2.0)) * 0.7;
    c = base * (0.55 + light * 0.6);
    float w = fwidth(q.x) + 0.02, mark;
    if (red) { vec2 a = abs(vec2(q.x + q.y, q.x - q.y)) * 0.7071; mark = min(max(a.x - 0.062, a.y - 0.31), max(a.y - 0.062, a.x - 0.31)); }
    else if (fract(vPaint.x) < 0.15) { vec2 a = abs(q); float b = max(a.x, a.y); mark = max(b - 0.27, 0.19 - b); mark = min(mark, max(abs(q.y - 0.2) - 0.07, a.x - 0.27)); }
    else mark = max(abs(q.y + 0.2) - 0.055, abs(q.x) - 0.25);
    c = mix(c, vec3(1.0), smoothstep(w, -w * 0.4, mark) * 0.96);
    c = mix(c, vec3(0.8, 0.9, 1.0), smoothstep(0.38, 0.45, max(abs(q.x), abs(q.y))) * 0.5);
    c += sky * (0.05 + 0.6 * rim) * mix(0.3, 1.0, fine);
    if (red) c += vec3(0.9, 0.13, 0.03) * vState.y * 0.9;
  } else if (part == 5.0) {
    // A thick sheet of blue glass: dark across its face, bright where the light has come along inside it to an edge.
    float edge = 1.0 - abs(dot(N, V));
    c = vec3(0.012, 0.085, 0.36) * (0.4 + light * 0.7) + vec3(0.02, 0.2, 0.62) * edge * (0.35 + sunColor * 0.4);
    // From behind, the room shines through it, back to front and soft, with the frame dark round it.
    int room = int(floor(vPlan.w + 0.5));
    if (room >= 0 && vPaint.y + vPaint.z > 0.0) {
      vec2 e = smoothstep(0.0, 0.03, min(vHole, 1.0 - vHole));
      vec3 seen = tile(room, ${FACES}, clamp(vHole, 0.0, 1.0), max(2.6, log2(max(pixel * 128.0 * distance / vPlan.y, 1.0)))).rgb;
      c = mix(c * 0.6, c + seen * vec3(0.1, 0.36, 0.95) * glow * vExtra.y * 0.55, e.x * e.y);
    }
    c += sky * (0.07 + 0.8 * rim);
  } else if (part == 6.0) {
    vec2 q = vPaint.yz;
    vec3 base = mix(vec3(0.72, 0.78, 0.86), vec3(1.0), smoothstep(0.0, 0.8, q.y));
    c = base * (0.35 + light * 0.62);
    vec2 e = min(q, 1.0 - q) * vec2(3.4, 1.0);
    c = mix(c, vec3(0.05, 0.22, 0.8), smoothstep(0.13, 0.08, min(e.x, e.y)) * 0.75);
    int i = int(fract(vPaint.x) * 10.0 + 0.5);
    vec4 ink = texture2D(tPicture, vec2((q.x - 0.5) * span + 0.5, (float(i) + clamp((q.y - 0.5) * 1.25 + 0.5, 0.01, 0.99)) / 16.0));
    c = c * (1.0 - ink.a) + ink.rgb;
    c = mix(c, vec3(0.45, 0.92, 0.28) * (0.5 + light * 0.6), vLift * 0.45 * (1.0 - ink.a));
    c += sky * (0.04 + 0.5 * rim);
  } else {
    c = vec3(0.50, 0.62, 0.84) * light * 0.72 + sky * (0.16 + 0.6 * rim) * mix(0.35, 1.0, fine);
  }
  float veil = 1.0 - exp(-fog * distance);
  if (part < 4.0 || part == 5.0) c += vSpill * (part == 0.0 ? 0.55 : 0.22) * (0.35 + 0.65 * facing);
  float alpha = 1.0;
  if (vBroken.x > 0.0) {
    // Broken glass: clear across its face, a hard glint as it turns, and all its light at the edge.
    float flash = pow(abs(dot(N, normalize(sun - V))), 24.0);
    float line = 1.0 - smoothstep(0.004, 0.004 + fwidth(vBroken.y) * 1.6 + 0.006, vBroken.y);
    float clear = part == 5.0 ? 0.78 : part == 4.0 ? 0.62 * smoothstep(0.1, 0.5, vState.x) : 0.0;
    vec3 shine = sky * (0.12 + 0.6 * rim) + sunColor * flash * 0.9;
    #ifdef CLEAR
    alpha = clamp(1.0 - clear * vBroken.x * (1.0 - rim) + flash * 0.6 + line, 0.0, 1.0);
    #else
    c = mix(c, air(V) * vec3(0.72, 0.9, 1.0), clear * vBroken.x);
    #endif
    c += vBroken.x * (shine + vec3(0.55, 0.85, 1.0) * line * 0.9);
  }
  c = mix(c, air(V), veil);
  gl_FragColor = vec4(max(c, 0.0), alpha);
}`;

export type PaneLight = {
  /** Where the sun is, in world space. Normalised for you. */
  sun: THREE.Vector3;
  sunColor: THREE.Color;
  zenith: THREE.Color;
  horizon: THREE.Color;
  ground: THREE.Color;
  /** Far windows turn into `haze`; `fog` is how much of it each metre adds. */
  haze: THREE.Color;
  fog: number;
  /** How bright the rooms are. */
  glow: number;
  /** How much the air lights up towards the sun. */
  hazeSun: number;
};
const color = (hex: string, gain = 1) => new THREE.Color(hex).multiplyScalar(gain);
export const noon = (): PaneLight => ({
  sun: new THREE.Vector3(-0.45, 0.72, 0.52).normalize(),
  sunColor: color('#fff3d8', 1.25),
  zenith: color(PALETTE.sky),
  horizon: color(PALETTE.haze),
  ground: color(PALETTE.grass, 0.4),
  haze: color(PALETTE.haze),
  fog: 0,
  glow: 1,
  hazeSun: 0,
});

export function paneMaterial(library: Library, picture: THREE.Texture | null, seeThrough: boolean, finish: Finish, closeUp: boolean) {
  const uniforms: Record<string, THREE.IUniform> = {
    tRooms: { value: library.rooms },
    tTitles: { value: library.titles },
    tPicture: { value: picture },
    depths: { value: DEPTHS },
    choice: { value: [0, 0, 0, 0] },
    /** How much of a label's sheet one button shows. */
    span: { value: 1 },
    time: { value: 0 },
    takes: { value: 0 },
    kick: { value: 0 },
    pixel: { value: 0.001 },
    gusts: { value: Array.from({ length: GUSTS }, () => new THREE.Vector4(0, 0, 0, -1)) },
  };
  for (const [key, value] of Object.entries(noon())) uniforms[key] = { value };
  return new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    side: THREE.DoubleSide,
    uniforms,
    transparent: finish === 'clear',
    defines: { ...(closeUp && { CLOSE_UP: 1 }), ...(seeThrough && { SEE_THROUGH: 1 }), ...(finish === 'clear' && { CLEAR: 1 }), ...(finish === 'cards' && { CARDS: 1 }) },
  });
}
