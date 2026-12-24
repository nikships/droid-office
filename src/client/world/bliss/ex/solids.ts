import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Paint in the first three numbers; the fourth is 0 for enamel and 1 for polished metal. */
export function workshop() {
  const parts: THREE.BufferGeometry[] = [];
  const paint = new THREE.Color();
  const add = (geometry: THREE.BufferGeometry, colour: string, metal = 0, shade?: (at: THREE.Vector3) => number) => {
    const plain = geometry.index ? geometry.toNonIndexed() : geometry;
    if (plain !== geometry) geometry.dispose();
    const at = plain.getAttribute('position');
    const tone = new Float32Array(at.count * 4);
    const p = new THREE.Vector3();
    paint.set(colour);
    for (let i = 0; i < at.count; i++) {
      const k = shade ? shade(p.fromBufferAttribute(at, i)) : 1;
      tone.set([paint.r * k, paint.g * k, paint.b * k, metal], i * 4);
    }
    for (const name of Object.keys(plain.attributes)) if (name !== 'position' && name !== 'normal') plain.deleteAttribute(name);
    plain.setAttribute('tone', new THREE.BufferAttribute(tone, 4));
    parts.push(plain);
    return plain;
  };
  return {
    add,
    done() {
      const merged = mergeGeometries(parts);
      for (const part of parts) part.dispose();
      return merged;
    },
  };
}
export const block = (w: number, h: number, d: number, x: number, y: number, z: number, r = 0.03) => new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.01, h / 2.01, d / 2.01)).translate(x, y, z);
export const lathe = (profile: readonly (readonly [r: number, y: number])[], sides = 48) =>
  new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    sides,
  );
export function tube(points: readonly THREE.Vector3[], radius: number, along = 24, sides = 8) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3([...points]), along, radius, sides);
}

/** One material for everything a workshop makes. */
export function enamel(over: THREE.MeshPhysicalMaterialParameters = {}) {
  const material = new THREE.MeshPhysicalMaterial({ roughness: 0.4, clearcoat: 0.4, clearcoatRoughness: 0.15, ...over });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 tone;\nvarying vec4 vTone;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvTone = tone;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vTone;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vTone.rgb;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.2, vTone.a);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = max(metalnessFactor, vTone.a);');
  };
  material.customProgramCacheKey = () => 'bliss-enamel';
  return material;
}

/** Soft lamps on a coloured ground, so gloss and metal have something to reflect. */
export function reflections(renderer: THREE.WebGLRenderer, { sky, ground, lamps }: { sky: string; ground: string; lamps: readonly { colour: string; power: number; at: readonly [number, number, number]; size: number }[] }) {
  const scene = new THREE.Scene();
  const room = new THREE.Mesh(
    new THREE.SphereGeometry(20, 24, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { a: { value: new THREE.Color(sky) }, b: { value: new THREE.Color(ground) } },
      vertexShader: 'varying vec3 p; void main() { p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec3 p; uniform vec3 a, b; void main() { gl_FragColor = vec4(mix(b, a, smoothstep(-0.15, 0.25, normalize(p).y)), 1.0); }',
    }),
  );
  scene.add(room);
  for (const lamp of lamps) {
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(lamp.size, lamp.size), new THREE.MeshBasicMaterial({ color: new THREE.Color(lamp.colour).multiplyScalar(lamp.power), side: THREE.DoubleSide }));
    pane.position.set(...lamp.at);
    pane.lookAt(0, 0, 0);
    scene.add(pane);
  }
  const generator = new THREE.PMREMGenerator(renderer);
  const target = generator.fromScene(scene, 0.02);
  generator.dispose();
  scene.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.geometry.dispose();
    node.material.dispose();
  });
  return target;
}
