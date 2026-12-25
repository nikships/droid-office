import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FLOOR, WALL_HEIGHT } from '../../../../shared/layout';
import { Laptop, LID_H, SCREEN_H, SCREEN_W } from '../../laptop';
import { propReady } from '../../props';
import { toonUnique } from '../../toon';
import type { OfficeSet } from './set';

/** Hands the fragment shader `vUv`, the panel's `vRatio`, `vState` (page, age, typed, gain) and `vEye`, the way to the lens in metres: right, up and out of the panel. */
export const PANEL_VERTEX = /* glsl */ `
  attribute vec4 state;
  varying vec2 vUv;
  varying vec4 vState;
  varying float vRatio;
  varying vec3 vEye;
  void main() {
    vUv = uv;
    vState = state;
    vRatio = length(instanceMatrix[0].xyz) / length(instanceMatrix[1].xyz);
    vec4 at = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vec3 right = normalize(mat3(modelMatrix) * instanceMatrix[0].xyz), up = normalize(mat3(modelMatrix) * instanceMatrix[1].xyz);
    vEye = (cameraPosition - at.xyz) * mat3(right, up, cross(right, up));
    gl_Position = projectionMatrix * viewMatrix * at;
  }`;

/** Several places want one, and it takes a while to put together. Nobody draws this one: they get copies. */
let shut: THREE.BufferGeometry | null = null;
export function laptopShell() {
  if (shut) return shut.clone();
  const built = assemble();
  // Until the model has loaded it is only boxes.
  if (propReady('macbook-base') && propReady('macbook-lid')) shut = built.clone();
  return built;
}
function assemble() {
  const laptop = new Laptop({ width: 4, height: 4 });
  // One long step opens the lid and swaps in the modelled shell.
  laptop.update(10, undefined);
  laptop.root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  laptop.root.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || node === laptop.screen) return;
    const mat = [node.material].flat()[0] as THREE.MeshStandardMaterial;
    const source = node.geometry as THREE.BufferGeometry;
    const geo = source.index ? source.toNonIndexed() : source.clone();
    geo.applyMatrix4(node.matrixWorld);
    for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
    const count = geo.getAttribute('position').count;
    const color = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) mat.color.toArray(color, i * 3);
    parts.push(geo.setAttribute('color', new THREE.BufferAttribute(color, 3)));
  });
  const merged = mergeVertices(mergeGeometries(parts));
  for (const part of parts) part.dispose();
  laptop.dispose();
  return merged;
}

const lidPlane = new THREE.Matrix4()
  .makeTranslation(0, 0.03, -0.24)
  .multiply(new THREE.Matrix4().makeRotationX(-0.031))
  .multiply(new THREE.Matrix4().makeTranslation(0, LID_H / 2, 0.022))
  .multiply(new THREE.Matrix4().makeScale(SCREEN_W, SCREEN_H, 1));

const carried = new THREE.Matrix4();
/** `desk` counts through the desks, and is -1 for a panel on a wall and -2 for one that was asked for by name. */
export type Screen = { matrix: THREE.Matrix4; at: THREE.Vector3; facing: THREE.Vector3; width: number; height: number; desk: number };

/** Every panel in the room: laptops, live or lent, then whatever hangs on the walls. */
export class Screens {
  readonly group = new THREE.Group();
  readonly list: Screen[] = [];
  private readonly laptops: readonly THREE.Object3D[];
  private readonly shells: THREE.InstancedMesh;
  private readonly panels: THREE.InstancedMesh;
  private readonly state: THREE.InstancedBufferAttribute;

  /** `ink` paints every panel. It draws with `PANEL_VERTEX` and is told the `time` and `power`. `loft` adds the owner's own laptop, last of the desks, and `also` panels too small to be found. */
  constructor(
    set: OfficeSet,
    private readonly ink: THREE.ShaderMaterial,
    loft = false,
    also: readonly THREE.Mesh<THREE.PlaneGeometry>[] = [],
  ) {
    set.scene.updateMatrixWorld(true);
    const desks = set.desks.map((d) => d.laptop);
    if (loft) desks.push(set.boss);
    this.laptops = desks;
    for (const [desk, anchor] of desks.entries()) this.list.push(this.panel(anchor.matrixWorld.clone().multiply(lidPlane), desk));
    set.room.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !(node.geometry instanceof THREE.PlaneGeometry) || !(node.material instanceof THREE.MeshBasicMaterial) || node.material.toneMapped) return;
      if (node.material.transparent || node.material.blending !== THREE.NormalBlending) return;
      for (let up: THREE.Object3D | null = node; up; up = up.parent) if (desks.includes(up)) return;
      const screen = this.hung(node as THREE.Mesh<THREE.PlaneGeometry>, -1);
      const { x, y, z } = screen.at;
      // The ticker is a sign, not a screen.
      if (screen.width * screen.height < 1.4 || screen.width > screen.height * 4 || y < 0 || y > WALL_HEIGHT || x < FLOOR.minX || x > FLOOR.maxX || z < FLOOR.minZ || z > FLOOR.maxZ) return;
      this.list.push(screen);
    });
    for (const node of also) this.list.push(this.hung(node, -2));
    const shell = toonUnique('#ffffff');
    shell.vertexColors = true;
    this.shells = new THREE.InstancedMesh(laptopShell(), shell, desks.length);
    this.shells.frustumCulled = false;
    const plane = new THREE.PlaneGeometry(1, 1);
    this.state = new THREE.InstancedBufferAttribute(new Float32Array(this.list.length * 4), 4).setUsage(THREE.DynamicDrawUsage);
    plane.setAttribute('state', this.state);
    this.panels = new THREE.InstancedMesh(plane, ink, this.list.length);
    this.panels.frustumCulled = false;
    for (const [i, screen] of this.list.entries()) this.panels.setMatrixAt(i, screen.matrix);
    this.group.add(this.shells, this.panels);
  }

  /** A panel just in front of one that is there already. */
  private hung(node: THREE.Mesh<THREE.PlaneGeometry>, desk: number): Screen {
    const { width, height } = node.geometry.parameters;
    const screen = this.panel(new THREE.Matrix4().multiplyMatrices(node.matrixWorld, new THREE.Matrix4().makeScale(width, height, 1)), desk);
    screen.matrix.premultiply(new THREE.Matrix4().makeTranslation(screen.facing.clone().multiplyScalar(0.014)));
    return screen;
  }

  private panel(matrix: THREE.Matrix4, desk: number): Screen {
    const size = new THREE.Vector3();
    const at = new THREE.Vector3();
    const spin = new THREE.Quaternion();
    matrix.decompose(at, spin, size);
    return { matrix, at, facing: new THREE.Vector3(0, 0, 1).applyQuaternion(spin), width: size.x, height: size.y, desk };
  }

  /** Lends a laptop to each desk that has none, and takes over every panel. `moved` says how far a panel has been carried from where it was built. */
  show(time: number, power: number, page: (screen: Screen, i: number) => { page: number; age: number; typed?: number; gain?: number }, moved?: (screen: Screen) => THREE.Matrix4) {
    let lent = 0;
    for (const laptop of this.laptops) if (!laptop.children.length) this.shells.setMatrixAt(lent++, laptop.matrixWorld);
    this.shells.count = lent;
    this.shells.instanceMatrix.needsUpdate = true;
    this.ink.uniforms.time.value = time;
    this.ink.uniforms.power.value = power;
    for (const [i, screen] of this.list.entries()) {
      this.panels.setMatrixAt(i, moved ? carried.multiplyMatrices(moved(screen), screen.matrix) : screen.matrix);
      const s = page(screen, i);
      this.state.setXYZW(i, s.page, s.age, s.typed ?? 0, s.gain ?? 1);
    }
    this.state.needsUpdate = this.panels.instanceMatrix.needsUpdate = true;
  }
}
