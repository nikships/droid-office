import * as THREE from 'three';
import { HEAVE, HEAVE_GLSL } from './heave';
import { RADIUS, smooth, SURVEY_GLSL } from './survey';

// One light and haze model for everything the colony draws, so blades, land and rooftops meet without a seam.

type Mood = { haze: string; blaze: string; pane: string; key: string; shade: string; axis: string; levels: readonly [key: number, shade: number, axis: number, line: number, blaze: number] };
const MOODS = {
  night: { haze: '#1c1a48', blaze: '#54409a', pane: '#0a0f30', key: '#a3bcff', shade: '#322f86', axis: '#7f86d8', levels: [0.62, 0.19, 0.07, 0.42, 0.55] },
  dawn: { haze: '#c9a3b8', blaze: '#ffc2a0', pane: '#8fc0dc', key: '#ffc7a2', shade: '#6d5b96', axis: '#d9a8b4', levels: [0.72, 0.42, 0.2, 1.3, 1.05] },
  dusk: { haze: '#a06f9e', blaze: '#ff9c62', pane: '#6f74bd', key: '#ffb482', shade: '#5a4a94', axis: '#b97a9c', levels: [0.72, 0.4, 0.16, 1.5, 1.25] },
  noon: { haze: '#8fcfec', blaze: '#f3f3da', pane: '#3fa8de', key: '#fff0d2', shade: '#747db8', axis: '#ffeccb', levels: [1.0, 0.42, 0.38, 2.2, 1.0] },
  golden: { haze: '#c9cdb8', blaze: '#ffd08c', pane: '#58b4dc', key: '#ffd596', shade: '#6a68b0', axis: '#f3d3ac', levels: [1.08, 0.46, 0.28, 2.0, 1.15] },
} satisfies Record<string, Mood>;

const tones = Object.fromEntries(
  Object.entries(MOODS).map(([name, m]) => [
    name,
    { haze: new THREE.Color(m.haze), blaze: new THREE.Color(m.blaze), pane: new THREE.Color(m.pane), key: new THREE.Color(m.key), shade: new THREE.Color(m.shade), axis: new THREE.Color(m.axis), levels: m.levels },
  ]),
) as unknown as Record<keyof typeof MOODS, Record<'haze' | 'blaze' | 'pane' | 'key' | 'shade' | 'axis', THREE.Color> & { levels: readonly number[] }>;

export const MAX_CLEARINGS = 14;
export const MAX_ROAD = 10;
export const MAX_LAMPS = 3;
export const FURROW_SIDES = 16;
export type AirUniforms = ReturnType<typeof airUniforms>;
export function airUniforms(noise: THREE.Texture, land: THREE.Texture, data: THREE.Texture) {
  return {
    ...HEAVE,
    noiseMap: { value: noise },
    landMap: { value: land },
    dataMap: { value: data },
    hazeColor: { value: new THREE.Color() },
    blazeColor: { value: new THREE.Color() },
    paneColor: { value: new THREE.Color() },
    keyColor: { value: new THREE.Color() },
    shadeColor: { value: new THREE.Color() },
    axisColor: { value: new THREE.Color() },
    keyDir: { value: new THREE.Vector3(0, 1, 0) },
    lineLevel: { value: 1 },
    night: { value: 0 },
    moon: { value: 1 },
    clock: { value: 0 },
    wind: { value: 0.4 },
    haze: { value: 1 },
    cloudiness: { value: 1 },
    pathHalf: { value: 1.5 },
    clearings: { value: Array.from({ length: MAX_CLEARINGS }, () => new THREE.Vector3(0, 0, -1)) },
    road: { value: Array.from({ length: MAX_ROAD }, () => new THREE.Vector2()) },
    /** Its half width, 0 for none, and how many points it has. */
    roadSize: { value: new THREE.Vector2(0, 0) },
    ripple: { value: new THREE.Vector4(0, 0, 0, 0) },
    /** Middle and half sizes. No lake while the third is 0. */
    lake: { value: new THREE.Vector4(0, 0, 0, 0) },
    /** Middle and half width across x, then from and to along z. */
    furrow: { value: new THREE.Vector4(0, 0, 0, 0) },
    /** Half its width at as many places along it, evenly from one end to the other. */
    furrowSides: { value: new Array<number>(FURROW_SIDES).fill(0) },
    mownMap: { value: null as THREE.Texture | null },
    mownRect: { value: new THREE.Vector4(0, 0, 1, 1) },
    mownReveal: { value: 0 },
    /** The point a drawing is read from, and the yaw it faces. */
    drawnFrom: { value: new THREE.Vector4(0, 0, 0, 0) },
    /** In radians: half its width, the height of its middle, half its height. Then how much of it is there. */
    drawnSize: { value: new THREE.Vector4(1, 0, 1, 0) },
    /** Where each lamp is and how far it reaches. */
    lamps: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Vector4(0, 0, 0, 1)) },
    lampTint: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Color(0, 0, 0)) },
    lampsOn: { value: 0 },
    shadowOn: { value: 0 },
    shadowMap: { value: null as THREE.Texture | null },
    shadowMatrix: { value: new THREE.Matrix4() },
    /** Where the camera is in the colony's own metres, which are not the scene's while a place sails through it. */
    landEye: { value: new THREE.Vector3() },
  };
}

const [from, to] = [new THREE.Color(), new THREE.Color()];
/** Blend night, then dawn or dusk at 0.35, then noon or golden hour at 1. */
export function setAir(u: AirUniforms, day: number, gold: number, moon = 1) {
  const rise = smooth(0, 0.35, day);
  const high = smooth(0.35, 1, day);
  const blend = (key: 'haze' | 'blaze' | 'pane' | 'key' | 'shade' | 'axis', out: THREE.Color) => {
    from.copy(tones.dawn[key]).lerp(tones.dusk[key], gold);
    to.copy(tones.noon[key]).lerp(tones.golden[key], gold);
    return out.copy(tones.night[key]).lerp(from, rise).lerp(to, high);
  };
  const level = (i: number) => {
    const mix = (a: number, b: number, k: number) => a + (b - a) * k;
    return mix(mix(tones.night.levels[i], mix(tones.dawn.levels[i], tones.dusk.levels[i], gold), rise), mix(tones.noon.levels[i], tones.golden.levels[i], gold), high);
  };
  blend('haze', u.hazeColor.value);
  blend('blaze', u.blazeColor.value).multiplyScalar(level(4));
  blend('pane', u.paneColor.value);
  blend('key', u.keyColor.value).multiplyScalar(level(0));
  blend('shade', u.shadeColor.value).multiplyScalar(level(1));
  blend('axis', u.axisColor.value).multiplyScalar(level(2));
  for (const part of [u.hazeColor, u.blazeColor, u.paneColor, u.keyColor, u.shadeColor, u.axisColor]) part.value.multiplyScalar(moon);
  u.moon.value = moon;
  u.lineLevel.value = level(3);
  u.night.value = 1 - smooth(0.05, 0.42, day);
  const low = gold * (1 - 0.25 * high) + (1 - high) * 0.5 * (1 - gold);
  const elevation = THREE.MathUtils.degToRad(58 - 34 * Math.min(1, low));
  const azimuth = THREE.MathUtils.degToRad(-52);
  u.keyDir.value.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation));
}

export const AIR_GLSL = /* glsl */ `
#define MAX_CLEARINGS ${MAX_CLEARINGS}
#define MAX_ROAD ${MAX_ROAD}
#define MAX_LAMPS ${MAX_LAMPS}
#define FURROW_SIDES ${FURROW_SIDES}
uniform sampler2D noiseMap, landMap, dataMap, mownMap;
uniform vec3 hazeColor, blazeColor, paneColor, keyColor, shadeColor, axisColor, keyDir, landEye;
uniform float lineLevel, moon, night, clock, wind, haze, cloudiness, pathHalf, mownReveal;
uniform vec3 clearings[MAX_CLEARINGS];
uniform vec2 road[MAX_ROAD], roadSize;
uniform vec4 ripple, mownRect, lake, furrow, drawnFrom, drawnSize;
uniform vec4 lamps[MAX_LAMPS];
uniform vec3 lampTint[MAX_LAMPS];
uniform float furrowSides[FURROW_SIDES];
uniform float lampsOn;
${SURVEY_GLSL}
${HEAVE_GLSL}
// Air is thin enough to see the land overhead and thick enough to say how far away it is.
float hazeAt(float d) { return 1.0 - exp((-d / 1250.0 - d * d / 9.0e6) * haze); }
vec3 airColor(vec3 dir) {
  float along = max(-dir.z, 0.0);
  float glow = pow(along, 5.0) * 0.45 + pow(along, 60.0) * 0.55;
  float back = pow(max(dir.z, 0.0), 24.0) * 0.45;
  return mix(hazeColor, blazeColor, clamp(glow + back, 0.0, 1.0));
}
vec3 throughAir(vec3 c, vec3 p) {
  vec3 away = p - landEye;
  float d = length(away);
  float k = hazeAt(d);
  // Air greys what is behind it. Give the far fields their colour back, or the land overhead is a dusty map.
  c = max(mix(vec3(dot(c, vec3(0.3, 0.59, 0.11))), c, 1.0 + 0.75 * k), 0.0);
  return mix(c, airColor(away / max(d, 0.001)), k);
}
// up points from the land at the axis, where the sun-line hangs.
vec3 lit(vec3 n, vec3 p, float sun) {
  vec3 up = normalize(vec3(-p.x, HULL - p.y, 0.0));
  float open = 0.5 + 0.5 * dot(n, up);
  float key = max(dot(n, keyDir) * 0.82 + 0.18, 0.0);
  // The key is a beam through one window. Far round the hull only its bounce arrives.
  float far = smoothstep(120.0, 420.0, p.y);
  return shadeColor * (0.45 + 0.75 * open) + axisColor * open * open * (1.0 + 0.9 * far) + keyColor * key * sun * (1.0 - 0.25 * far);
}
// Colour drains out of the land by moonlight.
vec3 moonlit(vec3 c) { return mix(c, vec3(dot(c, vec3(0.3, 0.6, 0.1))) * vec3(0.75, 0.88, 1.25), night * 0.62); }
float cloudShade(vec2 q) { return 1.0 - 0.42 * smoothstep(0.52, 0.72, texture2D(noiseMap, q * 0.0011 + vec2(clock * 0.0014, clock * 0.0006)).r) * (1.0 - night) * cloudiness; }

// Gusts run down the valley. The land far away is brightened by the same field that bends the blades.
float gustAt(vec2 p) {
  float broad = textureLod(noiseMap, p * vec2(0.0062, 0.0085) + vec2(-0.032, 0.058) * clock, 0.0).r;
  float fine = textureLod(noiseMap, p * vec2(0.021, 0.027) + vec2(-0.07, 0.13) * clock, 0.0).g;
  return smoothstep(0.42, 0.7, broad * 0.72 + fine * 0.28);
}
float rippleAt(vec2 p) {
  float d = (distance(p, ripple.xy) - ripple.z) / (1.6 + ripple.z * 0.1);
  return ripple.w * exp(-d * d);
}
// 1 where the crop stands, 0 where it is mown. Green in the mask is when a spot is cut.
float mownAt(vec2 p) {
  if (mownReveal <= 0.0) return 0.0;
  vec2 q = (p - mownRect.xy) / mownRect.zw + 0.5;
  if (any(lessThan(q, vec2(0.0))) || any(greaterThan(q, vec2(1.0)))) return 0.0;
  vec2 cut = textureLod(mownMap, vec2(q.x, 1.0 - q.y), 0.0).rg;
  return smoothstep(0.35, 0.65, cut.r) * smoothstep(0.0, 0.03, mownReveal * 1.04 - cut.g);
}
// The same for a drawing laid over the land so that it is upright from one point in the air, whatever slope each part of it is on. y is the dark round it.
vec2 drawnAt(vec3 p) {
  if (drawnSize.w <= 0.0) return vec2(0.0);
  vec3 d = p - drawnFrom.xyz;
  float c = cos(drawnFrom.w), s = sin(drawnFrom.w);
  vec2 q = vec2(atan(d.x * c - d.z * s, -d.x * s - d.z * c) / drawnSize.x, (atan(d.y, length(d.xz)) - drawnSize.y) / drawnSize.z);
  if (any(greaterThan(abs(q), vec2(1.0)))) return vec2(0.0);
  return smoothstep(0.35, 0.65, textureLod(mownMap, q * 0.5 + 0.5, 0.0).rg) * drawnSize.w;
}
// What the lamps throw on something at p that faces n. Crops let half of it through.
vec3 lampsAt(vec3 p, vec3 n, float through) {
  vec3 sum = vec3(0.0);
  if (lampsOn < 0.5) return sum;
  for (int i = 0; i < MAX_LAMPS; i++) {
    vec3 to = lamps[i].xyz - p;
    float d = length(to);
    float k = d / lamps[i].w;
    if (k >= 1.0) continue;
    float fall = (1.0 - k * k) * (1.0 - k * k) / (0.25 + k * k * 14.0);
    sum += lampTint[i] * fall * mix(max(dot(n, to / d), 0.0), 0.75, through);
  }
  return sum;
}
// Metres outside the road alone, and outside everything that is paved, which takes in the clearings. Negative on it.
float laneAt(vec2 p) {
  float d = 1e3;
  for (int i = 1; i < MAX_ROAD; i++) if (float(i) < roadSize.y) {
    vec2 a = p - road[i - 1], b = road[i] - road[i - 1];
    d = min(d, length(a - b * clamp(dot(a, b) / max(dot(b, b), 0.01), 0.0, 1.0)));
  }
  return d - roadSize.x;
}
float roadAt(vec2 p) {
  if (roadSize.x <= 0.0) return 1e3;
  float d = laneAt(p);
  for (int i = 0; i < MAX_CLEARINGS; i++) if (clearings[i].z > 0.0) d = min(d, distance(p, clearings[i].xy) - clearings[i].z);
  return d;
}
// 1 along the edge of the lane and of each clearing, where wild grass grows.
float borderAt(vec2 p) {
  float e = abs(p.x) - pathHalf + 0.15;
  float k = pathHalf > 0.0 ? max(exp(-e * e * 7.0), exp(-p.x * p.x * 14.0) * step(1.1, pathHalf) * 0.7) : 0.0;
  for (int i = 0; i < MAX_CLEARINGS; i++) if (clearings[i].z > 0.0) {
    float d = distance(p, clearings[i].xy) - clearings[i].z;
    if (d < -0.8) k = 0.0;
    k = max(k, exp(-d * d * 3.0));
  }
  if (roadSize.x > 0.0) {
    float d = roadAt(p) - 0.45;
    k = d < -0.4 ? 0.0 : max(k, exp(-d * d * 3.0));
  }
  return k;
}
float lakeAt(vec2 p) {
  if (lake.z <= 0.0) return 0.0;
  float ragged = textureLod(noiseMap, p * 0.011 + 0.4, 0.0).r + 0.35 * textureLod(noiseMap, p * 0.05, 0.0).g;
  return 1.0 - smoothstep(0.86, 1.0, length((p - lake.xy) / lake.zw) + (ragged - 0.67) * 0.3);
}
float furrowAt(vec2 p) {
  float aside = abs(p.x - furrow.x);
  if (furrow.y <= 0.0 || aside > furrow.y + 0.7) return 0.0;
  float u = clamp((p.y - furrow.z) / (furrow.w - furrow.z), 0.0, 0.9999) * float(FURROW_SIDES - 1);
  int i = int(u);
  return (1.0 - smoothstep(0.0, 0.7, aside - mix(furrowSides[i], furrowSides[i + 1], fract(u)))) * (1.0 - smoothstep(0.0, 0.5, furrow.z - p.y)) * (1.0 - smoothstep(0.0, 0.8, p.y - furrow.w));
}
float standingAt(vec2 p) {
  float k = pathHalf > 0.0 ? smoothstep(pathHalf, pathHalf + 0.9, abs(p.x)) : 1.0;
  for (int i = 0; i < MAX_CLEARINGS; i++) if (clearings[i].z > 0.0) k *= smoothstep(clearings[i].z, clearings[i].z * 1.04 + 1.2, distance(p, clearings[i].xy));
  if (roadSize.x > 0.0) k *= smoothstep(0.0, 1.1, laneAt(p));
  return k * (1.0 - furrowAt(p));
}`;

/** Reads the colony sun's own shadow map, for materials that don't use three's lights. */
export const SHADOW_GLSL = /* glsl */ `
#ifdef SUN_SHADOW
uniform highp sampler2DShadow shadowMap;
uniform float shadowOn;
float sunAt(vec4 at) {
  if (shadowOn < 0.5) return 1.0;
  vec3 q = at.xyz / at.w;
  vec2 rim = abs(q.xy - 0.5) * 2.0;
  float edge = max(rim.x, rim.y);
  if (edge > 1.0 || q.z > 1.0) return 1.0;
  float t = 1.0 / 2048.0;
  float s = texture(shadowMap, q + vec3(t, t, -0.0006)) + texture(shadowMap, q + vec3(-t, t, -0.0006)) + texture(shadowMap, q + vec3(t, -t, -0.0006)) + texture(shadowMap, q + vec3(-t, -t, -0.0006));
  return mix(s * 0.25, 1.0, smoothstep(0.8, 1.0, edge));
}
#else
float sunAt(vec4 at) { return 1.0; }
#endif`;

/** The lights acts' own models see: the same key, a low rim from the far cap and a plum fill. */
export function buildLights(group: THREE.Group) {
  const sun = new THREE.DirectionalLight('#fff', 1);
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.06;
  const rim = new THREE.DirectionalLight('#fff', 1);
  rim.position.set(34, 52, -110);
  const fill = new THREE.HemisphereLight('#fff', '#fff', 1);
  group.add(sun, sun.target, rim, rim.target, fill);
  const pale = new THREE.Color();
  const straw = new THREE.Color('#d29a4c');
  const focus = new THREE.Vector3();
  return {
    sun,
    aim(u: AirUniforms, shadow: number, x: number, y: number, z: number) {
      focus.set(x, y, z);
      sun.target.position.copy(focus);
      sun.position
        .copy(u.keyDir.value)
        .multiplyScalar(RADIUS * 0.7)
        .add(focus);
      // Paler than the light on the land, or porcelain would read as terracotta at golden hour.
      sun.color.copy(u.keyColor.value).lerp(pale.setScalar(Math.max(u.keyColor.value.r, u.keyColor.value.b)), 0.42);
      sun.intensity = Math.PI * 1.25;
      rim.color.copy(u.blazeColor.value);
      rim.intensity = Math.PI * 0.62;
      fill.color.copy(u.shadeColor.value).multiplyScalar(1.15).add(u.axisColor.value);
      fill.groundColor.copy(u.shadeColor.value).multiply(straw).add(straw.clone().multiply(u.keyColor.value).multiplyScalar(0.18));
      fill.intensity = Math.PI;
      const on = shadow > 0;
      if (sun.castShadow !== on) sun.castShadow = on;
      const camera = sun.shadow.camera;
      if (on && camera.right !== shadow) {
        camera.left = camera.bottom = -shadow;
        camera.right = camera.top = shadow;
        camera.near = 20;
        camera.far = RADIUS * 1.3;
        camera.updateProjectionMatrix();
      }
      u.shadowOn.value = 0;
    },
  };
}
