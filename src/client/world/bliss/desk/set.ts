import * as THREE from 'three';
import { noiseTexture } from '../performer/globe';
import type { Parts } from './kit';
import { buildMonitor } from './monitor';
import { moulded } from './shell';

/** Red light through frosted gel: a hot spot under the nose that dies away towards the heel. */
function ember() {
  const material = new THREE.MeshBasicMaterial({ color: '#ff1a10' });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace(
      '#include <color_fragment>',
      /* glsl */ `
      vec2 d = (vAt.xz - vec2(0.0, 0.42)) * vec2(1.5, 0.85);
      float heat = exp(-dot(d, d) * 3.2);
      diffuseColor.rgb = diffuseColor.rgb * (0.05 + 0.75 * heat) + diffuseColor.r * vec3(0.1, 0.22, 0.12) * pow(heat, 9.0);`,
    );
  };
  material.customProgramCacheKey = () => 'bliss-ember';
  return material;
}

function handwriting(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#ffd23e';
  g.fillRect(0, 0, 512, 512);
  g.fillStyle = g.strokeStyle = '#1b3f9e';
  g.lineCap = 'round';
  g.textAlign = 'center';
  g.translate(256, 190);
  g.rotate(-0.06);
  g.font = 'italic 600 124px "Bradley Hand", "Segoe Print", "Comic Neue", cursive';
  g.fillText('go', -20, 0);
  g.fillText('outside', 0, 122);
  g.lineWidth = 9;
  for (const y of [160, 182]) {
    g.beginPath();
    g.moveTo(-190, y);
    g.bezierCurveTo(-60, y - 16, 60, y + 14, 195, y - 8);
    g.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Everything that stands on a desk, and what it is made of. `prop` adds one more of a part to the group. */
export function fittings(parts: Parts) {
  const group = new THREE.Group();
  const grain = noiseTexture();
  const note = handwriting();
  const monitor = buildMonitor();
  const paint = { vertexColors: true } as const;
  const gel = new THREE.MeshPhysicalMaterial({ ...paint, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.05 });
  gel.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `float edge = 1.0 - abs(dot(normal, normalize(vViewPosition)));
      totalEmissiveRadiance += diffuseColor.rgb * vec3(0.4, 0.8, 1.6) * (0.08 + 0.5 * edge * edge);`,
    );
  };
  gel.customProgramCacheKey = () => 'bliss-gel';
  const screen = new THREE.MeshBasicMaterial({ map: monitor.texture, color: new THREE.Color().setScalar(0.72) });
  screen.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      /* glsl */ `#include <map_fragment>
      // Red, green and blue in rows, as on any tube, for whoever is close enough to see them. Further off they add up to the same picture.
      vec2 dots = vMapUv * vec2(160.0, 120.0);
      dots.y += 0.5 * mod(floor(dots.x), 2.0);
      vec3 across = abs(fract(dots.x - vec3(1.0, 3.0, 5.0) / 6.0 + 0.5) - 0.5) * 6.0;
      vec3 lamp = smoothstep(1.25, 0.55, across) * smoothstep(0.5, 0.36, abs(fract(dots.y) - 0.5));
      diffuseColor.rgb *= mix(vec3(1.0), 0.46 + 1.95 * lamp, 0.8 * smoothstep(0.085, 0.03, max(fwidth(vMapUv.x) * 160.0, fwidth(vMapUv.y) * 120.0)));`,
    );
  };
  screen.customProgramCacheKey = () => 'bliss-tube';
  const material = {
    gel,
    pearl: moulded(new THREE.MeshPhysicalMaterial({ ...paint, color: '#bcc2ce', roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 0.85 }), grain),
    dark: new THREE.MeshStandardMaterial({ ...paint, roughness: 0.55 }),
    rubber: new THREE.MeshStandardMaterial({ ...paint, roughness: 0.8, envMapIntensity: 0.5 }),
    glaze: new THREE.MeshPhysicalMaterial({ ...paint, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.03 }),
    coffee: new THREE.MeshPhysicalMaterial({ color: '#1c0b04', roughness: 0.06 }),
    lacquer: new THREE.MeshPhysicalMaterial({ ...paint, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.1 }),
    paper: new THREE.MeshStandardMaterial({ ...paint, roughness: 0.92, envMapIntensity: 0.4 }),
    note: new THREE.MeshStandardMaterial({ map: note, roughness: 0.9, side: THREE.FrontSide, envMapIntensity: 0.4 }),
    enamel: new THREE.MeshPhysicalMaterial({ ...paint, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05, side: THREE.DoubleSide }),
    metal: new THREE.MeshStandardMaterial({ ...paint, roughness: 0.28, metalness: 1 }),
    bulb: new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffdca0').multiplyScalar(9) }),
    lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color('#8dff7a').multiplyScalar(3) }),
    led: ember(),
    screen,
  };
  type Finish = keyof typeof material;
  const prop = (name: string, finishes: readonly Finish[], place: (at: THREE.Object3D) => void) => {
    const holder = new THREE.Group();
    for (const finish of finishes) {
      const mesh = new THREE.Mesh(parts(name, finish), material[finish]);
      const glows = finish === 'bulb' || finish === 'lamp' || finish === 'led' || finish === 'screen';
      mesh.castShadow = mesh.receiveShadow = !glows;
      holder.add(mesh);
    }
    place(holder);
    group.add(holder);
    return holder;
  };
  return { group, material, prop, monitor, grain };
}
export type Fittings = ReturnType<typeof fittings>;
