import * as THREE from 'three';
import { linear } from '../saver/gloss';

/** Collects still pieces into one mesh's worth of geometry. `aPaint` is a linear colour, and how much of a mirror it is. */
export function forge() {
  const position: number[] = [];
  const normal: number[] = [];
  const paint: number[] = [];
  const index: number[] = [];
  const p = new THREE.Vector3();
  const turn = new THREE.Matrix3();
  return {
    add(piece: THREE.BufferGeometry, place: THREE.Matrix4, color: THREE.ColorRepresentation, metal = 0) {
      const base = position.length / 3;
      const { position: at, normal: facing } = piece.attributes;
      const c = linear(color);
      turn.getNormalMatrix(place);
      for (let i = 0; i < at.count; i++) {
        position.push(...p.fromBufferAttribute(at, i).applyMatrix4(place).toArray());
        normal.push(...p.fromBufferAttribute(facing, i).applyMatrix3(turn).normalize().toArray());
        paint.push(...c, metal);
      }
      if (piece.index) for (let i = 0; i < piece.index.count; i++) index.push(base + piece.index.getX(i));
      else for (let i = 0; i < at.count; i++) index.push(base + i);
    },
    done(): THREE.BufferGeometry {
      const out = new THREE.BufferGeometry();
      out.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
      out.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
      out.setAttribute('aPaint', new THREE.Float32BufferAttribute(paint, 4));
      out.setIndex(index);
      return out;
    },
  };
}
export const at = (x: number, y: number, z: number, turn: readonly [number, number, number] = [0, 0, 0], scale: number | readonly [number, number, number] = 1) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn)), typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : new THREE.Vector3(...scale));
export const lathe = (profile: readonly (readonly [radius: number, y: number])[], around: number) =>
  new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    around,
  );

/** A flat outline carried along a path. `profile` is [sideways, up] and is swept in order. */
export function sweep(path: readonly THREE.Vector3[], profile: readonly (readonly [number, number])[], closed = false): THREE.BufferGeometry {
  const position: number[] = [];
  const along: number[] = [];
  const index: number[] = [];
  const n = path.length;
  const dir = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  let metres = 0;
  const rows = closed ? n + 1 : n;
  for (let i = 0; i < rows; i++) {
    const here = path[i % n];
    const before = closed ? path[(i - 1 + n) % n] : path[Math.max(0, i - 1)];
    const after = closed ? path[(i + 1) % n] : path[Math.min(n - 1, i + 1)];
    if (i) metres += here.distanceTo(path[(i - 1) % n]);
    dir.subVectors(after, before).normalize();
    side.crossVectors(dir, up.set(0, 1, 0)).normalize();
    up.crossVectors(side, dir);
    profile.forEach(([x, y], k) => {
      position.push(here.x + side.x * x + up.x * y, here.y + side.y * x + up.y * y, here.z + side.z * x + up.z * y);
      along.push(metres, k / (profile.length - 1));
      if (i < rows - 1 && k < profile.length - 1) {
        const v = i * profile.length + k;
        index.push(v, v + profile.length, v + 1, v + 1, v + profile.length, v + profile.length + 1);
      }
    });
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  out.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 2));
  out.setIndex(index);
  out.computeVertexNormals();
  return out;
}

/** Signed distance to a tick about one unit across, for shaders. */
export const TICK = /* glsl */ `
float limb(vec2 p, vec2 a, vec2 b) { vec2 q = p - a, d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0)); }
float tick(vec2 p) { return min(limb(p, vec2(-0.36, 0.0), vec2(-0.1, -0.27)), limb(p, vec2(-0.1, -0.27), vec2(0.38, 0.3))) - 0.095; }`;
