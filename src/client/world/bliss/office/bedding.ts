import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { roundedBox } from '../../toon';
import { Droids, type Pose } from '../../concert/office/droids';

/** Arms down by its sides, under the covers. */
const asleep: Pose = (rig) => {
  rig.armL.rotation.set(-0.08, 0, -0.06);
  rig.armR.rotation.set(-0.08, 0, 0.06);
  rig.forearmL.rotation.set(-0.25, 0, 0.12);
  rig.forearmR.rotation.set(-0.25, 0, -0.12);
};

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

/** Somebody asleep on the floor beside the machine, with its head towards +x. */
export class Bedding {
  readonly group = new THREE.Group();
  readonly lampAt = new THREE.Vector3(1.42, 0.5, 0.12);
  /** Where a hat sits on the sleeping head. */
  readonly brow = new THREE.Matrix4();
  private readonly droid: Droids;
  private readonly bulb: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private readonly body = new THREE.Matrix4();
  private readonly head = { yaw: 0.42, pitch: 0.1, roll: 0.08 };

  constructor() {
    this.droid = new Droids(1, asleep, ['#6f97b8']);
    this.droid.count = 1;
    const pillow = new THREE.Mesh(roundedBox(0.44, 0.13, 0.6, 0.06).translate(0.62, 0.065, 0), new THREE.MeshStandardMaterial({ color: '#8f9bb5', roughness: 0.9 }));
    const mat = new THREE.Mesh(roundedBox(1.9, 0.035, 0.94, 0.017).translate(0.02, 0.018, 0), new THREE.MeshStandardMaterial({ color: '#3d5f58', roughness: 0.9 }));
    const { group: lamp, bulb } = reading();
    this.bulb = bulb;
    lamp.position.set(this.lampAt.x + 0.19, 0, this.lampAt.z);
    this.group.add(this.droid.group, pillow, mat, lamp);
    this.group.traverse((node) => {
      if (node instanceof THREE.Mesh && node !== bulb) node.castShadow = node.receiveShadow = true;
    });
  }

  /** `breath` goes from -1, all out, to 1. */
  show(lamp: number, breath: number) {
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
