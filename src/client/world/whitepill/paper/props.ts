import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DARK, paperChunk } from './light';

const LONG = 190;
const THICK = 9;
const FORTH = new THREE.Vector3(0, 0, 1);

/** What was left lying on the page by whoever is using it, at the same scale as a full stop that somebody can stand on: a pencil, and a paper clip. */
export function buildProps(uniforms: Record<string, THREE.IUniform>) {
  const tag = (geometry: THREE.BufferGeometry, kind: number) => {
    const plain = geometry.index ? geometry.toNonIndexed() : geometry;
    plain.deleteAttribute('uv');
    plain.setAttribute('aOwn', plain.getAttribute('position').clone());
    plain.setAttribute('kind', new THREE.BufferAttribute(new Float32Array(plain.getAttribute('position').count).fill(kind), 1));
    return plain;
  };
  // Along z, with its point towards +z.
  const lies = (geometry: THREE.BufferGeometry, z: number) =>
    geometry
      .rotateY(Math.PI / 6)
      .rotateX(Math.PI / 2)
      .translate(0, 0, z);
  const point = 24;
  const pencil = [
    tag(lies(new THREE.CylinderGeometry(THICK, THICK, LONG, 6, 1).toNonIndexed(), 0), 0),
    tag(lies(new THREE.CylinderGeometry(THICK * 0.24, THICK, point, 6, 1).toNonIndexed(), LONG / 2 + point / 2), 1),
    tag(lies(new THREE.CylinderGeometry(0.35, THICK * 0.24, point * 0.3, 18, 1), LONG / 2 + point * 1.15), 2),
    tag(lies(new THREE.CylinderGeometry(THICK * 1.02, THICK * 1.02, 13, 32, 1), -LONG / 2 - 6.5), 3),
    tag(lies(new THREE.CylinderGeometry(THICK * 0.94, THICK * 0.9, 15, 32, 1), -LONG / 2 - 20.5), 4),
  ];
  for (const part of pencil) part.computeVertexNormals();
  const loop = (x: number, z: number, r: number, way: 1 | -1) => Array.from({ length: 9 }, (_, i) => [x - way * Math.cos((i / 8) * Math.PI) * r, z - way * Math.sin((i / 8) * Math.PI) * r] as const);
  const bends = [[-5, 12] as const, [-5, -4] as const, ...loop(1, -20, 6, 1), [7, 0] as const, ...loop(-1, 22, 8, -1), [-9, 0] as const, ...loop(0.5, -26, 9.5, 1), [10, -6] as const, [10, 12] as const];
  const wire = new THREE.CatmullRomCurve3(
    bends.map(([x, z], i) => new THREE.Vector3(x, 1.1 * Math.sin((i / (bends.length - 1)) * Math.PI * 3), z)),
    false,
    'centripetal',
  );
  const clip = tag(new THREE.TubeGeometry(wire, 260, 1.05, 14), 5);
  clip.applyMatrix4(new THREE.Matrix4().makeTranslation(-138, 27, -120).multiply(new THREE.Matrix4().makeRotationY(0.5)).multiply(new THREE.Matrix4().makeRotationX(-1.25)));
  const standing = mergeGeometries(pencil).translate(0, 0, -LONG / 2 - point * 1.3);
  for (const part of pencil) part.dispose();
  const vertex =
    'attribute float kind; attribute vec3 aOwn; varying vec3 vWorld, vFlat, vPlace; varying float vKind; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vWorld = p.xyz; vFlat = mat3(modelMatrix) * normal; vPlace = aOwn; vKind = kind; gl_Position = projectionMatrix * viewMatrix * p; }';
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: vertex,
    fragmentShader: /* glsl */ `
${paperChunk}
varying vec3 vWorld, vFlat, vPlace; varying float vKind;
void main() {
  vec3 n = normalize(vFlat), view = normalize(cameraPosition - vWorld);
  float grain = texture2D(tFibre, vPlace.zx * vec2(0.012, 0.13)).r;
  vec3 base = vec3(0.86, 0.43, 0.035);
  float shine = 0.25;
  if (vKind < 0.5) {
    float line = step(abs(vPlace.z - 60.0), 1.4) + step(abs(vPlace.z - 66.0), 0.7);
    base = mix(base, vec3(0.55, 0.04, 0.03), min(1.0, line));
  } else if (vKind < 1.5) {
    // Sharpened: the paint ends in a scallop on every side.
    float side = atan(vPlace.y, vPlace.x) / 1.0471976;
    float far = vPlace.z - ${(LONG / 2).toFixed(1)};
    base = far < 3.2 * pow(abs(fract(side) - 0.5) * 2.0, 2.0) + 0.6 ? base : mix(vec3(0.82, 0.58, 0.33), vec3(0.6, 0.36, 0.17), grain);
    shine = 0.04;
  } else if (vKind < 2.5) { base = vec3(0.045, 0.045, 0.055); shine = 0.5; }
  else if (vKind < 3.5) { base = vec3(0.62, 0.55, 0.42) * (0.6 + 0.4 * step(0.4, fract(vPlace.z * 0.45))); shine = 0.9; }
  else if (vKind < 4.5) { base = vec3(0.72, 0.2, 0.17); shine = 0.02; }
  else { base = vec3(0.5, 0.55, 0.6); shine = 1.4; }
  vec3 c = paper(vWorld, n, view, vPlace.xz, base, 0.9, 1.0);
  vec3 off = reflect(-view, n);
  c += sky(normalize(vec3(off.x, abs(off.y) + 0.02, off.z))) * shine * (0.12 + 0.88 * pow(1.0 - max(dot(n, view), 0.0), 3.0)) * (vKind > 4.5 ? vec3(0.8) : base + 0.2);
  gl_FragColor = vec4(airy(c, vWorld), 1.0);
}`,
  });
  const dark = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: DARK });
  const pair = (geometry: THREE.BufferGeometry) => [new THREE.Mesh(geometry, material), new THREE.Mesh(geometry, dark)] as const;
  const [writer, lying] = [pair(standing), pair(clip)];
  for (const each of [...writer, ...lying]) each.frustumCulled = false;
  const turned = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const lean = new THREE.Vector3();
  return {
    mesh: new THREE.Group().add(writer[0], lying[0]),
    caster: new THREE.Group().add(writer[1], lying[1]),
    /** The clip lies to the left of where they came in. */
    lay(x: number, z: number, yaw: number) {
      for (const each of lying) {
        each.position.set(x, 0, z);
        each.rotation.y = yaw;
      }
    },
    /** The pencil stands on its point like a tower that nobody is holding, and draws whatever they are in next, a stroke to a beat. */
    write(at: THREE.Vector3, yaw: number, beat: number) {
      const stroke = beat * Math.PI;
      lean.set(0.36 + 0.05 * Math.sin(stroke), -0.88, 0.24 + 0.04 * Math.cos(stroke * 2)).normalize();
      for (const each of writer) {
        each.position.set(at.x + 2.6 * Math.sin(stroke), at.y + 0.2, at.z + 1.3 * Math.sin(stroke * 2));
        each.quaternion.setFromUnitVectors(FORTH, lean).premultiply(turned.setFromAxisAngle(up, yaw));
      }
    },
  };
}
