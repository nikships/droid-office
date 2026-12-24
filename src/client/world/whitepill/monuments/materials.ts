import * as THREE from 'three';
import { atOnce, inTurns } from '../../concert/turns';
import { PALETTE } from '../act';

type Uniforms = Record<string, THREE.IUniform>;
type Chunks = { vertexHead?: string; normal?: string; vertex?: string; head?: string; color?: string; surface?: string; bump?: string; emissive?: string; roughness?: string };

/** Splice GLSL into a built-in lit material, so it keeps the scene's lights, fog and shadows. */
export function splice<M extends THREE.Material>(material: M, key: string, uniforms: Uniforms, chunks: Chunks): M {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${chunks.vertexHead ?? ''}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${chunks.normal ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${chunks.vertex ?? ''}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${chunks.head ?? ''}`)
      .replace('#include <color_fragment>', chunks.color ?? '#include <color_fragment>')
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${chunks.roughness ?? ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${chunks.bump ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${chunks.emissive ?? ''}`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${chunks.surface ?? ''}`);
  };
  material.customProgramCacheKey = () => `whitepill-${key}`;
  return material;
}

const hash = (x: number, y: number, seed: number) => {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return n - Math.floor(n);
};

const SIZE = 512;
/** One tiling texture holds the grain of every stone: slope in xy, height in z, blotches in w. */
function* cutGrain(): Generator<void, Uint8Array<ArrayBuffer>> {
  const size = SIZE;
  const height = new Float32Array(size * size);
  const blotch = new Float32Array(size * size);
  const layer = function* (into: Float32Array, cells: number, amp: number, seed: number, shape: (n: number) => number = (n) => n, warp = 0): Generator<void> {
    const lattice = Float32Array.from({ length: cells * cells }, (_, i) => hash(i % cells, Math.floor(i / cells), seed));
    for (let y = 0; y < size; y++) {
      if (y % 32 === 0) yield;
      for (let x = 0; x < size; x++) {
        // Whole turns across the tile bend the lattice without breaking the repeat.
        const [u, v] = [(x / size) * Math.PI * 2, (y / size) * Math.PI * 2];
        const fx = (x / size) * cells + cells + warp * (Math.sin(v * 5 + 2 * Math.sin(u * 3)) + 0.6 * Math.sin(v * 13 + u * 4));
        const fy = (y / size) * cells + cells + warp * (Math.sin(u * 4 + 2 * Math.sin(v * 3)) + 0.6 * Math.sin(u * 11 - v * 5));
        const y0 = Math.floor(fy);
        const ty = (fy - y0) ** 2 * (3 - 2 * (fy - y0));
        const a = (y0 % cells) * cells;
        const b = ((y0 + 1) % cells) * cells;
        const x0 = Math.floor(fx);
        const tx = (fx - x0) ** 2 * (3 - 2 * (fx - x0));
        const x1 = (x0 + 1) % cells;
        const top = lattice[a + (x0 % cells)] * (1 - tx) + lattice[a + x1] * tx;
        const low = lattice[b + (x0 % cells)] * (1 - tx) + lattice[b + x1] * tx;
        into[y * size + x] += shape(top * (1 - ty) + low * ty) * amp;
      }
    }
  };
  for (const [i, cells] of [5, 11, 23, 47, 97, 191].entries()) yield* layer(height, cells, 0.5 ** (i * 0.8), i + 1);
  // Travertine pits and hairline cracks.
  yield* layer(height, 61, -1.1, 21, (n) => Math.max(0, n - 0.74) * 3.4, 0.9);
  yield* layer(height, 9, -0.3, 33, (n) => Math.max(0, 1 - Math.abs(n - 0.5) * 46), 0.35);
  for (const [i, cells] of [3, 7, 15, 31].entries()) yield* layer(blotch, cells, 0.5 ** i / 1.9, i + 40);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    if (y % 32 === 0) yield;
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const dx = height[y * size + ((x + 1) % size)] - height[y * size + ((x + size - 1) % size)];
      const dy = height[((y + 1) % size) * size + x] - height[((y + size - 1) % size) * size + x];
      data.set([128 + 420 * dx, 128 + 420 * dy, 90 * height[i], 255 * blotch[i]].map((v) => Math.max(0, Math.min(255, v))) as [number, number, number, number], i * 4);
    }
  }
  return data;
}

let cut: Uint8Array<ArrayBuffer> | null = null;
/** Cuts the grain ahead of the first quarry, which would otherwise hold up the page for it. */
export async function readyGrain(): Promise<void> {
  cut ??= await inTurns(cutGrain());
}
function grain(): THREE.DataTexture {
  cut ??= atOnce(cutGrain());
  const map = new THREE.DataTexture(cut, SIZE, SIZE);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
}

/** A soft storybook sky for reflections: warm sun, cyan zenith, wheat below. */
function reflections(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const scene = new THREE.Scene();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(50, 32, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: 'varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          vec3 sky = mix(vec3(0.95, 0.72, 0.46), vec3(0.24, 0.52, 0.78), smoothstep(0.0, 0.65, d.y));
          vec3 land = mix(vec3(0.62, 0.36, 0.12), vec3(0.28, 0.14, 0.08), smoothstep(0.0, -0.6, d.y));
          vec3 c = mix(land, sky, smoothstep(-0.03, 0.03, d.y));
          c += vec3(9.0, 6.6, 4.0) * smoothstep(0.93, 0.99, dot(d, normalize(vec3(-0.6, 0.62, 0.5))));
          c += vec3(1.5, 1.45, 1.3) * smoothstep(0.75, 0.85, d.x) * smoothstep(0.1, 0.3, d.y);
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  scene.add(dome);
  const generator = new THREE.PMREMGenerator(renderer);
  const target = generator.fromScene(scene, 0.02);
  generator.dispose();
  dome.geometry.dispose();
  dome.material.dispose();
  return target;
}

/** A monument's journey from headline to punchline, read by all of its stone. */
export type Turn = {
  /** 0 is doom basalt, 1 is warm limestone; the change climbs the monument from its foot. */
  turn: THREE.IUniform<number>;
  /** Height of the monument, so the climb ends at its crown. */
  height: number;
  /** Ember light in the carving. */
  ember: THREE.IUniform<number>;
};
export const newTurn = (height: number): Turn => ({ turn: { value: 0 }, ember: { value: 1 }, height });

/** A shadow thrown across stone from the front: red is its first shape, green its second. */
export type Shade = {
  tShade: THREE.IUniform<THREE.Texture>;
  /** Centre x, foot y, width and height in metres. */
  uShadeBox: THREE.IUniform<THREE.Vector4>;
  uShade: THREE.IUniform<number>;
  uShadeOpen: THREE.IUniform<number>;
};

export type Quarry = ReturnType<typeof openQuarry>;

export function openQuarry(renderer: THREE.WebGLRenderer) {
  const map = grain();
  const sky = reflections(renderer);
  const made = new Set<THREE.Material>();
  const keep = <M extends THREE.Material>(material: M) => (made.add(material), material);
  const textures = new Set<THREE.Texture>();
  const keepTexture = <T extends THREE.Texture>(texture: T) => (textures.add(texture), texture);
  const color = (value: THREE.ColorRepresentation) => ({ value: new THREE.Color(value) });

  /** Carved stone. Needs the baked vertex colours: occlusion, edge wear, per-piece tone. */
  function stone(turn: Turn, options: { dark?: string; light?: string; scale?: number; rough?: number; shade?: Shade } = {}) {
    const { dark = '#3b3440', light = '#ead9ba', scale = 1, rough = 0.88, shade } = options;
    const material = keep(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: rough, metalness: 0, vertexColors: true, envMap: sky.texture, envMapIntensity: 0.28 }));
    const uniforms = { tGrain: { value: map }, uTurn: turn.turn, uHeight: { value: turn.height }, uDark: color(dark), uLight: color(light), uGrain: { value: 1 / scale }, ...shade };
    return splice(material, shade ? 'stone-shade' : 'stone', uniforms, {
      vertexHead: 'varying vec3 vLocal; varying vec3 vFacing; varying float vRise, vAcross;',
      vertex: 'vLocal = position; vFacing = normal; vec4 stands = modelMatrix * vec4(position, 1.0); vRise = stands.y; vAcross = stands.x;',
      head: /* glsl */ `
        varying vec3 vLocal; varying vec3 vFacing; varying float vRise, vAcross;
        ${shade ? 'uniform sampler2D tShade; uniform vec4 uShadeBox; uniform float uShade, uShadeOpen;' : ''}
        uniform mat3 normalMatrix; uniform sampler2D tGrain; uniform float uTurn, uHeight, uGrain; uniform vec3 uDark, uLight;
        vec4 gCoarse, gFine; vec3 gWeight, gLean;
        // One read per axis gives both the blend and the slope it bends the normal by.
        vec4 triplanar(vec3 p, vec3 w, float strength) {
          vec4 x = texture2D(tGrain, p.zy), y = texture2D(tGrain, p.xz), z = texture2D(tGrain, p.xy);
          vec2 a = x.xy - 0.5, b = y.xy - 0.5, c = z.xy - 0.5;
          gLean += strength * (vec3(0.0, a.y, a.x) * w.x + vec3(b.x, 0.0, b.y) * w.y + vec3(c.xy, 0.0) * w.z);
          return x * w.x + y * w.y + z * w.z;
        }`,
      color: /* glsl */ `
        gWeight = pow(abs(normalize(vFacing)), vec3(4.0)); gWeight /= gWeight.x + gWeight.y + gWeight.z;
        gLean = vec3(0.0);
        gCoarse = triplanar(vLocal * uGrain * 0.11, gWeight, 0.85);
        gFine = triplanar(vLocal * uGrain * 0.63 + 0.37, gWeight, 0.7);
        float occlusion = vColor.r, wear = vColor.g, tone = vColor.b;
        float front = uTurn * (uHeight + 6.0) - 2.0 + (gCoarse.w - 0.5) * 7.0;
        float turned = uTurn >= 1.0 ? 1.0 : uTurn <= 0.0 ? 0.0 : smoothstep(0.0, 1.6, front - vRise);
        vec3 body = mix(uDark, uLight, turned);
        body *= 0.80 + 0.34 * gCoarse.w + 0.16 * (tone - 0.5) + 0.42 * (gFine.z - 0.36);
        // Rain streaks under every ledge, and ochre lichen where the sun rarely reaches.
        float streak = texture2D(tGrain, vec2((vLocal.x + vLocal.z) * 0.16, vLocal.y * 0.012)).w;
        body *= 1.0 - 0.30 * smoothstep(0.52, 0.78, streak) * gWeight.z;
        float lichen = smoothstep(0.60, 0.74, gCoarse.w * 0.7 + gFine.w * 0.42) * (0.35 + 0.65 * turned);
        body = mix(body, mix(vec3(0.20, 0.17, 0.16), vec3(0.62, 0.42, 0.16), turned), lichen * 0.42);
        body = mix(body, body * 1.55 + 0.05, smoothstep(0.15, 0.8, wear) * 0.75);
        vec3 crevice = mix(vec3(0.16, 0.08, 0.14), vec3(0.42, 0.24, 0.22), turned);
        body *= mix(crevice, vec3(1.0), smoothstep(0.05, 0.95, occlusion));
        ${
          shade
            ? `vec2 thrown = (vec2(vAcross, vRise) - uShadeBox.xy) / uShadeBox.zw + vec2(0.5, 0.0);
        vec2 caught = texture2D(tShade, clamp(thrown, 0.002, 0.998)).rg;
        body = mix(body, body * vec3(0.10, 0.045, 0.12), mix(caught.r, caught.g, uShadeOpen) * uShade);`
            : ''
        }
        diffuseColor.rgb *= body;`,
      roughness: 'roughnessFactor = clamp(roughnessFactor - 0.22 * gFine.z + 0.08, 0.35, 1.0);',
      bump: /* glsl */ `
        normal = normalize(normal - normalMatrix * (gLean - vFacing * dot(gLean, vFacing)));`,
      emissive: /* glsl */ `
        float rim = exp(-abs(front - 0.8 - vRise) * 1.3) * step(0.001, uTurn) * step(uTurn, 0.999);
        totalEmissiveRadiance += vec3(3.2, 1.7, 0.55) * rim * (0.35 + gFine.z);`,
    });
  }

  /** The cut of a letter: embers while the headline frightens, burnt copper once it is funny, dark enough to read on pale stone. */
  function inlay(turn: Turn, gold = '#a8450f') {
    const material = keep(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.42, metalness: 0.55, envMap: sky.texture, envMapIntensity: 0.7 }));
    return splice(
      material,
      'inlay',
      { uTurn: turn.turn, uEmber: turn.ember, uGold: color(gold) },
      {
        head: 'uniform float uTurn, uEmber; uniform vec3 uGold;',
        color: 'diffuseColor.rgb = mix(vec3(0.10, 0.02, 0.02), uGold, smoothstep(0.25, 0.8, uTurn));',
        emissive: 'totalEmissiveRadiance += vec3(1.9, 0.16, 0.05) * uEmber * (1.0 - smoothstep(0.1, 0.6, uTurn)) + uGold * 0.04 * uTurn;',
      },
    );
  }

  /** Anything that isn't stone, by the name its Blender material was given. */
  const paint = (options: THREE.MeshPhysicalMaterialParameters & { baked?: boolean }) => {
    const { baked = true, ...rest } = options;
    const material = keep(new THREE.MeshPhysicalMaterial({ envMap: sky.texture, envMapIntensity: 0.55, ...rest, vertexColors: baked }));
    if (!baked) return material;
    return splice(material, 'paint', {}, { color: 'diffuseColor.rgb *= mix(vec3(0.30, 0.16, 0.20), vec3(1.0), smoothstep(0.05, 0.95, vColor.r)) * (1.0 + 0.35 * smoothstep(0.2, 0.9, vColor.g));' });
  };
  const gold = () => paint({ color: '#e6a93a', metalness: 1, roughness: 0.32, envMapIntensity: 1.3 });
  const brass = () => paint({ color: '#c08a3e', metalness: 1, roughness: 0.36, envMapIntensity: 1.1 });
  const porcelain = () => paint({ color: PALETTE.white, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 0.5 });

  return {
    map,
    sky: sky.texture,
    keep,
    keepTexture,
    stone,
    inlay,
    paint,
    gold,
    brass,
    porcelain,
    dispose() {
      for (const material of made) material.dispose();
      for (const texture of textures) texture.dispose();
      map.dispose();
      sky.dispose();
    },
  };
}
