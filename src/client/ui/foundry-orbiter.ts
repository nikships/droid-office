import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// Inner edges of the two ring piers along the transit corridor, traced on the 1376 × 768 quarter-size artwork.
const aperture = [
  [199, 458],
  [193, 430],
  [192, 389],
  [195, 362],
  [199, 341],
  [206, 321],
  [213, 311],
  [226, 308],
  [227, 302],
  [232, 299],
  [233, 264],
  [248, 245],
  [1154, 245],
  [1171, 266],
  [1187, 293],
  [1190, 305],
  [1195, 306],
  [1209, 332],
  [1211, 352],
  [1216, 355],
  [1223, 378],
  [1213, 383],
  [1214, 410],
  [1222, 413],
  [1227, 428],
  [1226, 458],
];

/** A small transparent 3D viewport, driven by the backdrop clock (including Still and occlusion). */
export async function createOrbiter(stage: HTMLCanvasElement, art: HTMLImageElement, signal: AbortSignal) {
  // Capture the current lighting before any await: the companion reuses its img when switching themes.
  const sky = document.createElement('canvas');
  sky.width = 256;
  sky.height = 128;
  sky.getContext('2d')!.drawImage(art, 0, 0, sky.width, sky.height);
  const response = await fetch('/themes/foundry-orbiter.glb', { signal });
  if (!response.ok) throw new Error(`Orbiter model: ${response.status}`);
  const { scene: model } = await new GLTFLoader().parseAsync(await response.arrayBuffer(), '');
  const geometries = new Set<THREE.BufferGeometry>(),
    materials = new Set<THREE.Material>(),
    textures = new Set<THREE.Texture>();
  const reflection = new THREE.CanvasTexture(sky);
  reflection.colorSpace = THREE.SRGBColorSpace;
  reflection.mapping = THREE.EquirectangularReflectionMapping;
  textures.add(reflection);
  model.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    geometries.add(node.geometry);
    for (const mat of Array.isArray(node.material) ? node.material : [node.material]) {
      materials.add(mat);
      // The legacy model disables specular on its thermal tiles. Restore the broad, grazing reflection of ceramic.
      if (mat instanceof THREE.MeshPhysicalMaterial && mat.specularIntensity === 0) {
        mat.specularIntensity = 0.8;
        mat.roughness = 0.55;
      }
      if (mat.name === 'shut-glass') {
        mat.color.setHex(0x162635);
        mat.envMap = reflection;
        mat.envMapIntensity = 3.4;
        mat.roughness = 0.095;
      }
      if (mat.name.startsWith('shut-doors-')) {
        // Shade the latch line and blanket joints in hull space on the untextured payload doors.
        mat.onBeforeCompile = (s: THREE.WebGLProgramParametersWithUniforms) => {
          s.vertexShader = `varying vec3 vHull;\n${s.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvHull = position;');
          s.fragmentShader = `varying vec3 vHull;\n${s.fragmentShader}`.replace(
            '#include <color_fragment>',
            `#include <color_fragment>
            vec2 tile = vec2((vHull.x + 0.435) / 0.129, abs(vHull.z) / 0.077);
            vec2 gap = abs(fract(tile + 0.5) - 0.5) / max(fwidth(tile), vec2(0.001));
            float joint = 1.0 - smoothstep(0.15, 0.95, min(gap.x, gap.y));
            float latch = 1.0 - smoothstep(0.001, 0.0025 + fwidth(vHull.z), abs(vHull.z));
            diffuseColor.rgb *= (0.93 + 0.07 * cos(floor(tile.x) * 2.4)) * (1.0 - 0.32 * joint) * (1.0 - 0.68 * latch);`,
          );
        };
      }
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) textures.add(v);
    }
    node.castShadow = node.receiveShadow = true;
  });
  function releaseModel() {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of textures) {
      t.dispose();
      if (t.source.data instanceof ImageBitmap) t.source.data.close();
    }
  }
  if (signal.aborted) {
    releaseModel();
    return;
  }
  const clip = document.createElement('div');
  clip.className = 'theme-backdrop-orbiter';
  clip.style.zIndex = '3';
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setClearColor(0, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const viewport = renderer.domElement;
  clip.append(viewport);
  stage.after(clip);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 15);
  scene.add(model, new THREE.HemisphereLight(0x9299bc, 0x552d38, 0.35));
  const sun = new THREE.DirectionalLight(0xffb171);
  sun.position.set(2.9, -0.28, -4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(512, 512);
  Object.assign(sun.shadow.camera, { left: -1.35, right: 1.35, top: 1.35, bottom: -1.35, near: 1, far: 10 });
  sun.shadow.normalBias = 0.003;
  const bounce = new THREE.DirectionalLight(0xe18d87, 0.37);
  bounce.position.set(-3, -0.3, 1.3);
  scene.add(sun, bounce);
  model.rotation.set(0.3, 0.1, 0.08, 'YXZ');
  let width = 0,
    height = 0,
    artW = 0,
    artH = 0,
    left = 0,
    top = 0,
    span = 0;
  signal.addEventListener(
    'abort',
    () => {
      clip.remove();
      sun.shadow.dispose();
      releaseModel();
      renderer.dispose();
      renderer.forceContextLoss();
    },
    { once: true },
  );
  return (t: number, sx: number, sy: number, ox: number, oy: number) => {
    if (stage.width !== width || stage.height !== height) {
      width = stage.width;
      height = stage.height;
      const cssW = stage.clientWidth;
      const cssH = stage.clientHeight;
      artW = cssW / sx;
      artH = cssH / sy;
      left = -ox * artW;
      top = -oy * artH;
      span = artH * 0.245;
      clip.style.clipPath = `polygon(${aperture.map(([x, y]) => `${left + (x / 1376) * artW}px ${top + (y / 768) * artH}px`).join(',')})`;
      const pixels = Math.max(1, Math.round((span * width) / Math.max(cssW, 1)));
      renderer.setSize(pixels, pixels, false);
      viewport.style.width = viewport.style.height = `${span}px`;
    }
    // A coasting pass, not an aircraft banking into a turn. The change in apparent size and aspect is approach and recession.
    const phase = ((t + 32) % 86) / 86;
    const x = -0.17 + 1.36 * phase,
      y = 0.49 - 0.1 * phase;
    const px = left + x * artW - span / 2;
    viewport.style.transform = `translate(${px}px,${top + y * artH - span / 2}px)`;
    // Keep the clock but skip the mesh pass while the whole viewport is outside the ring or the window crop.
    if (px + span <= Math.max(0, left + artW * 0.139) || px >= Math.min(artW * sx, left + artW * 0.893)) return;
    camera.position.set(4.1 - 4.7 * phase, 2.5, 2.6);
    camera.lookAt(0, 0.07, 0);
    // Warm direct light emerges from behind the limb; reflected light from the near truss persists in eclipse.
    sun.intensity = 2.4 + 4 * THREE.MathUtils.smoothstep(phase, 0.34, 0.73);
    renderer.render(scene, camera);
  };
}
