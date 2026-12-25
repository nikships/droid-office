import * as THREE from 'three';
import type { Assets } from '../monuments/assets';
import { splice } from '../monuments/materials';
import { ease, PI, sin } from '../monuments/motion';

const HEXES = 20;
const PENTS = 12;

/** One stitched panel, puffed front and back, cut from a sphere of radius 1 and lying in the plane of its corners. */
function panel(sides: number, across: number, depth: number): THREE.BufferGeometry {
  const rings = 7;
  const per = 6;
  const plane = Math.sqrt(1 - across * across);
  const [position, normal, uv, edge, index]: number[][] = [[], [], [], [], []];
  for (const back of [0, 1]) {
    const start = position.length / 3;
    const count = sides * per;
    const corner = (n: number) => [Math.sin((n / sides) * PI * 2) * across, Math.cos((n / sides) * PI * 2) * across];
    for (let r = 0; r <= rings; r++)
      for (let i = 0; i <= count; i++) {
        const [a, b] = [corner(Math.floor(i / per)), corner(Math.floor(i / per) + 1)];
        const t = (i % per) / per;
        const k = 1 - (1 - r / rings) ** 1.35;
        const x = (a[0] + (b[0] - a[0]) * t) * k;
        const y = (a[1] + (b[1] - a[1]) * t) * k;
        const z = Math.sqrt(Math.max(0, 1 - x * x - y * y)) - plane;
        // Leather swells, then rolls under into the seam.
        const seam = Math.max(0, (k - 0.8) / 0.2);
        const lift = z + 0.012 - depth * seam ** 2.4;
        position.push(x, y, back ? -lift : lift);
        const n = new THREE.Vector3(x + (x / across) * seam * 0.9, y + (y / across) * seam * 0.9, z + plane).normalize();
        normal.push(n.x, n.y, back ? -n.z : n.z);
        // The back reads the right way up once the panel has turned over about x.
        uv.push(0.5 + x / (across * 2), 0.5 + (back ? -y : y) / (across * 2));
        edge.push(k, back);
      }
    for (let r = 0; r < rings; r++)
      for (let i = 0; i < count; i++) {
        const v = start + r * (count + 1) + i;
        const w = v + count + 1;
        if (back) index.push(v, w, v + 1, v + 1, w, w + 1);
        else index.push(v, v + 1, w, v + 1, w + 1, w);
      }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('aEdge', new THREE.Float32BufferAttribute(edge, 2));
  geometry.setIndex(index);
  return geometry;
}

/** A football whose white panels each turn over to show their working. Faces +z. */
export function football({ quarry, prints }: Assets, radius: number) {
  const g = (1 + Math.sqrt(5)) / 2;
  const tips: THREE.Vector3[] = [];
  for (const a of [-1, 1]) for (const b of [-g, g]) tips.push(new THREE.Vector3(0, a, b), new THREE.Vector3(a, b, 0), new THREE.Vector3(b, 0, a));
  const length = tips[0].length();
  const near = (a: THREE.Vector3, b: THREE.Vector3) => a !== b && a.distanceTo(b) < 2.01;
  const hexes: THREE.Vector3[][] = [];
  for (let i = 0; i < PENTS; i++) for (let j = i + 1; j < PENTS; j++) for (let k = j + 1; k < PENTS; k++) if (near(tips[i], tips[j]) && near(tips[j], tips[k]) && near(tips[i], tips[k])) hexes.push([tips[i], tips[j], tips[k]]);
  // Bring one white panel square to the front.
  const front = new THREE.Vector3().add(hexes[0][0]).add(hexes[0][1]).add(hexes[0][2]).normalize();
  const square = new THREE.Quaternion().setFromUnitVectors(front, new THREE.Vector3(0, 0, 1));
  // One of its corners points straight up, so its formula sits level.
  const lean = hexes[0][0].clone().applyQuaternion(square);
  square.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.atan2(lean.y, lean.x)));
  const third = (a: THREE.Vector3, b: THREE.Vector3) =>
    a
      .clone()
      .lerp(b, 1 / 3)
      .applyQuaternion(square);
  const size = third(tips[0], tips.find((t) => near(t, tips[0]))!).length();
  const seat = (corners: THREE.Vector3[]) => {
    const centre = corners.reduce((sum, c) => sum.add(c), new THREE.Vector3()).divideScalar(corners.length);
    const z = centre.clone().normalize();
    // Whichever corner is highest is this panel's top, so its formula stands as upright as it can.
    const top = corners
      .reduce((best, c) => (c.y > best.y ? c : best))
      .clone()
      .sub(centre)
      .normalize();
    return {
      centre: centre.divideScalar(size),
      turn: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(top, z), top, z)),
      across: corners[0].clone().divideScalar(size).distanceTo(centre),
    };
  };
  const white = hexes.map(([a, b, c]) => seat([third(a, b), third(b, a), third(b, c), third(c, b), third(c, a), third(a, c)]));
  const dark = tips.map((tip) => seat(tips.filter((t) => near(t, tip)).map((t) => third(tip, t))));
  if (length <= 0 || white.length !== HEXES) throw new Error('A football has twenty white panels');

  const uniforms = { tMath: { value: prints.panels }, uGild: { value: 0 } };
  const material = (key: string, color: string) =>
    splice(quarry.keep(new THREE.MeshPhysicalMaterial({ roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.35, envMap: quarry.sky, envMapIntensity: 0.55 })), `ball-${key}`, uniforms, {
      vertexHead: 'attribute vec2 aEdge; varying vec2 vEdge, vPanel;',
      vertex: 'vEdge = aEdge; vPanel = uv; vCell = float(gl_InstanceID);'.replace(' vCell = float(gl_InstanceID);', ''),
      head: 'varying vec2 vEdge, vPanel; uniform float uGild;',
      color,
    });
  const hexMaterial = material('hex', '');
  hexMaterial.map = prints.panels;
  splice(hexMaterial, 'ball-hex', uniforms, {
    vertexHead: 'attribute vec2 aEdge; varying vec2 vEdge, vPanel, vCell;',
    vertex: 'vEdge = aEdge; vPanel = uv; vCell = vec2(float(gl_InstanceID % 5), 3.0 - float(gl_InstanceID / 5));',
    head: 'varying vec2 vEdge, vPanel, vCell; uniform float uGild;',
    color: /* glsl */ `
      float seam = smoothstep(0.90, 1.0, vEdge.x);
      vec2 cell = clamp((vPanel - 0.5) * 1.12 + 0.5, 0.0, 1.0);
      vec2 step5 = vec2(0.2, 0.25);
      float ink = textureGrad(map, (vCell + cell) * step5, dFdx(cell * step5), dFdy(cell * step5)).a;
      vec3 leather = vec3(0.93, 0.89, 0.80);
      vec3 worked = mix(vec3(0.018, 0.085, 0.21), vec3(1.0, 0.94, 0.80), ink);
      diffuseColor.rgb = mix(leather, worked, step(0.5, vEdge.y)) * mix(1.0, 0.30, seam);`,
  });
  const pentMaterial = material('pent', 'diffuseColor.rgb = mix(vec3(0.030, 0.022, 0.034), vec3(0.86, 0.42, 0.06), uGild) * mix(1.0, 0.45, smoothstep(0.90, 1.0, vEdge.x));');
  const hex = new THREE.InstancedMesh(panel(6, white[0].across, 0.035), hexMaterial, HEXES);
  const pent = new THREE.InstancedMesh(panel(5, dark[0].across, 0.035), pentMaterial, PENTS);
  const mesh = new THREE.Group();
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.955, 40, 28), quarry.paint({ color: '#e08a2c', roughness: 0.6, emissive: '#c25a12', emissiveIntensity: 0.35, baked: false }));
  mesh.add(hex, pent, core);
  mesh.scale.setScalar(radius);
  for (const m of [hex, pent]) {
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
  }
  const at = new THREE.Vector3();
  const out = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  const flip = new THREE.Quaternion();
  const across = new THREE.Vector3(1, 0, 0);
  const one = new THREE.Vector3(1, 1, 1);
  for (const [i, { centre, turn }] of dark.entries()) pent.setMatrixAt(i, matrix.compose(centre, turn, one));
  return {
    mesh,
    /** 0 is a football and 1 is all working; the change runs from the front to the back. */
    set(worked: number) {
      uniforms.uGild.value = ease(worked, 0.3, 0.6);
      for (const [i, { centre, turn }] of white.entries()) {
        const wait = (1 - centre.z) * 0.32;
        const k = ease(worked, wait * 0.9, 0.38);
        at.copy(centre).addScaledVector(out.copy(centre).normalize(), 0.42 * sin(k * PI));
        hex.setMatrixAt(i, matrix.compose(at, flip.setFromAxisAngle(across, k * PI).premultiply(turn), one));
      }
      hex.instanceMatrix.needsUpdate = true;
    },
  };
}
