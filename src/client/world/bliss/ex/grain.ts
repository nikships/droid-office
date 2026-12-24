import * as THREE from 'three';

const SIZE = 512;
/** Cells of the coarsest octave across the texture. It tiles. */
const CELLS = 16;

/** Smooth noise in green and four octaves of it in red, so a shader pays one fetch for either. */
export function buildGrain() {
  const table = new Float32Array(4096);
  let seed = 23;
  for (let i = 0; i < table.length; i++) {
    seed = (seed * 16807) % 2147483647;
    table[i] = seed / 2147483647;
  }
  const at = (i: number, j: number, n: number, salt: number) => table[(((i % n) + ((j % n) * 57 + salt * 131)) * 73) & 4095];
  const smooth = (f: number) => f * f * (3 - 2 * f);
  const noise = (x: number, y: number, n: number, salt: number) => {
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [u, w] = [smooth(x - i), smooth(y - j)];
    const top = at(i, j, n, salt) * (1 - u) + at(i + 1, j, n, salt) * u;
    const low = at(i, j + 1, n, salt) * (1 - u) + at(i + 1, j + 1, n, salt) * u;
    return top * (1 - w) + low * w;
  };
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const [u, w] = [(x / SIZE) * CELLS, (y / SIZE) * CELLS];
      const one = noise(u, w, CELLS, 0);
      const all = noise(u, w, CELLS, 1) * 0.52 + noise(u * 2, w * 2, CELLS * 2, 2) * 0.27 + noise(u * 4, w * 4, CELLS * 4, 3) * 0.14 + noise(u * 8, w * 8, CELLS * 8, 4) * 0.07;
      data.set([all * 255, one * 255, 0, 255], (y * SIZE + x) * 4);
    }
  const texture = new THREE.DataTexture(data, SIZE, SIZE);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
/** Needs a `uGrain` uniform. */
export const GRAIN = /* glsl */ `
uniform sampler2D uGrain;
float nHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float nNoise(vec2 p) { return texture2D(uGrain, p / ${CELLS}.0).g; }
float nFbm(vec2 p) { return texture2D(uGrain, p / ${CELLS}.0).r; }`;
