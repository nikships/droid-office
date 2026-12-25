import * as THREE from 'three';
import type { Host } from '../../concert/act';

/** Same numbers every build, so a seek and a replay show the same show. */
export function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
/** Arrives fast, overshoots by about 10% and settles. `x` runs 0 to 1. */
export const pop = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2);
/** A dropped weight: accelerates to 1 at x = 1, then two shrinking bounces. */
export const thud = (x: number) => {
  if (x <= 0) return 0;
  if (x < 1) return x * x;
  const a = x - 1;
  if (a < 0.4) return 1 - 0.1 * (1 - ((a - 0.2) / 0.2) ** 2);
  if (a < 0.6) return 1 - 0.025 * (1 - ((a - 0.5) / 0.1) ** 2);
  return 1;
};

export function painted(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void, color = true) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!);
  const texture = new THREE.CanvasTexture(canvas);
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** A soft-box sky for glossy things to reflect. */
export function reflections(renderer: THREE.WebGLRenderer, colors: { sky: string; horizon: string; ground: string; key: string; strength?: number }) {
  const scene = new THREE.Scene();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(50, 32, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { sky: { value: new THREE.Color(colors.sky) }, horizon: { value: new THREE.Color(colors.horizon) }, ground: { value: new THREE.Color(colors.ground) } },
      vertexShader: 'varying vec3 p; void main(){ p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec3 p; uniform vec3 sky, horizon, ground; void main(){ float y = normalize(p).y; vec3 c = y > 0.0 ? mix(horizon, sky, pow(y, 0.55)) : mix(horizon, ground, pow(-y, 0.35)); gl_FragColor = vec4(c, 1.0); }',
    }),
  );
  scene.add(dome);
  const panel = (w: number, h: number, power: number, position: [number, number, number]) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(colors.key).multiplyScalar(power), side: THREE.DoubleSide }));
    mesh.position.set(...position);
    mesh.lookAt(0, 0, 0);
    scene.add(mesh);
  };
  const strength = colors.strength ?? 1;
  panel(14, 44, 9 * strength, [-34, 12, 16]);
  panel(8, 44, 5 * strength, [36, 10, 6]);
  panel(30, 10, 4 * strength, [0, 40, 8]);
  const generator = new THREE.PMREMGenerator(renderer);
  const target = generator.fromScene(scene, 0.015);
  generator.dispose();
  scene.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.geometry.dispose();
    (node.material as THREE.Material).dispose();
  });
  return target;
}

/** The same sky, painted while the office goes on around it. */
export async function reflected(host: Host, colors: Parameters<typeof reflections>[1]): Promise<THREE.WebGLRenderTarget> {
  let target: THREE.WebGLRenderTarget | undefined;
  await host.picture(() => {
    target?.dispose();
    target = reflections(host.renderer, colors);
  });
  return target!;
}

type Shader = THREE.WebGLProgramParametersWithUniforms;
/** Add to a built-in material's shader without writing the rest of it. */
export function patch<M extends THREE.Material>(material: M, key: string, uniforms: Record<string, THREE.IUniform>, edits: { vertex?: Record<string, string>; fragment?: Record<string, string>; head?: string; fragmentHead?: string }): M {
  material.onBeforeCompile = (shader: Shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `${edits.head ?? ''}\n${shader.vertexShader}`;
    shader.fragmentShader = `${edits.fragmentHead ?? ''}\n${shader.fragmentShader}`;
    for (const [at, code] of Object.entries(edits.vertex ?? {})) shader.vertexShader = shader.vertexShader.replace(`#include <${at}>`, `#include <${at}>\n${code}`);
    for (const [at, code] of Object.entries(edits.fragment ?? {})) shader.fragmentShader = shader.fragmentShader.replace(`#include <${at}>`, `#include <${at}>\n${code}`);
  };
  material.customProgramCacheKey = () => `whitepill-${key}`;
  return material;
}
