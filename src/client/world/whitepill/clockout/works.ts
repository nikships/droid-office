import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Quarry } from '../monuments/materials';
import { PI } from '../monuments/motion';
import { painted } from '../stage/kit';

const TEETH = 0.16;
function gear(radius: number, teeth: number, deep: number) {
  const shape = new THREE.Shape();
  const steps = teeth * 4;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * PI * 2;
    const r = radius * (i % 4 < 2 ? 1 : 1 - TEETH);
    if (i) shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.moveTo(r, 0);
  }
  const spokes = 5;
  for (let i = 0; i < spokes; i++) {
    const hole = new THREE.Path();
    const [from, to] = [((i + 0.14) / spokes) * PI * 2, ((i + 0.86) / spokes) * PI * 2];
    hole.absarc(0, 0, radius * 0.7, from, to, false);
    hole.absarc(0, 0, radius * 0.28, to, from, true);
    shape.holes.push(hole);
  }
  return new THREE.ExtrudeGeometry(shape, { depth: deep, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 2, curveSegments: 10 });
}

function plate(lines: readonly string[]) {
  return painted(1024, 384, (c) => {
    c.fillStyle = '#e6b856';
    c.fillRect(0, 0, 1024, 384);
    c.strokeStyle = c.fillStyle = '#33201a';
    c.lineWidth = 10;
    c.strokeRect(26, 26, 972, 332);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = '700 128px Georgia, serif';
    for (const [i, line] of lines.entries()) c.fillText(line, 512, 192 + (i - (lines.length - 1) / 2) * 142, 900);
  });
}

/** The back, sides and underside of the punch clock: a door, its works behind glass, pipes, a ladder and vents. */
export function buildWorks(quarry: Quarry, body: THREE.Mesh) {
  const group = new THREE.Group();
  body.updateWorldMatrix(true, false);
  const ray = new THREE.Raycaster();
  const inverse = body.matrixWorld.clone().invert();
  /** Where the case is, straight in from outside. */
  const skin = (from: THREE.Vector3, way: THREE.Vector3) => {
    ray.set(from.clone().applyMatrix4(body.matrixWorld), way.clone().transformDirection(body.matrixWorld));
    return ray.intersectObject(body, false)[0]?.point.applyMatrix4(inverse) ?? null;
  };
  const back = (x: number, y: number) => skin(new THREE.Vector3(x, y, -30), new THREE.Vector3(0, 0, 1))?.z ?? -6.9;
  const flank = (y: number, z: number) => skin(new THREE.Vector3(30, y, z), new THREE.Vector3(-1, 0, 0))?.x;

  const copper = quarry.paint({ color: '#b5683c', roughness: 0.32, metalness: 0.9, baked: false, envMapIntensity: 0.9 });
  const brass = quarry.paint({ color: '#d9a441', roughness: 0.3, metalness: 1, baked: false, envMapIntensity: 1.1 });
  const iron = quarry.paint({ color: '#22302f', roughness: 0.5, metalness: 0.4, baked: false });
  const enamel = quarry.paint({ color: '#c8452e', roughness: 0.4, clearcoat: 0.5, baked: false });
  const pit = quarry.paint({ color: '#0d0a10', roughness: 0.95, baked: false });
  const lit = quarry.keep(new THREE.MeshBasicMaterial({ color: '#ffcf7a' }));
  const kinds = new Map<THREE.Material, THREE.BufferGeometry[]>([copper, brass, iron, enamel, pit, lit].map((m) => [m, []]));
  const add = (material: THREE.Material, geometry: THREE.BufferGeometry, x: number, y: number, z: number, turn: [number, number, number] = [0, 0, 0]) => {
    const plain = geometry.index ? geometry.toNonIndexed() : geometry;
    plain.deleteAttribute('uv');
    plain.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...turn)).setPosition(x, y, z));
    kinds.get(material)!.push(plain);
  };
  const box = (w: number, h: number, d: number) => new RoundedBoxGeometry(w, h, d, 3, Math.min(w, h, d) * 0.22);
  const rod = (r: number, length: number) => new THREE.CylinderGeometry(r, r, length, 14);

  // The door the clock is wound through.
  const door = back(-3.4, 4);
  add(brass, box(5.4, 8.6, 0.5), -3.4, 4.5, door - 0.05);
  add(enamel, box(4.7, 7.9, 0.5), -3.4, 4.45, door - 0.22);
  for (const y of [2.6, 6.2]) add(iron, box(3.6, 2.4, 0.18), -3.4, y, door - 0.46);
  add(lit, box(2.6, 1.5, 0.12), -3.4, 6.4, door - 0.55);
  for (const x of [-4.05, -3.4, -2.75]) add(iron, rod(0.05, 1.6), x, 6.4, door - 0.63);
  add(brass, new THREE.SphereGeometry(0.28, 18, 12), -1.6, 4.4, door - 0.62);
  for (const y of [1.6, 7.3]) add(brass, rod(0.2, 1.1), -5.95, y, door - 0.36);

  // The works, behind a brass porthole.
  const [px, py] = [0, 17.6];
  const port = Math.min(back(px, py), back(px, py - 4), back(px, py + 4));
  add(pit, new THREE.CylinderGeometry(5.2, 5.2, 0.3, 64), px, py, port - 0.12, [PI / 2, 0, 0]);
  add(brass, new THREE.TorusGeometry(5.3, 0.42, 16, 72), px, py, port - 0.3);
  for (let i = 0; i < 16; i++) add(iron, new THREE.SphereGeometry(0.16, 10, 8), px + Math.cos((i / 16) * PI * 2) * 5.3, py + Math.sin((i / 16) * PI * 2) * 5.3, port - 0.7);
  const wheels = [
    { x: -1.5, y: 1, r: 2.6, teeth: 22, color: brass },
    { x: 2.25, y: 2.15, r: 1.5, teeth: 13, color: copper },
    { x: 2, y: -1.55, r: 2.1, teeth: 18, color: iron },
    { x: -1.3, y: -2.9, r: 1.45, teeth: 12, color: copper },
  ].map(({ x, y, r, teeth, color }, i) => {
    const wheel = new THREE.Mesh(gear(r, teeth, 0.3), color);
    wheel.position.set(px + x, py + y, port - 0.62 - 0.12 * (i % 2));
    wheel.castShadow = true;
    group.add(wheel);
    return { wheel, rate: (i % 2 ? -1 : 1) * (2.6 / r) };
  });

  // Pipes up one side, a ladder up the other.
  for (const [i, x] of [6.2, 7.3].entries()) {
    const z = Math.min(back(x, 2), back(x, 22)) - 0.55;
    const high = 21 - i * 5;
    add(copper, rod(0.34, high), x, 1 + high / 2, z);
    for (let y = 3; y < high; y += 4.5) add(brass, rod(0.48, 0.36), x, y, z);
    add(copper, new THREE.TorusGeometry(0.9, 0.34, 12, 20, PI / 2), x, 1 + high, z + 0.9, [0, -PI / 2, 0]);
    add(enamel, new THREE.TorusGeometry(0.62, 0.11, 10, 24), x, 6 + i * 3, z - 0.75);
    for (const turn of [0, PI / 2]) add(enamel, rod(0.07, 1.2), x, 6 + i * 3, z - 0.75, [0, 0, turn]);
  }
  for (const y of [11, 13.6, 16.2, 18.8, 21.4]) add(iron, box(1.5, 0.14, 0.14), -7.1, y, back(-7.1, y) - 0.6);
  for (let y = 1.2; y < 24; y += 0.8) add(iron, rod(0.06, 1.3), -7.1, y, back(-7.1, y) - 0.62, [0, 0, PI / 2]);
  for (const x of [-7.75, -6.45]) for (let y = 1; y < 24; y += 1) add(iron, box(0.13, 1.06, 0.13), x, y + 0.5, back(x, y + 0.5) - 0.62);

  // Vents and rivets down both sides.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const y = 9 + i * 0.95;
      add(iron, box(0.4, 0.5, 6.4), side * ((flank(y, 0) ?? 9) + 0.06), y, 0, [0, 0, side * 0.5]);
    }
    for (let y = 2; y < 25; y += 1.6)
      for (const end of [-1, 1]) {
        // The case narrows as it goes up, and a rivet sits just inside whatever edge there is.
        const z = [5.6, 5.2, 4.8, 4.4, 4, 3.6, 3.2, 2.8].map((z) => z * end).find((z) => flank(y, z + 0.35 * end) !== undefined);
        const x = z === undefined ? undefined : flank(y, z);
        if (z !== undefined && x !== undefined) add(brass, new THREE.SphereGeometry(0.17, 10, 8), side * (x + 0.02), y, z);
      }
  }
  // Feet, and a hatch between them, for whoever goes up underneath it.
  for (const x of [-8.6, 8.6]) for (const z of [-4.8, 4.8]) add(iron, new THREE.CylinderGeometry(1.1, 1.35, 0.6, 28), x, -0.4, z);
  add(brass, new THREE.TorusGeometry(3.1, 0.26, 12, 56).rotateX(PI / 2), 0, -0.3, 0);
  add(enamel, new THREE.CylinderGeometry(3, 3, 0.3, 48), 0, -0.24, 0);
  for (let i = 0; i < 12; i++) add(iron, new THREE.SphereGeometry(0.2, 10, 8), Math.cos((i / 12) * PI * 2) * 3.1, -0.52, Math.sin((i / 12) * PI * 2) * 3.1);

  for (const [material, parts] of kinds) {
    const mesh = new THREE.Mesh(mergeGeometries(parts), material);
    mesh.castShadow = mesh.receiveShadow = material !== lit;
    group.add(mesh);
  }
  const label = (lines: string[], w: number, x: number, y: number, z: number, turn: [number, number, number]) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.375), quarry.paint({ baked: false, map: quarry.keepTexture(plate(lines)), roughness: 0.4, metalness: 0.3 }));
    mesh.position.set(x, y, z);
    mesh.rotation.set(...turn);
    group.add(mesh);
  };
  label(['BACK AT NINE'], 5, 3, 9.6, back(3, 9.6) - 0.12, [0, PI, 0]);
  label(['THIS WAY', 'DOWN'], 4.2, 0, -0.44, 0, [PI / 2, 0, PI]);

  return {
    group,
    /** The works turn with the hands. */
    show(hour: number) {
      for (const { wheel, rate } of wheels) wheel.rotation.z = hour * PI * 2 * rate;
    },
  };
}
