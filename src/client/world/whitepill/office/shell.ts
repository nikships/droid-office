import * as THREE from 'three';
import { FLOOR, WALL_HEIGHT } from '../../../../shared/layout';
import type { OfficeSet } from '../../concert/office/set';

const DEPTH = FLOOR.maxZ - FLOOR.minZ;
const WIDTH = FLOOR.maxX - FLOOR.minX;
type Side = 'west' | 'north' | 'south' | 'east' | 'ceiling';
const SIZE: Record<Side, [number, number]> = { west: [DEPTH, WALL_HEIGHT], east: [DEPTH, WALL_HEIGHT], north: [WIDTH, WALL_HEIGHT], south: [WIDTH, WALL_HEIGHT], ceiling: [WIDTH, DEPTH] };

/** Everything that goes when the room opens: whatever reaches the walls or the ceiling, and all that is outside. Desks and floor stay. */
export function walls(set: OfficeSet): THREE.Object3D[] {
  const found: THREE.Object3D[] = [];
  const bounds = new THREE.Box3();
  set.scene.updateMatrixWorld(true);
  const desks = new Set<THREE.Object3D>(set.desks.map((d) => d.group));
  const visit = (node: THREE.Object3D) => {
    if (desks.has(node) || node instanceof THREE.Light) return;
    if (node instanceof THREE.Mesh || node instanceof THREE.Points || node instanceof THREE.Line || node instanceof THREE.Sprite) {
      bounds.setFromObject(node, false);
      const { min, max } = bounds;
      const inside = min.x > FLOOR.minX - 0.5 && max.x < FLOOR.maxX + 0.5 && min.z > FLOOR.minZ - 0.5 && max.z < FLOOR.maxZ + 0.5;
      const flush = min.x < FLOOR.minX + 0.25 || max.x > FLOOR.maxX - 0.25 || min.z < FLOOR.minZ + 0.25 || max.z > FLOOR.maxZ - 0.25;
      const floor = max.y < 0.06 && min.y > -0.5 && inside;
      if (!floor && (!inside || flush || max.y > 3.4 || min.y < -0.2)) found.push(node);
    }
    for (const child of node.children) visit(child);
  };
  visit(set.scene);
  return found;
}

/**
 * The room as a gift box. The real walls are one mesh and can't move, so each is
 * photographed from inside and its picture falls outwards while the real one is hidden.
 */
export class GiftBox {
  readonly group = new THREE.Group();
  private readonly flaps: { side: Side; hinge: THREE.Group; from: number; way: THREE.Vector3 }[] = [];
  private readonly targets: THREE.WebGLRenderTarget[] = [];
  private readonly sky: { map: { value: THREE.CubeTexture }; bright: { value: number } };
  private readonly shade = { light: { value: new THREE.Color(1, 1, 1) } };

  /**
   * The caller has the room lit and dressed as it should look in the pictures. `solid` is what goes with the walls, and
   * `beyond` what is out there, seen from the middle of the floor.
   */
  constructor(
    renderer: THREE.WebGLRenderer,
    set: OfficeSet,
    private readonly solid: readonly THREE.Object3D[],
    beyond: THREE.CubeTexture,
  ) {
    this.sky = { map: { value: beyond }, bright: { value: 1 } };
    const { min, max } = { min: FLOOR.minX, max: FLOOR.maxX };
    const middle = { x: (min + max) / 2, z: (FLOOR.minZ + FLOOR.maxZ) / 2 };
    const hinges: Record<Side, { at: [number, number, number]; yaw: number }> = {
      west: { at: [FLOOR.minX, 0, middle.z], yaw: Math.PI / 2 },
      east: { at: [FLOOR.maxX, 0, middle.z], yaw: -Math.PI / 2 },
      north: { at: [middle.x, 0, FLOOR.minZ], yaw: 0 },
      south: { at: [middle.x, 0, FLOOR.maxZ], yaw: Math.PI },
      ceiling: { at: [middle.x, WALL_HEIGHT, FLOOR.minZ], yaw: 0 },
    };
    const camera = new THREE.OrthographicCamera();
    const before = renderer.getRenderTarget();
    for (const side of Object.keys(SIZE) as Side[]) {
      const [w, h] = SIZE[side];
      const target = new THREE.WebGLRenderTarget(Math.round(1700 * Math.min(1, w / 30)), Math.round((1700 * Math.min(1, w / 30) * h) / w), {
        type: THREE.HalfFloatType,
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
        anisotropy: 8,
        samples: 4,
      });
      this.targets.push(target);
      const reach = side === 'ceiling' ? 2.2 : 0.85;
      Object.assign(camera, { left: -w / 2, right: w / 2, top: h / 2, bottom: -h / 2, near: 0.01, far: reach + 0.6 });
      const { at, yaw } = hinges[side];
      if (side === 'ceiling') {
        camera.position.set(middle.x, WALL_HEIGHT - reach, middle.z);
        camera.up.set(0, 0, 1);
        camera.lookAt(middle.x, WALL_HEIGHT, middle.z);
      } else {
        camera.position.set(at[0], h / 2, at[2]).add(new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)).multiplyScalar(reach));
        camera.up.set(0, 1, 0);
        camera.lookAt(at[0], h / 2, at[2]);
      }
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      renderer.setRenderTarget(target);
      renderer.render(set.scene, camera);

      const hinge = new THREE.Group();
      hinge.position.set(...at);
      hinge.rotation.y = yaw;
      const panel = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, 0.3).translate(0, h / 2, -0.15),
        new THREE.ShaderMaterial({
          uniforms: { map: { value: target.texture }, ...this.shade },
          vertexShader: 'varying vec2 vUv; varying vec3 vN; void main() { vUv = uv; vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
          fragmentShader: /* glsl */ `
            uniform sampler2D map;
            uniform vec3 light;
            varying vec2 vUv;
            varying vec3 vN;
            void main() {
              vec3 c = vN.z > 0.5 ? min(texture2D(map, vUv).rgb, 2.0) : vec3(0.75, 0.5, 0.26);
              gl_FragColor = vec4(c * light, 1.0);
            }`,
        }),
      );
      if (side === 'ceiling') panel.rotation.x = Math.PI / 2;
      hinge.add(panel);
      this.group.add(hinge);
      this.flaps.push({ side, hinge, from: { ceiling: 0, west: 0.2, north: 0.3, south: 0.3, east: 0.3 }[side], way: new THREE.Vector3(-1, 0, 0) });
    }
    renderer.setRenderTarget(before);

    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(300, 48, 24),
      new THREE.ShaderMaterial({
        uniforms: this.sky,
        side: THREE.BackSide,
        depthWrite: false,
        vertexShader: 'varying vec3 p; void main() { p = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: /* glsl */ `
          uniform samplerCube map;
          uniform float bright;
          varying vec3 p;
          // The office's west is the way the raft sails, and that is -z out there.
          void main() { gl_FragColor = vec4(textureCube(map, vec3(-p.z, p.y, p.x)).rgb * bright, 1.0); }`,
      }),
    );
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    this.group.add(dome);
  }

  /** `open` 0 shut to 1 fallen away. Shut, the real room is showing. `bright` is how dazzled the owner still is. */
  show(set: OfficeSet, open: number, bright: number, light: THREE.Color) {
    this.group.visible = open > 0;
    if (open <= 0) return;
    for (const node of this.solid) if (node.visible) set.lease.hide(node);
    if (set.scene.background) set.lease.set(set.scene, 'background', null);
    this.sky.bright.value = bright;
    this.shade.light.value.copy(light);
    for (const flap of this.flaps) {
      const k = THREE.MathUtils.clamp((open - flap.from) / (1 - flap.from), 0, 1);
      // Falls like a wall: hesitates on its edge, then goes.
      const lean = k * k * (0.35 + 0.65 * k);
      if (flap.side === 'ceiling') {
        // Off like a lid, ahead of whoever is on the way up.
        flap.hinge.position.y = WALL_HEIGHT + 34 * k * k + 3 * k;
        flap.hinge.position.z = FLOOR.minZ - 46 * k * k;
        flap.hinge.rotation.x = -1.5 * k * k;
      } else {
        flap.hinge.rotation.order = 'YXZ';
        // Past flat it is over the edge, and drops.
        flap.hinge.rotation.x = -lean * 2.5;
        flap.hinge.position.y = -26 * Math.max(0, lean - 0.55) ** 2;
      }
    }
  }

  dispose() {
    for (const target of this.targets) target.dispose();
  }
}
