import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { breathe } from '../../concert/turns';
import { AIR_GLSL, SHADOW_GLSL, type AirUniforms } from './air';
import { buildBirds, buildBoats } from './life';
import type { Spot, Survey } from './paint';
import { bend, ground, HALF_LENGTH, PERIOD, seeded, upright, type Random } from './survey';

/** `look` picks the surface: 0 leaf, 1 bark, 2 plaster with windows, 3 roof tiles, 4 stone, 5 canvas, 6 a mill's spars. */
function part(geometry: THREE.BufferGeometry, look: number, round?: THREE.Vector3): THREE.BufferGeometry {
  const made = geometry.index ? geometry.toNonIndexed() : geometry;
  const { position, normal } = made.attributes;
  if (round) {
    const n = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      n.fromBufferAttribute(position, i).sub(round).normalize();
      normal.setXYZ(i, n.x, n.y, n.z);
    }
  }
  made.deleteAttribute('uv');
  made.setAttribute('look', new THREE.BufferAttribute(new Float32Array(position.count).fill(look), 1));
  return made;
}

type Blob = readonly [x: number, y: number, z: number, r: number];
/** Leaves standing off a shape's skin. They break up the silhouette; without them a crown is a balloon. */
function spray(random: Random, count: number, root: (at: THREE.Vector3, out: THREE.Vector3) => void, heart: THREE.Vector3, size: number, rise: number): THREE.BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const [at, out, side, up, n] = Array.from({ length: 5 }, () => new THREE.Vector3());
  for (let i = 0; i < count; i++) {
    root(at, out);
    side
      .set(random() - 0.5, random() - 0.5, random() - 0.5)
      .cross(out)
      .normalize();
    up.copy(out)
      .multiplyScalar(0.7)
      .addScaledVector(side, random() - 0.5)
      .setY(up.y + rise)
      .normalize();
    const long = size * (0.7 + random() * 0.7);
    side.multiplyScalar(long * 0.34);
    up.multiplyScalar(long);
    const tip = at.clone().add(up);
    const middle = at.clone().addScaledVector(up, 0.45);
    const [a, b] = [middle.clone().add(side), middle.clone().sub(side)];
    for (const p of [at, a, tip, at, tip, b]) {
      position.push(p.x, p.y, p.z);
      n.copy(p).sub(heart).normalize();
      normal.push(n.x, n.y, n.z);
    }
  }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  leaves.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  return part(leaves, 0);
}

function crown(random: Random, blobs: readonly Blob[], detail: number, leaves: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const heart = new THREE.Vector3(0, 2.6, 0);
  for (const [x, y, z, r] of blobs) parts.push(part(new THREE.IcosahedronGeometry(r * (leaves ? 0.84 : 1), detail).translate(x, y, z), 0, heart));
  if (leaves) {
    let i = 0;
    const grow = (at: THREE.Vector3, out: THREE.Vector3) => {
      const [x, y, z, r] = blobs[i++ % blobs.length];
      out.set(random() - 0.5, random() - 0.42, random() - 0.5).normalize();
      at.set(x, y, z).addScaledVector(out, r * (0.78 + random() * 0.3));
    };
    parts.push(spray(random, leaves, grow, heart, 0.27, 0));
    for (let k = 0; k < 4; k++) {
      const [x, y, z] = blobs[k + 1];
      const limb = new THREE.CylinderGeometry(0.035, 0.08, 1.5, 5, 1, true).translate(0, 0.75, 0);
      limb.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(x, y - 1.2, z).normalize()));
      parts.push(part(limb.translate(0, 1.15, 0), 1));
    }
  }
  const trunk = new THREE.CylinderGeometry(0.1, 0.17, 2, leaves ? 9 : 4, leaves ? 4 : 1, true).translate(0, 1, 0);
  const p = trunk.attributes.position;
  // Roots splay where a trunk meets the ground, and it leans a little before it stands up.
  for (let i = 0; leaves && i < p.count; i++) {
    const [y, angle] = [p.getY(i), Math.atan2(p.getZ(i), p.getX(i))];
    const flare = 1 + 1.5 * Math.exp(-y * 5) * (0.6 + 0.4 * Math.cos(angle * 4));
    p.setXYZ(i, p.getX(i) * flare + 0.07 * Math.sin(y * 1.7), y, p.getZ(i) * flare);
  }
  parts.push(part(trunk, 1));
  return mergeGeometries(parts)!;
}

const SPIRE = [
  [0.01, 0.3],
  [0.7, 0.9],
  [1.0, 1.9],
  [0.96, 3.2],
  [0.74, 4.9],
  [0.42, 6.6],
  [0.01, 8.3],
].map(([x, y]) => new THREE.Vector2(x, y));
/** A cypress for standing next to: a dark spindle under tight upright sprays. */
function cypress(random: Random): THREE.BufferGeometry {
  const lathe = new THREE.LatheGeometry(
    SPIRE.map((p) => new THREE.Vector2(p.x * 0.86, p.y)),
    9,
  );
  const heart = new THREE.Vector3(0, 2.6, 0);
  const at = (y: number) => {
    const i = Math.max(
      1,
      SPIRE.findIndex((p) => p.y >= y),
    );
    const [a, b] = [SPIRE[i - 1], SPIRE[i]];
    return a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y);
  };
  const grow = (p: THREE.Vector3, out: THREE.Vector3) => {
    const [y, angle] = [0.4 + 7.7 * random() ** 1.25, random() * Math.PI * 2];
    out.set(Math.cos(angle), 0.4, Math.sin(angle)).normalize();
    p.set(Math.cos(angle), 0, Math.sin(angle))
      .multiplyScalar(at(y) * (0.82 + random() * 0.12))
      .setY(y);
  };
  return mergeGeometries([part(lathe, 0), spray(random, 620, grow, heart, 0.42, 1.6), part(new THREE.CylinderGeometry(0.12, 0.2, 0.9, 7, 1, true).translate(0, 0.35, 0), 1)])!;
}

function house(random: Random, wing: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const block = (w: number, h: number, d: number, x: number, z: number) => {
    parts.push(part(new THREE.BoxGeometry(w, h, d).translate(x, h / 2, z), 2));
    const roof = new THREE.CylinderGeometry(0.01, 1, 1, 4, 1).rotateY(Math.PI / 4);
    const p = roof.attributes.position;
    // Pull the pyramid's point out into a ridge.
    for (let i = 0; i < p.count; i++) {
      const top = p.getY(i) > 0;
      p.setXYZ(i, x + (top ? Math.sign(p.getX(i) || 1) * w * 0.3 : Math.sign(p.getX(i)) * (w / 2 + 0.35)), top ? h + 1.7 : h - 0.1, z + (top ? 0 : Math.sign(p.getZ(i)) * (d / 2 + 0.35)));
    }
    const flat = roof.toNonIndexed();
    flat.computeVertexNormals();
    parts.push(part(flat, 3));
  };
  block(6.4, 4.6, 4.6, 0, 0);
  if (wing) block(3.6, 3.2, 4, 4.2, 0.8);
  parts.push(part(new THREE.BoxGeometry(0.6, 1.5, 0.6).translate(1.6, 6.1, random() * 0.6), 4));
  return mergeGeometries(parts)!;
}
/** A white tower mill. Its sails (look 5) turn about `HUB`. */
const HUB = [0, 12.4, 3.3] as const;
function mill(): THREE.BufferGeometry {
  const parts = [
    part(new THREE.CylinderGeometry(2.1, 3.1, 11, 14, 1).translate(0, 5.5, 0), 4),
    part(new THREE.CylinderGeometry(2.4, 2.4, 0.4, 14, 1).translate(0, 11.1, 0), 1),
    part(new THREE.ConeGeometry(2.35, 2.7, 14, 1).translate(0, 12.6, 0), 3),
    part(new THREE.CylinderGeometry(0.16, 0.16, 1.7, 8, 1).rotateX(Math.PI / 2).translate(0, HUB[1], HUB[2] - 0.8), 1),
    part(new THREE.BoxGeometry(1.2, 2.2, 0.2).translate(0, 1.1, 3), 1),
  ];
  for (let i = 0; i < 4; i++) {
    const turn = (i * Math.PI) / 2;
    const place = (g: THREE.BufferGeometry) => g.rotateZ(turn).translate(...HUB);
    parts.push(part(place(new THREE.BoxGeometry(0.2, 8.6, 0.16).translate(0, 4.3, 0)), 6));
    parts.push(part(place(new THREE.PlaneGeometry(1.7, 6.6, 1, 1).rotateY(0.28).translate(0.95, 5, 0)), 5));
    for (let k = 0; k < 7; k++) parts.push(part(place(new THREE.BoxGeometry(1.8, 0.08, 0.1).translate(0.95, 1.8 + k * 1.06, 0.02)), 6));
  }
  return mergeGeometries(parts)!;
}
function boat(): THREE.BufferGeometry {
  const hull = new THREE.SphereGeometry(1, 14, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(1.05, 0.8, 3.2);
  const sail = new THREE.BufferGeometry();
  // A lateen sail with the wind in it.
  const rows = 6;
  const point = (i: number, j: number) => {
    const [u, v] = [i / rows, j / rows];
    return [0.75 * Math.sin(Math.PI * u) * (1 - v), 0.9 + v * 5.2, -0.4 + (u - 0.28) * 3.8 * (1 - v)];
  };
  const spots: number[] = [];
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < rows; i++)
      for (const [a, b] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
        [1, 1],
        [0, 1],
      ])
        spots.push(...point(i + a, j + b));
  sail.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
  sail.computeVertexNormals();
  return mergeGeometries([
    part(hull.translate(0, 0.62, 0), 1),
    part(new THREE.CylinderGeometry(1, 1, 0.1, 14, 1).scale(1.0, 1, 3.1).translate(0, 0.52, 0), 4),
    part(new THREE.CylinderGeometry(0.06, 0.08, 6.4, 6, 1).translate(0, 3.3, -0.3), 1),
    part(sail, 5),
  ])!;
}
function belfry(): THREE.BufferGeometry {
  const hall = new THREE.BoxGeometry(7, 7, 13).translate(0, 3.5, 5);
  const roof = new THREE.CylinderGeometry(4.6, 4.6, 14, 3, 1)
    .rotateX(Math.PI / 2)
    .rotateZ(Math.PI)
    .scale(1.1, 0.7, 1)
    .translate(0, 8.2, 5);
  const flat = roof.toNonIndexed();
  flat.computeVertexNormals();
  return mergeGeometries([
    part(new THREE.BoxGeometry(4.2, 17, 4.2).translate(0, 8.5, -4), 4),
    part(new THREE.BoxGeometry(4.9, 0.6, 4.9).translate(0, 17.2, -4), 4),
    part(new THREE.CylinderGeometry(1.5, 1.9, 3, 8, 1).translate(0, 19, -4), 4),
    part(new THREE.SphereGeometry(1.75, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 20.4, -4), 3),
    part(hall, 2),
    part(flat, 3),
  ])!;
}

const vertex = /* glsl */ `
attribute float look;
uniform mat4 shadowMatrix;
uniform float nearer;
varying vec3 vWorld, vLocal, vFacing, vLocalN;
varying vec4 vShade;
varying float vLook, vTint;
${AIR_GLSL}
void main() {
  vec3 p = position;
  vec3 facing = normal;
  vec3 root = instanceMatrix[3].xyz;
  // Whatever is this close has a better model standing in the same spot.
  if (distance(root, landEye) < nearer) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  // There is no room for another attribute, and nothing here is ever projected by its matrix.
  vTint = instanceMatrix[0][3];
  #ifdef TURNS
  if (look > 4.5) {
    float turn = -clock * (0.25 + 0.75 * wind) - vTint * 6.283;
    mat2 spin = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
    p.xy = spin * (p.xy - vec2(HUB)) + vec2(HUB);
    facing.xy = spin * facing.xy;
  }
  #endif
  vec3 at = mat3(instanceMatrix) * p + root;
  if (look < 0.5) at += vec3(0.4, 0.0, -0.9) * (sin(clock * 1.7 + root.x + p.y) * 0.035 + gustAt(root.xz) * 0.12 * wind) * max(p.y - 1.0, 0.0) * 0.5;
  if (heaveFrom.w > 0.5 && root.y < 120.0) at += normalize(vec3(-root.x, HULL - root.y, 0.0)) * ringsAt(vec2(HULL * root.x / (HULL - root.y), root.z));
  vWorld = at; vLocal = position; vLocalN = normal; vLook = look;
  vFacing = normalize(mat3(instanceMatrix) * facing);
  vShade = shadowMatrix * vec4(vWorld + vFacing * 0.08, 1.0);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(at, 1.0);
}`;
const fragment = /* glsl */ `
varying vec3 vWorld, vLocal, vFacing, vLocalN;
varying vec4 vShade;
varying float vLook, vTint;
${AIR_GLSL}
${SHADOW_GLSL}
void main() {
  vec3 n = normalize(vFacing);
  vec3 color;
  vec3 glow = vec3(0.0);
  float ao = 1.0;
  if (vLook < 0.5) {
    float mottle = texture2D(noiseMap, vLocal.xz * 0.19 + vLocal.y * 0.13 + vTint).b;
    color = mix(vec3(0.085, 0.13, 0.03), vec3(0.34, 0.36, 0.075), smoothstep(0.3, 0.7, mottle));
    color = mix(color, color * vec3(1.55, 1.05, 0.5), smoothstep(0.55, 1.0, vTint));
    float fruit = step(0.78, texture2D(noiseMap, vLocal.xy * 0.31 + vLocal.z * 0.27 + vTint * 3.0).a) * step(0.45, vTint) * step(vLocal.y, 4.1);
    color = mix(color, vec3(0.92, 0.22, 0.04), fruit * 0.9);
    ao = mix(0.45, 1.1, smoothstep(1.4, 3.8, vLocal.y));
  } else if (vLook < 1.5) {
    float bark = texture2D(noiseMap, vec2(atan(vLocal.z, vLocal.x) * 0.7, vLocal.y * 0.16)).a;
    color = mix(vec3(0.13, 0.065, 0.04), vec3(0.36, 0.2, 0.12), smoothstep(0.3, 0.7, bark));
  }
  else if (vLook < 2.5) {
    color = mix(vec3(0.93, 0.80, 0.58), mix(vec3(0.95, 0.62, 0.42), vec3(0.97, 0.9, 0.76), step(0.5, fract(vTint * 7.0))), 0.55 * step(0.35, fract(vTint * 3.0)));
    vec2 wall = abs(vLocalN.x) > 0.5 ? vLocal.zy : vLocal.xy;
    float reach = distance(vWorld, landEye);
    float by = 1.0 - smoothstep(12.0, 45.0, reach);
    float upright1 = step(abs(vLocalN.y), 0.5);
    if (by > 0.0) {
      // Old limewash: trowel marks, rain running down it, and brick where it has come away near the ground.
      vec4 lime = texture2D(noiseMap, wall * 0.23 + vTint * 5.0);
      vec4 grain = texture2D(noiseMap, wall * 1.3);
      float rain = texture2D(noiseMap, vec2(wall.x * 0.42, wall.y * 0.035) + vTint).b;
      color *= mix(1.0, (0.78 + 0.26 * lime.g + 0.14 * grain.b) * (0.86 + 0.26 * rain), by);
      vec2 brick = vec2(wall.x / 0.3 + 0.5 * step(0.5, fract(wall.y / 0.2)), wall.y / 0.1);
      vec2 joint = smoothstep(vec2(0.0), vec2(0.07, 0.16), 0.5 - abs(fract(brick) - 0.5));
      vec3 clay = mix(vec3(0.70, 0.58, 0.44), mix(vec3(0.60, 0.25, 0.14), vec3(0.72, 0.38, 0.22), fract(sin(dot(floor(brick), vec2(12.9, 78.2))) * 43758.5)), joint.x * joint.y);
      color = mix(color, clay, by * upright1 * smoothstep(0.7, 0.73, lime.g + 0.2 * exp(-wall.y * 0.9) + (grain.b - 0.5) * 0.12));
    }
    vec2 cell = vec2(wall.x / 1.55, wall.y / 2.1);
    vec2 at = fract(cell) - vec2(0.5, 0.52);
    vec2 q = abs(at);
    float glass = step(q.x, 0.19) * step(q.y, 0.24) * upright1;
    float shutter = step(q.x, 0.36) * step(q.y, 0.27) * upright1;
    float sill = step(q.x, 0.24) * step(-0.31, at.y) * step(at.y, -0.24) * upright1;
    vec3 leaf = mix(vec3(0.16, 0.36, 0.34), vec3(0.42, 0.10, 0.06), step(0.6, vTint));
    leaf *= mix(1.0, 0.62 + 0.5 * smoothstep(0.15, 0.6, fract(wall.y * 13.0)), by) * mix(1.0, 0.6, by * step(0.33, q.x));
    color = mix(color, leaf, shutter * 0.9);
    color = mix(color, vec3(0.92, 0.84, 0.68), sill * by);
    color = mix(color, vec3(0.05, 0.06, 0.09) + paneColor * 0.16 * by * smoothstep(-0.24, 0.24, at.y + at.x * 0.5), glass);
    float bars = glass * by * max(step(q.x, 0.012), max(step(abs(at.y - 0.08), 0.009), max(step(0.172, q.x), step(0.226, q.y))));
    color = mix(color, vec3(0.90, 0.82, 0.66), bars);
    // The wall is thick, so the lintel shades the top of the glass.
    color *= 1.0 - 0.45 * glass * (1.0 - bars) * by * smoothstep(0.12, 0.24, at.y);
    float home = step(0.32, fract(sin(dot(floor(cell), vec2(12.9, 78.2)) + vTint * 91.0) * 43758.5));
    float curtain = mix(1.0, 0.45 + 0.75 * smoothstep(0.02, 0.17, q.x) * (0.8 + 0.2 * sin(wall.x * 46.0)), by);
    glow = vec3(1.0, 0.55, 0.2) * glass * (1.0 - bars) * home * night * 2.2 * curtain;
    ao = mix(0.62, 1.0, smoothstep(0.0, 2.2, vLocal.y));
  } else if (vLook < 3.5) {
    color = mix(vec3(0.62, 0.17, 0.07), vec3(0.80, 0.30, 0.13), vTint);
    float over = abs(fract(vLocal.x * 1.6) - 0.5) * 2.0;
    color *= 0.86 + 0.2 * smoothstep(0.2, 0.5, over);
    float by = 1.0 - smoothstep(12.0, 45.0, distance(vWorld, landEye));
    if (by > 0.0) {
      // Barrel tiles in courses, no two fired the same.
      vec2 tile = vec2(floor(vLocal.x * 1.6), floor(vLocal.y * 3.2));
      color *= mix(1.0, (0.74 + 0.5 * fract(sin(dot(tile, vec2(12.9, 78.2)) + vTint * 17.0) * 43758.5)) * (0.72 + 0.34 * smoothstep(0.0, 0.3, fract(vLocal.y * 3.2))), by);
    }
  } else if (vLook > 5.5) color = vec3(0.35, 0.19, 0.1);
  else if (vLook > 4.5) {
    // Canvas in panels, and the sun coming through it.
    color = mix(vec3(0.95, 0.86, 0.68), vec3(0.86, 0.24, 0.12), step(0.62, vTint) * step(0.5, fract(vLocal.y * 0.42)));
    color *= 0.9 + 0.1 * smoothstep(0.0, 0.08, abs(fract(vLocal.y * 0.84) - 0.5));
    glow = color * (blazeColor * 0.22 + axisColor * 0.12);
  } else {
    color = vec3(0.90, 0.78, 0.57);
    float arch = step(abs(vLocal.x), 0.75) * step(13.0, vLocal.y) * step(vLocal.y, 15.8);
    color = mix(color, vec3(0.1, 0.07, 0.1), arch);
    glow = vec3(1.0, 0.62, 0.26) * arch * night * 3.0;
  }
  color = moonlit(color);
  vec3 dir = normalize(vWorld - landEye);
  float sun = sunAt(vShade) * cloudShade(vWorld.xz);
  vec3 c = color * lit(n, vWorld, sun) * ao + glow;
  if (vLook < 0.5) c += color * blazeColor * pow(max(-dir.z, 0.0), 3.0) * (0.25 + 0.75 * pow(1.0 - abs(dot(n, dir)), 2.0)) * 0.9;
  gl_FragColor = vec4(throughAir(c, vWorld), 1.0);
}`;

const cloudVertex = /* glsl */ `
attribute vec4 puff;
attribute vec4 kind;
varying vec2 vUv;
varying vec3 vWorld;
varying float vFade, vSeed;
${AIR_GLSL}
void main() {
  vec3 at = puff.xyz;
  at.z = mod(at.z + clock * 1.6 + ${HALF_LENGTH.toFixed(1)}, ${(HALF_LENGTH * 2).toFixed(1)}) - ${HALF_LENGTH.toFixed(1)};
  float s = sin(clock * 0.004 + kind.z * 0.4), c = cos(clock * 0.004 + kind.z * 0.4);
  vec2 q = mat2(c, s, -s, c) * at.xy;
  at.xy = q + vec2(0.0, HULL);
  vec3 look = normalize(at - landEye);
  // Billboards stand on the hull below them, so clouds overhead hang the right way for the land there.
  vec3 side = normalize(cross(look, abs(look.y) > 0.98 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(side, look);
  vec3 p = at + (side * position.x * kind.w * 1.75 + up * position.y) * puff.w;
  vWorld = p;
  float d = distance(at, landEye);
  vFade = smoothstep(puff.w * 0.5, puff.w * 1.7, d) * smoothstep(${HALF_LENGTH.toFixed(1)}, ${(HALF_LENGTH - 200).toFixed(1)}, abs(at.z));
  vUv = vec2((position.x * 0.96 + 0.5 + kind.x) * 0.25, position.y + 0.5);
  // Clouds leave one at a time, each thinning as it goes.
  vFade *= smoothstep(kind.y, kind.y + 0.3, cloudiness * 1.3);
  vSeed = kind.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const cloudFragment = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld;
varying float vFade, vSeed;
uniform sampler2D cloudMap;
${AIR_GLSL}
void main() {
  vec4 t = texture2D(cloudMap, vUv);
  float a = t.a * vFade;
  if (a < 0.01) discard;
  vec3 dir = normalize(vWorld - landEye);
  vec3 body = vec3(0.98, 0.93, 0.87);
  vec3 c = body * (shadeColor * 1.5 + axisColor * 0.6 + (keyColor * 0.72 + axisColor * 0.35) * t.r);
  c += blazeColor * pow(max(-dir.z, 0.0), 6.0) * (1.0 - t.g) * 0.8;
  c = mix(c, airColor(dir), hazeAt(distance(vWorld, landEye)) * 0.9);
  gl_FragColor = vec4(c, a * 0.93);
}`;

/**
 * Trees modelled as closely as they are looked at. The camera sorts them just before they are drawn, which is what
 * three's own LOD does for one object at a time.
 */
class Grove extends THREE.LOD {
  private readonly models: { mesh: THREE.InstancedMesh; far: number }[];
  private readonly seen = new THREE.Matrix4();
  constructor(
    private readonly matrices: Float32Array,
    models: readonly { geometry: THREE.BufferGeometry; reach: number; most: number }[],
    material: THREE.Material,
  ) {
    super();
    this.models = models.map(({ geometry, reach, most }) => {
      const mesh = new THREE.InstancedMesh(geometry, material, most);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      this.add(mesh);
      return { mesh, far: reach * reach };
    });
  }
  override update(camera: THREE.Camera) {
    const { elements } = this.seen.copy(this.matrixWorld).invert().multiply(camera.matrixWorld);
    const [x, y, z] = [elements[12], elements[13], elements[14]];
    const [ax, ay, az] = [-elements[8], -elements[9], -elements[10]];
    const { matrices, models } = this;
    for (const { mesh } of models) mesh.count = 0;
    const last = models[models.length - 1].far;
    for (let i = 0; i < matrices.length; i += 16) {
      const [dx, dy, dz] = [matrices[i + 12] - x, matrices[i + 13] - y, matrices[i + 14] - z];
      const far = dx * dx + dy * dy + dz * dz;
      if (far > last || dx * ax + dy * ay + dz * az < -12) continue;
      const { mesh } = models.find((model) => far <= model.far)!;
      if (mesh.count >= mesh.instanceMatrix.count) continue;
      (mesh.instanceMatrix.array as Float32Array).set(matrices.subarray(i, i + 16), mesh.count++ * 16);
    }
    for (const { mesh } of models) mesh.instanceMatrix.needsUpdate = true;
  }
}

export async function buildScatter(u: AirUniforms, survey: Survey, clouds: THREE.Texture) {
  const group = new THREE.Group();
  const random = seeded(5);
  const surface = (nearer = 0, defines: Record<string, string> = {}) =>
    new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: { ...u, nearer: { value: nearer } },
      side: THREE.DoubleSide,
      defines: { SUN_SHADOW: '', HUB: `${HUB[0].toFixed(1)}, ${HUB[1].toFixed(1)}`, ...defines },
    });
  const material = surface();
  const [object, turn] = [new THREE.Object3D(), new THREE.Quaternion()];
  const up = new THREE.Vector3(0, 1, 0);
  const standing = (spots: readonly Spot[], scale: number, sink = 0.15) => {
    const matrices = new Float32Array(spots.length * 16);
    for (const [i, spot] of spots.entries()) {
      object.position.set(...bend(spot.s, spot.z, ground(spot.s, spot.z) - sink));
      object.rotation.set(0, 0, upright(spot.s));
      object.quaternion.multiply(turn.setFromAxisAngle(up, spot.turn));
      object.scale.setScalar(spot.size * scale);
      object.updateMatrix();
      object.matrix.toArray(matrices, i * 16);
    }
    return matrices;
  };
  const tinted = (matrices: Float32Array, spots: readonly Spot[]) => {
    for (const [i, spot] of spots.entries()) matrices[i * 16 + 3] = spot.tint;
    return matrices;
  };
  const place = (geometry: THREE.BufferGeometry, spots: readonly Spot[], scale: number, look = material) => {
    if (!spots.length) return;
    const mesh = new THREE.InstancedMesh(geometry, look, spots.length);
    mesh.instanceMatrix.array.set(standing(spots, scale));
    mesh.computeBoundingSphere();
    tinted(mesh.instanceMatrix.array as Float32Array, spots);
    group.add(mesh);
  };
  const whole = (spots: readonly Spot[]) => spots.flatMap((s) => [-PERIOD, 0, PERIOD].map((shift) => ({ ...s, z: s.z + shift }))).filter((s) => Math.abs(s.z) < HALF_LENGTH - 60);
  // Split along the axis so land behind the camera isn't drawn.
  const split = (spots: readonly Spot[], plant: (chunk: Spot[]) => void) => {
    const length = HALF_LENGTH / 2;
    for (let i = 0; i < 4; i++) plant(spots.filter((s) => Math.floor((s.z + HALF_LENGTH) / length) === i));
  };
  const trees = whole(survey.trees);
  const cypresses = whole(survey.cypresses);
  await breathe();
  const rounded: Blob[] = [
    [0, 3, 0, 1.55],
    [1.05, 2.5, 0.3, 1.1],
    [-0.95, 2.6, -0.4, 1.15],
    [0.1, 2.5, 1.05, 1.05],
    [-0.1, 3.9, -0.2, 1.05],
  ];
  group.add(
    new Grove(
      tinted(standing(trees, 1.3), trees),
      [
        { geometry: crown(random, rounded, 1, 1150), reach: 62, most: 220 },
        { geometry: crown(random, rounded, 0, 150), reach: 240, most: 1400 },
      ],
      material,
    ),
    new Grove(tinted(standing(cypresses, 1.15), cypresses), [{ geometry: cypress(random), reach: 95, most: 90 }], material),
  );
  await breathe();
  const farTree = surface(239.5);
  const farCypress = surface(94.5);
  split(trees, (quarter) => place(part(new THREE.OctahedronGeometry(2.15, 0).scale(1, 1.05, 1).translate(0, 2.4, 0), 0, new THREE.Vector3(0, 1.8, 0)), quarter, 1.3, farTree));
  split(cypresses, (quarter) => place(part(new THREE.LatheGeometry([SPIRE[0], SPIRE[2], SPIRE[4], SPIRE[6]], 6), 0), quarter, 1.15, farCypress));
  await breathe();
  const houses = whole(survey.houses);
  for (const wing of [true, false]) {
    split(
      houses.filter((h) => h.tint < 0.35 === wing),
      (quarter) => place(house(random, wing), quarter, 1),
    );
    await breathe();
  }
  place(belfry(), whole(survey.towers), 1.05);
  place(mill(), whole(survey.mills), 1.25, surface(0, { TURNS: '' }));
  const boats = buildBoats(boat(), material);
  group.add(boats.mesh, buildBirds(u));

  const puffs: number[] = [];
  const casts: number[] = [];
  for (let i = 0; i < 26; i++) {
    const angle = random() * Math.PI * 2;
    const radius = 26 + random() * 88;
    const z = (i / 26 - 0.5) * HALF_LENGTH * 2 + random() * 40;
    const size = 34 + random() * 46;
    for (let k = 0; k < 5; k++) {
      const scale = k ? 0.45 + random() * 0.45 : 1;
      puffs.push(Math.cos(angle) * radius + (k ? (random() - 0.5) * size * 1.7 : 0), Math.sin(angle) * radius + (k ? (random() - 0.6) * size * 0.35 : 0), z + (random() - 0.5) * size * 1.4, size * scale);
      casts.push(Math.floor(random() * 4), random(), 0, random() < 0.5 ? -1 : 1);
    }
  }
  const quad = new THREE.InstancedBufferGeometry();
  const plane = new THREE.PlaneGeometry(1, 1);
  quad.setAttribute('position', plane.getAttribute('position'));
  quad.setIndex(plane.getIndex());
  quad.setAttribute('puff', new THREE.InstancedBufferAttribute(new Float32Array(puffs), 4));
  quad.setAttribute('kind', new THREE.InstancedBufferAttribute(new Float32Array(casts), 4));
  quad.instanceCount = puffs.length / 4;
  const sky = new THREE.Mesh(quad, new THREE.ShaderMaterial({ vertexShader: cloudVertex, fragmentShader: cloudFragment, uniforms: { ...u, cloudMap: { value: clouds } }, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  sky.frustumCulled = false;
  sky.renderOrder = 2;
  sky.onBeforeRender = () => {
    quad.instanceCount = u.cloudiness.value > 0 ? puffs.length / 4 : 0;
  };
  group.add(sky);
  return { group, update: boats.update };
}
