import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { glyphFlat } from '../glyph3d';
import { isTeamKitGeometry } from '../team-kit';
import { mesh, roundedBox, toon, toonUnique } from '../toon';

// ---- Factory crew kit ---------------------------------------------------------------------------
// Everyone in the building is Factory crew: an orange lanyard and an ID card, a pinwheel patch on
// the chest and a pinwheel printed on the back. Each kit is a single vertex-colored mesh, built once
// and shared, so a room full of workers wears it for one draw call apiece.

export const CREW = {
  black: '#121212',
  graphite: '#2a2a2a',
  steel: '#3a3a3a',
  light: '#eeeeee',
  orange: '#ee6018',
} as const;

/** A capsule body to dress: its middle `y`, half the straight part's height, and its radius. */
export interface Capsule {
  readonly y: number;
  readonly half: number;
  readonly r: number;
}
/** A person's torso (see Person). */
const TORSO: Capsule = { y: 0.72, half: 0.14, r: 0.26 };

/** The point on `c` at height `y`, `a` round from the front (+z; +x is positive), `out` off its surface, into `at`; returns the outward normal. */
export function onCapsule(c: Capsule, y: number, a: number, out: number, at: THREE.Vector3): THREE.Vector3 {
  const dy = y - THREE.MathUtils.clamp(y, c.y - c.half, c.y + c.half);
  const rr = Math.sqrt(Math.max(1e-6, c.r * c.r - dy * dy));
  const normal = new THREE.Vector3(Math.sin(a) * rr, dy, Math.cos(a) * rr).normalize();
  at.set(Math.sin(a) * rr, y, Math.cos(a) * rr).addScaledVector(normal, out);
  return normal;
}

/**
 * A flat piece (built facing +z around 0,0,0) bent over `c` with its middle at (y, a), `out` off
 * the surface, in `color`. Its x runs round the body and its y up it, so it hugs the curve
 * instead of cutting into it at the edges.
 */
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
    pos.setXYZ(i, at.x, at.y, at.z);
    normals.set([n.x, n.y, n.z], i * 3);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return tint(g, color);
}

/** Paints every vertex of `geo` (plain triangles with normals) one color, ready to merge into a kit. */
export function tint(geo: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const rgb = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) rgb.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  g.userData.signal = color === CREW.orange;
  return g;
}

/**
 * A lanyard round `c`, high at the back (`back`) and down to a V at the front (`front`), where the
 * card hangs; `steep` under 1 lifts the straps off the front sooner.
 */
export function lanyard(c: Capsule, front: number, back: number, steep: number, color: string): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    const y = front + (back - front) * (Math.min(a, Math.PI * 2 - a) / Math.PI) ** steep;
    const p = new THREE.Vector3();
    onCapsule(c, y, a, 0.01, p);
    pts.push(p);
  }
  return tint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 24, 0.009, 3, true), color);
}

/** An ID card on its clip, `w` by `h`, centered on 0,0 and facing +z: an orange band across the top, a photo and two lines. */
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

/** A pinwheel patch `size` across sewn on at (y, a): an orange pinwheel on a dark square. */
export function patch(c: Capsule, y: number, a: number, size: number): THREE.BufferGeometry[] {
  return [hug(c, new THREE.PlaneGeometry(size, size), CREW.black, y, a, 0.004), hug(c, glyphFlat(size * 0.72, 1).translate(0, 0, 0.002), CREW.orange, y, a, 0.004)];
}

let kitMats: { plain: THREE.MeshToonMaterial; signal: THREE.MeshToonMaterial } | null = null;
/**
 * What every crew kit draws with, each piece's color in its vertices: plain for the card and
 * patches, and a lit one for the orange (lanyard, stripes, pinwheels), which reads like safety
 * tape against a dark floor. Both are too small for the cartoon outline.
 */
export function kitMaterials(): { plain: THREE.MeshToonMaterial; signal: THREE.MeshToonMaterial } {
  if (!kitMats) {
    const make = (emissive: string) => {
      const m = toonUnique('#ffffff');
      m.vertexColors = true;
      m.emissive.set(emissive);
      m.userData.outlineParameters = { visible: false };
      return m;
    };
    kitMats = { plain: make('#000000'), signal: make('#5e2208') };
  }
  return kitMats;
}

const kits = new Map<string, { plain: THREE.BufferGeometry; signal: THREE.BufferGeometry }>();
const sharedGeometry = new WeakSet<THREE.BufferGeometry>();
/** Whether `geo` is worn by everyone (a crew kit), so whoever frees a person's meshes must leave it be. */
export function isSharedGeometry(geo: THREE.BufferGeometry): boolean {
  return sharedGeometry.has(geo) || isTeamKitGeometry(geo);
}
/** The kit `key` names, built by `make` the first time anyone wears one and shared after that: two meshes, plain and signal orange. */
export function kit(key: string, make: () => THREE.BufferGeometry[]): THREE.Group {
  let geo = kits.get(key);
  if (!geo) {
    const parts = make();
    geo = { plain: mergeGeometries(parts.filter((p) => !p.userData.signal))!, signal: mergeGeometries(parts.filter((p) => p.userData.signal))! };
    sharedGeometry.add(geo.plain);
    sharedGeometry.add(geo.signal);
    kits.set(key, geo);
  }
  const mats = kitMaterials();
  const g = new THREE.Group();
  g.name = 'crew-kit';
  g.add(mesh(geo.plain, mats.plain, 0, 0, 0), mesh(geo.signal, mats.signal, 0, 0, 0));
  return g;
}

/** A person's crew kit: lanyard, ID card, chest patch and the pinwheel on the back. */
export function personKit(): THREE.Group {
  return kit('person', () => [lanyard(TORSO, 0.86, 1.05, 0.6, CREW.orange), ...idCard(TORSO, 0.775, 0.095, 0.13), ...patch(TORSO, 0.83, 0.74, 0.085), hug(TORSO, glyphFlat(0.22, 2), CREW.orange, 0.78, Math.PI, 0.004)]);
}

let ledMat: THREE.MeshToonMaterial | null = null;
/** The LED's lit orange, without the cartoon outline that would swallow something so small. */
export function ledMaterial(): THREE.MeshToonMaterial {
  if (!ledMat) {
    ledMat = toonUnique(CREW.orange);
    ledMat.emissive.set(CREW.orange);
    ledMat.userData.outlineParameters = { visible: false };
  }
  return ledMat;
}

let bootGeo: THREE.BufferGeometry | null = null;
/** A person's black work boot, at the end of a leg (see Person's legs, whose pivot is the hip). */
export function boot(): THREE.Mesh {
  bootGeo ??= roundedBox(0.17, 0.1, 0.25, 0.05);
  const m = mesh(bootGeo, toon(CREW.black), 0, -0.335, 0.035);
  m.name = 'crew-boot';
  return m;
}
