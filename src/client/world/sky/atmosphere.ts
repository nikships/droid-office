import * as THREE from 'three';
import type { SkyState, Weather } from '../../../shared/protocol';
import type { NightParts } from '../outside';
import { BUILDING_BOUNDS, skyUniforms } from './shaders';
export const DEG = Math.PI / 180;
export const lerp = THREE.MathUtils.lerp;
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const rand = (a: number, b: number) => a + Math.random() * (b - a);
export const ease = (x: number, to: number, dt: number, secs: number) => x + (to - x) * (1 - Math.exp(-dt / secs));
const LABEL: Record<Weather, string> = { clear: 'Clear', cloudy: 'Cloudy', rain: 'Rain', storm: 'Thunderstorm', snow: 'Snow', fog: 'Fog' };
const ICON: Record<Weather, string> = { clear: '☀️', cloudy: '☁️', rain: '🌧️', storm: '⛈️', snow: '🌨️', fog: '🌫️' };
export function describeSky(s: SkyState, now = Date.now()): string {
  const icon = s.weather === 'clear' ? '🌙' : ICON[s.weather];
  const time = new Date(now + s.utcOffset * 60_000).toLocaleTimeString([], { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' });
  const where = s.city ? ` · ${s.city}${s.temp !== undefined ? `, ${s.temp} °C` : ''}` : '';
  return `${icon} ${LABEL[s.weather]} · ${time} office time${where}`;
}
export const SKY_COLORS = {
  night: new THREE.Color('#493e59'),
  greyNight: new THREE.Color('#2a3649'),
  fogNight: new THREE.Color('#454c5d'),
  flash: new THREE.Color('#e4e9ff'),
  moon: new THREE.Color('#9aa4c4'),
  hemiSkyNight: new THREE.Color('#33353f'),
  hemiGroundNight: new THREE.Color('#161616'),
  ambientNight: new THREE.Color('#56586a'),
  officeNight: new THREE.Color('#383a46'),
  garage: new THREE.Color('#3a3c42'),
  screen: new THREE.Color('#ee6018'),
};
export const NIGHT = { moon: 0.18, hemi: 0.3, ambient: 0.1, office: 1.6, garage: 1.4 } as const;
export const CLEAR_NIGHT = { moon: NIGHT.moon, hemi: NIGHT.hemi, ambient: NIGHT.ambient } as const;
export const MOON_AT = { el: 35 * DEG, az: 200 * DEG } as const;
export const INDOOR_HANDS = 0.4;
export const FULL_DAY = 1.5 + 0.5 + 0.6 * 2.2;
export const skyward = (el: number, az: number, out: THREE.Vector3) => out.set(Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az));
export const shelteredBounds = (x: number, z: number) => x > BUILDING_BOUNDS.minX - 0.05 && x < BUILDING_BOUNDS.maxX + 0.05 && z > BUILDING_BOUNDS.minZ - 0.05 && z < BUILDING_BOUNDS.maxZ + 0.05;
export function withBaselineOfficeFill(overhead: number, fn: () => void): void {
  const savedOffice = skyUniforms.skyOffice.value.clone();
  const savedScreenCount = skyUniforms.skyScreenCount.value;
  void (skyUniforms.skyOffice.value.copy(SKY_COLORS.officeNight).multiplyScalar(NIGHT.office * clamp01(overhead)), (skyUniforms.skyScreenCount.value = 0));
  try {
    fn();
  } finally {
    void (skyUniforms.skyOffice.value.copy(savedOffice), (skyUniforms.skyScreenCount.value = savedScreenCount));
  }
}
export function blobTexture(inner: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  void (grad.addColorStop(0, 'rgba(255,255,255,1)'), grad.addColorStop(inner, 'rgba(255,255,255,0.35)'), grad.addColorStop(1, 'rgba(255,255,255,0)'), (g.fillStyle = grad), g.fillRect(0, 0, 64, 64));
  return new THREE.CanvasTexture(c);
}
export function buildCelestialDome(horizon: THREE.Color) {
  let seed = 2187;
  const noise = new THREE.DataTexture(
    Uint8Array.from({ length: 128 * 128 }, () => (seed = (seed * 16807) % 2147483647) & 255),
    128,
    128,
    THREE.RedFormat,
  );
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  noise.minFilter = noise.magFilter = THREE.LinearFilter;
  noise.needsUpdate = true;
  const weather = new THREE.Vector4();
  const material = new THREE.ShaderMaterial({
    uniforms: { horizon: { value: horizon }, weather: { value: weather }, grain: { value: noise }, moon: { value: skyward(MOON_AT.el, MOON_AT.az, new THREE.Vector3()) } },
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 ray;
      void main() {
        ray = position;
        vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = clip.xyww;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 ray;
      uniform vec3 horizon, moon;
      uniform vec4 weather;
      uniform sampler2D grain;
      float turbulence(vec2 p) {
        mat2 rot = mat2(1.77, 1.23, -1.23, 1.77);
        float f = 0.52 * texture2D(grain, p).r;
        p = rot * p;
        f += 0.26 * texture2D(grain, p).r;
        p = rot * p;
        f += 0.14 * texture2D(grain, p).r;
        return f + 0.08 * texture2D(grain, rot * p).r;
      }
      void main() {
        vec3 d = normalize(ray);
        float h = max(0.0, d.y);
        float cover = weather.x;
        float clear = 1.0 - cover;
        float r = length(d - moon);
        vec3 high = mix(vec3(0.003,0.007,0.026), vec3(0.016,0.022,0.041), cover);
        vec3 sky = mix(high, horizon, exp(-h * 5.2));
        sky += vec3(0.002,0.017,0.055) * clear * exp(-abs(h - 0.26) * 4.0);
        sky += vec3(0.12,0.05,0.022) * clear * exp(-h * 13.0) * (0.5 + 0.5 * d.z);
        vec2 star = d.xz / (1.0 + h) * 135.0;
        float bright = texture2D(grain, (floor(star) + 0.5) / 128.0).r;
        float radius = length(fract(star) - 0.5);
        sky += vec3(0.68,0.81,1.0) * smoothstep(0.971,1.0,bright) * exp(-radius * 22.0) * smoothstep(0.08,0.32,h) * clear;
        vec3 halo = vec3(0.48,0.68,1.0) * (0.17 * exp(-r * 6.0) + 0.48 * exp(-r * 45.0));
        sky += clear * halo;
        if (r < 0.032) {
          float maria = turbulence((d.xy - moon.xy) * 0.74);
          vec3 disc = vec3(1.0,0.96,0.87) * (1.15 - 0.32 * smoothstep(0.35,0.65,maria));
          sky = mix(sky,disc,clear * (1.0 - smoothstep(0.028,0.030,r)));
        }
        vec2 p = d.xz / (h + 0.085) * vec2(0.028,0.051) + weather.w * vec2(0.00055,0.00019);
        float density = turbulence(p) + 0.56 * cover;
        float cloud = smoothstep(0.57,0.79,density) * smoothstep(0.0,0.16,h);
        vec3 edge = vec3(0.067,0.082,0.137) + halo * 1.7 + vec3(0.09,0.031,0.019) * exp(-h * 4.0);
        vec3 cloudColor = mix(edge, vec3(0.016,0.024,0.05), smoothstep(0.6,0.94,density));
        sky = mix(sky, cloudColor, cloud * 0.85) + weather.z * (0.27 + 0.6 * cloud);
        gl_FragColor = vec4(mix(sky, horizon, weather.y), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  material.userData.outlineParameters = { visible: false };
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), material);
  dome.frustumCulled = false;
  dome.renderOrder = 1000;
  dome.raycast = () => {};
  return { dome, weather };
}
export function buildLampHalos(night: NightParts, scene: THREE.Scene, groundHalos: THREE.Group): THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>[] {
  const halos: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>[] = [];
  const halo = blobTexture(0.25);
  const bySize = new Map<string, { size: number; ground: boolean; pos: number[]; col: number[] }>();
  for (const h of night.halos) {
    const key = `${h.size}|${!!h.ground}`;
    let set = bySize.get(key);
    if (!set) bySize.set(key, (set = { size: h.size, ground: !!h.ground, pos: [], col: [] }));
    set.pos.push(h.at.x, h.at.y, h.at.z);
    const c = new THREE.Color(h.color);
    set.col.push(c.r, c.g, c.b);
  }
  for (const { size, ground, pos, col } of bySize.values()) {
    const geo = new THREE.BufferGeometry();
    void (geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)), geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)));
    const p = new THREE.Points(geo, new THREE.PointsMaterial({ size, map: halo, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    void ((p.visible = false), halos.push(p), (ground ? groundHalos : scene).add(p));
  }
  return halos;
}
