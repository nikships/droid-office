import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { patch } from '../../whitepill/stage/kit';
import { PALETTE } from '../act';

const W = 5.2;
const D = 3.8;
const H = 2.7;
/** The doorway: across the front, and how wide and high it is. */
export const DOOR = { x: 1.15, z: D / 2, wide: 1.05, high: 2.15 } as const;
/** The walls either side of the doorway, the others, and the floor, as boxes to walk against: middle and half size. */
export const WALLS = [
  { x: (DOOR.x - DOOR.wide / 2 - W / 2) / 2, z: D / 2, half: [(DOOR.x - DOOR.wide / 2 + W / 2) / 2, 0.09] },
  { x: (DOOR.x + DOOR.wide / 2 + W / 2) / 2, z: D / 2, half: [(W / 2 - DOOR.x - DOOR.wide / 2) / 2, 0.09] },
  { x: -W / 2, z: 0, half: [0.09, D / 2] },
  { x: W / 2, z: 0, half: [0.09, D / 2] },
  { x: 0, z: -D / 2, half: [W / 2, 0.09] },
] as const;
export const EAVES = H;
/** Half the floor, across and deep. */
export const FLOOR = [W / 2, D / 2] as const;
/** Where its lamp hangs. */
const LAMP = new THREE.Vector3(0.1, 2.2, 0.1);

const paint = (geometry: THREE.BufferGeometry, color: string) => {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  const c = new THREE.Color(color);
  flat.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: flat.getAttribute('position').count }, () => [c.r, c.g, c.b]).flat(), 3));
  flat.deleteAttribute('uv');
  return flat;
};
const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: string, r = 0.02) => paint(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1)).translate(x, y, z), color);

/** The office at the end of the show: one white boarded room with a slate roof, a desk by the window and the door standing open. Faces +z, floor at y = 0. */
export function buildOffice() {
  const group = new THREE.Group();
  const wall = '#f3f0e6';
  const trim = '#ffffff';
  const parts: THREE.BufferGeometry[] = [];
  const front = D / 2;
  const boards = (x0: number, x1: number, y0: number, y1: number, z: number) => {
    const n = Math.max(1, Math.round((y1 - y0) / 0.18));
    for (let i = 0; i < n; i++) parts.push(box(x1 - x0, (y1 - y0) / n - 0.012, 0.08, (x0 + x1) / 2, y0 + ((i + 0.5) * (y1 - y0)) / n, z, i % 2 ? wall : '#efebdf', 0.012));
    // Behind the boards, so the lamp doesn't shine out between them.
    parts.push(box(x1 - x0, y1 - y0, 0.04, (x0 + x1) / 2, (y0 + y1) / 2, z - Math.sign(z) * 0.03, wall));
  };
  const [d0, d1] = [DOOR.x - DOOR.wide / 2, DOOR.x + DOOR.wide / 2];
  const pane = { x0: -2.0, x1: -0.15, y0: 0.95, y1: 2.1 };
  boards(-W / 2, pane.x0, 0, H, front);
  boards(pane.x0, pane.x1, 0, pane.y0, front);
  boards(pane.x0, pane.x1, pane.y1, H, front);
  boards(pane.x1, d0, 0, H, front);
  boards(d0, d1, DOOR.high, H, front);
  boards(d1, W / 2, 0, H, front);
  boards(-W / 2, W / 2, 0, H, -front);
  for (const side of [-1, 1]) {
    parts.push(box(0.08, H, D, (side * W) / 2, H / 2, 0, wall));
    const gable = new THREE.Shape([new THREE.Vector2(-D / 2 - 0.02, 0), new THREE.Vector2(D / 2 + 0.02, 0), new THREE.Vector2(0, 1.35)]);
    parts.push(paint(new THREE.ExtrudeGeometry(gable, { depth: 0.08, bevelEnabled: false }).rotateY(Math.PI / 2).translate((side * W) / 2 - 0.04, H, 0), wall));
    // The roof overhangs, course by course.
    const slope = Math.atan2(1.35, D / 2);
    const run = Math.hypot(1.35, D / 2) + 0.42;
    const courses = 9;
    for (let i = 0; i < courses; i++) {
      const s = ((i + 0.5) / courses) * run;
      const slab = new RoundedBoxGeometry(W + 0.7, 0.07, run / courses + 0.05, 2, 0.02).rotateX(side * (slope - 0.05));
      parts.push(paint(slab.translate(0, H + 1.42 - Math.sin(slope) * s, side * Math.cos(slope) * s), i % 2 ? '#41597c' : '#384e70'));
    }
    parts.push(box(0.14, H, 0.14, (side * W) / 2, H / 2, front, trim), box(0.14, H, 0.14, (side * W) / 2, H / 2, -front, trim));
  }
  parts.push(box(W + 0.76, 0.12, 0.2, 0, H + 1.47, 0, '#30435f'));
  // Window and door trim, the sill, the step.
  for (const x of [pane.x0, (pane.x0 + pane.x1) / 2, pane.x1]) parts.push(box(0.08, pane.y1 - pane.y0 + 0.1, 0.14, x, (pane.y0 + pane.y1) / 2, front, trim));
  for (const y of [pane.y0, (pane.y0 + pane.y1) / 2, pane.y1]) parts.push(box(pane.x1 - pane.x0 + 0.1, 0.07, 0.14, (pane.x0 + pane.x1) / 2, y, front, trim));
  parts.push(box(pane.x1 - pane.x0 + 0.3, 0.07, 0.3, (pane.x0 + pane.x1) / 2, pane.y0 - 0.06, front + 0.08, trim));
  for (const x of [d0 - 0.05, d1 + 0.05]) parts.push(box(0.12, DOOR.high + 0.08, 0.16, x, DOOR.high / 2, front, trim));
  parts.push(
    box(DOOR.wide + 0.22, 0.12, 0.16, DOOR.x, DOOR.high + 0.05, front, trim),
    box(1.6, 0.16, 0.7, DOOR.x, 0.02, front + 0.4, '#c9c4b6', 0.04),
    box(W + 0.1, 0.5, D + 0.1, 0, -0.24, 0, '#a7a294', 0.04),
    box(W + 0.02, 2.6, D + 0.02, 0, -1.6, 0, '#8f8a7d', 0.04),
  );
  // Inside: a floor, a desk with a chair pushed back, and a computer that is off.
  parts.push(box(W - 0.1, 0.04, D - 0.1, 0, 0.03, 0, '#c99a62'), box(1.7, 0.06, 0.75, -1.1, 0.78, front - 0.7, '#b87d45'));
  for (const x of [-1.85, -0.35]) for (const z of [front - 1.0, front - 0.4]) parts.push(box(0.06, 0.76, 0.06, x, 0.4, z, '#8d5e33'));
  parts.push(box(0.62, 0.46, 0.4, -1.1, 1.1, front - 0.75, '#e6e1d3', 0.06), box(0.5, 0.05, 0.5, -0.4, 0.5, front - 1.55, '#3a6fd0'), box(0.5, 0.55, 0.05, -0.4, 0.82, front - 1.8, '#3a6fd0'));

  const lit = { value: 0 };
  const body = new THREE.Mesh(
    mergeGeometries(parts)!,
    patch(
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 }),
      'bliss-office',
      { lit },
      {
        head: 'varying vec3 vRoom, vFaces;',
        vertex: { begin_vertex: 'vRoom = position; vFaces = normal;' },
        fragmentHead: 'uniform float lit;\nvarying vec3 vRoom, vFaces;',
        fragment: {
          // One lamp for one room, that costs the rest of the hill nothing.
          emissivemap_fragment: `{
    vec3 to = vec3(${LAMP.toArray()
      .map((v) => v.toFixed(2))
      .join(', ')}) - vRoom;
    float inside = step(abs(vRoom.x), ${(W / 2 - 0.03).toFixed(2)}) * step(abs(vRoom.z), ${(D / 2 - 0.035).toFixed(3)}) * step(0.0, vRoom.y) * step(vRoom.y, ${(H + 1.2).toFixed(2)});
    float falls = max(0.12, dot(normalize(vFaces), normalize(to)));
    totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.66, 0.32) * inside * falls * lit / (0.6 + 0.35 * dot(to, to));
  }`,
        },
      },
    ),
  );
  body.castShadow = body.receiveShadow = true;
  const hinge = new THREE.Group();
  hinge.position.set(d0, 0, front + 0.02);
  const leaf = new THREE.Mesh(
    mergeGeometries([
      box(DOOR.wide, DOOR.high, 0.06, DOOR.wide / 2, DOOR.high / 2, 0, PALETTE.luna, 0.02),
      box(DOOR.wide * 0.68, 0.72, 0.08, DOOR.wide / 2, 0.55, 0, '#1f4fbf', 0.02),
      box(DOOR.wide * 0.68, 0.8, 0.08, DOOR.wide / 2, 1.5, 0, '#1f4fbf', 0.02),
      paint(new THREE.SphereGeometry(0.045, 16, 12).translate(DOOR.wide - 0.1, 1.02, 0.08), PALETTE.lemon),
    ])!,
    new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.15 }),
  );
  leaf.castShadow = true;
  hinge.add(leaf);
  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(pane.x1 - pane.x0, pane.y1 - pane.y0).translate((pane.x0 + pane.x1) / 2, (pane.y0 + pane.y1) / 2, front),
    new THREE.MeshPhysicalMaterial({ color: '#cfe8ff', roughness: 0.03, transparent: true, opacity: 0.35, depthWrite: false }),
  );
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 14), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd9a0').multiplyScalar(2.4) }));
  bulb.position.copy(LAMP);
  group.add(body, hinge, glass, bulb);
  return {
    group,
    /** `door` runs 0 shut to 1 open, and `lamp` 0 off to 1 on. */
    update({ door, lamp }: { door: number; lamp: number }) {
      hinge.rotation.y = -door * 1.92;
      lit.value = 1.7 * lamp;
      bulb.visible = lamp > 0;
    },
    dispose() {
      for (const mesh of [body, leaf, glass, bulb]) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
    },
  };
}
