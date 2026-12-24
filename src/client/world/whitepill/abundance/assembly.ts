import * as THREE from 'three';
import { bendVertex, type PaintBox, type Patch } from './paint';

export type Piece = {
  at: THREE.Matrix4;
  /** When the piece lands, on the assembly's own clock. */
  lands: number;
  /** Where it flies in from, relative to its place, in the parent's space. */
  from: THREE.Vector3;
  /** Height of the arc it travels. */
  arc?: number;
  tint?: THREE.ColorRepresentation;
};

const DECLARE = /* glsl */ `
attribute vec4 iFrom; attribute vec4 iVia; attribute vec3 iSpin;
uniform float uBuild; uniform float uFlight;
vec3 turn(vec3 v, vec3 axis, float a) { return v * cos(a) + cross(axis, v) * sin(a) + axis * dot(axis, v) * (1.0 - cos(a)); }`;
const BEND = /* glsl */ `{
  float since = uBuild - iFrom.w;
  float k = clamp(since / (uFlight * iVia.w) + 1.0, 0.0, 1.0);
  float away = 1.0 - k * k * (1.6 - 0.6 * k);
  float hit = since > 0.0 ? exp(-since * 9.0) : 0.0;
  vec3 axis = normalize(iSpin + 1e-5);
  float angle = length(iSpin) * away;
  transformed = turn(transformed, axis, angle) * (since > -uFlight * iVia.w ? min(1.0, k * 6.0) * (1.0 + 0.09 * hit) : 0.0);
  objectNormal = turn(objectNormal, axis, angle);
  transformed += iFrom.xyz * away + iVia.xyz * sin(3.14159 * k) * (1.0 - k * 0.4);
}`;

/** A box of the part's size, added after its triangles. The shadow pass draws the box and nothing else does. */
function withStandIn(geometry: THREE.BufferGeometry, mesh: THREE.InstancedMesh) {
  geometry.computeBoundingBox();
  const size = geometry.boundingBox!.getSize(new THREE.Vector3()).multiplyScalar(0.95);
  const middle = geometry.boundingBox!.getCenter(new THREE.Vector3());
  const block = new THREE.BoxGeometry(size.x, size.y, size.z).translate(middle.x, middle.y, middle.z);
  const first = geometry.attributes.position.count;
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    const own = block.attributes[name];
    const array = new Float32Array((first + block.attributes.position.count) * attribute.itemSize);
    array.set(attribute.array);
    if (own) array.set(own.array, first * attribute.itemSize);
    geometry.setAttribute(name, new THREE.BufferAttribute(array, attribute.itemSize));
  }
  const detail = geometry.index!.count;
  geometry.setIndex([...geometry.index!.array, ...[...block.index!.array].map((i) => i + first)]);
  geometry.setDrawRange(0, detail);
  mesh.onBeforeShadow = () => geometry.setDrawRange(detail, block.index!.count);
  mesh.onAfterShadow = () => geometry.setDrawRange(0, detail);
}

/** Many copies of one part that fly into place. The whole flight is computed on the GPU from one clock. */
export class Assembly {
  readonly group = new THREE.Group();
  private readonly clock = { value: 0 };
  private readonly patch: Patch;
  private readonly material: THREE.Material;
  private readonly depth: THREE.Material;

  constructor(
    private readonly box: PaintBox,
    key: string,
    flight: number,
  ) {
    this.patch = { key: 'assembly', uniforms: { uBuild: this.clock, uFlight: { value: flight } }, declare: DECLARE, bend: BEND, dye: '\n#ifdef USE_INSTANCING_COLOR\nvPaint.rgb *= instanceColor;\n#endif\n' };
    this.material = box.paint(this.patch);
    this.depth = box.depth(this.patch);
    this.group.name = key;
  }

  set build(value: number) {
    this.clock.value = value;
  }

  /** Use another material family, such as lights or glass, for parts that ride along. */
  dress<T extends THREE.Material>(material: T, own: (shader: THREE.WebGLProgramParametersWithUniforms) => void = () => undefined, key = 'dressed'): T {
    material.onBeforeCompile = (shader) => {
      bendVertex(shader, this.patch);
      own(shader);
    };
    material.customProgramCacheKey = () => `wp-assembly:${key}`;
    this.box.shared.add(material);
    return material;
  }

  add(geometry: THREE.BufferGeometry, pieces: readonly Piece[], random: () => number, material: THREE.Material = this.material, shadow: boolean | 'box' = true): THREE.InstancedMesh {
    const own = geometry.clone();
    const mesh = new THREE.InstancedMesh(own, material, pieces.length);
    if (shadow === 'box') withStandIn(own, mesh);
    const from = new Float32Array(pieces.length * 4);
    const via = new Float32Array(pieces.length * 4);
    const spin = new Float32Array(pieces.length * 3);
    const inverse = new THREE.Matrix3();
    const v = new THREE.Vector3();
    const color = new THREE.Color();
    pieces.forEach((piece, i) => {
      mesh.setMatrixAt(i, piece.at);
      inverse.setFromMatrix4(piece.at).invert();
      v.copy(piece.from)
        .applyMatrix3(inverse)
        .toArray(from, i * 4);
      from[i * 4 + 3] = piece.lands;
      v.set(0, piece.arc ?? 0, 0)
        .applyMatrix3(inverse)
        .toArray(via, i * 4);
      via[i * 4 + 3] = 0.75 + random() * 0.5;
      if (piece.from.lengthSq() > 0)
        v.set(random() - 0.5, random() - 0.5, random() - 0.5)
          .normalize()
          .multiplyScalar(2 + random() * 4)
          .toArray(spin, i * 3);
      if (piece.tint) mesh.setColorAt(i, color.set(piece.tint));
    });
    own.setAttribute('iFrom', new THREE.InstancedBufferAttribute(from, 4));
    own.setAttribute('iVia', new THREE.InstancedBufferAttribute(via, 4));
    own.setAttribute('iSpin', new THREE.InstancedBufferAttribute(spin, 3));
    mesh.castShadow = !!shadow;
    mesh.receiveShadow = true;
    mesh.customDepthMaterial = this.depth;
    // Pieces fly far outside the bounds of where they land.
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return mesh;
  }
}

const m = new THREE.Matrix4();
const e = new THREE.Euler();
const q = new THREE.Quaternion();
export function place(x: number, y: number, z: number, ry = 0, scale: number | readonly [number, number, number] = 1, rx = 0, rz = 0): THREE.Matrix4 {
  const s = typeof scale === 'number' ? ([scale, scale, scale] as const) : scale;
  return m.compose(new THREE.Vector3(x, y, z), q.setFromEuler(e.set(rx, ry, rz, 'YXZ')), new THREE.Vector3(...s)).clone();
}
