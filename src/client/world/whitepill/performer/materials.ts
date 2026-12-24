import * as THREE from 'three';
import { EYE_GLAZE, EYE_GLASS, EYE_LIGHT, EYES, eyeUniforms, type EyeUniforms } from './face';

/** A small golden-hour sky with two soft boxes. The renderer filters it into reflections the first time it is used. */
function studio(): THREE.DataTexture {
  const w = 128;
  const h = 64;
  const data = new Uint16Array(w * h * 4);
  const c = new THREE.Color();
  const top = new THREE.Color('#5aa6d6');
  const haze = new THREE.Color('#ffe6bf');
  const field = new THREE.Color('#b5762c');
  const deep = new THREE.Color('#4a2a22');
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      // Row 0 is straight down. Longitude 0.25 of the way across is +z, the way the headliner faces.
      const up = ((j + 0.5) / h - 0.5) * Math.PI;
      const around = ((i + 0.5) / w - 0.5) * Math.PI * 2;
      const s = Math.sin(up);
      if (s > 0)
        c.copy(haze)
          .lerp(top, Math.min(1, s * 1.7) ** 0.65)
          .multiplyScalar(0.95);
      else
        c.copy(field)
          .lerp(deep, Math.min(1, -s * 1.6))
          .multiplyScalar(0.62);
      const box = (a: number, e: number, wide: number, tall: number) => {
        const d = Math.atan2(Math.sin(around - a), Math.cos(around - a));
        const f = Math.max(Math.abs(d) / wide, Math.abs(up - e) / tall);
        return 1 - THREE.MathUtils.smoothstep(f, 0.75, 1);
      };
      const key = box(Math.PI * 0.72, 0.62, 0.42, 0.36) * 9;
      const rim = box(-0.25, 0.5, 0.2, 0.75) * 4.5;
      data.set([c.r + key + rim * 0.75, c.g + key * 0.84 + rim * 0.9, c.b + key * 0.62 + rim, 1].map(THREE.DataUtils.toHalfFloat), (j * w + i) * 4);
    }
  const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.RepeatWrapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Glaze and satin pass a little warm light around their edges instead of going grey. */
const THROUGH = /* glsl */ `
float through = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.5);
outgoingLight += diffuseColor.rgb * vec3(1.0, 0.5, 0.3) * through * 0.16 * (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse);
#include <opaque_fragment>`;

function translucent(material: THREE.MeshStandardMaterial, eyes?: EyeUniforms) {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', THROUGH);
    if (!eyes) return;
    Object.assign(shader.uniforms, eyes);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vShell;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvShell = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${EYES}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${EYE_GLAZE}`)
      .replace('#include <emissivemap_fragment>', EYE_LIGHT)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${EYE_GLASS}`);
  };
  material.customProgramCacheKey = () => (eyes ? 'whitepill-head' : 'whitepill-glaze');
}

export function buildMaterials() {
  const envMap = studio();
  const eyes = eyeUniforms();
  const paint = { vertexColors: true, envMap } as const;
  // White sits below paper white so that sunlight still models it.
  const glaze = { ...paint, color: '#e9e4dc', clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 0.6 } as const;
  const porcelain = new THREE.MeshPhysicalMaterial({ ...glaze, roughness: 0.36 });
  translucent(porcelain);
  const head = new THREE.MeshPhysicalMaterial({ ...glaze, roughness: 0.3 });
  translucent(head, eyes);
  const seam = new THREE.MeshStandardMaterial({ color: '#ee6018', emissive: '#ff5410', roughness: 0.4, envMap, envMapIntensity: 0.4 });
  const joint = new THREE.MeshStandardMaterial({ ...paint, roughness: 0.34, metalness: 0.55, envMapIntensity: 0.95 });
  const cloth = new THREE.MeshStandardMaterial({ ...paint, roughness: 0.62, envMapIntensity: 0.65 });
  translucent(cloth);
  const glyph = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ee6018').multiplyScalar(1.6) });
  const pill = new THREE.MeshPhysicalMaterial({ color: '#f6f2ea', envMap, envMapIntensity: 0.6, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.04, emissive: '#fff6ea', emissiveIntensity: 0.16 });
  return { envMap, eyes, seam, byName: { porcelain, head, seam, joint, cloth } as Record<string, THREE.MeshStandardMaterial>, glyph, pill };
}
export type Materials = ReturnType<typeof buildMaterials>;
