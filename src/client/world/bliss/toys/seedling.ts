import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp01, seeded } from '../../whitepill/stage/kit';
import { PALETTE } from '../act';

const paint = (geometry: THREE.BufferGeometry, tint: (x: number, y: number, z: number) => THREE.ColorRepresentation) => {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  const at = flat.getAttribute('position');
  const c = new THREE.Color();
  const color: number[] = [];
  for (let i = 0; i < at.count; i++) color.push(...c.set(tint(at.getX(i), at.getY(i), at.getZ(i))).toArray());
  flat.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  flat.deleteAttribute('uv');
  return flat;
};

export type Seedling = {
  /** The hill out of the headliner's head: one unit across its middle, its lawn at y = 0, facing +y. */
  hill: THREE.Group;
  /** The glass of the globe in two halves, one unit in radius. */
  glass: THREE.Group;
  /** The weather that lived in there, let out. Place it where the glass is. */
  clouds: THREE.Group;
  /** 0 shut, 1 both halves swung wide. */
  open(amount: number): void;
  /** Seconds since the globe opened. */
  free(age: number): void;
  dispose(): void;
};

export function buildSeedling(): Seedling {
  const random = seeded(12);
  const hill = new THREE.Group();
  const lawn = new THREE.SphereGeometry(0.5, 64, 24, 0, Math.PI * 2, 0, Math.PI / 2);
  const root = new THREE.SphereGeometry(0.5, 48, 20, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  const shape = (g: THREE.BufferGeometry, up: boolean) => {
    const at = g.getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
      if (up) at.setY(i, y * (0.52 + 0.16 * Math.sin(x * 7 + 1) + 0.08 * Math.sin(z * 9)));
      else {
        const lump = 1 + 0.12 * Math.sin(x * 17 + z * 9) + 0.08 * Math.sin(z * 23 - x * 11);
        at.setXYZ(i, x * (0.98 + 0.02 * lump), y * 0.42 * lump, z * (0.98 + 0.02 * lump));
      }
    }
    g.computeVertexNormals();
    return g;
  };
  const parts = [paint(shape(lawn, true), (x, _y, z) => (Math.sin(x * 13 + z * 5) > 0.3 ? '#7cc62e' : '#5cab27')), paint(shape(root, false), (_x, y) => (y > -0.1 ? '#5cab27' : '#57a326'))];
  const blades: number[] = [];
  for (let i = 0; i < 1500; i++) {
    const a = random() * Math.PI * 2;
    const r = 0.49 * Math.sqrt(random());
    const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
    const y = Math.sqrt(0.25 - r * r) * (0.52 + 0.16 * Math.sin(x * 7 + 1) + 0.08 * Math.sin(z * 9)) - 0.004;
    const [b, tall] = [random() * Math.PI, 0.025 + random() * 0.03];
    blades.push(x - Math.cos(b) * 0.004, y, z - Math.sin(b) * 0.004, x + Math.cos(b) * 0.004, y, z + Math.sin(b) * 0.004, x + (random() - 0.3) * 0.02, y + tall, z + (random() - 0.5) * 0.02);
  }
  const turf = new THREE.BufferGeometry();
  turf.setAttribute('position', new THREE.Float32BufferAttribute(blades, 3));
  turf.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(
      Float32Array.from(blades, (_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  );
  parts.push(paint(turf, () => (random() > 0.5 ? '#8ed53a' : '#63b52a')));
  const body = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }));
  body.castShadow = true;
  hill.add(body);

  const glass = new THREE.Group();
  const pane = new THREE.MeshPhysicalMaterial({ color: '#dff2ff', roughness: 0.02, clearcoat: 1, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false });
  const metal = new THREE.MeshStandardMaterial({ color: PALETTE.silver, metalness: 0.9, roughness: 0.2 });
  const halves = [-1, 1].map((side) => {
    const hinge = new THREE.Group();
    hinge.position.y = -0.82;
    const shell = new THREE.Mesh(new THREE.SphereGeometry(1.02, 40, 40, side > 0 ? -Math.PI / 2 : Math.PI / 2, Math.PI).translate(0, 0.82, 0), pane);
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(1.02, 0.045, 10, 80)
        .rotateY(Math.PI / 2)
        .rotateY(Math.PI / 2)
        .translate(0, 0.82, 0),
      metal,
    );
    rim.rotation.y = Math.PI / 2;
    hinge.add(shell, rim);
    glass.add(hinge);
    return { hinge, side };
  });
  const clouds = new THREE.Group();
  const wool = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, emissive: '#dcecff', emissiveIntensity: 0.35 });
  const puffy = mergeGeometries(
    Array.from({ length: 9 }, (_, i) => {
      const x = (i / 8 - 0.5) * 1.7;
      const r = 0.24 + 0.3 * Math.cos(x * 1.5) * (0.7 + 0.3 * random());
      return new THREE.IcosahedronGeometry(r, 4).translate(x, r * 0.55 + (random() - 0.5) * 0.16, (random() - 0.5) * 0.5);
    }),
  )!;
  const puffs = Array.from({ length: 7 }, () => new THREE.Mesh(puffy, wool));
  clouds.add(...puffs);

  return {
    hill,
    glass,
    clouds,
    free(age) {
      clouds.visible = age > 0 && age < 6;
      puffs.forEach((puff, i) => {
        const k = Math.max(0, age - i * 0.09);
        const out = 1 - Math.exp(-k * 1.5);
        const a = i * 2.4 + 0.4;
        puff.position.set(Math.cos(a) * out * (1.4 + (i % 3) * 0.7), out * 1.1 + k * (0.55 + 0.12 * (i % 4)), Math.sin(a) * out * 0.9 - 0.3);
        puff.rotation.y = a + k * 0.2;
        puff.scale.setScalar(clamp01(k * 3) * (0.3 + 0.08 * (i % 3) + 0.1 * k));
      });
    },
    open(amount) {
      for (const { hinge, side } of halves) hinge.rotation.z = -side * amount * 1.25;
    },
    dispose() {
      body.geometry.dispose();
      body.material.dispose();
      glass.traverse((node) => {
        if (node instanceof THREE.Mesh) node.geometry.dispose();
      });
      puffy.dispose();
      wool.dispose();
      pane.dispose();
      metal.dispose();
    },
  };
}
