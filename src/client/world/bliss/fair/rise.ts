import * as THREE from 'three';
import { liftAt, type Mound } from '../hill/shape';
import { springs, SPRINGS, sprung, T } from './way';

const HEAD = /* glsl */ `uniform vec4 rise;
${SPRINGS}float riseAt(vec2 p) {
  vec2 to = (p - rise.xy) / rise.z;
  float k = max(1.0 - dot(to, to), 0.0);
  return rise.w * k * k * k - hiddenAt(p);
}
`;
/** After the corner has its place on the screen, and again where shadows and reflections ask for its place in the world. */
const SEEN = /* glsl */ `#include <project_vertex>
  {
    vec4 stands = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
      stands = instanceMatrix * stands;
    #endif
    stands = modelMatrix * stands;
    mvPosition.xyz += viewMatrix[1].xyz * riseAt(stands.xz);
    gl_Position = projectionMatrix * mvPosition;
  }`;
const PLACED = /* glsl */ `#include <worldpos_vertex>
  #if defined(USE_ENVMAP) || defined(DISTANCE) || defined(USE_SHADOWMAP) || defined(USE_TRANSMISSION) || NUM_SPOT_LIGHT_COORDS > 0
    worldPosition.y += riseAt(worldPosition.xz);
  #endif`;

/** Whatever stands on the grass springs up out of it as the first wave passes, and goes up with it when the second hill comes. */
export function buildRise() {
  const rise = { value: new THREE.Vector4(0, 0, 1, 0) };
  const landed = { value: 0 };
  let mound: Mound | undefined;
  const worn = new Set<THREE.Material>();
  const wear = (material: THREE.Material, deep: number) => {
    if (worn.has(material)) return;
    worn.add(material);
    const before = material.onBeforeCompile;
    const key = material.customProgramCacheKey.call(material);
    material.onBeforeCompile = (shader, renderer) => {
      before.call(material, shader, renderer);
      Object.assign(shader.uniforms, { rise, landed, deep: { value: deep } });
      shader.vertexShader = HEAD + shader.vertexShader.replace('#include <project_vertex>', SEEN).replace('#include <worldpos_vertex>', PLACED);
    };
    material.customProgramCacheKey = () => `${key}-rise`;
  };
  const depths: THREE.Material[] = [];
  return {
    /** Metres it lifts whatever is at x, z right now. */
    at: (x: number, z: number) => liftAt(mound, x, z),
    /** How much of a toy at x, z has come up out of the grass by now. */
    up: (x: number, z: number, time: number) => sprung(time - springs(x, z)),
    set(to: Mound | undefined, time: number) {
      mound = to;
      landed.value = time - T.grass;
      rise.value.set(to?.at.x ?? 0, to?.at.z ?? 0, to?.radius ?? 1, to?.high ?? 0);
    },
    /** Makes everything under a root go up with the ground, and its shadow with it. Until the first wave it is `deep` metres down. */
    carry(root: THREE.Object3D, deep = 0) {
      const depth = new THREE.MeshDepthMaterial();
      depths.push(depth);
      wear(depth, deep);
      root.traverse((node) => {
        if (!(node instanceof THREE.Mesh || node instanceof THREE.Line)) return;
        for (const material of [node.material].flat() as THREE.Material[]) wear(material, deep);
        if (node.castShadow) node.customDepthMaterial ??= depth;
      });
    },
    dispose: () => depths.forEach((depth) => depth.dispose()),
  };
}
export type Rise = ReturnType<typeof buildRise>;
