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

/** A cable through any number of points. Everything it needs is made once and moved. */
export function buildCord(links: number, radius: number, material: THREE.Material) {
  const SIDES = 9;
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
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  const [p, t, n, b, last] = Array.from({ length: 5 }, () => new THREE.Vector3());
  return {
    mesh,
    through(points: readonly THREE.Vector3[]) {
      const curve = new THREE.CatmullRomCurve3(points as THREE.Vector3[], false, 'centripetal');
      n.set(0, 1, 0);
      for (let i = 0; i <= links; i++) {
        curve.getPoint(i / links, p);
        curve.getPoint(Math.min(1, (i + 0.5) / links), t).sub(curve.getPoint(Math.max(0, (i - 0.5) / links), last));
        t.normalize();
        n.addScaledVector(t, -n.dot(t));
        if (n.lengthSq() < 1e-6) n.set(t.y, t.z, t.x).addScaledVector(t, -t.dot(new THREE.Vector3(t.y, t.z, t.x)));
        n.normalize();
        b.crossVectors(t, n);
        for (let j = 0; j < SIDES; j++) {
          const a = (j / SIDES) * Math.PI * 2;
          const [c, s] = [Math.cos(a), Math.sin(a)];
          const [x, y, z] = [n.x * c + b.x * s, n.y * c + b.y * s, n.z * c + b.z * s];
          normal.setXYZ(i * SIDES + j, x, y, z);
          position.setXYZ(i * SIDES + j, p.x + x * radius, p.y + y * radius, p.z + z * radius);
        }
      }
      position.needsUpdate = normal.needsUpdate = true;
    },
  };
}
