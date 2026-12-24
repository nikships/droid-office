import * as THREE from 'three';
import { makeSea } from './sea';
import { type LandingPose, makeLanding } from './ship';
import { makeTag } from './tag';
import { treeInTurns, type TreePose } from './tree';
import { breathe, inTurns } from '../../concert/turns';

export { DECK, type LandingPose, makeLanding, NAME } from './ship';
export { makeKeepsakes } from './keepsakes';
export { ENDINGS, treeInTurns, type TreePose } from './tree';

/** One light that stays a light at any distance: the ending the act opens on, and later the engine that lands. */
function makeBeacon() {
  const uniforms = { uHeight: { value: 720 }, uPower: { value: 1 }, uWide: { value: 1 }, uTone: { value: new THREE.Color(1, 0.8, 0.55) } };
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
  const points = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: 'uniform float uHeight, uWide; void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = uHeight * uWide; }',
      fragmentShader: /* glsl */ `
uniform float uPower;
uniform vec3 uTone;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = length(p);
  float a = exp(-d * d * 900.0) * 7.0 + exp(-d * 13.0) * 0.55 + exp(-abs(p.y) * 190.0) * exp(-abs(p.x) * 6.0) * 0.22 + 0.05 * max(0.0, 1.0 - d) * exp(-d * 3.0);
  gl_FragColor = vec4(uTone * a * uPower * smoothstep(1.0, 0.7, d), 1.0);
}`,
    }),
  );
  points.frustumCulled = false;
  points.renderOrder = 8;
  points.onBeforeRender = (renderer) => {
    uniforms.uHeight.value = renderer.getRenderTarget()?.height ?? renderer.domElement.height;
    points.material.uniformsNeedUpdate = true;
  };
  return { points, uniforms };
}

export type EndingsPose = { tree: TreePose; landing: LandingPose; beacon: { at: THREE.Vector3; power: number; wide: number }; dawn: number };

/** The tree of endings, the ocean it stands on and the ship that waits there. Reusable by any act; add `group` to its scene. */
export async function buildEndings(berth = new THREE.Vector3(0, 0, 1330)) {
  const tree = await inTurns(treeInTurns());
  await breathe();
  const landing = await makeLanding();
  const sea = makeSea((on) => {
    tree.thin(on);
    landing.steam.layers.set(on ? 1 : 0);
  });
  const tag = await makeTag();
  await breathe();
  const beacon = makeBeacon();
  landing.group.position.copy(berth);
  tag.mesh.position.copy(tree.hero);
  const group = new THREE.Group();
  group.add(sea.group, tree.group, landing.group, tag.mesh, beacon.points);
  return {
    group,
    tree,
    sea,
    landing,
    tag,
    /** Where the ship lies. */
    berth,
    update(pose: EndingsPose) {
      tree.update(pose.tree);
      landing.update(pose.landing);
      const { uTime, uDawn, uFire } = sea.uniforms;
      uTime.value = pose.landing.soft ? 0 : pose.landing.time;
      uDawn.value = pose.dawn;
      const { height, burn, drift } = pose.landing;
      uFire.value.set(berth.x + drift[0], berth.z + drift[1], 0, burn * Math.exp(-height / 60));
      beacon.points.position.copy(pose.beacon.at);
      beacon.uniforms.uPower.value = pose.beacon.power;
      beacon.uniforms.uWide.value = pose.beacon.wide;
      beacon.points.visible = pose.beacon.power > 0.002;
    },
    dispose() {
      for (const part of [tree, sea, landing, tag, beacon.points.geometry, beacon.points.material]) part.dispose();
      group.clear();
    },
  };
}
