import * as THREE from 'three';
import { ANISOTROPY } from './texture-quality';
import { metalOrPaint, restyle, toon, toonUnique } from './toon';

type Grain = 'wood' | 'fabric' | 'bronze';
const tiles = new Map<Grain, { map: THREE.DataTexture; normalMap: THREE.DataTexture }>();
const TAU = 2 * Math.PI;

function relief(kind: Grain, u: number, v: number, noise: number) {
  if (kind === 'fabric') {
    const warp = Math.sin(TAU * 32 * u);
    const weft = Math.sin(TAU * 32 * v);
    return 0.58 + 0.24 * warp * weft + 0.09 * Math.cos(TAU * 16 * (u + v)) + 0.18 * noise;
  }
  if (kind === 'bronze') {
    const r = Math.hypot(u - 0.5, v - 0.5);
    const theta = Math.atan2(v - 0.5, u - 0.5);
    const strikes = Math.sin(theta * 65 + r * 40) * Math.sin(r * 176 + Math.cos(theta * 25));
    const rim = r > 0.422 && r < 0.444;
    return (rim ? 0.24 : 0.7) + (r > 0.14 ? 0.16 * strikes : 0) + 0.09 * Math.sin(r * 800) + 0.08 * noise;
  }
  const knot = Math.exp(-70 * ((u - 0.72) ** 2 + (v - 0.34) ** 2));
  const wave = Math.sin(TAU * (u + v)) + 0.35 * Math.cos(TAU * (3 * u - 2 * v));
  const ring = TAU * (v * 15 + wave * 0.3 + 1.9 * knot);
  const latewood = Math.max(0, Math.sin(ring + 0.55 * Math.sin(3 * ring))) ** 4;
  return 0.78 - 0.32 * latewood + 0.11 * Math.cos(6 * ring) + 0.07 * Math.sin(11 * ring) + 0.12 * noise;
}

function tile(kind: Grain) {
  const cached = tiles.get(kind);
  if (cached) return cached;
  const size = kind === 'fabric' ? 256 : 512;
  const heights = new Float32Array(size * size);
  let seed = 273;
  for (let i = 0; i < heights.length; i++) {
    seed = (seed * 16807) % 2147483647;
    heights[i] = relief(kind, (i % size) / size, Math.floor(i / size) / size, seed / 2147483647 - 0.5);
  }
  const color = new Uint8ClampedArray(heights.length * 4);
  const normal = new Uint8ClampedArray(color.length);
  const sample = (x: number, y: number) => heights[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0, i = 0; y < size; y++) {
    for (let x = 0; x < size; x++, i += 4) {
      const h = sample(x, y);
      const dx = sample(x - 1, y) - sample(x + 1, y);
      const dy = sample(x, y - 1) - sample(x, y + 1);
      const k = 127 / Math.sqrt(1 + dx * dx + dy * dy);
      const tone = kind === 'bronze' ? 96 + 179 * h : 156 + 102 * h;
      color[i] = color[i + 1] = color[i + 2] = tone;
      normal[i] = 128 + k * dx;
      normal[i + 1] = 128 + k * dy;
      normal[i + 2] = 128 + k;
      color[i + 3] = normal[i + 3] = 255;
    }
  }
  const texture = (data: Uint8ClampedArray) => {
    const t = new THREE.DataTexture(new Uint8Array(data.buffer), size, size);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = ANISOTROPY;
    t.needsUpdate = true;
    return t;
  };
  const result = { map: texture(color), normalMap: texture(normal) };
  result.map.colorSpace = THREE.SRGBColorSpace;
  tiles.set(kind, result);
  return result;
}

export function furnitureFinish(color: THREE.ColorRepresentation, kind: Grain) {
  const mat = toonUnique(color, kind === 'bronze' ? 'metal' : kind);
  const maps = tile(kind);
  mat.map = maps.map;
  mat.normalMap = maps.normalMap;
  mat.normalScale.setScalar(kind === 'wood' ? 0.22 : 0.52);
  return mat;
}

export function installWorkbenches(source: THREE.Object3D, desks: Iterable<THREE.Group>): void {
  const model = restyle(source.clone(true), (m) => {
    if (m.name === 'BenchWorktop') return furnitureFinish(m.color, 'wood');
    if (m.name === 'BenchRubber') return toon(m.color, { finish: 'rubber' });
    if (m.name === 'BenchSignal') return toon(m.color, { emissive: '#89350e' });
    return metalOrPaint(m);
  });
  model.name = 'workbench-model';
  for (const desk of desks) {
    const w = desk.getObjectByName('workbench');
    if (w) void (w.clear(), w.add(model.clone(true)));
  }
}
