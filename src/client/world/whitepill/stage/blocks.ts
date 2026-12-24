import * as THREE from 'three';
import { PALETTE } from '../act';
import { HEAVE, HEAVE_GLSL } from '../colony/heave';
import { patch } from './kit';

/** Metres each block reaches below the land, so no ring ever shows its foot. */
const ROOT = 4;

/** The earth under the blocks of field that a `heave` lifts. The wheat and the crowd on top come along by themselves. */
export function buildBlocks({ count, width, depth, z }: { count: number; width: number; depth: number; z: number }) {
  const pulse = { value: 0 };
  const material = patch(
    new THREE.MeshPhysicalMaterial({ roughness: 0.4, clearcoat: 0.5, clearcoatRoughness: 0.3 }),
    'blocks',
    { ...HEAVE, uPulse: pulse },
    {
      head: `${HEAVE_GLSL}\nvarying float vDown, vTopside;`,
      vertex: {
        begin_vertex: /* glsl */ `
float top = heaveHeights[gl_InstanceID] + ringsAt((instanceMatrix * vec4(position, 1.0)).xz);
transformed.y = position.y > -0.5 ? top : -${ROOT.toFixed(1)};
vDown = top - transformed.y;
vTopside = normal.y;`,
      },
      fragmentHead: 'uniform float uPulse;\nvarying float vDown, vTopside;',
      fragment: {
        color_fragment: /* glsl */ `
float soil = max(step(0.5, vTopside), 1.0 - smoothstep(0.3, 0.4, vDown));
diffuseColor.rgb *= 1.0 - 0.16 * step(0.5, fract((vDown - 0.9) / 4.0));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.085, 0.03), soil);`,
        emissivemap_fragment: /* glsl */ `
float rim = smoothstep(0.42, 0.5, vDown) * (1.0 - smoothstep(0.72, 0.8, vDown)) * (1.0 - step(0.5, vTopside));
totalEmissiveRadiance += vec3(1.0, 0.62, 0.16) * rim * (0.9 + 2.2 * uPulse);`,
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
    update(heights: readonly number[], kick: number) {
      mesh.visible = heights.some((height) => height > 0.02);
      pulse.value = kick;
    },
  };
}
