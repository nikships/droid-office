import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** The parts of `desk.glb`, by the `group.material` names that `tools/bliss/desk.py` gives them. */
export async function loadParts() {
  const draco = new DRACOLoader().setDecoderPath('/props/draco/');
  const { scene } = await new GLTFLoader()
    .setDRACOLoader(draco)
    .loadAsync('/bliss/desk.glb')
    .finally(() => draco.dispose());
  const parts = new Map<string, THREE.BufferGeometry>();
  scene.updateMatrixWorld(true);
  scene.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    // GLTFLoader drops the dot, which is reserved in animation paths.
    parts.set((node.name as string).toLowerCase(), node.geometry);
    (node.material as THREE.Material).dispose();
  });
  return (group: string, material: string) => {
    const geometry = parts.get(`${group}${material}`.toLowerCase());
    if (!geometry) throw new Error(`desk.glb has no ${group}.${material}`);
    return geometry;
  };
}
export type Parts = Awaited<ReturnType<typeof loadParts>>;

/** Light for reflections: a warm lamp overhead, a blue screen on one side and the dark room round them. */
export function reflections(renderer: THREE.WebGLRenderer, { lamp = 1, screen = 1 }: { lamp?: number; screen?: number } = {}) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0a1330');
  const card = (color: string, power: number, w: number, h: number, at: [number, number, number]) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    mesh.position.set(...at);
    mesh.lookAt(0, 0, 0);
    scene.add(mesh);
  };
  card('#ffe2b4', 14 * lamp, 3, 3, [4, 6, 1.5]);
  card('#4f9bff', 3.2 * screen, 7, 5, [-1, 2, -7]);
  card('#dfeaff', 0.7, 12, 4, [-3, 4, 9]);
  card('#1a2a5c', 1, 20, 20, [0, -6, 0]);
  const generator = new THREE.PMREMGenerator(renderer);
  const target = generator.fromScene(scene, 0.03);
  generator.dispose();
  scene.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      node.geometry.dispose();
      (node.material as THREE.Material).dispose();
    }
  });
  return target;
}

/** Cloth woven round a cable in two colours, the way old lamps have it: every strand goes over two and under two. */
export function braid(radius: number): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.82, envMapIntensity: 0.6 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 lay;\nvarying vec3 vLay;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLay = lay;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vLay;').replace(
      '#include <color_fragment>',
      /* glsl */ `
      vec2 q = vec2(atan(vLay.y, vLay.x) / 6.2831853 * 8.0, vLay.z / ${(radius * 1.15).toFixed(4)});
      vec2 d = vec2(q.x + q.y, q.x - q.y) * 0.5;
      vec2 in_ = abs(fract(d) - 0.5);
      bool first = mod(floor(d.x) + floor(d.y), 2.0) < 1.0;
      float strand = first ? in_.x : in_.y;
      float over = first ? in_.y : in_.x;
      float turn = first ? floor(d.x) : floor(d.y) + 1.0;
      float far = clamp(fwidth(q.y) * 1.6 - 0.4, 0.0, 1.0);
      vec3 blue = vec3(0.020, 0.085, 0.42), pale = vec3(0.50, 0.56, 0.66);
      vec3 c = mix(blue, pale, step(mod(turn, 4.0), 0.5));
      c *= mix(0.35, 1.0, smoothstep(0.5, 0.26, strand)) * mix(0.55, 1.0, smoothstep(0.5, 0.2, over));
      diffuseColor.rgb = mix(c, mix(blue, pale, 0.25) * 0.72, far);`,
    );
  };
  material.customProgramCacheKey = () => 'bliss-braid';
  return material;
}

/** A cable through any number of points. Everything it needs is made once and moved. */
export function buildCord(links: number, radius: number, material: THREE.Material) {
  const SIDES = 12;
  const position = new THREE.BufferAttribute(new Float32Array((links + 1) * SIDES * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const normal = new THREE.BufferAttribute(new Float32Array((links + 1) * SIDES * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const index: number[] = [];
  for (let i = 0; i < links; i++)
    for (let j = 0; j < SIDES; j++) {
      const a = i * SIDES + j;
      const b = i * SIDES + ((j + 1) % SIDES);
      index.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', normal);
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(position.array.length).fill(1), 3));
  /** Which side of it a corner is on, and how far along. */
  const lay = new THREE.BufferAttribute(new Float32Array(position.array.length), 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('lay', lay);
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  const [p, q, t, n, b, last] = Array.from({ length: 6 }, () => new THREE.Vector3());
  return {
    mesh,
    /** Lays it through some points. It is worn thin near the first of `held`, who looks along it, and less so where others have hold of it. */
    through(points: readonly THREE.Vector3[], held: readonly THREE.Vector3[] = []) {
      const curve = new THREE.CatmullRomCurve3(points as THREE.Vector3[], false, 'centripetal');
      n.set(0, 1, 0);
      let along = 0;
      for (let i = 0; i <= links; i++) {
        if (i) q.copy(p);
        curve.getPoint(i / links, p);
        if (i) along += q.distanceTo(p);
        curve.getPoint(Math.min(1, (i + 0.5) / links), t).sub(curve.getPoint(Math.max(0, (i - 0.5) / links), last));
        t.normalize();
        n.addScaledVector(t, -n.dot(t));
        if (n.lengthSq() < 1e-6) n.set(t.y, t.z, t.x).addScaledVector(t, -t.dot(new THREE.Vector3(t.y, t.z, t.x)));
        n.normalize();
        b.crossVectors(t, n);
        const thick =
          radius *
          held.reduce((thin, by, i) => Math.min(thin, i ? THREE.MathUtils.lerp(0.4, 1, THREE.MathUtils.smoothstep(p.distanceTo(by), 0.2, 1.3)) : THREE.MathUtils.lerp(0.26, 1, THREE.MathUtils.smoothstep(p.distanceTo(by), 0.9, 3.4))), 1);
        for (let j = 0; j < SIDES; j++) {
          const a = (j / SIDES) * Math.PI * 2;
          const [c, s] = [Math.cos(a), Math.sin(a)];
          const [x, y, z] = [n.x * c + b.x * s, n.y * c + b.y * s, n.z * c + b.z * s];
          normal.setXYZ(i * SIDES + j, x, y, z);
          position.setXYZ(i * SIDES + j, p.x + x * thick, p.y + y * thick, p.z + z * thick);
          lay.setXYZ(i * SIDES + j, c, s, along);
        }
      }
      position.needsUpdate = normal.needsUpdate = lay.needsUpdate = true;
    },
  };
}
