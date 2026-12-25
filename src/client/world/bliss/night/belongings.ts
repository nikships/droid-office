import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { roundedBox } from '../../toon';
import { PALETTE } from '../act';
import { BOX, SPARE } from './way';

const [W, H, D] = [0.4, 0.24, 0.3];

/** One more desk, across the aisle, with nobody at it: a lamp, and a cardboard box with somebody's things in it. */
export function belongings(envMap: THREE.Texture) {
  const mat = (color: string, roughness: number, over: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness, envMap, envMapIntensity: 0.4, ...over });
  const put = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };
  const desk = new THREE.Group();
  desk.position.copy(SPARE);
  const top = BOX.y - H / 2;
  put(desk, roundedBox(1.5, 0.045, 0.72, 0.02), mat('#8d99b0', 0.3), 0, top - 0.024, 0);
  const steel = mat('#6c7890', 0.35, { metalness: 0.8, envMapIntensity: 0.6 });
  for (const x of [-0.66, 0.66]) {
    put(desk, new THREE.CylinderGeometry(0.022, 0.028, top - 0.05, 12), steel, x, (top - 0.05) / 2, 0);
    put(desk, roundedBox(0.07, 0.03, 0.62, 0.014), steel, x, 0.016, 0);
  }

  const box = new THREE.Group();
  const card = mat('#b98a54', 0.92, { side: THREE.DoubleSide, envMapIntensity: 0.15 });
  const thick = 0.008;
  const walls = [
    new THREE.BoxGeometry(W, H, thick).translate(0, 0, D / 2),
    new THREE.BoxGeometry(W, H, thick).translate(0, 0, -D / 2),
    new THREE.BoxGeometry(thick, H, D).translate(W / 2, 0, 0),
    new THREE.BoxGeometry(thick, H, D).translate(-W / 2, 0, 0),
    new THREE.BoxGeometry(W, thick, D).translate(0, -H / 2 + thick, 0),
    // Its flaps have been open and shut before, and no two of them hang the same.
    ...[
      [D * 0.46, 0.5, 0],
      [D * 0.46, 0.8, Math.PI],
    ].map(([long, droop, turn]) =>
      new THREE.BoxGeometry(W, long, thick)
        .translate(0, long / 2, 0)
        .rotateX(Math.PI / 2 + droop)
        .translate(0, H / 2, D / 2)
        .rotateY(turn),
    ),
  ];
  put(box, mergeGeometries(walls), card, 0, 0, 0);
  for (const wall of walls) wall.dispose();
  put(box, new THREE.PlaneGeometry(0.05, H), mat('#d8c39a', 0.4), 0, 0, D / 2 + thick / 2 + 0.001);

  const leaf = new THREE.SphereGeometry(1, 14, 8).scale(0.02, 0.004, 0.05).translate(0, 0, 0.05);
  const leaves = Array.from({ length: 11 }, (_, i) =>
    leaf
      .clone()
      .rotateX(-0.35 - 0.8 * ((i * 0.618) % 1))
      .rotateY(i * 2.4)
      .translate(0, 0.085 + 0.006 * i, 0),
  );
  const plant = put(box, mergeGeometries(leaves), mat('#4f9a2c', 0.4), -0.11, 0.02, -0.04);
  for (const part of [leaf, ...leaves]) part.dispose();
  put(box, new THREE.CylinderGeometry(0.062, 0.046, 0.11, 24), mat('#d8693a', 0.8), -0.11, 0.05, -0.04);
  put(box, new THREE.CylinderGeometry(0.04, 0.038, 0.1, 28, 1, true), mat(PALETTE.tangerine, 0.25, { side: THREE.DoubleSide }), 0.13, 0.09, 0.07);
  put(box, new THREE.TorusGeometry(0.026, 0.007, 10, 20), mat(PALETTE.tangerine, 0.25), 0.13, 0.09, 0.115).rotation.y = Math.PI / 2;

  // A photograph of the hill, framed, leaning where the owner can see it.
  const photo = new THREE.Group();
  photo.position.set(0.07, 0.1, -0.03);
  photo.rotation.set(-0.3, 0.12, 0.05);
  put(photo, roundedBox(0.2, 0.155, 0.014, 0.008), mat('#e6e9ee', 0.3), 0, 0, 0);
  put(photo, new THREE.PlaneGeometry(0.172, 0.127), new THREE.MeshBasicMaterial({ color: new THREE.Color(PALETTE.sky).multiplyScalar(0.8) }), 0, 0, 0.0075);
  const hill = new THREE.Shape().moveTo(-0.086, -0.0635).lineTo(-0.086, -0.022).bezierCurveTo(-0.03, 0.02, 0.0, 0.026, 0.03, 0.002).bezierCurveTo(0.05, -0.012, 0.07, -0.014, 0.086, -0.012).lineTo(0.086, -0.0635);
  put(photo, new THREE.ShapeGeometry(hill, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(PALETTE.grass).multiplyScalar(0.8) }), 0, 0, 0.008);
  box.add(photo);
  const group = new THREE.Group();
  group.add(desk, box);
  return { group, desk, box, plant };
}
