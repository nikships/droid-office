import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { roundedBox } from '../../toon';
import { Droids, type Pose } from '../../concert/office/droids';

/** Metres along the sleeping bag from its foot to the droid's chin. */
const LONG = 1.12;
const asleep: Pose = (rig) => {
  rig.armL.rotation.set(-0.25, 0, -0.1);
  rig.armR.rotation.set(-0.25, 0, 0.1);
  rig.forearmL.rotation.set(-1.5, 0, 0.75);
  rig.forearmR.rotation.set(-1.5, 0, -0.75);
};

/** A quilted bag lying along +x with its open end at `top`, over somebody 0.3 m deep. */
function quilt(top: number) {
  const along = 72;
  const around = 40;
  const position: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= along; i++) {
    const f = i / along;
    const x = f * top;
    const s = x / LONG;
    const toe = Math.min(1, Math.sqrt(Math.max(0, 1 - (1 - Math.min(1, s / 0.16)) ** 2)));
    const wide = (0.25 + 0.13 * THREE.MathUtils.smoothstep(s, 0.1, 0.75)) * toe;
    const high = (0.17 + 0.05 * Math.exp(-(((s - 0.12) / 0.09) ** 2)) + 0.05 * THREE.MathUtils.smoothstep(s, 0.4, 0.8)) * toe;
    // Baffles: fat between the seams, pinched on them. The last few centimetres roll outwards as a hem.
    const puff = 0.028 * Math.sqrt(Math.abs(Math.sin((x / 0.13) * Math.PI))) * toe;
    const hem = 0.035 * THREE.MathUtils.smoothstep(f, 0.93, 0.98);
    for (let j = 0; j <= around; j++) {
      const a = (j / around) * Math.PI * 2;
      const c = Math.cos(a);
      const n = Math.sin(a);
      const r = puff + hem + 0.008 * Math.sin(a * 5 + x * 9);
      const y = n > 0 ? (high + r) * 1.55 * n ** 0.8 : -0.02 * -n;
      position.push(x, Math.max(0.004, y + 0.03), (wide + r) * Math.sign(c) * Math.abs(c) ** 0.75);
      if (i < along && j < around) {
        const p = i * (around + 1) + j;
        index.push(p, p + around + 1, p + 1, p + 1, p + around + 1, p + around + 2);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

const PROFILE = [
  [0.245, 0],
  [0.252, 0.012],
  [0.2, 0.026],
  [0.188, 0.05],
  [0.18, 0.1],
  [0.152, 0.155],
  [0.1, 0.193],
  [0.04, 0.208],
  [0, 0.21],
] as const;
/** A hard hat for a head about 0.36 m across, brim at y = 0. */
export function hardHat() {
  const shell = new THREE.LatheGeometry(new THREE.SplineCurve(PROFILE.map(([x, y]) => new THREE.Vector2(x, y))).getPoints(40), 56);
  const parts: THREE.BufferGeometry[] = [shell];
  for (const x of [-0.055, 0, 0.055]) {
    const arch = new THREE.CatmullRomCurve3([-1, -0.75, -0.4, 0, 0.4, 0.75, 1].map((k) => new THREE.Vector3(x, 0.05 + 0.163 * Math.sqrt(1 - (k * 0.985) ** 2) * (1 - Math.abs(x) * 0.6), k * 0.182)));
    parts.push(new THREE.TubeGeometry(arch, 36, 0.013, 8));
  }
  // The peak sticks out in front.
  parts.push(new THREE.SphereGeometry(1, 28, 10).scale(0.17, 0.014, 0.12).rotateX(0.14).translate(0, 0.004, 0.215));
  const plain = parts.map((p) => {
    const geo = p.index ? p.toNonIndexed() : p;
    geo.deleteAttribute('uv');
    return geo;
  });
  const merged = mergeGeometries(plain);
  for (const part of [...parts, ...plain]) part.dispose();
  return new THREE.Mesh(merged, new THREE.MeshPhysicalMaterial({ color: '#ffd23e', emissive: '#4a3600', roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.15, side: THREE.DoubleSide }));
}

/** The little lamp with a bell shade that somebody left on. */
function reading() {
  const group = new THREE.Group();
  const enamel = new THREE.MeshPhysicalMaterial({ color: '#2f6d58', roughness: 0.3, clearcoat: 1, side: THREE.DoubleSide });
  const brass = new THREE.MeshStandardMaterial({ color: '#b9a06a', roughness: 0.3, metalness: 0.9 });
  const lathe = (points: [number, number][], mat: THREE.Material) => new THREE.Mesh(new THREE.LatheGeometry(new THREE.SplineCurve(points.map(([x, y]) => new THREE.Vector2(x, y))).getPoints(28), 48), mat);
  const base = lathe(
    [
      [0.001, 0.05],
      [0.05, 0.045],
      [0.12, 0.028],
      [0.135, 0.01],
      [0.13, 0],
    ],
    enamel,
  );
  const stem = new THREE.Mesh(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(
        [
          [0, 0.04, 0],
          [0.03, 0.25, 0],
          [0.02, 0.44, 0],
          [-0.07, 0.56, 0],
          [-0.17, 0.545, 0],
        ].map(([x, y, z]) => new THREE.Vector3(x, y, z)),
      ),
      40,
      0.012,
      10,
    ),
    brass,
  );
  const shade = new THREE.Group();
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.045, 24, 16).scale(1, 1.2, 1), new THREE.MeshBasicMaterial());
  shade.add(
    lathe(
      [
        [0.025, 0.09],
        [0.05, 0.085],
        [0.075, 0.05],
        [0.12, -0.02],
        [0.15, -0.075],
      ],
      enamel,
    ),
    bulb,
  );
  bulb.position.y = -0.01;
  shade.position.set(-0.19, 0.51, 0);
  shade.rotation.z = -0.32;
  group.add(base, stem, shade);
  group.traverse((node) => {
    if (node instanceof THREE.Mesh && node !== bulb) node.castShadow = node.receiveShadow = true;
  });
  return { group, bulb };
}

export type Bed = { tuck: number; lamp: number; time: number };
/** Somebody asleep on the floor beside the machine, with its head towards +x. */
export class Bedding {
  readonly group = new THREE.Group();
  readonly lampAt = new THREE.Vector3(1.42, 0.5, 0.12);
  /** Where a hat sits on the sleeping head. */
  readonly brow = new THREE.Matrix4();
  private readonly droid: Droids;
  private readonly bag: THREE.Mesh;
  private readonly bulb: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private readonly body = new THREE.Matrix4();
  private readonly head = { yaw: 0.42, pitch: 0.1, roll: 0.08 };

  constructor() {
    this.droid = new Droids(1, asleep, ['#6f97b8']);
    this.droid.count = 1;
    const loose = quilt(LONG * 0.62);
    const snug = quilt(LONG * 0.93);
    loose.morphAttributes.position = [snug.getAttribute('position')];
    loose.morphAttributes.normal = [snug.getAttribute('normal')];
    this.bag = new THREE.Mesh(loose, new THREE.MeshPhysicalMaterial({ color: '#2f5fb8', roughness: 0.62, sheen: 1, sheenColor: new THREE.Color('#9fc4ff'), sheenRoughness: 0.5, side: THREE.DoubleSide }));
    this.bag.position.x = -0.72;
    const pillow = new THREE.Mesh(roundedBox(0.44, 0.13, 0.6, 0.06).translate(0.62, 0.065, 0), new THREE.MeshStandardMaterial({ color: '#8f9bb5', roughness: 0.9 }));
    const mat = new THREE.Mesh(roundedBox(1.9, 0.035, 0.94, 0.017).translate(0.02, 0.018, 0), new THREE.MeshStandardMaterial({ color: '#3d5f58', roughness: 0.9 }));
    const { group: lamp, bulb } = reading();
    this.bulb = bulb;
    lamp.position.set(this.lampAt.x + 0.19, 0, this.lampAt.z);
    this.group.add(this.droid.group, this.bag, pillow, mat, lamp);
    this.group.traverse((node) => {
      if (node instanceof THREE.Mesh && node !== bulb) node.castShadow = node.receiveShadow = true;
    });
  }

  show({ tuck, lamp, time }: Bed) {
    const breath = Math.sin(time * 1.05);
    this.bag.morphTargetInfluences![0] = tuck;
    this.bag.scale.y = 1 + 0.045 * breath;
    // On its back, feet towards -x, face up and a little towards the lens.
    this.body
      .makeRotationY(-Math.PI / 2)
      .multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2))
      .setPosition(-0.66, 0.17 + 0.006 * breath, 0);
    this.droid.place(0, this.body, this.head, 0.03, new THREE.Color(0.5, 0.7, 0.9));
    this.droid.headAt(this.body, this.head, this.brow);
    this.brow.multiply(new THREE.Matrix4().makeRotationX(-0.12).setPosition(0, 0.36, 0));
    this.bulb.material.color.setRGB(1, 0.72, 0.4).multiplyScalar(0.15 + 3.2 * lamp);
  }
}
