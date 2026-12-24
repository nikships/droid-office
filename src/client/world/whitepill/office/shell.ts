import * as THREE from 'three';
import { FLOOR, WALL_HEIGHT } from '../../../../shared/layout';
import type { OfficeSet } from '../../concert/office/set';

const DEPTH = FLOOR.maxZ - FLOOR.minZ;
const WIDTH = FLOOR.maxX - FLOOR.minX;
type Side = 'west' | 'north' | 'south' | 'east' | 'ceiling';
const SIZE: Record<Side, [number, number]> = { west: [DEPTH, WALL_HEIGHT], east: [DEPTH, WALL_HEIGHT], north: [WIDTH, WALL_HEIGHT], south: [WIDTH, WALL_HEIGHT], ceiling: [WIDTH, DEPTH] };

/**
 * The room as a gift box. The real walls are one mesh and can't move, so each is
 * photographed from inside and its picture falls outwards while the real one is hidden.
 */
export class GiftBox {
  readonly group = new THREE.Group();
  private readonly flaps: { side: Side; hinge: THREE.Group; from: number; way: THREE.Vector3 }[] = [];
  private readonly targets: THREE.WebGLRenderTarget[] = [];
  private readonly solid: THREE.Object3D[] = [];
  private readonly sky = { noon: { value: 0 }, time: { value: 0 } };
  private readonly shade = { light: { value: new THREE.Color(1, 1, 1) } };

  /** The caller has the room lit and dressed as it should look in the pictures. */
  constructor(renderer: THREE.WebGLRenderer, set: OfficeSet) {
    const bounds = new THREE.Box3();
    // Anything that reaches the walls or the ceiling goes with them; desks and floor stay.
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
        if (!floor && (!inside || flush || max.y > 3.4 || min.y < -0.2)) this.solid.push(node);
      }
      for (const child of node.children) visit(child);
    };
    visit(set.scene);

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
          uniform float noon, time;
          varying vec3 p;
          void main() {
            vec3 d = normalize(p);
            float sun = max(dot(d, normalize(vec3(-1.0, 0.03, 0.0))), 0.0);
            vec3 c = mix(vec3(0.78, 0.36, 0.09), vec3(0.4, 0.24, 0.2), smoothstep(-0.02, 0.75, d.y));
            c += vec3(0.42, 0.24, 0.07) * pow(sun, 5.0) + vec3(0.5, 0.32, 0.1) * pow(sun, 40.0);
            float a = atan(d.y - 0.03, d.z);
            c += vec3(0.34, 0.2, 0.07) * pow(sun, 2.0) * smoothstep(0.1, 0.9, 0.5 + 0.5 * sin(a * 16.0 + time * 0.35));
            vec3 day = mix(vec3(0.66, 0.47, 0.24), vec3(0.34, 0.45, 0.48), smoothstep(0.0, 0.7, d.y)) + vec3(0.16, 0.12, 0.06) * pow(sun, 8.0);
            gl_FragColor = vec4(mix(c, day, noon), 1.0);
          }`,
      }),
    );
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    this.group.add(dome);
  }

  /** `open` 0 shut to 1 flat on the ground. Shut, the real room is showing. `noon` cools the gold to plain day. */
  show(set: OfficeSet, open: number, noon: number, time: number, light: THREE.Color) {
    this.group.visible = open > 0;
    if (open <= 0) return;
    for (const node of this.solid) if (node.visible) set.lease.hide(node);
    if (set.scene.background) set.lease.set(set.scene, 'background', null);
    this.sky.noon.value = noon;
    this.sky.time.value = time;
    this.shade.light.value.copy(light);
    for (const flap of this.flaps) {
      const k = THREE.MathUtils.clamp((open - flap.from) / (1 - flap.from), 0, 1);
      // Falls like a wall: hesitates on its edge, then goes.
      const lean = k * k * (0.35 + 0.65 * k);
      if (flap.side === 'ceiling') {
        flap.hinge.position.y = WALL_HEIGHT + Math.sin(lean * Math.PI) * 3;
        flap.hinge.rotation.x = -lean * 2.6;
      } else {
        flap.hinge.rotation.order = 'YXZ';
        flap.hinge.rotation.x = -lean * (Math.PI / 2 + 0.05);
      }
    }
  }

  dispose() {
    for (const target of this.targets) target.dispose();
  }
}
