import * as THREE from 'three';

/** A wire waste basket, in metres of its own: whoever uses it puts it where it belongs, at its size. */
export const BASKET = { rim: 11, floor: -30, radius: 27, base: 20, lip: 0.75, collar: 4.6 } as const;

const n = (x: number) => x.toFixed(3);
/** How the wire is woven: how far a spot of it, by its share of the way round and up, is from the nearest strand each way. */
export const WEAVE = /* glsl */ `
vec2 strands(vec2 at) {
  vec2 q = at * vec2(84.0, 21.0);
  return vec2(q.x + q.y, q.x - q.y);
}`;

export type Shade = {
  /** Where the basket stands and its size, in the metres of the place. */
  uBin: { value: THREE.Vector4 };
  /** The one light over it. */
  uLamp: { value: THREE.Vector3 };
  /** How much of what is in there is lit by that light and nothing else. */
  uCast: { value: number };
};
export const shadeOf = (at: THREE.Vector3, scale: number): Shade => ({ uBin: { value: new THREE.Vector4(at.x, at.y, at.z, scale) }, uLamp: { value: new THREE.Vector3() }, uCast: { value: 0 } });

/** Whatever wears this lies in the shadow of the basket's rim and its wire. The way out to the light is worked out, so the shadow is as sharp as a real one and moves with the lamp. */
export function inTheShade(material: THREE.MeshStandardMaterial, shade: Shade) {
  const { onBeforeCompile } = material;
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    onBeforeCompile.call(material, shader, renderer);
    Object.assign(shader.uniforms, shade);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vIn;\nuniform vec4 uBin;').replace(
      '#include <project_vertex>',
      /* glsl */ `#include <project_vertex>
        vec4 stood = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          stood = instanceMatrix * stood;
        #endif
        vIn = ((modelMatrix * stood).xyz - uBin.xyz) / uBin.w;`,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec3 vIn; uniform vec4 uBin; uniform vec3 uLamp; uniform float uCast;
        ${WEAVE}
        float throughWire() {
          const float slope = ${n((BASKET.radius - BASKET.base) / (BASKET.rim - BASKET.floor))};
          vec3 way = (uLamp - uBin.xyz) / uBin.w - vIn;
          float here = ${n(BASKET.base)} + slope * (vIn.y - ${n(BASKET.floor)});
          float a = dot(way.xz, way.xz) - slope * slope * way.y * way.y;
          float b = dot(vIn.xz, way.xz) - here * slope * way.y;
          float c = dot(vIn.xz, vIn.xz) - here * here;
          float k = (-b + sqrt(max(0.0, b * b - a * c))) / a;
          vec3 at = vIn + way * k;
          // The further off the wire is, the softer its shadow.
          float far = length(way) * k;
          float blur = 0.03 + 0.0035 * far;
          vec2 d = 0.5 - abs(fract(strands(vec2(atan(at.x, at.z) / 6.2831853, (at.y - ${n(BASKET.floor)}) / ${n(BASKET.rim - BASKET.floor)}))) - 0.5);
          vec2 gap = smoothstep(vec2(0.1 - blur), vec2(0.1 + blur), d);
          float under = smoothstep(${n(BASKET.rim + 0.3)}, ${n(BASKET.rim - 0.3)}, at.y);
          float lip = smoothstep(${n(BASKET.lip * 0.75)}, ${n(BASKET.lip * 1.5)}, abs(at.y - ${n(BASKET.rim)}));
          float collar = smoothstep(0.12, 0.55, abs(at.y - ${n(BASKET.rim - BASKET.collar)}));
          return mix(1.0, gap.x * gap.y, under) * lip * collar;
        }`,
      )
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        if (uCast > 0.0) {
          float seen = mix(1.0, throughWire(), uCast);
          reflectedLight.directDiffuse *= mix(0.1, 1.0, seen);
          reflectedLight.directSpecular *= seen;
          reflectedLight.indirectDiffuse *= mix(0.72, 1.0, seen);
        }`,
      );
  };
  material.customProgramCacheKey = () => `${key}-shade`;
  return material;
}
