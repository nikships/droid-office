import * as THREE from 'three';

export type Moonlit = {
  group: THREE.Group;
  /** `behind` is the way to the light at its back, `lamp` a warm light in front of it, `solid` how little shows through the shell. */
  update(light: { behind: THREE.Vector3; edge: THREE.Color; lamp: THREE.Vector3; warm: number; solid: number; standing: boolean }): void;
};

/** A second pass over the headliner's shell and joints for the night: form on the plastic and starlight along its edges. */
export function moonlit(performer: THREE.Object3D): Moonlit {
  const group = new THREE.Group();
  const shared = { uBehind: { value: new THREE.Vector3() }, uEdge: { value: new THREE.Color() }, uLampAt: { value: new THREE.Vector3() }, uWarm: { value: 0 }, uLow: { value: 0 } };
  const solids: THREE.IUniform<number>[] = [];
  const skins: THREE.SkinnedMesh[] = [];
  performer.traverse((node) => {
    if (node instanceof THREE.SkinnedMesh && ['shell', 'silver', 'rubber'].includes(node.name)) skins.push(node);
  });
  for (const skin of skins) {
    const solid = { value: 0 };
    if (skin.name === 'shell') solids.push(solid);
    const mesh = new THREE.SkinnedMesh(
      skin.geometry,
      new THREE.ShaderMaterial({
        uniforms: { ...shared, uSolid: solid },
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
        vertexShader: /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
varying vec3 vN, vAt;
void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 at = modelMatrix * vec4(transformed, 1.0);
  vAt = at.xyz;
  vN = mat3(modelMatrix) * objectNormal;
  gl_Position = projectionMatrix * viewMatrix * at;
}`,
        fragmentShader: /* glsl */ `
varying vec3 vN, vAt;
uniform vec3 uBehind, uEdge, uLampAt;
uniform float uWarm, uSolid, uLow;
void main() {
  vec3 n = normalize(vN);
  vec3 eye = normalize(cameraPosition - vAt);
  float facing = max(0.0, dot(n, eye));
  float rim = pow(1.0 - facing, 2.8) * (0.22 + 0.78 * smoothstep(-0.25, 0.75, dot(n, uBehind)));
  // Seen from the grass the tops of the boots are all edge.
  rim *= 1.0 - 0.85 * uLow * (1.0 - smoothstep(4.0, 16.0, vAt.y));
  float warm = max(0.0, dot(n, normalize(uLampAt - vAt)) * 0.8 + 0.2);
  vec3 plastic = vec3(1.0, 0.17, 0.008) * (0.055 + 0.1 * max(0.0, n.y) + 0.1 * facing + uWarm * warm * warm * 0.75);
  gl_FragColor = vec4(plastic * uSolid + uEdge * rim, uSolid);
}`,
      }),
    );
    mesh.bind(skin.skeleton, skin.bindMatrix);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    group.add(mesh);
  }
  return {
    group,
    update({ behind, edge, lamp, warm, solid, standing }) {
      shared.uLow.value = standing ? 1 : 0;
      shared.uBehind.value.copy(behind);
      shared.uEdge.value.copy(edge);
      shared.uLampAt.value.copy(lamp);
      shared.uWarm.value = warm;
      for (const uniform of solids) uniform.value = solid;
    },
  };
}
