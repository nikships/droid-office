import * as THREE from 'three';
import type { Parts } from './kit';

const PITCH = 0.34;
/** Height of the top of a key that nobody is standing on, and how far it sinks. */
export const TOP = 0.292;
export const TRAVEL = 0.082;
const BASE = 0.122;

const ROWS: readonly (readonly (string | [label: string, units: number])[])[] = [
  ['esc', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12', ['del', 2]],
  ['`', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=', ['back', 2]],
  [['tab', 1.5], 'Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', '[', ']', ['\\', 1.5]],
  [['caps', 1.75], 'A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', ';', '’', ['enter', 2.25]],
  [['shift', 2.25], 'Z', 'X', 'C', 'V', 'B', 'N', 'M', ',', '.', '/', ['shift ', 2.75]],
  [
    ['ctrl', 1.25],
    ['fn', 1.25],
    ['alt', 1.25],
    ['space', 6.25],
    ['alt ', 1.25],
    ['fn ', 1.25],
    ['menu', 1.25],
    ['ctrl ', 1.25],
  ],
];
type Key = { label: string; x: number; z: number; units: number };
export const KEYS: readonly Key[] = ROWS.flatMap((row, r) => {
  let at = -7.5;
  return row.map((key) => {
    const [label, units] = typeof key === 'string' ? [key, 1] : key;
    const x = (at + units / 2) * PITCH;
    at += units;
    return { label, x, z: (r - 2.5) * PITCH, units };
  });
});
export const keyNamed = (label: string) => {
  const at = KEYS.findIndex((key) => key.label === label);
  if (at < 0) throw new Error(`No key "${label}"`);
  return at;
};

const COLS = 16;
const CELL = 96;
function legends(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = COLS * CELL;
  canvas.height = Math.ceil(KEYS.length / COLS) * CELL;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  KEYS.forEach(({ label }, i) => {
    const text = label.trim();
    if (text === 'space') return;
    g.font = `${text.length > 1 ? 500 : 700} ${text.length > 3 ? 26 : text.length > 1 ? 32 : 60}px "Helvetica Neue", Arial, sans-serif`;
    g.fillText(text, ((i % COLS) + 0.5) * CELL, (Math.floor(i / COLS) + 0.53) * CELL);
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 8;
  return texture;
}

/** A keyboard to dance on. Keys light from underneath, and the light leaks into the blue gel round them. */
export function buildKeyboard(parts: Parts) {
  const group = new THREE.Group();
  const geometry = parts('keycap', 'cap').clone();
  const count = KEYS.length;
  const state = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
  KEYS.forEach(({ units }, i) => state.setXYZW(i, units, 0, 0, i));
  geometry.setAttribute('keyState', state);
  const atlas = legends();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, color: '#b0b5c0', roughness: 0.46, envMapIntensity: 0.7 });
  const vertex = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 keyState;\nvarying vec4 vKey;\nvarying vec3 vCap;').replace(
      '#include <begin_vertex>',
      /* glsl */ `
      vec3 transformed = position;
      vCap = position;
      vKey = keyState;
      // Wide keys are the same key pulled apart at the middle, so that its corners keep their shape.
      float pull = (keyState.x - 1.0) * ${(PITCH / 2).toFixed(4)};
      transformed.x += sign(position.x) * pull;
      vCap.x = transformed.x + (keyState.x > 1.0 && keyState.x < 5.0 ? pull : 0.0);
      transformed.y -= keyState.y * ${TRAVEL};`,
    );
  };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.legends = { value: atlas };
    vertex(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vKey;\nvarying vec3 vCap;\nuniform sampler2D legends;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        // Lit from underneath, a cap is the colour of its lamp and the letter on it stays dark.
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.42, 0.62), 0.8 * min(vKey.z, 1.0));
        vec2 spot = (vCap.xz + vec2(0.0, 0.006)) / 0.23;
        float ink = 0.0;
        if (vCap.y > 0.15 && max(abs(spot.x), abs(spot.y)) < 0.49) {
          vec2 cell = vec2(mod(vKey.w + 0.5, ${COLS}.0) - 0.5, floor((vKey.w + 0.5) / ${COLS}.0));
          vec2 uv = (cell + spot + 0.5) / vec2(${COLS}.0, ${(atlas.image as HTMLCanvasElement).height / CELL}.0);
          ink = texture2D(legends, vec2(uv.x, 1.0 - uv.y)).r;
        }
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.06, 0.13), ink);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
        float skirt = 1.0 - smoothstep(0.0, 0.16, vCap.y);
        totalEmissiveRadiance += vKey.z * vec3(0.03, 0.52, 0.95) * (0.34 + 1.4 * skirt) * (1.0 - 0.94 * ink);`,
      );
  };
  material.customProgramCacheKey = () => 'bliss-keys';
  const keys = new THREE.InstancedMesh(geometry, material, count);
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = vertex;
  depth.customProgramCacheKey = () => 'bliss-keys-depth';
  keys.customDepthMaterial = depth;
  const matrix = new THREE.Matrix4();
  KEYS.forEach(({ x, z }, i) => keys.setMatrixAt(i, matrix.makeTranslation(x, BASE, z)));
  keys.castShadow = keys.receiveShadow = true;
  keys.frustumCulled = false;

  const lights = { value: Array.from({ length: 6 }, () => new THREE.Vector3()) };
  const gel = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1 });
  gel.onBeforeCompile = (shader) => {
    shader.uniforms.lights = lights;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;\nuniform vec3 lights[6];').replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `
      float edge = 1.0 - abs(dot(normal, normalize(vViewPosition)));
      totalEmissiveRadiance += diffuseColor.rgb * vec3(0.4, 0.8, 1.6) * (0.10 + 0.55 * edge * edge);
      for (int i = 0; i < 6; i++) { vec2 d = vAt.xz - lights[i].xy; totalEmissiveRadiance += lights[i].z * vec3(0.10, 0.75, 1.15) * (1.5 * exp(-dot(d, d) * 26.0) + 0.16 * exp(-dot(d, d) * 3.0)); }`,
    );
  };
  gel.customProgramCacheKey = () => 'bliss-chassis';
  const chassis = new THREE.Mesh(parts('chassis', 'gel'), gel);
  chassis.castShadow = chassis.receiveShadow = true;
  const lamps = new THREE.Mesh(parts('chassis', 'lamp'), new THREE.MeshBasicMaterial({ color: new THREE.Color('#8dff7a').multiplyScalar(2.2) }));
  group.add(keys, chassis, lamps);
  return {
    group,
    /** How far each key is down and how brightly it is lit, both 0 to 1. */
    press(read: (key: Key, index: number) => readonly [down: number, lit: number]) {
      const brightest: [number, number][] = [];
      KEYS.forEach((key, i) => {
        const [down, lit] = read(key, i);
        state.setY(i, down);
        state.setZ(i, lit);
        if (lit > 0.05) brightest.push([i, lit]);
      });
      brightest.sort((a, b) => b[1] - a[1]);
      lights.value.forEach((light, i) => {
        const [key, lit] = brightest[i] ?? [0, 0];
        light.set(KEYS[key].x, KEYS[key].z, lit);
      });
      state.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      atlas.dispose();
      depth.dispose();
      keys.dispose();
    },
  };
}
