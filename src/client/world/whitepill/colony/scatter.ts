import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AIR_GLSL, SHADOW_GLSL, type AirUniforms } from './air';
import type { Spot, Survey } from './paint';
import { bend, ground, HALF_LENGTH, PERIOD, RADIUS, seeded, upright, type Random } from './survey';

/** `look` picks the surface: 0 leaf, 1 bark, 2 plaster with windows, 3 roof tiles, 4 stone. */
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

function crown(random: Random, blobs: readonly (readonly [x: number, y: number, z: number, r: number])[], detail: number, leaves: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const heart = new THREE.Vector3(0, 2.6, 0);
  for (const [x, y, z, r] of blobs) {
    const ball = new THREE.IcosahedronGeometry(r * (leaves ? 0.88 : 1), detail).translate(x, y, z);
    parts.push(part(ball, 0, heart));
  }
  if (leaves) {
    // Leaf sprays break up the silhouette; without them the crown is a balloon.
    const position: number[] = [];
    const normal: number[] = [];
    const [at, out, side, up] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < leaves; i++) {
      const [x, y, z, r] = blobs[i % blobs.length];
      out.set(random() - 0.5, random() - 0.42, random() - 0.5).normalize();
      at.set(x, y, z).addScaledVector(out, r * (0.86 + random() * 0.24));
      side
        .set(random() - 0.5, random() - 0.5, random() - 0.5)
        .cross(out)
        .normalize();
      up.copy(out)
        .multiplyScalar(0.7)
        .addScaledVector(side, random() - 0.5)
        .normalize();
      const size = 0.17 + random() * 0.17;
      side.multiplyScalar(size * 0.55);
      up.multiplyScalar(size * 1.5);
      const tip = at.clone().add(up);
      const middle = at.clone().addScaledVector(up, 0.45);
      const [a, b] = [middle.clone().add(side), middle.clone().sub(side)];
      for (const p of [at, a, tip, at, tip, b]) {
        position.push(p.x, p.y, p.z);
        const n = p.clone().sub(heart).normalize();
        normal.push(n.x, n.y, n.z);
      }
    }
    const spray = new THREE.BufferGeometry();
    spray.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    spray.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    parts.push(part(spray, 0));
  }
  parts.push(part(new THREE.CylinderGeometry(0.1, 0.19, 2, leaves ? 7 : 4, 1, true).translate(0, 1, 0), 1));
  return mergeGeometries(parts.map((p) => (p.attributes.uv ? (p.deleteAttribute('uv'), p) : p)))!;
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
attribute float tint;
uniform mat4 shadowMatrix;
varying vec3 vWorld, vLocal, vFacing, vLocalN;
varying vec4 vShade;
varying float vLook, vTint;
${AIR_GLSL}
void main() {
  vec3 p = position;
  vec4 at = instanceMatrix * vec4(p, 1.0);
  if (look < 0.5) at.xyz += vec3(0.4, 0.0, -0.9) * (sin(clock * 1.7 + instanceMatrix[3].x + p.y) * 0.035 + gustAt(instanceMatrix[3].xz) * 0.12 * wind) * max(p.y - 1.0, 0.0) * 0.5;
  vWorld = at.xyz; vLocal = p; vLocalN = normal; vLook = look; vTint = tint;
  vFacing = normalize(mat3(instanceMatrix) * normal);
  vShade = shadowMatrix * vec4(vWorld + vFacing * 0.08, 1.0);
  gl_Position = projectionMatrix * viewMatrix * at;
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
  } else if (vLook < 1.5) color = vec3(0.24, 0.12, 0.07);
  else if (vLook < 2.5) {
    color = mix(vec3(0.93, 0.80, 0.58), mix(vec3(0.95, 0.62, 0.42), vec3(0.97, 0.9, 0.76), step(0.5, fract(vTint * 7.0))), 0.55 * step(0.35, fract(vTint * 3.0)));
    vec2 wall = abs(vLocalN.x) > 0.5 ? vLocal.zy : vLocal.xy;
    vec2 cell = vec2(wall.x / 1.55, wall.y / 2.1);
    vec2 q = abs(fract(cell) - vec2(0.5, 0.52));
    float glass = step(q.x, 0.19) * step(q.y, 0.24) * step(abs(vLocalN.y), 0.5);
    float shutter = step(q.x, 0.36) * step(q.y, 0.27) * step(abs(vLocalN.y), 0.5);
    color = mix(color, mix(vec3(0.16, 0.36, 0.34), vec3(0.42, 0.10, 0.06), step(0.6, vTint)), shutter * 0.85);
    color = mix(color, vec3(0.05, 0.06, 0.09), glass);
    float home = step(0.32, fract(sin(dot(floor(cell), vec2(12.9, 78.2)) + vTint * 91.0) * 43758.5));
    glow = vec3(1.0, 0.55, 0.2) * glass * home * night * 2.2;
    ao = mix(0.62, 1.0, smoothstep(0.0, 2.2, vLocal.y));
  } else if (vLook < 3.5) {
    color = mix(vec3(0.62, 0.17, 0.07), vec3(0.80, 0.30, 0.13), vTint);
    color *= 0.86 + 0.2 * smoothstep(0.2, 0.5, abs(fract(vLocal.x * 1.6) - 0.5) * 2.0);
  } else {
    color = vec3(0.90, 0.78, 0.57);
    float arch = step(abs(vLocal.x), 0.75) * step(13.0, vLocal.y) * step(vLocal.y, 15.8);
    color = mix(color, vec3(0.1, 0.07, 0.1), arch);
    glow = vec3(1.0, 0.62, 0.26) * arch * night * 3.0;
  }
  color = moonlit(color);
  vec3 dir = normalize(vWorld - cameraPosition);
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
  vec3 look = normalize(at - cameraPosition);
  // Billboards stand on the hull below them, so clouds overhead hang the right way for the land there.
  vec3 side = normalize(cross(look, abs(look.y) > 0.98 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(side, look);
  vec3 p = at + (side * position.x * kind.w * 1.75 + up * position.y) * puff.w;
  vWorld = p;
  float d = distance(at, cameraPosition);
  vFade = smoothstep(puff.w * 0.5, puff.w * 1.7, d) * smoothstep(${HALF_LENGTH.toFixed(1)}, ${(HALF_LENGTH - 200).toFixed(1)}, abs(at.z));
  vUv = vec2((position.x * 0.96 + 0.5 + kind.x) * 0.25, position.y + 0.5);
  // Clouds leave one at a time, each thinning as it goes.
  vFade *= smoothstep(kind.y, kind.y + 0.3, cloudiness * 1.3);
  vSeed = kind.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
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
  vec3 dir = normalize(vWorld - cameraPosition);
  vec3 body = vec3(0.98, 0.93, 0.87);
  vec3 c = body * (shadeColor * 1.5 + axisColor * 0.6 + (keyColor * 0.72 + axisColor * 0.35) * t.r);
  c += blazeColor * pow(max(-dir.z, 0.0), 6.0) * (1.0 - t.g) * 0.8;
  c = mix(c, airColor(dir), hazeAt(distance(vWorld, cameraPosition)) * 0.9);
  gl_FragColor = vec4(c, a * 0.93);
}`;

export function buildScatter(u: AirUniforms, survey: Survey, clouds: THREE.Texture): THREE.Group {
  const group = new THREE.Group();
  const random = seeded(5);
  const material = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: u, side: THREE.DoubleSide, defines: { SUN_SHADOW: '' } });
  const [object, turn] = [new THREE.Object3D(), new THREE.Quaternion()];
  const up = new THREE.Vector3(0, 1, 0);
  const place = (geometry: THREE.BufferGeometry, spots: readonly Spot[], scale: number, sink = 0.15) => {
    if (!spots.length) return;
    const mesh = new THREE.InstancedMesh(geometry, material, spots.length);
    for (const [i, spot] of spots.entries()) {
      object.position.set(...bend(spot.s, spot.z, ground(spot.s, spot.z) - sink));
      object.rotation.set(0, 0, upright(spot.s));
      object.quaternion.multiply(turn.setFromAxisAngle(up, spot.turn));
      object.scale.setScalar(spot.size * scale);
      object.updateMatrix();
      mesh.setMatrixAt(i, object.matrix);
    }
    geometry.setAttribute(
      'tint',
      new THREE.InstancedBufferAttribute(
        Float32Array.from(spots, (s) => s.tint),
        1,
      ),
    );
    mesh.computeBoundingSphere();
    group.add(mesh);
  };
  const whole = (spots: readonly Spot[]) => spots.flatMap((s) => [-PERIOD, 0, PERIOD].map((shift) => ({ ...s, z: s.z + shift }))).filter((s) => Math.abs(s.z) < HALF_LENGTH - 60);
  const close = (s: Spot) => Math.hypot(Math.abs(s.s) > RADIUS ? 999 : s.s, s.z) < 135;

  // Split along the axis so land behind the camera isn't drawn.
  const split = (spots: readonly Spot[], parts: 2 | 4, plant: (chunk: Spot[]) => void) => {
    const length = (HALF_LENGTH * 2) / parts;
    for (let i = 0; i < parts; i++) plant(spots.filter((s) => Math.floor((s.z + HALF_LENGTH) / length) === i));
  };
  const trees = whole(survey.trees);
  const rounded = [
    [0, 3, 0, 1.55],
    [1.05, 2.5, 0.3, 1.1],
    [-0.95, 2.6, -0.4, 1.15],
    [0.1, 2.5, 1.05, 1.05],
    [-0.1, 3.9, -0.2, 1.05],
  ] as const;
  split(trees.filter(close), 2, (half) => place(crown(random, rounded, 0, 380), half, 1.25));
  const middling = (s: Spot) => !close(s) && Math.abs(s.s) < 300 && Math.abs(s.z) < 420;
  const far = trees.filter((t) => !close(t) && !middling(t));
  split(trees.filter(middling), 2, (half) =>
    place(
      crown(
        random,
        [
          [0, 2.7, 0, 1.75],
          [0.7, 3.4, 0.3, 1.1],
        ],
        0,
        0,
      ),
      half,
      1.35,
    ),
  );
  split(far, 4, (half) => place(part(new THREE.OctahedronGeometry(2.15, 0).scale(1, 1.05, 1).translate(0, 2.4, 0), 0, new THREE.Vector3(0, 1.8, 0)), half, 1.35));
  const spire = part(
    new THREE.LatheGeometry(
      [
        [0.01, 0.3],
        [1.0, 1.7],
        [0.74, 4.9],
        [0.01, 8.2],
      ].map(([x, y]) => new THREE.Vector2(x, y)),
      6,
    ),
    0,
  );
  split(whole(survey.cypresses), 4, (half) => place(spire.clone(), half, 1.15));
  const houses = whole(survey.houses);
  for (const wing of [true, false])
    split(
      houses.filter((h) => h.tint < 0.35 === wing),
      4,
      (half) => place(house(random, wing), half, 1),
    );
  place(belfry(), whole(survey.towers), 1.05);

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
  return group;
}
