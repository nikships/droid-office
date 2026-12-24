import * as THREE from 'three';

/** What the vinyl reflects. An act sets this to its own sky; the direct light comes from the act's lamps. */
export type Studio = {
  sky: THREE.Color;
  ground: THREE.Color;
  /** The big soft lamp whose shape shows in the gloss, and the direction it is in. */
  key: THREE.Color;
  toward: THREE.Vector3;
  /** Light leaking through the soft edge of the body. */
  glow: THREE.Color;
};

export function buildVinyl() {
  const studio: Studio = {
    sky: new THREE.Color('#8fc0ff'),
    ground: new THREE.Color('#3c5a86'),
    key: new THREE.Color('#ffffff').multiplyScalar(1.5),
    toward: new THREE.Vector3(-0.45, 0.62, 0.64).normalize(),
    glow: new THREE.Color('#5f8fd8').multiplyScalar(0.2),
  };
  const uniforms = {
    uSky: { value: studio.sky },
    uGround: { value: studio.ground },
    uKey: { value: studio.key },
    uToward: { value: studio.toward },
    uGlow: { value: studio.glow },
  };
  const dress = (material: THREE.MeshPhysicalMaterial, mirror: number, lamp: number) => {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uSky, uGround, uKey, uToward, uGlow;').replace(
        '#include <opaque_fragment>',
        /* glsl */ `
          vec3 exEye = normalize(vViewPosition);
          float exFacing = clamp(dot(normal, exEye), 0.0, 1.0);
          vec3 exRay = inverseTransformDirection(reflect(-exEye, normal), viewMatrix);
          float exFresnel = 0.045 + 0.955 * pow(1.0 - exFacing, 5.0);
          vec3 exWorld = mix(uGround, uSky, smoothstep(-0.25, 0.35, exRay.y));
          vec3 exSide = normalize(cross(vec3(0.0, 1.0, 0.0), uToward));
          vec3 exUp = cross(uToward, exSide);
          float exAhead = max(dot(exRay, uToward), 1e-3);
          vec2 exPane = vec2(dot(exRay, exSide), dot(exRay, exUp)) / exAhead;
          vec2 exEdge = smoothstep(vec2(0.42, 0.34), vec2(0.34, 0.27), abs(exPane));
          float exLamp = exEdge.x * exEdge.y * step(0.01, dot(exRay, uToward));
          outgoingLight += exWorld * exFresnel * float(${mirror.toFixed(3)}) + uKey * exLamp * (0.1 + 0.9 * exFresnel) * float(${lamp.toFixed(3)});
          outgoingLight += uGlow * diffuseColor.rgb * (0.35 + 0.65 * pow(1.0 - exFacing, 2.0));
          #include <opaque_fragment>`,
      );
    };
    material.customProgramCacheKey = () => `bliss-ex-${mirror}-${lamp}`;
    return material;
  };
  return {
    studio,
    white: dress(new THREE.MeshPhysicalMaterial({ color: '#f4f6fb', roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.16 }), 0.7, 2),
    ink: dress(new THREE.MeshPhysicalMaterial({ color: '#070d24', roughness: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.25 }), 0.14, 0.7),
  };
}
