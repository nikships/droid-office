import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Owner } from '../../concert/owner';
import { ramp } from '../score';
import { mix, patch } from '../stage/kit';
import { F } from './when';

/** The curve: metres to either side of its middle, how wide its hump is, how tall it gets, its columns, and how far it goes on, ahead and behind. */
export const CURVE = { half: 170, sigma: 62, tall: 150, columns: 21, long: 330 } as const;
const WIDE = (2 * CURVE.half) / CURVE.columns;
/** Lowest the foot of a bar can be seen. */
const DEEP = 260;
/** How round the edges of a bar are. */
const ROUND = 1.3;
/** Of the lamps let into the top of it, from one to the next. */
const LAMPS = 1.55;

const share = (x: number) => Math.exp((-x * x) / (2 * CURVE.sigma ** 2));
/** Up from far below, middle first, and the last of it under their feet. */
const risenAt = (time: number) => 0.84 * ramp(time, F.climb + 0.5, F.most + 0.1) + 0.16 * ramp(time, F.outcome - 0.14, F.outcome + 0.2);
/** Metres it carries on up with everybody on it, and then drops away from under them. */
const liftAt = (time: number) => 17 * ramp(time, F.outcome + 0.1, F.outcome + 1.35) - 150 * Math.max(0, time - F.outcome - 1.4) ** 2;
/** Metres from the middle to where it begins, both ways. It stands before them as a chart, and then the two halves of it come in like waves and meet under their boots. */
const gapAt = (time: number) => mix(172, -ROUND - 0.1, ramp(time, F.likely, F.outcome + 0.1));

export type Chart = { risen: number; lift: number; gap: number };
export const chartAt = (time: number): Chart => ({ risen: risenAt(time), lift: liftAt(time), gap: gapAt(time) });

/** How far one bar of it has come, by how many it is from the middle. */
export const grownGlsl = /* glsl */ `
float curveAt(float x) { return exp(-x * x / ${(2 * CURVE.sigma ** 2).toFixed(1)}); }
float barTop(float bar, float share, float risen, float lift) {
  float k = clamp(risen * 1.3 - abs(bar) * 0.03, 0.0, 1.0);
  k = k * k * (3.0 - 2.0 * k) + 0.05 * sin(k * 3.14159);
  return ${(-CURVE.tall).toFixed(1)} * (1.0 - share * k) - 1.0 - 14.0 * (1.0 - risen) - 60.0 * (1.0 - k) + lift;
}`;
function barTop(bar: number, { risen, lift }: Chart) {
  let k = THREE.MathUtils.clamp(risen * 1.3 - Math.abs(bar) * 0.03, 0, 1);
  k = k * k * (3 - 2 * k) + 0.05 * Math.sin(k * Math.PI);
  return -CURVE.tall * (1 - share(bar * WIDE) * k) - 1 - 14 * (1 - risen) - 60 * (1 - k) + lift;
}

/** Height of its middle bar, with whoever stands on it, who does not come down again with it. */
export const peakAt = (time: number) => barTop(0, { ...chartAt(time), lift: liftAt(Math.min(time, F.outcome + 1.35)) });

/** Height of the bar under a point, or -Infinity where there is none. */
export function chartTop(time: number, x: number, z: number): number {
  if (time < F.climb + 0.5 || time > F.outcome + 2.6) return -Infinity;
  const now = chartAt(time);
  const bar = Math.round(x / WIDE);
  const out = Math.abs(z) - now.gap;
  if (Math.abs(bar) > (CURVE.columns - 1) / 2 || out < 0 || out > CURVE.long) return -Infinity;
  return barTop(bar, now);
}

/** Metres a second that the bar under a point is on its way up. */
export const chartRises = (time: number, x: number, z: number, top: number) => THREE.MathUtils.clamp((chartTop(time + 0.02, x, z) - top) / 0.02, 0, 80);

/** Twenty-one bars each way, enamel in the colour of whoever is on them, with a dance floor let into the top. */
export function buildChart(colors: readonly string[]) {
  const uniforms = {
    uRisen: { value: 0 },
    uLift: { value: 0 },
    uGap: { value: 0 },
    uKick: { value: 0 },
    uBeat: { value: 0 },
    /** Where they last came down on it, and how long ago. */
    uTrod: { value: new THREE.Vector3(0, 0, 99) },
    uFeet: { value: new THREE.Vector3() },
    uDust: { value: new THREE.Color() },
    uHues: { value: colors.map((color) => new THREE.Color(color)) },
  };
  const geometry = mergeVertices(new RoundedBoxGeometry(WIDE * 0.95, DEEP, CURVE.long, 3, ROUND).translate(0, -DEEP / 2, -CURVE.long / 2));
  const material = patch(new THREE.MeshStandardMaterial({ roughness: 0.62, envMapIntensity: 0.35 }), 'flight-chart', uniforms, {
    head: /* glsl */ `
uniform float uRisen, uLift, uGap;
varying vec3 vBar;
varying vec2 vFloor;
varying float vTop;
flat varying int vHue;
${grownGlsl}`,
    vertex: {
      beginnormal_vertex: /* glsl */ `
bool behind = gl_InstanceID >= ${CURVE.columns};
vTop = objectNormal.y;
if (behind) objectNormal.xz = -objectNormal.xz;`,
      begin_vertex: /* glsl */ `
float bar = float(gl_InstanceID % ${CURVE.columns}) - ${((CURVE.columns - 1) / 2).toFixed(1)};
vHue = int(abs(bar) + 0.5) % ${colors.length};
vBar = transformed;
if (behind) transformed.xz = -transformed.xz;
transformed += vec3(bar * ${WIDE.toFixed(4)}, barTop(bar, curveAt(bar * ${WIDE.toFixed(4)}), uRisen, uLift), behind ? uGap : -uGap);
vFloor = transformed.xz;`,
    },
    fragmentHead: /* glsl */ `
uniform float uKick, uBeat;
uniform vec3 uTrod, uFeet, uDust;
uniform vec3 uHues[${colors.length}];
varying vec3 vBar;
varying vec2 vFloor;
varying float vTop;
flat varying int vHue;
float gLamp;
vec3 gCoat;`,
    fragment: {
      color_fragment: /* glsl */ `
gCoat = uHues[vHue];
float top = smoothstep(0.75, 0.9, vTop);
// Cream tiles with a round lamp in each. From far off that is only a tone.
vec2 cell = vec2(vBar.x, vBar.z) / ${LAMPS.toFixed(2)};
vec2 wide1 = fwidth(cell);
float blur = max(wide1.x, wide1.y);
vec2 in1 = abs(fract(cell) - 0.5);
float r = length(in1);
float plain = smoothstep(0.35, 1.1, blur);
float lens = mix(smoothstep(0.33 + blur, 0.33, r), 0.34, plain);
float brass = mix(smoothstep(0.045 + blur, 0.045, abs(r - 0.365)), 0.2, plain);
float seam = mix(smoothstep(0.5 - 0.03 - blur, 0.5 - 0.02, max(in1.x, in1.y)), 0.06, plain);
// The beat runs along it towards the middle, and out from their boots.
float runs = pow(0.5 + 0.5 * sin(abs(vFloor.y) * 0.075 + uBeat * 3.14159), 6.0);
float ring = exp(-pow((distance(vFloor, uTrod.xy) - uTrod.z * 26.0) / 2.6, 2.0)) * max(0.0, 1.0 - uTrod.z / 1.7);
float near = exp(-dot(vFloor - uFeet.xz, vFloor - uFeet.xz) / 9.0);
gLamp = top * lens * (0.12 + 0.5 * runs + 0.45 * uKick + 2.2 * ring + 1.3 * near);
vec3 tile = mix(mix(vec3(0.42, 0.33, 0.23), gCoat, 0.4), vec3(0.2, 0.13, 0.08), seam);
vec3 floor1 = mix(mix(tile, vec3(0.5, 0.27, 0.07), brass), gCoat * 0.5, lens);
float rule = abs(fract(vBar.y / 12.0 + 0.5) - 0.5) * 12.0;
vec3 wall = gCoat * (1.0 - 0.4 * smoothstep(0.34, 0.18, rule) * step(vBar.y, -2.0)) * 0.72;
diffuseColor.rgb = mix(wall, floor1, top);`,
      emissivemap_fragment: /* glsl */ `
float rim = smoothstep(${(WIDE * 0.475 - 1.5).toFixed(3)}, ${(WIDE * 0.475 - 0.5).toFixed(3)}, abs(vBar.x)) * smoothstep(-2.4, -0.6, vBar.y);
totalEmissiveRadiance += gCoat * (0.05 + gLamp * 1.1 + rim * (0.3 + 0.7 * uKick)) + vec3(1.0, 0.8, 0.5) * gLamp * 0.12;`,
      // Its feet are lost in the haze over the land.
      fog_fragment: 'gl_FragColor.rgb = mix(gl_FragColor.rgb, uDust, smoothstep(-110.0, -225.0, vBar.y));',
    },
  });
  const mesh = new THREE.InstancedMesh(geometry, material, CURVE.columns * 2);
  const still = new THREE.Matrix4();
  for (let i = 0; i < mesh.count; i++) mesh.setMatrixAt(i, still);
  mesh.frustumCulled = false;
  return {
    mesh,
    update(time: number, beat: number, kick: number, { at, deeds }: Owner, dust: THREE.Color) {
      mesh.visible = time > F.climb + 0.4 && time < F.outcome + 3;
      const { risen, lift, gap } = chartAt(time);
      uniforms.uRisen.value = risen;
      uniforms.uLift.value = lift;
      uniforms.uGap.value = gap;
      uniforms.uKick.value = kick;
      uniforms.uBeat.value = beat;
      uniforms.uFeet.value.copy(at);
      uniforms.uDust.value.copy(dust);
      const trod = deeds.log.findLast(({ kind, what }) => (kind === 'perch' || kind === 'kick') && what === 'chart');
      if (trod) uniforms.uTrod.value.set(trod.at.x, trod.at.z, time - trod.time);
      else uniforms.uTrod.value.set(0, 0, 99);
    },
  };
}
