import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadPropManifest, preloadProps, propScene } from '../../props';
import { AIR, type PaneLight } from './index';

type Finish = {
  color: THREE.ColorRepresentation;
  /** How much light it gives off by itself. */
  glow?: number;
  /** 0 is carpet and 1 is lacquer. */
  gloss?: number;
};

/** A room put together from simple pieces of furniture, drawn in one call and lit by its own ceiling. */
export class Fitout {
  private readonly pieces: THREE.BufferGeometry[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly turn = new THREE.Euler();
  private readonly q = new THREE.Quaternion();

  add(geometry: THREE.BufferGeometry, at: readonly [number, number, number], { color, glow = 0, gloss = 0.2 }: Finish, spin: readonly [number, number, number] = [0, 0, 0]) {
    const piece = geometry.index ? geometry.toNonIndexed() : geometry;
    if (piece !== geometry) geometry.dispose();
    for (const name of Object.keys(piece.attributes)) if (!['position', 'normal', 'uv'].includes(name)) piece.deleteAttribute(name);
    piece.applyMatrix4(this.m.compose(new THREE.Vector3(...at), this.q.setFromEuler(this.turn.set(...spin)), new THREE.Vector3(1, 1, 1)));
    const { count } = piece.getAttribute('position');
    const c = new THREE.Color(color);
    piece.setAttribute('paint', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => [c.r, c.g, c.b]).flat(), 3));
    piece.setAttribute('finish', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => [glow, gloss]).flat(), 2));
    this.pieces.push(piece);
    return this;
  }
  /** A box with soft edges. `at` is its middle. */
  box(size: readonly [number, number, number], at: readonly [number, number, number], finish: Finish, round = 0.08, spin?: readonly [number, number, number]) {
    return this.add(new RoundedBoxGeometry(...size, 3, Math.min(round, ...size.map((x) => x * 0.49))), at, finish, spin);
  }
  tube(top: number, bottom: number, tall: number, at: readonly [number, number, number], finish: Finish, spin?: readonly [number, number, number]) {
    return this.add(new THREE.CylinderGeometry(top, bottom, tall, 28), at, finish, spin);
  }
  /** A piece of the owner's own office furniture. Fetch it first with `furniture`. */
  prop(name: string, at: readonly [number, number, number], turn = 0, scale = 1, gloss = 0.35) {
    const root = propScene(name);
    if (!root) return this;
    root.updateMatrixWorld(true);
    const place = new THREE.Matrix4().compose(new THREE.Vector3(...at), this.q.setFromEuler(this.turn.set(0, turn, 0)), new THREE.Vector3(scale, scale, scale));
    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const material = [node.material].flat()[0] as THREE.MeshStandardMaterial;
      const piece = (node.geometry.index ? node.geometry.toNonIndexed() : node.geometry.clone()) as THREE.BufferGeometry;
      const own = piece.getAttribute('color') as THREE.BufferAttribute | undefined;
      const { count } = piece.getAttribute('position');
      const paint = new Float32Array(count * 3);
      const finish = new Float32Array(count * 2);
      const glow = material.emissive ? Math.min(1, (material.emissive.r + material.emissive.g + material.emissive.b) * (material.emissiveIntensity ?? 1)) : 0;
      for (let i = 0; i < count; i++) {
        paint.set([material.color.r * (own?.getX(i) ?? 1), material.color.g * (own?.getY(i) ?? 1), material.color.b * (own?.getZ(i) ?? 1)], i * 3);
        finish.set([glow, gloss], i * 2);
      }
      piece.applyMatrix4(node.matrixWorld).applyMatrix4(place);
      for (const key of Object.keys(piece.attributes)) if (!['position', 'normal', 'uv'].includes(key)) piece.deleteAttribute(key);
      if (!piece.getAttribute('uv')) piece.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
      for (const key of ['position', 'normal', 'uv']) {
        // Packed attributes can't be merged with plain ones.
        const packed = piece.getAttribute(key);
        const size = packed.itemSize;
        const plain = new Float32Array(count * size);
        for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) plain[i * size + k] = packed.getComponent(i, k);
        piece.setAttribute(key, new THREE.BufferAttribute(plain, size));
      }
      piece.setAttribute('paint', new THREE.BufferAttribute(paint, 3));
      piece.setAttribute('finish', new THREE.BufferAttribute(finish, 2));
      this.pieces.push(piece);
    });
    return this;
  }
  /** Everything so far as one geometry. */
  merge(): THREE.BufferGeometry {
    const all = mergeGeometries(this.pieces)!;
    for (const piece of this.pieces) piece.dispose();
    this.pieces.length = 0;
    return all;
  }
}

export async function furniture(names: readonly string[]) {
  await loadPropManifest();
  await preloadProps(names);
}

export type RoomLight = {
  /** What the ceiling gives, what comes back off the walls, and what comes in through the window. */
  lamp: THREE.Color;
  bounce: THREE.Color;
  day: THREE.Color;
};

/**
 * Paint for a fitted room whose floor is at y = 0 and whose window is at z = 0, facing +z, in its own metres.
 * `surface` may repaint `c`, `glow` and `gloss` from the point `p` and normal `n`, before the room is lit.
 */
export function roomPaint(size: { width: number; height: number; depth: number }, light: RoomLight, air: PaneLight, uniforms: Record<string, THREE.IUniform>, head: string, surface: string) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      ...uniforms,
      lamp: { value: light.lamp },
      bounce: { value: light.bounce },
      day: { value: light.day },
      room: { value: new THREE.Vector3(size.width / 2, size.height, size.depth) },
      ...Object.fromEntries((['sun', 'sunColor', 'zenith', 'ground', 'haze', 'fog', 'hazeSun'] as const).map((key) => [key, { value: air[key] }])),
    },
    vertexShader: /* glsl */ `
attribute vec3 paint;
attribute vec2 finish;
varying vec3 vAt, vN, vPaint, vWorld, vEye;
varying vec2 vFinish, vUv;
void main() {
  vec4 at = vec4(position, 1.0);
  vN = normal; vPaint = paint; vFinish = finish; vUv = uv;
  #ifdef USE_INSTANCING
  at = instanceMatrix * at;
  vN = mat3(instanceMatrix) * normal;
  #endif
  vAt = at.xyz;
  vec4 w = modelMatrix * at;
  vWorld = w.xyz;
  vEye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
    fragmentShader: /* glsl */ `
varying vec3 vAt, vN, vPaint, vWorld, vEye;
varying vec2 vFinish, vUv;
uniform vec3 lamp, bounce, day, room, sun, sunColor, zenith, ground, haze;
uniform float hazeSun, fog;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
/** How dark it is under something flat, 'half' its size and 'up' from the floor. */
float under(vec2 p, vec2 middle, vec2 half_, float soft) { vec2 d = abs(p - middle) - half_; return smoothstep(soft, -soft, max(d.x, d.y)); }
${AIR}
${head}
void main() {
  vec3 p = vAt, n = normalize(vN), v = normalize(vAt - vEye), c = vPaint;
  if (dot(n, v) > 0.0) n = -n;
  float glow = vFinish.x, gloss = vFinish.y, shade = 1.0;
  ${surface}
  // The lamps are a whole ceiling, so what looks up is bright, and corners are dark.
  float up = n.y * 0.5 + 0.5;
  vec3 inward = min(vec3(room.x - abs(p.x), min(p.y, room.y - p.y), room.z + p.z), room.y * 0.35) / (room.y * 0.35);
  float corner = mix(0.55, 1.0, smoothstep(0.0, 0.8, min(min(inward.x + abs(n.x), inward.y + abs(n.y)), inward.z + abs(n.z))));
  vec3 lit = c * (lamp * up * up * (0.45 + 0.55 * p.y / room.y) + bounce * (0.55 + 0.45 * abs(n.x)) + day * max(n.z, 0.0) * exp(p.z / room.z * 2.2)) * corner * shade;
  vec3 r = reflect(v, n);
  float graze = pow(1.0 - max(dot(-v, n), 0.0), 4.0);
  // Lacquer shows the rows of lamps overhead.
  float t = r.y > 0.02 ? (room.y - p.y) / r.y : 1e3;
  vec2 over = (p + r * t).xz / room.y;
  float strips = smoothstep(0.32, 0.24, abs(fract(over.x * 1.6) - 0.5)) * smoothstep(0.44, 0.36, abs(fract(over.y * 0.9) - 0.5)) * step(0.02, r.y) * exp(-t / room.y * 0.4);
  lit += gloss * (0.06 + 0.8 * graze) * (bounce + lamp * strips * 1.6);
  lit += c * glow;
  float far = length(vWorld - cameraPosition);
  gl_FragColor = vec4(mix(lit, air(normalize(vWorld - cameraPosition)), 1.0 - exp(-fog * far)), 1.0);
}`,
  });
}
