import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { mix, seeded } from '../../whitepill/stage/kit';

// Cumulus are marched once, as real volumes, with the light that reaches them from six sides kept apart.
// Any sun can then be mixed out of the six for the price of two texture reads.

const TILE = [1024, 512] as const;
const GRID = [2, 5] as const;
export const KINDS = GRID[0] * GRID[1];
const PUFFS = 30;
const VOXELS = [128, 64, 64] as const;

type Build = { wide: number; tall: number; towers: number /** Radians the eye looks up at it. */; under: number };
const BUILDS: readonly Build[] = [
  { wide: 0.74, tall: 0.66, towers: 3, under: 0.1 },
  { wide: 0.8, tall: 0.42, towers: 4, under: 0.1 },
  { wide: 0.6, tall: 0.78, towers: 2, under: 0.12 },
  { wide: 0.82, tall: 0.26, towers: 5, under: 0.08 },
  { wide: 0.56, tall: 0.36, towers: 2, under: 0.12 },
  { wide: 0.78, tall: 0.5, towers: 3, under: 0.1 },
  { wide: 0.4, tall: 0.26, towers: 2, under: 0.14 },
  { wide: 0.7, tall: 0.16, towers: 6, under: 0.06 },
  { wide: 0.6, tall: 0.4, towers: 4, under: 0.95 },
  { wide: 0.46, tall: 0.34, towers: 3, under: 1.05 },
];

/** Heaps of spheres on one flat floor: each tower is wide at the foot and boils upward. */
function heap({ wide, tall, towers }: Build, random: () => number): THREE.Vector4[] {
  const out: THREE.Vector4[] = [];
  const peaks = Array.from({ length: towers }, (_, i) => {
    const x = towers === 1 ? 0 : mix(-0.62, 0.62, i / (towers - 1)) + (random() - 0.5) * 0.22;
    return { x: x * wide, h: tall * (1 - 0.75 * x * x) * (0.62 + 0.38 * random()), z: (random() - 0.5) * 0.12 };
  });
  for (let i = 0; i < PUFFS; i++) {
    const peak = peaks[i % towers];
    const k = random();
    const r = mix(0.17, 0.07, k) * (0.8 + 0.5 * random()) * (0.55 + tall * 0.75);
    const spread = mix(0.34, 0.05, k) * wide;
    const x = peak.x + (random() - 0.5) * 2 * spread;
    const y = Math.max(0.05 + 0.03 * random(), k * Math.max(0, peak.h - r));
    out.push(new THREE.Vector4(Math.max(-0.93 + r, Math.min(0.93 - r, x)), y, peak.z + (random() - 0.5) * 0.26 * (1 - k * 0.6), r));
  }
  return out;
}

const vertex = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
// Cloud space: x −1 to 1, y −0.1 to 0.9, z −0.5 to 0.5.
const BODY = /* glsl */ `
precision highp float;
precision highp sampler3D;
uniform vec4 puffs[${PUFFS}];
uniform float seed;
vec3 hash3(vec3 p) {
  p = fract((p + seed * 3.17) * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
float billow(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  float d = 1.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 g = vec3(x, y, z);
    vec3 r = g + hash3(i + g) - f;
    d = min(d, dot(r, r));
  }
  return 1.0 - sqrt(d);
}
float rounded(vec3 p) {
  float s = 0.0;
  for (int i = 0; i < ${PUFFS}; i++) s += exp(-(length((p - puffs[i].xyz) * vec3(1.0, 1.0, 0.95)) - puffs[i].w) * 34.0);
  return -log(max(s, 1e-9)) / 34.0;
}
float bodyAt(vec3 p, int detail) {
  float d = rounded(p);
  if (d > 0.14) return 0.0;
  vec3 q = p + 0.03 * vec3(billow(p * 3.0 + 7.0), billow(p * 3.0 + 19.0), billow(p * 3.0 + 31.0));
  d -= 0.135 * (billow(q * 4.1) - 0.36);
  d -= 0.056 * (billow(q * 9.3 + 3.0) - 0.36);
  if (detail > 0) {
    d -= 0.022 * (billow(q * 21.0 + 9.0) - 0.36);
    d -= 0.010 * (billow(q * 47.0 + 1.0) - 0.36);
    d -= 0.005 * (billow(q * 103.0 + 5.0) - 0.36);
  }
  // The floor is flat but ragged, and thins out instead of ending.
  float rag = 0.11 * (billow(p * vec3(2.7, 1.0, 2.7) + 13.0) - 0.3) + 0.05 * billow(p * vec3(8.0, 3.0, 8.0)) + 0.014 * billow(p * 27.0);
  float floorOf = smoothstep(-0.05, 0.09, p.y - 0.05 + rag);
  return smoothstep(0.006, -0.040, d) * floorOf;
}`;
const voxelFragment = /* glsl */ `${BODY}
varying vec2 vUv;
uniform float slice;
void main() {
  vec3 p = vec3(vUv.x * 2.0 - 1.0, vUv.y - 0.1, slice - 0.5);
  gl_FragColor = vec4(bodyAt(p, 0), 0.0, 0.0, 1.0);
}`;
const marchFragment = /* glsl */ `${BODY}
uniform sampler3D body;
uniform float under;
in vec2 vUv;
layout(location = 0) out vec4 outA;
layout(location = 1) out vec4 outB;
const float THICK = 58.0;
float deep(vec3 p, vec3 dir) {
  float sum = 0.0, t = 0.006, step1 = 0.012;
  for (int i = 0; i < 15; i++) {
    vec3 q = p + dir * (t + step1 * 0.5);
    sum += texture(body, vec3(q.x * 0.5 + 0.5, q.y + 0.1, q.z + 0.5)).r * step1;
    t += step1;
    step1 *= 1.24;
  }
  return sum * THICK;
}
// One bounce is dark and crisp; many bounces are what makes a cloud white.
float reached(float depth) { return 0.50 * exp(-depth) + 0.27 * exp(-depth * 0.24) + 0.17 * exp(-depth * 0.055) + 0.06 * exp(-depth * 0.012); }
// Light from behind mostly carries straight on, so thin edges burn.
float leaked(float depth) { return 1.05 * exp(-depth * 0.8) + 0.30 * exp(-depth * 0.16) + 0.09 * exp(-depth * 0.04); }
void main() {
  float c = cos(under), s = sin(under);
  vec3 right = vec3(1.0, 0.0, 0.0), up = vec3(0.0, c, s), ahead = vec3(0.0, s, -c);
  vec2 at = vec2(vUv.x * 2.0 - 1.0, vUv.y - 0.5);
  vec3 origin = vec3(0.0, 0.32 * c + 0.12, 0.0) + right * at.x + up * at.y - ahead * 0.72;
  vec3 first = vec3(0.0), second = vec3(0.0);
  float through = 1.0;
  const int STEPS = 190;
  float dt = 1.44 / float(STEPS);
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  for (int i = 0; i < STEPS; i++) {
    vec3 p = origin + ahead * (float(i) + jitter) * dt;
    if (abs(p.z) > 0.5 || p.y < -0.1 || p.y > 0.9 || abs(p.x) > 1.0) continue;
    float body1 = bodyAt(p, 1);
    if (body1 < 0.003) continue;
    // Crevices between billows see less sky than their crowns.
    float take = 1.0 - exp(-body1 * THICK * 1.9 * dt);
    vec3 a = vec3(reached(deep(p, right)), reached(deep(p, -right)), reached(deep(p, up)));
    vec3 b = vec3(reached(deep(p, -up)), reached(deep(p, -ahead)), leaked(deep(p, ahead)));
    first += a * take * through;
    second += b * take * through;
    through *= 1.0 - take;
    if (through < 0.004) break;
  }
  float cover = 1.0 - through;
  vec2 rim = smoothstep(vec2(0.0), vec2(0.03, 0.05), vec2(vUv.x, vUv.y)) * smoothstep(vec2(0.0), vec2(0.03, 0.05), 1.0 - vUv);
  float keep = rim.x * rim.y;
  outA = vec4(first / max(cover, 0.002), cover * keep);
  outB = vec4(second / max(cover, 0.002), cover * keep);
}`;

/** Two atlases of clouds: (right, left, top, body) and (bottom, front, back, body). */
export function cloudAtlas() {
  const target = new THREE.WebGLRenderTarget(TILE[0] * GRID[0], TILE[1] * GRID[1], { count: 2, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 4 });
  let made = false;
  return {
    textures: target.textures as [THREE.Texture, THREE.Texture],
    /** Marches every cloud, once. Stops after each, because together they keep the card busy for half a second. */
    *make(renderer: THREE.WebGLRenderer): Generator<void> {
      if (made) return;
      made = true;
      const random = seeded(130);
      const voxels = new THREE.WebGL3DRenderTarget(...VOXELS, { format: THREE.RedFormat, type: THREE.UnsignedByteType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      const shared = { puffs: { value: [] as THREE.Vector4[] }, seed: { value: 0 } };
      const fill = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: voxelFragment, uniforms: { ...shared, slice: { value: 0 } }, depthTest: false, depthWrite: false });
      const march = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: vertex.replace('varying', 'out'),
        fragmentShader: marchFragment,
        uniforms: { ...shared, body: { value: voxels.texture }, under: { value: 0 } },
        depthTest: false,
        depthWrite: false,
      });
      const quad = new FullScreenQuad();
      const paint = (build: (typeof BUILDS)[number], i: number) => {
        const before = { target: renderer.getRenderTarget(), face: renderer.getActiveCubeFace(), level: renderer.getActiveMipmapLevel(), autoClear: renderer.autoClear };
        renderer.autoClear = false;
        shared.puffs.value = heap(build, random);
        shared.seed.value = i * 7.3 + 1;
        quad.material = fill;
        for (let z = 0; z < VOXELS[2]; z++) {
          fill.uniforms.slice.value = (z + 0.5) / VOXELS[2];
          renderer.setRenderTarget(voxels, z);
          quad.render(renderer);
        }
        quad.material = march;
        march.uniforms.under.value = build.under;
        target.viewport.set((i % GRID[0]) * TILE[0], Math.floor(i / GRID[0]) * TILE[1], TILE[0], TILE[1]);
        renderer.setRenderTarget(target);
        quad.render(renderer);
        renderer.autoClear = before.autoClear;
        renderer.setRenderTarget(before.target, before.face, before.level);
      };
      try {
        for (const [i, build] of BUILDS.entries()) {
          paint(build, i);
          yield;
        }
      } finally {
        quad.dispose();
        fill.dispose();
        march.dispose();
        voxels.dispose();
      }
    },
    dispose: () => target.dispose(),
  };
}

/** `turn` is degrees clockwise from the back of the famous picture, `rise` degrees above the horizon, `size` degrees across. */
type Cloud = {
  turn: number;
  rise: number;
  size: number;
  kind: number;
  flip?: true;
  /** Height against the marched shape. */
  squash?: number;
  /** Shown once the cover passes this. */
  cover?: number;
};
const HERO: readonly Cloud[] = [
  { turn: -17, rise: 15.5, size: 33, kind: 0, squash: 0.92 },
  { turn: 15, rise: 20, size: 27, kind: 5, flip: true, squash: 0.74 },
  { turn: 2, rise: 9.5, size: 17, kind: 3, squash: 0.8 },
  { turn: 31, rise: 9, size: 20, kind: 2, squash: 0.8 },
  { turn: -36, rise: 8, size: 19, kind: 1, flip: true },
  { turn: -4, rise: 26, size: 11, kind: 6 },
  { turn: 20, rise: 6.5, size: 11, kind: 7, flip: true },
  { turn: -14, rise: 5.2, size: 12, kind: 7 },
];
export function cloudBank(): Required<Omit<Cloud, 'flip'>>[] {
  const random = seeded(777);
  const out: Cloud[] = [...HERO];
  for (let i = 0; i < 15; i++) {
    const turn = 48 + (i + random() * 0.7) * (268 / 15);
    out.push({ turn, rise: 7 + random() * 22, size: 17 + random() * 20, kind: [1, 3, 4, 2, 7, 0, 5][i % 7], squash: 0.62 + random() * 0.6, ...(random() < 0.5 ? { flip: true as const } : {}), cover: random() * 0.6 });
  }
  for (let i = 0; i < 14; i++) {
    const rise = 3.2 + random() * 3.5;
    out.push({ turn: i * (360 / 14) + random() * 14, rise, size: 7 + random() * 8, kind: [7, 4, 3, 6, 1][i % 5], squash: 0.45 + random() * 0.5, ...(random() < 0.5 ? { flip: true as const } : {}), cover: random() * 0.5 });
  }
  for (const [turn, rise, size, kind] of [
    [-60, 58, 34, 8],
    [70, 64, 28, 9],
    [165, 55, 36, 8],
  ] as const)
    out.push({ turn, rise, size, kind, cover: 0.3 });
  return out.sort((a, b) => b.rise - a.rise).map(({ flip, ...c }) => ({ cover: 0, squash: 1, ...c, size: flip ? -c.size : c.size }));
}
export const TILES = GRID;
