import * as THREE from 'three';
import { makeAfloat } from './afloat';
import { buildGlobes } from './globes';
import { makeSea } from './sea';
import { DECK, type LandingPose, makeLanding } from './ship';
import { makeSpray } from './spray';
import { treeInTurns, type TreePose } from './tree';
import { breathe, inTurns } from '../../concert/turns';

export type { Globe } from './globes';
export { DECK, HATCH, LEG, type LandingPose, NAME } from './ship';
export { makeKeepsakes } from './keepsakes';
export { ENDINGS, treeInTurns, type TreePose } from './tree';

/** One light that stays a light at any distance: the ending that does not go out. */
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
    uniforms.uHeight.value = renderer.getRenderTarget()?.viewport.w ?? renderer.domElement.height;
    points.material.uniformsNeedUpdate = true;
  };
  return { points, uniforms };
}

export type EndingsPose = { tree: TreePose; landing: LandingPose; beacon: { at: THREE.Vector3; power: number; wide: number }; shine: number; dawn: number; late: number; press: number };

/** The sea of endings: the tree, the ship that waits under it at 0, 0, and the balls of glass. Add `group` to a scene. */
export async function buildEndings() {
  const tree = await inTurns(treeInTurns());
  await breathe();
  const landing = await makeLanding();
  await breathe();
  const globes = await buildGlobes();
  await breathe();
  const spray = makeSpray();
  /** What is not worth drawing twice. */
  const dry: THREE.Object3D[] = [spray.mesh];
  const afloat = makeAfloat();
  const sea = makeSea(landing.stands, (on) => {
    tree.thin(on);
    globes.mirrored(on);
    for (const item of dry) item.layers.set(on ? 1 : 0);
    landing.steam.layers.set(on ? 1 : 0);
  });
  const beacon = makeBeacon();
  const group = new THREE.Group();
  group.add(sea.group, tree.group, landing.group, globes.group, spray.mesh, afloat.points, beacon.points);
  return {
    group,
    tree,
    sea,
    landing,
    globes,
    dry,
    update(pose: EndingsPose) {
      tree.update(pose.tree);
      landing.update(pose.landing);
      const { uTime, uDawn, uFire, uHaze, uLate, uLight, uPress } = sea.uniforms;
      const { height, burn, drift, time } = pose.landing;
      uTime.value = time;
      uDawn.value = pose.dawn;
      uLate.value = pose.late;
      uPress.value = pose.press;
      uFire.value.set(drift[0], drift[1], 0, burn * Math.exp(-height / 60));
      const { at } = pose.beacon;
      uLight.value.set(at.x, Math.max(DECK.height + 4.2, at.y), at.z, pose.shine);
      uHaze.value = pose.shine * Math.exp(-height / 160);
      afloat.update(time, pose.tree.back?.radius ?? 0);
      spray.update(time, burn);
      beacon.points.position.copy(pose.beacon.at);
      beacon.uniforms.uPower.value = pose.beacon.power;
      beacon.uniforms.uWide.value = pose.beacon.wide;
      beacon.points.visible = pose.beacon.power > 0.002;
    },
    dispose() {
      for (const part of [tree, sea, landing, globes, spray, afloat, beacon.points.geometry, beacon.points.material]) part.dispose();
      group.clear();
    },
  };
}
