import * as THREE from 'three';
import { glyphFlat } from '../glyph3d';
import { toon, toonUnique } from '../toon';
import type { WorkerPart } from '../worker-parts';
import type { WorkerModel } from './worker-model';

const enamel = '#edf3ff';
const alloy = '#9aaec7';
const shadow = '#172235';
const gasket = '#0a101d';

// The exported joints are indexed and UV-less. Keep the trim compatible with their paint batches.
function add(parts: WorkerPart[], geo: THREE.BufferGeometry, color: string | THREE.MeshToonMaterial, x: number, y: number, z: number) {
  geo.deleteAttribute('uv');
  parts.push({ geo: geo.translate(x, y, z), mat: typeof color === 'string' ? toon(color) : color });
}

function ear(head: WorkerPart[], side: number, signal: THREE.MeshToonMaterial) {
  const disc = (radius: number, depth: number) => new THREE.CylinderGeometry(radius, radius, depth, 24).rotateZ(Math.PI / 2);
  const ring = (inner: number, outer: number, start = 0, arc = Math.PI * 2) => new THREE.RingGeometry(inner, outer, 32, 1, start, arc).rotateY((side * Math.PI) / 2);
  const y = 0.132;
  add(head, disc(0.069, 0.016), alloy, side * 0.257, y, 0);
  add(head, disc(0.062, 0.012), shadow, side * 0.265, y, 0);
  add(head, ring(0.049, 0.054), gasket, side * 0.272, y, 0);
  add(head, ring(0.049, 0.054, 0.35, 2.35), signal, side * 0.273, y, 0);
  add(head, ring(0.049, 0.054, 3, 0.35), enamel, side * 0.273, y, 0);
  add(head, disc(0.039, 0.006), gasket, side * 0.272, y, 0);
  add(head, glyphFlat(0.06, 1).rotateY((side * Math.PI) / 2), signal, side * 0.276, y, 0);
}

function optics(parts: WorkerPart[], side: number) {
  // The art is inset toward the nose and slightly below the animation pivot.
  const x = -side * 0.005;
  const y = -0.004;
  const lens = (color: string) => {
    const mat = toonUnique(color);
    mat.userData.outlineParameters = { visible: false };
    return mat;
  };
  const iris = new THREE.RingGeometry(0.019, 0.031, 20).scale(1, 1.13, 1);
  const shine = new THREE.RingGeometry(0.024, 0.03, 10, 1, Math.PI * 1.13, Math.PI * 0.75).scale(1, 1.13, 1);
  add(parts, iris, lens('#365888'), x, y, 0.0055);
  const rim = lens('#88eaff');
  rim.emissive.set('#286895');
  add(parts, shine, rim, x, y, 0.006);
  add(parts, new THREE.CircleGeometry(0.004, 8), lens(enamel), x - 0.018, y + 0.014, 0.0065);
}

export function fitTrim(model: WorkerModel, signal: THREE.MeshToonMaterial) {
  const head = model.head;
  const band = (top: number, bottom: number, h: number) => new THREE.CylinderGeometry(top, bottom, h, 20);
  add(head, band(0.043, 0.058, 0.014), enamel, 0, 0.292, -0.01);
  add(head, band(0.025, 0.032, 0.018), shadow, 0, 0.307, -0.01);
  add(head, band(0.026, 0.026, 0.007), alloy, 0, 0.321, -0.01);
  add(head, band(0.041, 0.035, 0.01), gasket, 0, 0.345, -0.01);
  add(head, new THREE.BoxGeometry(0.207, 0.107, 0.007), gasket, 0, 0.132, -0.169);
  for (let i = -1; i <= 1; i++) {
    add(head, new THREE.BoxGeometry(0.134, 0.012, 0.012).rotateX(-0.35), alloy, 0, 0.132 + i * 0.026, -0.175);
    add(head, new THREE.BoxGeometry(0.013, 0.01, 0.004), i === -1 ? enamel : signal, -0.085, 0.132 + i * 0.026, -0.175);
  }
  for (const side of [-1, 1]) {
    ear(head, side, signal);
    optics(side < 0 ? model.pupilL : model.pupilR, side);
    const brow = new THREE.CatmullRomCurve3([new THREE.Vector3(side * 0.016, 0.229, 0.158), new THREE.Vector3(side * 0.09, 0.218, 0.154), new THREE.Vector3(side * 0.148, 0.193, 0.145), new THREE.Vector3(side * 0.17, 0.154, 0.14)]);
    add(head, new THREE.TubeGeometry(brow, 10, 0.004, 5), alloy, 0, 0, 0);
    const fin = (w: number, h: number) => new THREE.BoxGeometry(w, h, 0.088).rotateX(-0.24).rotateZ(-side * 0.24);
    add(head, fin(0.029, 0.054), enamel, side * 0.154, 0.269, -0.025);
    add(head, fin(0.03, 0.01), signal, side * 0.16, 0.297, -0.032);
    add(head, new THREE.BoxGeometry(0.019, 0.094, 0.014).rotateZ(-side * 0.22), enamel, side * 0.122, 0.137, -0.155);
    const arm = side < 0 ? model.armL : model.armR;
    const forearm = side < 0 ? model.forearmL : model.forearmR;
    const shin = side < 0 ? model.shinL : model.shinR;
    const foot = side < 0 ? model.footL : model.footR;
    add(arm, band(0.045, 0.038, 0.048), alloy, side * 0.006, -0.106, 0);
    add(arm, band(0.041, 0.041, 0.012), gasket, side * 0.006, -0.128, 0);
    add(forearm, band(0.044, 0.04, 0.018), enamel, 0, -0.165, 0.01);
    add(forearm, new THREE.BoxGeometry(0.007, 0.045, 0.026), shadow, side * 0.051, -0.09, 0.005);
    add(forearm, new THREE.BoxGeometry(0.008, 0.012, 0.02), signal, side * 0.052, -0.08, 0.005);
    add(shin, band(0.046, 0.043, 0.019), alloy, 0, -0.157, -0.006);
    for (const dy of [0, 0.024]) {
      add(shin, new THREE.BoxGeometry(0.046, 0.008, 0.01), shadow, 0, -0.083 - dy, 0.045);
      add(foot, new THREE.BoxGeometry(0.072, 0.009, 0.01).rotateX(0.28), enamel, 0, -0.007 - dy * 0.28, 0.041 + dy);
    }
  }
}
