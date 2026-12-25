import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FLOOR, WALL_HEIGHT } from '../../../../shared/layout';
import type { Host } from '../../concert/act';
import type { OfficeSet } from '../../concert/office/set';
import { breathe } from '../../concert/turns';

const DEPTH = FLOOR.maxZ - FLOOR.minZ;
const WIDTH = FLOOR.maxX - FLOOR.minX;
type Side = 'west' | 'north' | 'south' | 'east' | 'ceiling';
const SIZE: Record<Side, [number, number]> = { west: [DEPTH, WALL_HEIGHT], east: [DEPTH, WALL_HEIGHT], north: [WIDTH, WALL_HEIGHT], south: [WIDTH, WALL_HEIGHT], ceiling: [WIDTH, DEPTH] };

/** Something with its own feet on the floor, however close to the wall it was pushed. The jukebox is one. */
const stands = ({ min, max }: THREE.Box3) => min.y > -0.05 && min.y < 0.3 && max.y < 2.6 && Math.min(max.x - min.x, max.z - min.z) > 0.3 && Math.max(max.x - min.x, max.z - min.z) < 2.4;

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
      if (!floor && !(inside && stands(bounds)) && (!inside || flush || max.y > 3.4 || min.y < -0.2)) found.push(node);
    }
    for (const child of node.children) visit(child);
  };
  visit(set.scene);
  return found;
}

/** `paper(p)`: what the room is wrapped in, with a ribbon across the middle both ways, `p` metres from where they cross. */
export const PRINT = /* glsl */ `
  float disc(vec2 p, float r) { float d = length(p) - r; return 1.0 - smoothstep(-0.02, 0.02, d); }
  vec3 paper(vec2 p) {
    vec2 cell = p / 1.7;
    float row = floor(cell.y);
    vec2 q = (fract(cell + vec2(0.5 * mod(row, 2.0), 0.0)) - 0.5) * 1.7;
    float turn = mod(floor(cell.x + 0.5 * mod(row, 2.0)) + row, 2.0) < 1.0 ? 0.6 : -0.6;
    q = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * q;
    vec3 c = mix(vec3(0.72, 0.13, 0.08), vec3(0.8, 0.2, 0.1), step(0.5, fract((p.x + p.y) * 0.6)));
    // Capsules, half gold and half blue, with a shine along the top.
    float d = length(vec2(max(abs(q.x) - 0.27, 0.0), q.y)) - 0.17;
    float pill = 1.0 - smoothstep(-0.012, 0.012, d);
    vec3 shell = mix(vec3(0.95, 0.6, 0.12), vec3(0.08, 0.42, 0.72), smoothstep(-0.01, 0.01, q.x));
    shell = mix(shell, vec3(1.0, 0.82, 0.5), 0.55 * disc(vec2(max(abs(q.x) - 0.2, 0.0), q.y - 0.07), 0.025));
    c = mix(c * (1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.1, d))), shell, pill);
    // The ribbon, with a woven edge and its own shadow.
    vec2 r = abs(p);
    float near = min(r.x, r.y) - 0.62;
    c *= 1.0 - 0.45 * (1.0 - smoothstep(0.0, 0.22, near));
    float weave = 0.9 + 0.1 * sin((r.x < r.y ? p.y : p.x) * 60.0);
    vec3 satin = mix(vec3(0.93, 0.56, 0.1), vec3(1.0, 0.72, 0.25), 0.5 + 0.5 * cos((r.x < r.y ? p.x : p.y) * 5.0)) * weave;
    satin *= 1.0 - 0.3 * smoothstep(-0.12, -0.08, near);
    return mix(satin, c, smoothstep(-0.01, 0.01, near));
  }`;

/** The outside of the room, and corrugated card where it was cut. */
const PAPER = /* glsl */ `
  uniform sampler2D map;
  uniform vec3 light, sun;
  uniform vec2 size;
  varying vec2 vUv;
  varying vec3 vN, vW, vP;
  ${PRINT}
  void main() {
    vec3 n = normalize(vW) * (gl_FrontFacing ? 1.0 : -1.0);
    vec3 day = vec3(0.42, 0.4, 0.46) + vec3(0.95, 0.76, 0.5) * max(dot(n, sun), 0.0);
    vec3 c;
    if (vN.z > 0.5) c = min(texture2D(map, vUv).rgb, 2.0);
    else if (vN.z < -0.5) c = paper(vP.xy - vec2(0.0, 0.5 * size.y)) * day;
    else {
      float along = abs(vN.x) > 0.5 ? vP.y : vP.x;
      float flute = smoothstep(-0.02, 0.02, abs(vP.z + 0.15 + 0.1 * sin(along * 14.0)) - 0.022);
      c = mix(vec3(0.86, 0.6, 0.34), vec3(0.4, 0.22, 0.12), flute * (1.0 - smoothstep(0.1, 0.125, abs(vP.z + 0.15)))) * day;
    }
    gl_FragColor = vec4(c * light, 1.0);
  }`;

/** Two loops, a knot and two tails, for the middle of the lid. */
function bow() {
  const loop = (points: [number, number, number][]) => {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    const strip = new THREE.PlaneGeometry(1, 1.24, 40, 1);
    const at = strip.getAttribute('position');
    const [spot, along] = [new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < at.count; i++) {
      const k = at.getX(i) + 0.5;
      curve.getPoint(k, spot);
      curve.getTangent(k, along);
      // Pinched at the knot.
      const wide = at.getY(i) * (0.45 + 0.75 * Math.sin(Math.min(1, k * (points.length > 4 ? 1 : 0.6)) * Math.PI));
      at.setXYZ(i, spot.x, spot.y, spot.z + wide);
    }
    strip.computeVertexNormals();
    return strip;
  };
  const parts = [-1, 1].flatMap((s) => [
    loop([
      [0, 0.2, 0],
      [s * 1.5, 1.3, 0],
      [s * 3, 1.5, 0.1],
      [s * 3.3, 0.7, 0.1],
      [s * 1.7, 0.15, 0],
      [0, 0.15, 0],
    ]),
    loop([
      [0, 0.2, 0],
      [s * 1, 0.3, s * 1],
      [s * 2.2, 0.12, s * 2.3],
      [s * 3, 0.2, s * 3.4],
    ]),
  ]);
  const knot = new THREE.SphereGeometry(0.62, 20, 12).scale(1, 0.75, 1.1).translate(0, 0.3, 0);
  const merged = mergeGeometries([...parts, knot]);
  for (const part of [...parts, knot]) part.dispose();
  return merged;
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
  private readonly shade = { light: { value: new THREE.Color(1, 1, 1) }, sun: { value: new THREE.Vector3(-0.55, 0.75, 0.35).normalize() } };

  private constructor(
    private readonly solid: readonly THREE.Object3D[],
    beyond: THREE.CubeTexture,
  ) {
    this.sky = { map: { value: beyond }, bright: { value: 1 } };
  }

  /**
   * `dressed` does some work with the room lit and dressed as it should look in the pictures, and puts it back: the
   * owner is still in there, and sees a frame of it between one wall and the next. `solid` is what goes with the walls,
   * and `beyond` what is out there, seen from the middle of the floor.
   */
  static async make({ renderer, picture }: Host, set: OfficeSet, solid: readonly THREE.Object3D[], beyond: THREE.CubeTexture, dressed: (work: () => void) => void): Promise<GiftBox> {
    const box = new GiftBox(solid, beyond);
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
    for (const side of Object.keys(SIZE) as Side[]) {
      const [w, h] = SIZE[side];
      const target = new THREE.WebGLRenderTarget(Math.round(1700 * Math.min(1, w / 30)), Math.round((1700 * Math.min(1, w / 30) * h) / w), {
        type: THREE.HalfFloatType,
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
        anisotropy: 8,
        samples: 4,
      });
      box.targets.push(target);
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
      const run = () =>
        dressed(() => {
          const before = renderer.getRenderTarget();
          renderer.setRenderTarget(target);
          renderer.render(set.scene, camera);
          renderer.setRenderTarget(before);
        });
      await picture(run);
      await breathe();

      const hinge = new THREE.Group();
      hinge.position.set(...at);
      hinge.rotation.y = yaw;
      const panel = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, 0.3).translate(0, h / 2, -0.15),
        new THREE.ShaderMaterial({
          uniforms: { map: { value: target.texture }, size: { value: new THREE.Vector2(w, h) }, ...box.shade },
          vertexShader: 'varying vec2 vUv; varying vec3 vN, vW, vP; void main() { vUv = uv; vN = normal; vP = position; vW = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
          fragmentShader: PAPER,
        }),
      );
      if (side === 'ceiling') panel.rotation.x = Math.PI / 2;
      hinge.add(panel);
      if (side === 'ceiling') {
        const ribbon = new THREE.Mesh(
          bow(),
          new THREE.ShaderMaterial({
            uniforms: box.shade,
            side: THREE.DoubleSide,
            vertexShader: 'varying vec3 vW; void main() { vW = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
            fragmentShader:
              'uniform vec3 light, sun; varying vec3 vW; void main() { vec3 n = normalize(vW) * (gl_FrontFacing ? 1.0 : -1.0); gl_FragColor = vec4(vec3(1.0, 0.62, 0.16) * (vec3(0.42, 0.38, 0.4) + vec3(0.95, 0.76, 0.5) * max(dot(n, sun), 0.0)) * light, 1.0); }',
          }),
        );
        ribbon.position.set(0, 0.3, h / 2);
        hinge.add(ribbon);
      }
      box.group.add(hinge);
      box.flaps.push({ side, hinge, from: { ceiling: 0, west: 0.2, north: 0.3, south: 0.3, east: 0.3 }[side], way: new THREE.Vector3(-1, 0, 0) });
    }

    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(300, 48, 24),
      new THREE.ShaderMaterial({
        uniforms: box.sky,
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
    box.group.add(dome);
    return box;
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
        // Right over, so the bow is the last they see of it.
        flap.hinge.rotation.x = -3.5 * k * k * (3 - 2 * k) * 0.95;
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
