import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** colour, roughness, metalness, glow, grain. Every opaque part is drawn by one material that reads these per vertex. */
type Finish = readonly [color: string, rough: number, metal: number, glow: number, grain: number];
export const FINISHES: Record<string, Finish> = {
  Stone: ['#fdf1da', 0.86, 0, 0, 0.7],
  White: ['#f3ecdd', 0.3, 0, 0, 0.05],
  Lacquer: ['#7fc9b0', 0.26, 0, 0, 0.02],
  Cream: ['#f1dfbb', 0.7, 0, 0, 0.25],
  Enamel: ['#e6d8b8', 0.38, 0, 0, 0.18],
  Gold: ['#ffbe4a', 0.24, 1, 0, 0.06],
  Brass: ['#dba447', 0.32, 1, 0, 0.12],
  Steel: ['#c3cad2', 0.3, 1, 0, 0.08],
  Black: ['#1a161e', 0.38, 0, 0, 0.08],
  Graphite: ['#41404c', 0.5, 0.2, 0, 0.12],
  Rubber: ['#221e24', 0.85, 0, 0, 0.3],
  Red: ['#cf1a20', 0.3, 0, 0, 0.05],
  Poppy: ['#ee5138', 0.55, 0, 0, 0.1],
  Blue: ['#1f5aa6', 0.5, 0, 0, 0.1],
  Mint: ['#9fd6bd', 0.7, 0, 0, 0.2],
  Velvet: ['#b3121f', 0.92, 0, 0, 0.25],
  Linen: ['#ead9bd', 0.9, 0, 0, 0.22],
  Quilt: ['#ead9bd', 0.88, 0, 0, 0.22],
  Drape: ['#c9201f', 0.84, 0, 0, 0.3],
  Wood: ['#a8642f', 0.55, 0, 0, 1.6],
  Oak: ['#d3a05c', 0.55, 0, 0, 1.6],
  Walnut: ['#6b3a1d', 0.4, 0, 0, 1.6],
  Pencil: ['#f2b01e', 0.4, 0, 0, 0.08],
  Eraser: ['#f08f8f', 0.8, 0, 0, 0.2],
  Ruler: ['#f4c33a', 0.42, 0, 0, 0.12],
  Paper: ['#fff9ec', 0.9, 0, 0, 0.06],
  Lamp: ['#ffe2a6', 0.4, 0, 1.6, 0],
  Brake: ['#ff3a22', 0.4, 0, 1.2, 0],
  Leaf: ['#5d9a48', 0.7, 0, 0, 0.3],
  Seat: ['#e2a040', 0.68, 0, 0, 0.3],
};

/** A tiling height field: worn, chalky and cheap to sample. */
function grainTexture(): THREE.DataTexture {
  const n = 256;
  const height = new Float32Array(n * n);
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const [cells, gain] of [
    [6, 0.4],
    [14, 0.28],
    [34, 0.18],
    [80, 0.14],
  ] as const) {
    const lattice = Float32Array.from({ length: cells * cells }, random);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const fx = (x / n) * cells;
        const fy = (y / n) * cells;
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        const u = THREE.MathUtils.smoothstep(fx - ix, 0, 1);
        const v = THREE.MathUtils.smoothstep(fy - iy, 0, 1);
        const at = (i: number, j: number) => lattice[((iy + j) % cells) * cells + ((ix + i) % cells)];
        height[y * n + x] += gain * THREE.MathUtils.lerp(THREE.MathUtils.lerp(at(0, 0), at(1, 0), u), THREE.MathUtils.lerp(at(0, 1), at(1, 1), u), v);
      }
  }
  // Scattered pits, as in weathered limestone.
  for (let i = 0; i < 260; i++) {
    const cx = random() * n;
    const cy = random() * n;
    const r = 1 + random() * 3.2;
    for (let dy = -5; dy <= 5; dy++)
      for (let dx = -5; dx <= 5; dx++) {
        const d = Math.hypot(dx, dy) / r;
        if (d < 1) height[((Math.floor(cy + dy) + n) % n) * n + ((Math.floor(cx + dx) + n) % n)] -= 0.22 * (1 - d * d);
      }
  }
  const texture = new THREE.DataTexture(
    Uint8Array.from(height, (h) => THREE.MathUtils.clamp(h * 255, 0, 255)),
    n,
    n,
    THREE.RedFormat,
  );
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/** The colony's light seen by polished things: cyan above, golden land all round, one warm sun. */
export function skyRoom(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const scene = new THREE.Scene();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(50, 48, 32),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          vec3 c = mix(vec3(0.95, 0.72, 0.42), vec3(0.36, 0.66, 0.86), smoothstep(-0.05, 0.55, d.y));
          c = mix(c, vec3(0.42, 0.24, 0.13), smoothstep(0.02, -0.35, d.y));
          vec3 sun = normalize(vec3(-0.55, 0.62, 0.56));
          float s = max(dot(d, sun), 0.0);
          c += vec3(1.0, 0.86, 0.62) * (pow(s, 900.0) * 60.0 + pow(s, 40.0) * 2.2);
          c += vec3(1.0, 0.95, 0.86) * smoothstep(0.03, 0.0, abs(d.x - 0.2 * d.y)) * smoothstep(0.5, 0.9, d.y) * 2.4;
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  scene.add(dome);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const toneMapping = renderer.toneMapping;
  renderer.toneMapping = THREE.NoToneMapping;
  const target = pmrem.fromScene(scene, 0.01, 0.1, 100);
  renderer.toneMapping = toneMapping;
  pmrem.dispose();
  dome.geometry.dispose();
  dome.material.dispose();
  return target;
}

export type Patch = {
  key: string;
  uniforms?: Record<string, THREE.IUniform>;
  /** Declarations for the vertex stage. */
  declare: string;
  /** Runs with `transformed` and, when lighting is on, `objectNormal` writable. */
  bend: string;
  /** Statement that multiplies `vPaint.rgb` or `vFinish`. */
  dye?: string;
};

export function bendVertex(shader: THREE.WebGLProgramParametersWithUniforms, patch: Patch) {
  Object.assign(shader.uniforms, patch.uniforms);
  // Unlit materials mention the normal too, but compile it out.
  const lit = shader.vertexShader.includes('#include <normal_vertex>');
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${patch.declare}`);
  if (lit) {
    // Normals are needed before positions, so both are bent where the normal begins.
    shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\nvec3 transformed = position;\n${patch.bend}`).replace('#include <begin_vertex>', '');
  } else shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `vec3 transformed = position;\nvec3 objectNormal = vec3(0.0, 1.0, 0.0);\n${patch.bend}`);
}

const PAINT_VERTEX = /* glsl */ `
attribute vec4 aFinish; attribute vec3 aPaint; attribute float aShade;
varying vec4 vFinish; varying vec4 vPaint; varying vec3 vGrainAt; varying vec3 vGrainN;`;
const PAINT_FRAGMENT = /* glsl */ `
varying vec4 vFinish; varying vec4 vPaint; varying vec3 vGrainAt; varying vec3 vGrainN;
uniform sampler2D uGrain; uniform float uGlow;
float grainAt(vec3 p, vec3 w) { return texture2D(uGrain, p.zy).r * w.x + texture2D(uGrain, p.xz).r * w.y + texture2D(uGrain, p.xy).r * w.z; }`;

/** Shared look of the verse: finishes, reflections and the loader for its models. */
export class PaintBox {
  readonly grain = grainTexture();
  readonly room: THREE.WebGLRenderTarget;
  readonly glow = { value: 1 };
  readonly shared = new Set<unknown>();
  readonly glass: THREE.MeshPhysicalMaterial;
  readonly water: THREE.MeshPhysicalMaterial;
  private readonly loader: GLTFLoader;
  private readonly draco: DRACOLoader;
  private readonly made = new Map<string, THREE.Material>();

  /** `lite` loads the light copies of the models, for scenes that show many at once. */
  constructor(
    renderer: THREE.WebGLRenderer,
    readonly lite = false,
  ) {
    this.room = skyRoom(renderer);
    this.draco = new DRACOLoader().setDecoderPath('/props/draco/');
    this.loader = new GLTFLoader().setDRACOLoader(this.draco);
    const envMap = this.room.texture;
    this.glass = new THREE.MeshPhysicalMaterial({ color: '#dff3fb', roughness: 0.04, metalness: 0, envMap, envMapIntensity: 0.9, transparent: true, opacity: 0.055, depthWrite: false, side: THREE.DoubleSide });
    this.water = new THREE.MeshPhysicalMaterial({ color: '#4fb4ea', roughness: 0.08, metalness: 0, envMap, envMapIntensity: 1.3, transparent: true, opacity: 0.62, clearcoat: 1 });
  }

  /** The one opaque material. `patch` moves vertices, for things that assemble or dance. */
  paint(patch?: Patch, coat = false): THREE.MeshStandardMaterial {
    const key = `${patch?.key ?? 'still'}:${coat}`;
    const known = patch?.uniforms ? undefined : this.made.get(key);
    if (known) return known as THREE.MeshStandardMaterial;
    const options = { envMap: this.room.texture, envMapIntensity: 0.62, roughness: 1, metalness: 1 };
    const material = coat ? new THREE.MeshPhysicalMaterial({ ...options, clearcoat: 1, clearcoatRoughness: 0.05 }) : new THREE.MeshStandardMaterial(options);
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { uGrain: { value: this.grain }, uGlow: this.glow });
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${PAINT_VERTEX}`);
      const paint = `vFinish = aFinish; vPaint = vec4(aPaint, aShade); vGrainAt = position * 0.62; vGrainN = normal;
        #ifdef USE_INSTANCING
          vGrainAt += fract(instanceMatrix[3].xyz * 0.371);
        #endif
        ${patch?.dye ?? ''}`;
      if (patch) bendVertex(shader, patch);
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `${paint}\n#include <project_vertex>`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${PAINT_FRAGMENT}`)
        .replace(
          '#include <color_fragment>',
          /* glsl */ `#include <color_fragment>
          vec3 grainW = abs(vGrainN) + 0.001; grainW /= grainW.x + grainW.y + grainW.z;
          // Above 1 the grain is wood: the same field drawn out along the board.
          float wood = step(1.0, vFinish.w);
          float rough = mix(vFinish.w, vFinish.w - 1.0, wood);
          vec3 cut = vGrainAt * mix(vec3(1.0), vec3(3.4, 0.22, 3.4), wood);
          float grain = grainAt(cut, grainW);
          float fine = grainAt(cut * 4.7, grainW);
          float worn = (grain - 0.5) * 0.9 + (fine - 0.5) * 0.5;
          diffuseColor.rgb *= vPaint.rgb * (1.0 + worn * rough * 0.62);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.06, 0.92, 0.78), smoothstep(0.1, -0.35, worn) * rough);
          // Creases fall to plum, never to grey.
          diffuseColor.rgb *= mix(vec3(0.3, 0.19, 0.3), vec3(1.0), smoothstep(0.0, 0.92, vPaint.a));`,
        )
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vFinish.x + (fine - 0.5) * mix(0.35, 0.14, wood) * min(rough * 2.0, 1.0), 0.03, 1.0);')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vFinish.y;')
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `#include <normal_fragment_maps>
          {
            float bump = (grain + fine * 0.45) * rough * mix(0.05, 0.008, wood);
            vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
            vec3 r1 = cross(py, normal), r2 = cross(normal, px);
            float det = dot(px, r1);
            vec3 g = sign(det) * (dFdx(bump) * r1 + dFdy(bump) * r2);
            if (rough > 0.01) normal = normalize(abs(det) * normal - g);
          }`,
        )
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vPaint.rgb * vFinish.z * uGlow;')
        .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= vPaint.a; reflectedLight.indirectSpecular *= mix(0.25, 1.0, vPaint.a);');
    };
    material.customProgramCacheKey = () => `wp-paint:${key}`;
    if (!patch?.uniforms) this.made.set(key, material);
    this.shared.add(material);
    return material;
  }

  depth(patch: Patch): THREE.MeshDepthMaterial {
    const material = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    material.onBeforeCompile = (shader) => bendVertex(shader, patch);
    material.customProgramCacheKey = () => `wp-depth:${patch.key}`;
    this.shared.add(material);
    return material;
  }

  /** Load a model. Each named node becomes a group whose meshes are named after the material family they need. */
  async model(name: string): Promise<Model> {
    const gltf = await this.loader.loadAsync(`/whitepill/${name}${this.lite ? '-lite' : ''}.glb`);
    const root = new THREE.Group();
    root.name = name;
    const nodes = new Map<string, THREE.Group>();
    const convert = (source: THREE.Object3D, parent: THREE.Object3D) => {
      const group = new THREE.Group();
      group.name = source.name;
      group.position.copy(source.position);
      group.quaternion.copy(source.quaternion);
      group.scale.copy(source.scale);
      parent.add(group);
      nodes.set(source.name, group);
      const meshes: THREE.Mesh[] = source instanceof THREE.Mesh ? [source] : [];
      for (const child of source.children) {
        if (child instanceof THREE.Mesh && !child.children.length && child.name.startsWith(`${source.name}_`)) meshes.push(child);
        else convert(child, group);
      }
      const families = new Map<string, THREE.BufferGeometry[]>();
      for (const mesh of meshes) {
        const material = (mesh.material as THREE.Material).name;
        const family = FINISHES[material] ? 'Paint' : material;
        families.set(family, [...(families.get(family) ?? []), painted(mesh.geometry, FINISHES[material] ?? FINISHES.White)]);
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      for (const [family, parts] of families) {
        const geometry = parts.length > 1 ? mergeGeometries(parts)! : parts[0];
        if (parts.length > 1) for (const part of parts) part.dispose();
        const material = family === 'Glass' ? this.glass : family === 'Water' ? this.water : this.paint();
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = family;
        mesh.castShadow = family !== 'Glass';
        mesh.receiveShadow = family === 'Paint';
        if (family === 'Glass') mesh.renderOrder = 2;
        group.add(mesh);
      }
    };
    for (const child of [...gltf.scene.children]) convert(child, root);
    const node = (id: string) => {
      const found = nodes.get(id);
      if (!found) throw new Error(`${name}.glb has no "${id}"`);
      return found;
    };
    return {
      root,
      node,
      part: (id, family = 'Paint') => {
        const mesh = node(id).children.find((child): child is THREE.Mesh => child instanceof THREE.Mesh && child.name === family);
        if (!mesh) throw new Error(`${name}.glb ${id} has no ${family}`);
        return mesh;
      },
    };
  }

  dispose() {
    this.grain.dispose();
    this.room.dispose();
    this.glass.dispose();
    this.water.dispose();
    this.draco.dispose();
    for (const material of this.shared) (material as THREE.Material).dispose();
  }
}

export type Model = { root: THREE.Group; node(id: string): THREE.Group; part(id: string, family?: string): THREE.Mesh };

/** Move colour, finish and baked occlusion into plain vertex attributes. */
export function painted(source: THREE.BufferGeometry, finish: Finish, shade?: number): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const count = source.attributes.position.count;
  const plain = (attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, size: number) => {
    const out = new Float32Array(count * size);
    for (let i = 0; i < count; i++) for (let c = 0; c < size; c++) out[i * size + c] = attribute.getComponent(i, c);
    return new THREE.BufferAttribute(out, size);
  };
  geometry.setAttribute('position', plain(source.attributes.position, 3));
  geometry.setAttribute('normal', plain(source.attributes.normal, 3));
  geometry.setAttribute('uv', source.attributes.uv ? plain(source.attributes.uv, 2) : new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  const color = new THREE.Color(finish[0]);
  const paint = new Float32Array(count * 3);
  const finishes = new Float32Array(count * 4);
  const shades = new Float32Array(count);
  const baked = source.attributes.color;
  for (let i = 0; i < count; i++) {
    color.toArray(paint, i * 3);
    finishes.set([finish[1], finish[2], finish[3], finish[4]], i * 4);
    shades[i] = shade ?? (baked ? baked.getX(i) : 1);
  }
  geometry.setAttribute('aPaint', new THREE.BufferAttribute(paint, 3));
  geometry.setAttribute('aFinish', new THREE.BufferAttribute(finishes, 4));
  geometry.setAttribute('aShade', new THREE.BufferAttribute(shades, 1));
  if (source.index) geometry.setIndex([...source.index.array]);
  else geometry.setIndex(Array.from({ length: count }, (_, i) => i));
  return geometry;
}

export const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
