import * as THREE from 'three';
import { PALETTE } from '../act';
import { HEAVE, HEAVE_GLSL, MAX_RINGS } from '../colony/heave';
import type { Cue } from '../score';
import { patch } from './kit';

/** Metres each block reaches below the land, so no ring ever shows its foot. */
const ROOT = 4;
/** Metres across one of the pads on top. A block's edge has to fall between two of them. */
const PAD = 3;

/** Which pad is at x, z. */
export const padAt = (x: number, z: number) => `${Math.floor(x / PAD)},${Math.floor(z / PAD)}`;

/**
 * The blocks of field that a `heave` lifts. The wheat and the crowd on top come along by themselves. Their tops are a
 * step sequencer: the rings light the pads they run through, and so does whoever stands on one.
 */
export function buildBlocks({ count, width, depth, z }: { count: number; width: number; depth: number; z: number }) {
  const pulse = { value: 0 };
  const step = { value: 0 };
  const foot = { value: new THREE.Vector3() };
  const material = patch(
    new THREE.MeshPhysicalMaterial({ roughness: 0.4, clearcoat: 0.5, clearcoatRoughness: 0.3 }),
    'blocks',
    { ...HEAVE, uPulse: pulse, uStep: step, uFoot: foot },
    {
      head: `${HEAVE_GLSL}\nvarying float vDown, vTopside;\nvarying vec2 vField;`,
      vertex: {
        begin_vertex: /* glsl */ `
float top = heaveHeights[gl_InstanceID] + ringsAt((instanceMatrix * vec4(position, 1.0)).xz);
transformed.y = position.y > -0.5 ? top : -${ROOT.toFixed(1)};
vDown = top - transformed.y;
vTopside = normal.y;
vField = (instanceMatrix * vec4(position, 1.0)).xz;`,
      },
      fragmentHead: /* glsl */ `
uniform float uPulse, uStep;
uniform vec3 uFoot;
uniform vec4 heaveFrom;
uniform vec2 heaveRings[${MAX_RINGS}];
varying float vDown, vTopside;
varying vec2 vField;
float chance(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`,
      fragment: {
        color_fragment: /* glsl */ `
float topside = step(0.5, vTopside);
vec2 cell = vField / ${PAD.toFixed(1)};
vec2 corner = max(abs(fract(cell) - 0.5) - 0.32, 0.0);
float edge = length(corner) - 0.1;
float soft = max(fwidth(cell.x), fwidth(cell.y)) + 0.004;
float pad = topside * (1.0 - smoothstep(-soft, soft, edge));
float soil = max(topside - pad, (1.0 - topside) * (1.0 - smoothstep(0.3, 0.4, vDown)));
diffuseColor.rgb *= 1.0 - 0.16 * step(0.5, fract((vDown - 0.9) / 4.0));
vec3 lamp = diffuseColor.rgb;
diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.93 * pad), vec3(0.03, 0.013, 0.016), soil);`,
        roughnessmap_fragment: 'roughnessFactor = mix(roughnessFactor, 0.75, topside);',
        lights_physical_fragment: 'material.clearcoat *= 1.0 - topside;',
        emissivemap_fragment: /* glsl */ `
float rim = smoothstep(0.42, 0.5, vDown) * (1.0 - smoothstep(0.72, 0.8, vDown)) * (1.0 - step(0.5, vTopside));
totalEmissiveRadiance += vec3(1.0, 0.62, 0.16) * rim * (0.9 + 2.2 * uPulse);
float lit = 0.55 * step(0.86, chance(floor(cell) + mod(uStep, 8.0)));
for (int i = 0; i < 3; i++) {
  float off = (distance((floor(cell) + 0.5) * ${PAD.toFixed(1)}, heaveFrom.xy) - heaveRings[i].x) / 4.0;
  lit += exp(-off * off) * step(0.01, heaveRings[i].y);
}
vec2 under = floor(uFoot.xy / ${PAD.toFixed(1)}) - floor(cell);
lit = max(min(lit, 1.0), uFoot.z * step(dot(under, under), 0.1));
totalEmissiveRadiance += mix(lamp, vec3(1.0, 0.5, 0.12), 0.25) * pad * lit * 1.3;`,
      },
    },
  );
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(width * 0.985, 1, depth, 3, 1, 32).translate(0, -0.5, z), material, count);
  mesh.frustumCulled = false;
  mesh.visible = false;
  const middle = (count - 1) / 2;
  const at = new THREE.Matrix4();
  const tone = new THREE.Color();
  const tones = [PALETTE.white, PALETTE.wheat, PALETTE.poppy, PALETTE.cream];
  for (let i = 0; i < count; i++) {
    mesh.setMatrixAt(i, at.makeTranslation((i - middle) * width, 0, 0));
    mesh.setColorAt(i, tone.set(tones[Math.abs(i - middle) % tones.length]));
  }
  return {
    mesh,
    /** `standing` is where the owner has their feet on them, if they do. */
    update(heights: readonly number[], { kick, beat }: Cue, standing: THREE.Vector3 | null) {
      mesh.visible = heights.some((height) => height > 0.02);
      pulse.value = kick;
      step.value = Math.floor(beat * 2);
      foot.value.set(standing?.x ?? 0, standing?.z ?? 0, standing ? 1 : 0);
    },
  };
}
