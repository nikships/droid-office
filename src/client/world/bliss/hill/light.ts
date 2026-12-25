import * as THREE from 'three';
import { PLOT } from './shape';

// One sun, sky and air for the land, the blades, the flowers and the clouds, so they meet without a seam.

type Tone = 'zenith' | 'middle' | 'horizon' | 'sun' | 'fill' | 'glow';
type Hour = Record<Tone, string> & {
  at: number;
  dir: readonly [number, number, number];
  /** Strength of the sun, the skylight, the glow round the sun and the stars. */
  levels: readonly [sun: number, fill: number, glow: number, stars: number];
};
const HOURS: readonly Hour[] = [
  { at: 0, zenith: '#2a5fb4', middle: '#7fb0de', horizon: '#ffd9c0', sun: '#ffd29a', fill: '#86a9dc', glow: '#ffdca0', dir: [0.36, 0.13, -0.92], levels: [2.1, 0.62, 1, 0] },
  { at: 0.45, zenith: '#1c55bf', middle: '#4d93e6', horizon: '#cfe6f8', sun: '#ffe9c4', fill: '#8fb8ee', glow: '#fff0d0', dir: [0.34, 0.62, -0.5], levels: [2.2, 0.66, 0.5, 0] },
  { at: 1, zenith: '#0c3fae', middle: '#2f7ae6', horizon: '#a9d3fb', sun: '#fff3da', fill: '#8dbbf6', glow: '#ffffff', dir: [-0.56, 0.7, 0.36], levels: [2.35, 0.7, 0.25, 0] },
  { at: 1.6, zenith: '#1a4fb2', middle: '#5b97dc', horizon: '#f4dfb8', sun: '#ffdc98', fill: '#8caee0', glow: '#ffe2a0', dir: [-0.8, 0.34, -0.2], levels: [2.3, 0.6, 0.7, 0] },
  { at: 2, zenith: '#27439c', middle: '#8f86c4', horizon: '#ffc6a0', sun: '#ffc79a', fill: '#8f93d6', glow: '#ffd79a', dir: [-0.4, 0.085, -0.91], levels: [1.9, 0.72, 1.1, 0.04] },
  { at: 2.5, zenith: '#101e58', middle: '#3d4a94', horizon: '#c08aa8', sun: '#8a86c8', fill: '#4d5ca6', glow: '#d08a9a', dir: [-0.4, -0.05, -0.91], levels: [0, 0.6, 0.45, 0.45] },
  { at: 3, zenith: '#050d2c', middle: '#0d1f55', horizon: '#2c4f8c', sun: '#a9c4ff', fill: '#24407e', glow: '#b8ccff', dir: [0.5, 0.52, -0.7], levels: [0.8, 0.62, 0.16, 1] },
];
const TONES: readonly Tone[] = ['zenith', 'middle', 'horizon', 'sun', 'fill', 'glow'];
const hours = HOURS.map((hour) => ({ ...hour, tones: Object.fromEntries(TONES.map((t) => [t, new THREE.Color(hour[t])])) as Record<Tone, THREE.Color>, dir: new THREE.Vector3(...hour.dir).normalize() }));

export const MAX_TOUCHES = 8;
export const MAX_SPROUTS = 16;
export const MAX_FEET = 14;
/** Metres a gust from the kick runs in one beat. */
export const STRIDE_OF_KICK = 13;
/** Light from one great window instead of the sky: what a place on the hill looks like while it is still shut in. */
export type Indoors = {
  /** How much of the daylight is taken away, 0 to 1. */
  dark: number;
  /** The middle of the window's foot. It faces +z. */
  at: THREE.Vector3;
  /** Half its width, and how high its opening is now: whatever is above that throws its shadow over the ground. */
  half: number;
  high: number;
  color: THREE.Color;
  /** One lamp from straight above. */
  spot?: { at: THREE.Vector3; radius: number; color: THREE.Color };
};
export const indoorUniforms = () => ({
  pane: { value: new THREE.Vector4(0, 0, 1, 0) },
  paneLight: { value: new THREE.Vector4() },
  spotAt: { value: new THREE.Vector3(0, 0, 1) },
  spotLight: { value: new THREE.Color(0, 0, 0) },
});
export function setIndoors(u: ReturnType<typeof indoorUniforms>, indoors?: Indoors) {
  u.paneLight.value.w = indoors?.dark ?? 0;
  if (!indoors) return;
  const { at, half, high, color, spot, dark } = indoors;
  u.pane.value.set(at.x, at.z, half, high);
  u.paneLight.value.set(color.r, color.g, color.b, dark);
  if (spot) u.spotAt.value.set(spot.at.x, spot.at.z, spot.radius);
  u.spotLight.value.set(0, 0, 0);
  if (spot) u.spotLight.value.copy(spot.color);
}
/** `vec3 indoors(vec3 c, vec3 world)`: something lit by the noon sun, as it looks in there. */
export const INDOORS_GLSL = /* glsl */ `
/** x, z, half width and height; its light and how dark it is without; a lamp overhead. */
uniform vec4 pane, paneLight;
uniform vec3 spotAt, spotLight;
vec3 indoors(vec3 c, vec3 world) {
  if (paneLight.w <= 0.0) return c;
  vec2 to = world.xz - pane.xy;
  float d = max(to.y, 0.1);
  // All of the opening glows, and one lamp far back in the room draws the edge of the bar on the ground.
  float wide = (atan((pane.z - to.x) / d) + atan((pane.z + to.x) / d)) / 3.1416;
  float glow = (1.0 - d / sqrt(d * d + pane.w * pane.w)) * wide;
  float into = 26.0 / (d + 26.0), soft = 0.25 + 0.035 * d;
  float beam = smoothstep(soft, -soft, 46.0 * (1.0 - into) - pane.w) * smoothstep(soft, -soft, abs(to.x) * into - pane.z) * (0.35 + 0.65 * into);
  vec3 light = vec3(0.045, 0.085, 0.20) + paneLight.rgb * (glow * 0.62 + beam * 0.62);
  light += spotLight * smoothstep(1.0, 0.35, distance(world.xz, spotAt.xy) / spotAt.z);
  return c * mix(vec3(1.0), light, paneLight.w);
}`;
export type LightUniforms = ReturnType<typeof lightUniforms>;
export function lightUniforms(noise: THREE.Texture, height: THREE.Texture) {
  return {
    noiseMap: { value: noise },
    heightMap: { value: height },
    zenithColor: { value: new THREE.Color() },
    middleColor: { value: new THREE.Color() },
    horizonColor: { value: new THREE.Color() },
    sunColor: { value: new THREE.Color() },
    fillColor: { value: new THREE.Color() },
    glowColor: { value: new THREE.Color() },
    sunDir: { value: new THREE.Vector3(0, 1, 0) },
    stars: { value: 0 },
    clock: { value: 0 },
    wind: { value: 0.5 },
    cloudiness: { value: 0.6 },
    grown: { value: 1 },
    /** x, z and how far it has spread. */
    sprouts: { value: Array.from({ length: MAX_SPROUTS }, () => new THREE.Vector3()) },
    sprouting: { value: 0 },
    /** Its colour, and how much of it there is in a metre of air. */
    mist: { value: new THREE.Vector4() },
    ...indoorUniforms(),
    /** x, z, radius and how far the grass is pressed. */
    touchAt: { value: Array.from({ length: MAX_TOUCHES }, () => new THREE.Vector4()) },
    /** The wave: its radius, width, brightness, and the freshness it leaves behind. */
    touchWave: { value: Array.from({ length: MAX_TOUCHES }, () => new THREE.Vector4(0, 1, 0, 0)) },
    touches: { value: 0 },
    /** Where feet have gone: a line over the ground, how wide it was trodden and how flat it still is. */
    feet: { value: Array.from({ length: MAX_FEET }, () => new THREE.Vector4()) },
    trodden: { value: Array.from({ length: MAX_FEET }, () => new THREE.Vector2(1, 0)) },
    standing: { value: 0 },
    /** A circle round all of them, so the rest of the meadow need not ask. */
    trampled: { value: new THREE.Vector3() },
    /** x and z of whatever stamps the beat, beats since it began, and how hard. */
    kick: { value: new THREE.Vector4() },
    /** x, z, radius and height of a hill that has come up in the middle of all this. */
    mound: { value: new THREE.Vector4(0, 0, 1, 0) },
    /** The same for a hollow that has been dug, and how deep. */
    basin: { value: new THREE.Vector4(0, 0, 1, 0) },
    /** A wave in the ground: x, z, how far out its crest is and how high, and then how wide it is to its foot. */
    ripple: { value: new THREE.Vector4() },
    rippleWide: { value: 1 },
    /** Something standing in the grass: x, z, how wide it is and how dark it is underneath. */
    stood: { value: new THREE.Vector4() },
    shadowOn: { value: 0 },
    shadowMap: { value: null as THREE.Texture | null },
    shadowMatrix: { value: new THREE.Matrix4() },
  };
}

const moon = hours[hours.length - 1].dir;
export function setHour(u: LightUniforms, hour: number) {
  const h = Math.max(0, Math.min(3, hour));
  let i = 1;
  while (i < hours.length - 1 && h > hours[i].at) i++;
  const [a, b] = [hours[i - 1], hours[i]];
  const x = (h - a.at) / (b.at - a.at);
  const k = x * x * (3 - 2 * x);
  const out: Record<Tone, THREE.Color> = { zenith: u.zenithColor.value, middle: u.middleColor.value, horizon: u.horizonColor.value, sun: u.sunColor.value, fill: u.fillColor.value, glow: u.glowColor.value };
  for (const tone of TONES) out[tone].copy(a.tones[tone]).lerp(b.tones[tone], k);
  const level = (n: number) => a.levels[n] + (b.levels[n] - a.levels[n]) * k;
  // The sun has set before the moon takes over, so the light never swings across the sky.
  if (h > 2.5) u.sunDir.value.copy(moon);
  else u.sunDir.value.copy(a.dir).lerp(b.dir, k).normalize();
  out.sun.multiplyScalar(level(0));
  out.fill.multiplyScalar(level(1));
  out.glow.multiplyScalar(level(2));
  u.stars.value = level(3);
}

export const LIGHT_GLSL = /* glsl */ `
#define PLOT ${PLOT.toFixed(1)}
uniform sampler2D noiseMap;
uniform highp sampler2D heightMap;
uniform vec3 zenithColor, middleColor, horizonColor, sunColor, fillColor, glowColor, sunDir;
uniform float stars, clock, wind, cloudiness, grown;
uniform vec3 sprouts[${MAX_SPROUTS}];
uniform int sprouting;
uniform vec4 touchAt[${MAX_TOUCHES}];
uniform vec4 touchWave[${MAX_TOUCHES}];
uniform int touches;
uniform vec4 stood, mist, kick, mound, basin, ripple;
uniform float rippleWide;
const vec2 WIND = vec2(0.93, 0.37);
${INDOORS_GLSL}
#ifdef IN_VERTEX
vec4 blurred(vec2 p, float lod) { return textureLod(noiseMap, p, lod); }
#else
vec4 blurred(vec2 p, float lod) { return texture2D(noiseMap, p, lod); }
#endif

vec3 skyAt(vec3 dir) {
  float e = max(dir.y, 0.0);
  vec3 c = mix(horizonColor, middleColor, 1.0 - exp(-e * 7.5));
  c = mix(c, zenithColor, smoothstep(0.1, 0.72, e));
  float toward = max(dot(dir, sunDir), 0.0);
  float low = 1.0 - smoothstep(0.1, 0.6, sunDir.y);
  c += glowColor * (pow(toward, 6.0) * 0.16 * low + pow(toward, 40.0) * 0.32 + pow(toward, 500.0) * 0.6);
  return c;
}
/** Blue takes over with distance, and the furthest ridge is nearly sky. */
vec3 throughAir(vec3 c, vec3 world) {
  c = indoors(c, world);
  vec3 away = world - cameraPosition;
  float d = length(away);
  vec3 dir = away / d;
  vec3 keep = exp(-max(d - 90.0, 0.0) * vec3(0.00036, 0.00044, 0.00064) * mix(1.0, 0.45, smoothstep(0.05, 0.6, -dir.y)));
  vec3 air = skyAt(vec3(dir.x, 0.035, dir.z)) * vec3(0.74, 0.88, 1.0);
  return mix(mist.rgb, c * keep + air * (1.0 - keep), exp(-mist.a * d));
}
vec3 swellAt(vec2 p, vec4 swell) {
  vec2 to = (p - swell.xy) / swell.z;
  float k = 1.0 - dot(to, to);
  if (swell.w <= 0.0 || k <= 0.0) return vec3(0.0);
  return vec3(swell.w * k * k * k, swell.w * 6.0 * k * k * to / swell.z);
}
vec3 rippleAt(vec2 p) {
  vec2 to = p - ripple.xy;
  float d = max(length(to), 1e-3);
  float t = (d - ripple.z) / rippleWide;
  float k = 1.0 - t * t;
  if (ripple.w <= 0.0 || k <= 0.0) return vec3(0.0);
  return vec3(ripple.w * k * k * k, ripple.w * 6.0 * k * k * t / rippleWide * to / d);
}
/** x is how much higher the ground is for the mound, the basin and the ripple, and yz the lean that adds. */
vec3 moundAt(vec2 p) { return swellAt(p, mound) - swellAt(p, basin) + rippleAt(p); }
/** Rings of wind that leave whoever stamps the beat, one a kick, ragged at the front and gone before the next. */
float kickAt(vec2 p) {
  if (kick.w <= 0.0) return 0.0;
  float d = distance(p, kick.xy) + 1.9 * sin(p.x * 0.21 + p.y * 0.13) + 1.2 * sin(p.y * 0.39 - p.x * 0.17);
  float since = kick.z - max(d, 0.0) / ${STRIDE_OF_KICK.toFixed(1)};
  float k = fract(since);
  return since < 0.0 ? 0.0 : kick.w * smoothstep(0.0, 0.09, k) * exp(-k * 3.6) * (1.0 - smoothstep(90.0, 260.0, d));
}
float gustAt(vec2 p) {
  vec2 q = vec2(dot(p, WIND), dot(p, vec2(-WIND.y, WIND.x)));
  float broad = textureLod(noiseMap, q * vec2(0.0105, 0.0042) - vec2(0.075, 0.004) * clock, 0.0).r;
  float fine = textureLod(noiseMap, q * vec2(0.031, 0.013) - vec2(0.19, -0.012) * clock, 0.0).g;
  return smoothstep(0.42, 0.74, broad * 0.7 + fine * 0.3) * wind + kickAt(p);
}
float cloudShade(vec2 p) {
  float cover = texture2D(noiseMap, p * 0.0023 - WIND * clock * 0.0042 + vec2(0.31, 0.12)).r;
  return 1.0 - 0.62 * smoothstep(0.66 - 0.3 * cloudiness, 0.86 - 0.3 * cloudiness, cover) * smoothstep(0.0, 0.25, cloudiness) * (1.0 - stars * 0.7);
}
/** x is the bright crest of the waves passing here, y how fresh the grass is where one has been. */
vec2 waveAt(vec2 p) {
  vec2 k = vec2(0.0);
  float top = 1.5;
  for (int i = 0; i < touches; i++) {
    vec2 to = p - touchAt[i].xy;
    float d = length(to);
    vec4 w = touchWave[i];
    // The front runs ragged, a little further wherever the ground lets it.
    d += w.y * 0.7 * (sin(to.x * 0.31 / w.y + to.y * 0.17 / w.y + 1.0) * 0.5 + sin(to.y * 0.53 / w.y - to.x * 0.23 / w.y) * 0.3) * smoothstep(0.0, 2.0, w.x / w.y - 2.0);
    float crest = (d - w.x) / w.y;
    float front = exp(-crest * crest * (crest > 0.0 ? 9.0 : 1.6));
    // A second, smaller swell follows the first.
    front += 0.32 * exp(-(crest + 2.6) * (crest + 2.6) * 2.4) * step(0.0, w.x - w.y * 2.6);
    top = max(top, w.z * 1.3);
    k += vec2(front * w.z, w.w * smoothstep(0.0, -2.0, crest));
  }
  return min(k, vec2(top, 1.0));
}
float growthAt(vec2 p) {
  if (grown >= 1.0) return 1.0;
  float patchy = textureLod(noiseMap, p * 0.021, 0.0).g * 0.7 + textureLod(noiseMap, p * 0.17, 0.0).b * 0.3;
  float g = smoothstep(0.0, 0.34, grown * 1.36 - patchy);
  for (int i = 0; i < sprouting; i++) {
    vec3 from = sprouts[i];
    g = max(g, smoothstep(0.0, 1.0, (from.z - distance(p, from.xy)) / (1.0 + from.z * 0.22) + 0.5 - patchy));
  }
  return g;
}
/** The colour of the grass itself: cooler hollows, warmer backs, and slow drifts between. */
vec3 fieldAt(vec2 p) {
  // Biased to soft mips: real turf changes over metres, never at an edge.
  vec2 q = p + 9.0 * (blurred(p * 0.011, 3.0).rg - 0.5);
  float broad = blurred(q * 0.0052 + 0.13, 3.5).r;
  float patchy = blurred(q * vec2(0.021, 0.034), 2.5).g;
  float tuft = blurred(p * 0.19, 1.0).g;
  float t = broad * 0.46 + patchy * 0.34 + tuft * 0.20;
  vec3 c = mix(vec3(0.058, 0.158, 0.014), vec3(0.128, 0.285, 0.024), smoothstep(0.22, 0.58, t));
  c = mix(c, vec3(0.190, 0.385, 0.036), smoothstep(0.46, 0.80, t) * 0.8);
  // Colour drains out of the land by moonlight.
  return mix(c, dot(c, vec3(0.3, 0.6, 0.1)) * vec3(0.52, 1.0, 0.92), stars * 0.5);
}
/** The dark in the grass round a pair of feet. */
float underfoot(vec2 p) {
  if (stood.w <= 0.0) return 1.0;
  vec2 to = (p - stood.xy) / stood.z;
  return 1.0 - stood.w * exp(-dot(to, to));
}
vec3 soilAt(vec2 p) {
  float a = texture2D(noiseMap, p * 0.9).b;
  float b = texture2D(noiseMap, p * 0.11).g;
  return mix(vec3(0.085, 0.045, 0.024), vec3(0.24, 0.145, 0.082), a * 0.6 + b * 0.4);
}
/** What reaches a leaf on ground that leans like n. */
vec3 lightOn(vec3 n, float sun) {
  float key = clamp(dot(n, sunDir) * 0.86 + 0.14, 0.0, 1.0);
  // Leaves hold their green under a red sun: some of what they show has been through other leaves first.
  vec3 warm = mix(sunColor, vec3(0.78, 1.04, 0.62) * dot(sunColor, vec3(0.3, 0.6, 0.1)), 0.34);
  return warm * key * sun + fillColor * (0.55 + 0.45 * n.y);
}
/** Sun coming through the leaves towards the eye. */
float throughLeaf(vec3 dir) { return pow(max(dot(dir, sunDir) * 0.5 + 0.5, 0.0), 6.0); }
/** Moonlight caught along the tips and over the brow of the hill. */
vec3 rimLight(vec3 n, vec3 dir, float tip) {
  float graze = pow(1.0 - max(dot(n, -dir), 0.0), 5.0);
  return vec3(0.26, 0.50, 0.66) * stars * (0.006 + 0.13 * graze) * tip;
}
const vec3 LEAF_GLOW = vec3(0.72, 1.16, 0.30);
const vec3 FRESH = vec3(0.20, 0.56, 0.035);
/** Blades thrown over by the wave show their pale undersides. */
const vec3 CREST = vec3(0.40, 0.88, 0.13);
vec3 awake(vec3 c, vec2 wave) { return mix(mix(c, FRESH, wave.y * 0.42), CREST, clamp(wave.x, 0.0, 1.0) * 0.6); }
`;

export const SHADOW_GLSL = /* glsl */ `
uniform highp sampler2DShadow shadowMap;
uniform float shadowOn;
float sunAt(vec4 at) {
  if (shadowOn < 0.5) return 1.0;
  vec3 q = at.xyz / at.w;
  vec2 rim = abs(q.xy - 0.5) * 2.0;
  float edge = max(rim.x, rim.y);
  if (edge > 1.0 || q.z > 1.0) return 1.0;
  float t = 1.2 / 2048.0;
  float s = texture(shadowMap, q + vec3(t, t, -0.0008)) + texture(shadowMap, q + vec3(-t, t, -0.0008)) + texture(shadowMap, q + vec3(t, -t, -0.0008)) + texture(shadowMap, q + vec3(-t, -t, -0.0008));
  return mix(s * 0.25, 1.0, smoothstep(0.8, 1.0, edge));
}`;
