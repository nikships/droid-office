import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ramp } from '../score';
import { mix, patch } from '../stage/kit';
import { F } from './when';

/** The curve: metres to either side of its middle, how wide its hump is, how tall it gets, its columns, and how far it goes on ahead. */
export const CURVE = { half: 170, sigma: 62, tall: 150, columns: 21, long: 330 } as const;
const WIDE = (2 * CURVE.half) / CURVE.columns;
/** Lowest the foot of a bar can be seen. */
const DEEP = 260;

const share = (x: number) => Math.exp((-x * x) / (2 * CURVE.sigma ** 2));
/** Up from far below in front of them, middle first, and the last of it under their feet. */
const risenAt = (time: number) => 0.84 * ramp(time, F.most - 0.75, F.likely - 0.15) + 0.16 * ramp(time, F.outcome - 0.14, F.outcome + 0.2);
/** Metres it carries on up with everybody on it, and then drops away from under them. */
const liftAt = (time: number) => 17 * ramp(time, F.outcome + 0.1, F.outcome + 1.35) - 150 * Math.max(0, time - F.outcome - 1.4) ** 2;
/** Where the near end of it is. It stands in front of them as a chart, and then comes in under them like a wave. */
const nearAt = (time: number) => mix(-172, 90, ramp(time, F.likely - 0.1, F.outcome + 0.1));

export type Chart = { risen: number; lift: number; near: number };
export const chartAt = (time: number): Chart => ({ risen: risenAt(time), lift: liftAt(time), near: nearAt(time) });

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

/** Height of the bar under a point, or -Infinity where there is none. */
export function chartTop(time: number, x: number, z: number): number {
  if (time < F.most - 0.2 || time > F.outcome + 2.6) return -Infinity;
  const now = chartAt(time);
  const bar = Math.round(x / WIDE);
  if (Math.abs(bar) > (CURVE.columns - 1) / 2 || z > now.near || z < now.near - CURVE.long) return -Infinity;
  return barTop(bar, now);
}

/** Twenty-one bars in enamel, and light running along them. */
export function buildChart() {
  const uniforms = { uRisen: { value: 0 }, uLift: { value: 0 }, uNear: { value: 0 }, uKick: { value: 0 }, uTime: { value: 0 } };
  const geometry = mergeVertices(new RoundedBoxGeometry(WIDE * 0.94, DEEP, CURVE.long, 3, 1.3).translate(0, -DEEP / 2, -CURVE.long / 2));
  const material = patch(new THREE.MeshPhysicalMaterial({ roughness: 0.55, clearcoat: 0.3, clearcoatRoughness: 0.3, envMapIntensity: 0.55, transparent: true }), 'flight-chart', uniforms, {
    head: /* glsl */ `
uniform float uRisen, uLift, uNear;
varying vec3 vBar;
varying float vShare;
${grownGlsl}`,
    vertex: {
      begin_vertex: /* glsl */ `
float bar = float(gl_InstanceID) - ${((CURVE.columns - 1) / 2).toFixed(1)};
vShare = curveAt(bar * ${WIDE.toFixed(4)});
vBar = transformed;
transformed += vec3(bar * ${WIDE.toFixed(4)}, barTop(bar, vShare, uRisen, uLift), uNear);`,
    },
    fragmentHead: /* glsl */ `
uniform float uKick, uTime;
varying vec3 vBar;
varying float vShare;`,
    fragment: {
      color_fragment: /* glsl */ `
vec3 tail = vec3(0.004, 0.12, 0.24), side1 = vec3(0.72, 0.24, 0.012), peak = vec3(0.5, 0.012, 0.012);
diffuseColor.rgb = vShare < 0.4 ? mix(tail, side1, smoothstep(0.05, 0.4, vShare)) : mix(side1, peak, smoothstep(0.4, 0.95, vShare));
diffuseColor.a = smoothstep(-235.0, -120.0, vBar.y);
float rule = abs(fract(vBar.y / 12.0 + 0.5) - 0.5) * 12.0;
diffuseColor.rgb *= 1.0 - 0.35 * smoothstep(0.32, 0.18, rule) * step(vBar.y, -2.0);`,
      emissivemap_fragment: /* glsl */ `
float rim = smoothstep(${(WIDE * 0.47 - 1.6).toFixed(3)}, ${(WIDE * 0.47 - 0.4).toFixed(3)}, abs(vBar.x)) * smoothstep(-2.4, -0.6, vBar.y);
float runs = exp(-pow(fract(-vBar.z / 110.0 - uTime * 1.05) * 6.0, 2.0));
totalEmissiveRadiance += diffuseColor.rgb * (0.12 + rim * (0.8 + 2.2 * uKick + 3.0 * runs));`,
    },
  });
  const mesh = new THREE.InstancedMesh(geometry, material, CURVE.columns);
  const still = new THREE.Matrix4();
  for (let i = 0; i < CURVE.columns; i++) mesh.setMatrixAt(i, still);
  mesh.frustumCulled = false;
  return {
    mesh,
    update(time: number, kick: number) {
      mesh.visible = time > F.climb + 0.4 && time < F.outcome + 3;
      const { risen, lift, near } = chartAt(time);
      uniforms.uRisen.value = risen;
      uniforms.uLift.value = lift;
      uniforms.uNear.value = near;
      uniforms.uKick.value = kick;
      uniforms.uTime.value = time;
    },
  };
}
