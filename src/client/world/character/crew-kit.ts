import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { glyphFlat } from '../glyph3d';
import { isTeamKitGeometry } from '../team-kit';
import { beveledBox, mesh, toonUnique } from '../toon';
export const CREW = { black: '#121212', graphite: '#2a2a2a', steel: '#3a3a3a', light: '#eeeeee', orange: '#ee6018' } as const;
export type Capsule = { readonly y: number; readonly half: number; readonly r: number };
const TORSO: Capsule = { y: 0.72, half: 0.14, r: 0.26 };
export function onCapsule(c: Capsule, y: number, a: number, out: number, at: THREE.Vector3): THREE.Vector3 {
  const dy = y - THREE.MathUtils.clamp(y, c.y - c.half, c.y + c.half);
  const rr = Math.sqrt(Math.max(1e-6, c.r * c.r - dy * dy));
  const normal = new THREE.Vector3(Math.sin(a) * rr, dy, Math.cos(a) * rr).normalize();
  return at.set(Math.sin(a) * rr, y, Math.cos(a) * rr).addScaledVector(normal, out), normal;
}
export function hug(c: Capsule, geo: THREE.BufferGeometry, color: string, y: number, a: number, out: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const normals = new Float32Array(pos.count * 3);
  const at = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const py = y + pos.getY(i);
    const ring = Math.sqrt(Math.max(1e-6, c.r * c.r - (py - THREE.MathUtils.clamp(py, c.y - c.half, c.y + c.half)) ** 2));
    const n = onCapsule(c, py, a + pos.getX(i) / ring, out + pos.getZ(i), at);
    void (pos.setXYZ(i, at.x, at.y, at.z), normals.set([n.x, n.y, n.z], i * 3));
  }
  return g.setAttribute('normal', new THREE.BufferAttribute(normals, 3)), tint(g, color);
}
export function tint(geo: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const rgb = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) rgb.set([c.r, c.g, c.b], i * 3);
  return g.setAttribute('color', new THREE.BufferAttribute(rgb, 3)), (g.userData.signal = color === CREW.orange), g;
}
export function lanyard(c: Capsule, front: number, back: number, steep: number, color: string): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    const y = front + (back - front) * (Math.min(a, Math.PI * 2 - a) / Math.PI) ** steep;
    const p = new THREE.Vector3();
    void (onCapsule(c, y, a, 0.01, p), pts.push(p));
  }
  return tint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 24, 0.009, 3, true), color);
}
export function idCard(c: Capsule, y: number, w: number, h: number): THREE.BufferGeometry[] {
  const at = (geo: THREE.BufferGeometry, x: number, dy: number, z: number) => geo.translate(x, dy, z);
  return [
    hug(c, new THREE.BoxGeometry(w, h, 0.006), CREW.light, y, 0, 0.006),
    hug(c, at(new THREE.PlaneGeometry(w, h * 0.22), 0, h * 0.39, 0.0035), CREW.orange, y, 0, 0.006),
    hug(c, at(new THREE.PlaneGeometry(w * 0.34, w * 0.34), -w * 0.22, -h * 0.06, 0.0035), CREW.graphite, y, 0, 0.006),
    hug(c, at(new THREE.PlaneGeometry(w * 0.34, w * 0.07), w * 0.2, 0, 0.0035), CREW.steel, y, 0, 0.006),
    hug(c, at(new THREE.PlaneGeometry(w * 0.26, w * 0.07), w * 0.16, -h * 0.13, 0.0035), CREW.steel, y, 0, 0.006),
    hug(c, at(new THREE.BoxGeometry(w * 0.3, h * 0.12, 0.01), 0, h * 0.53, 0), CREW.steel, y, 0, 0.006),
  ];
}
export const patch = (c: Capsule, y: number, a: number, size: number): THREE.BufferGeometry[] => [
  hug(c, new THREE.PlaneGeometry(size, size), CREW.black, y, a, 0.004),
  hug(c, glyphFlat(size * 0.72, 1).translate(0, 0, 0.002), CREW.orange, y, a, 0.004),
];
let kitMats: { plain: THREE.MeshToonMaterial; signal: THREE.MeshToonMaterial } | null = null;
export function kitMaterials(): { plain: THREE.MeshToonMaterial; signal: THREE.MeshToonMaterial } {
  if (!kitMats) {
    const make = (emissive: string) => {
      const m = toonUnique('#ffffff');
      return (m.vertexColors = true), m.emissive.set(emissive), (m.userData.outlineParameters = { visible: false }), m;
    };
    kitMats = { plain: make('#000000'), signal: make('#5e2208') };
  }
  return kitMats;
}
const kits = new Map<string, { plain: THREE.BufferGeometry; signal: THREE.BufferGeometry }>();
const sharedGeometry = new WeakSet<THREE.BufferGeometry>();
export const isSharedGeometry = (geo: THREE.BufferGeometry): boolean => sharedGeometry.has(geo) || isTeamKitGeometry(geo);
export function kit(key: string, make: () => THREE.BufferGeometry[]): THREE.Group {
  let geo = kits.get(key);
  if (!geo) {
    const parts = make();
    void ((geo = { plain: mergeGeometries(parts.filter((p) => !p.userData.signal))!, signal: mergeGeometries(parts.filter((p) => p.userData.signal))! }), sharedGeometry.add(geo.plain), sharedGeometry.add(geo.signal));
    kits.set(key, geo);
  }
  const mats = kitMaterials();
  const g = new THREE.Group();
  return (g.name = 'crew-kit'), g.add(mesh(geo.plain, mats.plain, 0, 0, 0), mesh(geo.signal, mats.signal, 0, 0, 0)), g;
}
const rib = '#273149';
const trim = '#63718b';
export const personKit = (): THREE.Group =>
  kit('person', () => {
    const pieces = [
      lanyard(TORSO, 0.86, 1.05, 0.6, CREW.orange),
      ...idCard(TORSO, 0.775, 0.095, 0.13),
      ...patch(TORSO, 0.83, 0.74, 0.085),
      hug(TORSO, glyphFlat(0.22, 2), CREW.orange, 0.78, Math.PI, 0.004),
      tint(new THREE.CylinderGeometry(0.266, 0.257, 0.068, 32).translate(0, 0.514, 0), rib),
      tint(new THREE.CylinderGeometry(0.269, 0.269, 0.01, 32).translate(0, 0.529, 0), trim),
      hug(TORSO, new THREE.PlaneGeometry(0.014, 0.42, 1, 12), rib, 0.755, 0, 0.004),
      hug(TORSO, new THREE.BoxGeometry(0.034, 0.044, 0.014), CREW.light, 0.942, 0, 0.008),
    ];
    for (const side of [-1, 1]) {
      pieces.push(hug(TORSO, new THREE.PlaneGeometry(0.028, 0.143, 1, 8).rotateZ(side * 0.73), rib, 0.627, side * 0.62, 0.004));
      pieces.push(hug(TORSO, new THREE.PlaneGeometry(0.018, 0.042).rotateZ(side * 0.73), CREW.orange, 0.66, side * 0.51, 0.006));
    }
    return pieces;
  });
let ledMat: THREE.MeshToonMaterial | null = null;
export function ledMaterial(): THREE.MeshToonMaterial {
  if (!ledMat) void ((ledMat = toonUnique(CREW.orange)), ledMat.emissive.set(CREW.orange), (ledMat.userData.outlineParameters = { visible: false }));
  return ledMat;
}
const tailoring = new Map<string, THREE.BufferGeometry>();
function detail(key: string, make: () => THREE.BufferGeometry[]): THREE.Mesh {
  let geo = tailoring.get(key);
  if (!geo) {
    geo = mergeGeometries(make())!;
    sharedGeometry.add(geo);
    tailoring.set(key, geo);
  }
  const part = mesh(geo, kitMaterials().plain);
  part.name = key;
  return part;
}
export function cuff(): THREE.Mesh {
  return detail('crew-cuff', () => [
    tint(new THREE.CylinderGeometry(0.087, 0.079, 0.065, 16).translate(0, -0.313, 0), rib),
    tint(new THREE.CylinderGeometry(0.085, 0.084, 0.012, 16).translate(0, -0.323, 0), CREW.orange),
    tint(new THREE.CylinderGeometry(0.088, 0.087, 0.009, 16).translate(0, -0.293, 0), trim),
  ]);
}
export function boot(): THREE.Mesh {
  return detail('crew-boot', () => {
    const parts = [
      tint(beveledBox(0.205, 0.12, 0.27, 0.048).translate(0, -0.331, 0.039), rib),
      tint(beveledBox(0.211, 0.047, 0.287, 0.02).translate(0, -0.39, 0.038), CREW.light),
      tint(beveledBox(0.2, 0.017, 0.276, 0.008).translate(0, -0.411, 0.04), CREW.black),
      tint(beveledBox(0.182, 0.057, 0.083, 0.027).translate(0, -0.346, 0.137), trim),
      tint(beveledBox(0.037, 0.082, 0.025, 0.008).translate(0, -0.29, -0.091), CREW.orange),
    ];
    for (const z of [0.07, 0.097, 0.124]) parts.push(tint(beveledBox(0.113, 0.014, 0.014, 0.006).translate(0, -0.27, z), CREW.light));
    return parts;
  });
}
