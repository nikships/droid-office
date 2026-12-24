import * as THREE from 'three';
import { GLASS, noiseTexture, PLACE, skyUniforms } from './globe';
import { breathe } from '../../concert/turns';

/** A product photographer's studio in 2001: a white sweep, one wide window overhead, a strip each side and cool blue corners. */
function studio(): THREE.DataTexture {
  const w = 256;
  const h = 128;
  const data = new Uint16Array(w * h * 4);
  const c = new THREE.Color();
  const zenith = new THREE.Color('#3f78c8');
  const horizon = new THREE.Color('#dcebff');
  const sweep = new THREE.Color('#eef0f4');
  const under = new THREE.Color('#8d96a8');
  const { smoothstep } = THREE.MathUtils;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      // Row 0 is straight down and the middle column is +x. Longitude counts from +z, the way the headliner faces.
      const up = ((j + 0.5) / h - 0.5) * Math.PI;
      const around = Math.PI * (1.5 - (2 * (i + 0.5)) / w);
      const s = Math.sin(up);
      if (s > 0)
        c.copy(horizon)
          .lerp(zenith, s ** 0.55)
          .multiplyScalar(0.55);
      else
        c.copy(sweep)
          .lerp(under, Math.min(1, -s * 1.5))
          .multiplyScalar(0.72);
      const box = (a: number, e: number, wide: number, tall: number, soft = 0.12) => {
        const d = Math.abs(Math.atan2(Math.sin(around - a), Math.cos(around - a))) / wide;
        const f = (d ** 6 + (Math.abs(up - e) / tall) ** 6) ** (1 / 6);
        return 1 - smoothstep(f, 1 - soft, 1 + soft);
      };
      const key = box(0.72, 0.78, 0.55, 0.3) * 6;
      const left = box(-1.15, 0.2, 0.1, 0.7) * 2.2;
      const rim = box(Math.PI - 0.5, 0.45, 0.34, 0.5) * 2;
      const other = box(Math.PI + 0.9, 0.2, 0.16, 0.7) * 1.3;
      const light = key + left + rim + other;
      data.set([c.r + light, c.g + key * 0.97 + left * 1.02 + rim * 0.98 + other, c.b + key * 0.92 + left * 1.08 + rim + other * 1.1, 1].map(THREE.DataUtils.toHalfFloat), (j * w + i) * 4);
    }
  const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.RepeatWrapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Light that arrives behind thin plastic comes out of the front of it, deeper in colour. */
export const CANDY_LIGHT = /* glsl */ `
#include <lights_physical_pars_fragment>
uniform vec3 candyDeep;
uniform float thin;
void RE_Direct_Candy(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
  RE_Direct_Physical(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  float facing = dot(geometryNormal, directLight.direction);
  float through = saturate(-facing) * 0.65 + 0.35 * saturate(1.0 - abs(facing));
  through += 1.4 * pow(saturate(dot(geometryViewDir, -normalize(directLight.direction + geometryNormal * 0.35))), 4.0);
  reflectedLight.directDiffuse += directLight.color * candyDeep * through * thin;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Candy`;
export const REST = ['#include <common>', '#include <common>\nvarying vec3 vRest;'] as const;
export const REST_AT = ['#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;'] as const;

const candyUniforms = () => ({
  candyDeep: { value: new THREE.Color('#ff7410') },
  thin: { value: 0.3 },
  /** Lit from inside, for shots where the headliner itself is the lamp. */
  glow: { value: 0 },
  room: { value: 1 },
});

/** Textures and the studio, shared by every headliner on stage. */
export async function buildFinish() {
  const envMap = studio();
  await breathe();
  const grain = noiseTexture();
  return {
    envMap,
    grain,
    dispose() {
      envMap.dispose();
      grain.dispose();
    },
  };
}
export type Finish = Awaited<ReturnType<typeof buildFinish>>;

export function buildMaterials({ envMap, grain }: Finish) {
  const candy = candyUniforms();
  const sky = skyUniforms();
  const paint = { vertexColors: true, envMap } as const;

  /** The outside of the shell. What shows through it is really behind it. */
  const shell = new THREE.MeshPhysicalMaterial({ ...paint, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 0.5, specularIntensity: 0.55, transparent: true, premultipliedAlpha: true });
  shell.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, candy);
    shader.vertexShader = shader.vertexShader.replace(...REST).replace(...REST_AT);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest;\nuniform float glow, room;')
      .replace('#include <lights_physical_pars_fragment>', CANDY_LIGHT)
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        float edge = 1.0 - saturate(dot(normal, normalize(vViewPosition)));
        // Fine ribs moulded into the inside of the plastic. They fade before they could shimmer.
        float pitch = vRest.y / 0.0135;
        float rib = 0.5 + 0.5 * cos(6.2831853 * pitch);
        rib = mix(rib, 0.5, smoothstep(0.25, 0.6, fwidth(pitch)));
        float body = mix(0.46, 0.98, pow(edge, 1.1)) + 0.11 * (rib - 0.5);
        // From far off the works would only grey the orange.
        body = mix(body, 0.98, smoothstep(0.006, 0.03, fwidth(vRest.y)));
        vec3 lit = totalDiffuse * (0.92 + 0.16 * rib) + candyDeep * glow * (0.7 + 1.6 * edge);
        lit = mix(lit, lit * vec3(0.95, 0.66, 0.45), pow(edge, 3.0));
        // Thick plastic keeps its colour to the very edge, so the reflections there are held back.
        vec3 shine = max(outgoingLight - totalDiffuse - totalEmissiveRadiance, vec3(0.0)) * mix(0.9, 0.22, smoothstep(0.25, 0.85, edge));
        gl_FragColor = vec4(lit * body * 0.8 + shine, saturate(body));`,
      )
      .replace('#include <premultiplied_alpha_fragment>', '');
  };
  shell.customProgramCacheKey = () => 'bliss-shell';

  /** The far inside of the same shell, glowing with whatever light comes through from behind. */
  const wall = new THREE.MeshPhysicalMaterial({ ...paint, color: '#d68b3c', side: THREE.BackSide, roughness: 0.5, envMapIntensity: 0.4 });
  wall.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, candy);
    shader.vertexShader = shader.vertexShader.replace(...REST).replace(...REST_AT);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest;\nuniform float glow, room;')
      .replace('#include <lights_physical_pars_fragment>', CANDY_LIGHT)
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        float pitch = vRest.y / 0.021;
        float rib = smoothstep(0.35, 0.95, 0.5 + 0.5 * cos(6.2831853 * pitch)) * (1.0 - smoothstep(0.25, 0.6, fwidth(pitch)));
        outgoingLight *= 0.78 + 0.5 * rib;
        outgoingLight += candyDeep * (0.05 * room + 0.9 * glow);
        #include <opaque_fragment>`,
      );
  };
  wall.customProgramCacheKey = () => 'bliss-wall';

  /** Everything inside is seen by orange light. */
  const guts = new THREE.MeshStandardMaterial({ ...paint, color: '#c9b8a4', roughness: 0.42, side: THREE.DoubleSide, envMapIntensity: 0.5 });
  const silver = new THREE.MeshPhysicalMaterial({ ...paint, color: new THREE.Color().setScalar(1.25), roughness: 0.26, metalness: 1, envMapIntensity: 1.05 });
  silver.onBeforeCompile = (shader) => {
    shader.uniforms.grain = { value: grain };
    shader.vertexShader = shader.vertexShader.replace(...REST).replace(...REST_AT);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vRest;\nuniform sampler2D grain;').replace(
      '#include <roughnessmap_fragment>',
      /* glsl */ `
      #include <roughnessmap_fragment>
      // Brushed round its axis: long scratches across, close together up and down.
      float scratch = texture2D(grain, vec2(atan(vRest.x, vRest.z) * 0.35, vRest.y * 26.0)).r - 0.5;
      roughnessFactor = clamp(roughnessFactor + scratch * 0.55, 0.12, 0.7);
      diffuseColor.rgb *= 1.0 + scratch * 0.28;`,
    );
  };
  silver.customProgramCacheKey = () => 'bliss-silver';
  const rubber = new THREE.MeshPhysicalMaterial({ ...paint, color: '#e9e7df', roughness: 0.5, envMapIntensity: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.4 });
  const lamp = new THREE.MeshStandardMaterial({ color: '#f2fff0', emissive: '#e9ffe6', emissiveIntensity: 1, roughness: 0.4, envMap, envMapIntensity: 0.5 });

  const globe = new THREE.MeshPhysicalMaterial({ color: '#000000', envMap, roughness: 0.02, metalness: 0, ior: 1.52, envMapIntensity: 0.75, specularIntensity: 1 });
  globe.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sky, { grain: { value: grain } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 intoGlobe;\nvarying vec3 vGlobe;\nvarying vec3 vGlobeEye;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvGlobe = (intoGlobe * modelMatrix * vec4(transformed, 1.0)).xyz;\nvGlobeEye = (intoGlobe * vec4(cameraPosition, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vGlobe;\nvarying vec3 vGlobeEye;\n${PLACE}`).replace('#include <emissivemap_fragment>', GLASS);
  };
  globe.customProgramCacheKey = () => 'bliss-globe';

  const byName = { shell, guts, silver, rubber, globe, lamp } satisfies Record<string, THREE.MeshStandardMaterial>;
  const all = [...Object.values(byName), wall];
  const full = all.map((material) => material.envMapIntensity);
  return {
    byName,
    wall,
    candy,
    sky,
    lamp,
    /** Turns the studio's reflections down for dark rooms. */
    setRoom(room: number) {
      candy.room.value = room;
      all.forEach((material, i) => (material.envMapIntensity = full[i] * room));
    },
    dispose() {
      for (const material of all) material.dispose();
    },
  };
}
export type Materials = ReturnType<typeof buildMaterials>;
