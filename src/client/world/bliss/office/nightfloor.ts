import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { DESK } from '../performer';
import { patch } from '../../whitepill/stage/kit';

/**
 * Where the desks stand: files either side of the aisle, and rows at one pitch, counted away from the owner. Row 0 is at
 * `near`. There is open floor behind them where the machine stood, and then the rows from `behind` back to -`rows`.
 */
export const GRID = { files: [2.2, 5.2], near: -5, pitch: 2.7, rows: 12, behind: -8 } as const;
/** The place of a desk's lamp in the table the floor reads. */
export const cellOf = (row: number, file: number) => (row + GRID.rows) * GRID.files.length * 2 + file;
/** The lamp on every desk, from the middle of the seat. */
export const DESK_LAMP = new THREE.Vector3(-0.56, DESK.keys.y - 0.03, DESK.keys.z + 0.3);

export const CITY = /* glsl */ `
float h(float n) { return fract(sin(n * 127.1) * 43758.5); }
vec3 dusk(float y) {
  vec3 c = mix(vec3(0.27, 0.33, 0.68), vec3(0.05, 0.095, 0.36), smoothstep(2.0, 20.0, y));
  return mix(c, vec3(0.006, 0.012, 0.06), smoothstep(16.0, 90.0, y));
}`;

const { files, near, pitch, rows } = GRID;
const WIDE = files.length * 2;
const LONG = rows * 2 + 1;

const MIRROR = [1280, 800] as const;
/**
 * A waxed office floor that turns, on the bar, into a black mirror. It reflects whatever is really there, but for `dull`,
 * which nobody could make out in the wax.
 */
export function polished(envMap: THREE.Texture, dull: readonly THREE.Object3D[]) {
  const mirror = new Reflector(new THREE.PlaneGeometry(900, 900), { textureWidth: MIRROR[0], textureHeight: MIRROR[1], clipBias: 0.002, multisample: 0 });
  mirror.rotateX(-Math.PI / 2);
  const plain = mirror.material as THREE.ShaderMaterial;
  const seen = mirror.getRenderTarget().texture;
  // The wax is not quite flat, so what it mirrors is soft: read from a smaller copy.
  seen.generateMipmaps = true;
  seen.minFilter = THREE.LinearMipmapLinearFilter;
  const lamps = new THREE.DataTexture(new Float32Array(WIDE * LONG), WIDE, LONG, THREE.RedFormat, THREE.FloatType);
  lamps.needsUpdate = true;
  const uniforms = {
    tSeen: { value: seen },
    // The reflector goes on writing to the matrix it made its own material with.
    uSeen: { value: plain.uniforms.textureMatrix.value as THREE.Matrix4 },
    tLamps: { value: lamps },
    /** 0 wax, 1 black glass. */
    uBlack: { value: 0 },
    /** The share of its width and height that the mirror is drawn at. */
    uShare: { value: 1 },
    /** Light from under the machine as it goes up. */
    uUnder: { value: 0 },
    /** A ring of lit tiles: its middle, how far out it is, and how bright. */
    uWave: { value: new THREE.Vector4() },
    uWaveTint: { value: new THREE.Color() },
    /** A ring on every kick, from wherever the dance is. */
    uRing: { value: new THREE.Vector4() },
  };
  plain.dispose();
  const material = patch(new THREE.MeshStandardMaterial({ color: '#1f2840', roughness: 0.42, envMap, envMapIntensity: 0.12 }), 'bliss-polished', uniforms, {
    head: 'varying vec3 vFloor;\nvarying vec4 vSeen;\nuniform mat4 uSeen;',
    vertex: { begin_vertex: 'vFloor = (modelMatrix * vec4(position, 1.0)).xyz;\nvSeen = uSeen * vec4(position, 1.0);' },
    fragmentHead: /* glsl */ `varying vec3 vFloor;\nvarying vec4 vSeen;\nuniform sampler2D tSeen, tLamps;\nuniform float uBlack, uUnder, uShare;\nuniform vec4 uRing, uWave;\nuniform vec3 uWaveTint;\nfloat chance(float n) { return fract(sin(n * 127.1) * 43758.5); }`,
    fragment: {
      emissivemap_fragment: /* glsl */ `
        vec3 way = normalize(vFloor - cameraPosition);
        float level = 1.0 - min(abs(way.y), 1.0);
        // Big square tiles, each laid a hair out of true.
        vec2 tile = vFloor.xz / 1.2;
        vec2 id = floor(tile);
        vec2 seam = abs(fract(tile) - 0.5);
        float joint = smoothstep(0.5 - 0.012 - fwidth(tile.x + tile.y), 0.5, max(seam.x, seam.y)) * (1.0 - uBlack);
        vec2 uv = vSeen.xy / vSeen.w;
        uv += (vec2(chance(id.x + id.y * 57.0), chance(id.x * 31.0 + id.y)) - 0.5) * 0.012 * (1.0 - uBlack);
        vec2 from = vFloor.xz - uRing.xy;
        float r = max(length(from), 0.1);
        float ring = (r - 0.6 - uRing.z * 5.0) * 3.2;
        uv += from / r * sin(ring * 2.4) * exp(-ring * ring * 0.35) * (1.0 - uRing.z) * uRing.w * 0.012;
        float soft = max(0.0, mix(2.4, 0.0, uBlack) + log2(uShare));
        // Past the edge of the part that is drawn there is something else.
        vec2 texel = exp2(soft + 1.0) / vec2(${MIRROR[0]}.0, ${MIRROR[1]}.0);
        vec3 mirrored = textureLod(tSeen, clamp(uv * uShare, texel, uShare - texel), soft).rgb;
        float shine = mix(0.06 + 0.6 * pow(level, 4.0), 0.34 + 0.52 * pow(level, 3.0), uBlack);
        vec3 glow = mirrored * shine * (1.0 - 0.6 * joint);

        // Lamplight falls past the edge of each desk.
        float row = clamp(floor((${near.toFixed(2)} - vFloor.z) / ${pitch.toFixed(2)} + 0.7), ${(-rows).toFixed(1)}, ${rows.toFixed(1)});
        float side = step(0.0, vFloor.x);
        float outer = step(${((files[0] + files[1]) / 2).toFixed(2)}, abs(vFloor.x));
        int file = side > 0.5 ? 2 + int(outer) : 1 - int(outer);
        float on = texelFetch(tLamps, ivec2(file, int(row) + ${rows}), 0).r;
        vec2 seat = vec2(vFloor.x - (side * 2.0 - 1.0) * mix(${files[0].toFixed(2)}, ${files[1].toFixed(2)}, outer), vFloor.z - (${near.toFixed(2)} - row * ${pitch.toFixed(2)}));
        vec2 fall = seat - vec2(${DESK_LAMP.x.toFixed(2)}, 1.25);
        glow += on * vec3(1.0, 0.7, 0.36) * 0.24 * exp(-dot(fall * vec2(1.0, 1.25), fall * vec2(1.0, 1.25)) * 1.7) * (1.0 - 0.5 * joint);
        vec2 below = vFloor.xz + vec2(0.0, 2.8);
        // Each tile lights as a whole, and cools down behind the ring.
        float out_ = uWave.z - length((id + 0.5) * 1.2 - uWave.xy);
        float hot = smoothstep(-0.9, 0.3, out_) * exp(-max(out_, 0.0) * 0.55) * (0.65 + 0.35 * chance(id.x * 13.0 + id.y * 7.0));
        glow += uWaveTint * uWave.w * hot * (1.0 - joint) * (0.35 + 0.65 * smoothstep(0.5, 0.1, max(seam.x, seam.y)));
        glow += uUnder * vec3(0.24, 0.55, 1.0) * exp(-dot(below, below) * 0.022) * (1.0 - 0.5 * joint);
        totalEmissiveRadiance += glow;`,
      // What it mirrors is really there, so no light may shine in it a second time, and black glass has none of its own on it.
      lights_fragment_end: 'reflectedLight.directDiffuse *= 1.0 - uBlack;\nreflectedLight.indirectDiffuse *= 1.0 - uBlack;\nreflectedLight.directSpecular = vec3(0.0);\nreflectedLight.indirectSpecular *= 1.0 - uBlack;',
    },
  });
  mirror.material = material;
  const { viewport } = mirror.getRenderTarget();
  const reflect = mirror.onBeforeRender;
  let idle = false;
  mirror.onBeforeRender = function (...given) {
    if (idle) return;
    const [, scene] = given;
    const out = uniforms.uBlack.value > 0 ? [] : dull.filter(({ visible }) => visible);
    for (const each of out) each.visible = false;
    // Everything is where the picture itself has just put it.
    const { matrixWorldAutoUpdate } = scene;
    scene.matrixWorldAutoUpdate = false;
    reflect.apply(this, given);
    scene.matrixWorldAutoUpdate = matrixWorldAutoUpdate;
    for (const each of out) each.visible = true;
  };
  mirror.receiveShadow = true;
  return {
    mesh: mirror,
    uniforms,
    /** Wax blurs what it mirrors, so half as many pixels each way are enough until it turns to glass. */
    show(black: number) {
      uniforms.uBlack.value = black;
      uniforms.uShare.value = black > 0 ? 1 : 0.5;
      viewport.set(0, 0, MIRROR[0] * uniforms.uShare.value, MIRROR[1] * uniforms.uShare.value);
    },
    /** Whoever only looks in from another place, falling, is spared what the wax mirrors: it would be the whole place once more. */
    rest(from: boolean) {
      idle = from;
    },
    /** How bright each lamp is, by its cell. */
    light(levels: readonly number[], cells: readonly number[]) {
      const data = lamps.image.data as unknown as Float32Array;
      for (const [i, cell] of cells.entries()) data[cell] = levels[i];
      lamps.needsUpdate = true;
    },
    dispose() {
      lamps.dispose();
      mirror.geometry.dispose();
      material.dispose();
      mirror.dispose();
    },
  };
}
