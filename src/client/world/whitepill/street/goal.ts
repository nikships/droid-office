import * as THREE from 'three';
import { PALETTE } from '../act';
import type { Quarry } from '../monuments/materials';
import { pop, seeded } from '../stage/kit';
import { GOAL } from './shape';

const DEPTH = 9;
const MESH = 0.8;
const FLAGS = 9000;
const FIELD = 150;
const COLORS = [PALETTE.red, PALETTE.blue, PALETTE.gold, PALETTE.white, PALETTE.orange, PALETTE.mint, PALETTE.poppy];

/** A goal as big as a hangar. Its net is real string, and gives where the ball meets it. */
export function buildGoal(quarry: Quarry) {
  const group = new THREE.Group();
  const white = quarry.paint({ color: PALETTE.white, roughness: 0.3, clearcoat: 0.8, baked: false });
  const post = (length: number, radius: number) => new THREE.CylinderGeometry(radius, radius, length, 24);
  const frame: [THREE.BufferGeometry, number, number, number][] = [
    [post(GOAL.high, 0.42).translate(0, GOAL.high / 2, 0), -GOAL.half, 0, 0],
    [post(GOAL.high, 0.42).translate(0, GOAL.high / 2, 0), GOAL.half, 0, 0],
    [post(GOAL.half * 2 + 0.84, 0.42).rotateZ(Math.PI / 2), 0, GOAL.high, 0],
    [post(GOAL.half * 2, 0.14).rotateZ(Math.PI / 2), 0, 0.14, -DEPTH],
  ];
  for (const [geometry, x, y, z] of frame) {
    const mesh = new THREE.Mesh(geometry, white);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }

  // Lines cost next to nothing to fill, where a see-through sheet this size would cost a good part of a frame.
  const points: number[] = [];
  const sheet = (across: number, down: number, at: (u: number, v: number) => readonly [number, number, number]) => {
    const [nu, nv] = [Math.round(across / MESH), Math.round(down / MESH)];
    for (let i = 0; i <= nu; i++) for (let j = 0; j < nv; j++) points.push(...at(i / nu, j / nv), ...at(i / nu, (j + 1) / nv));
    for (let j = 0; j <= nv; j++) for (let i = 0; i < nu; i++) points.push(...at(i / nu, j / nv), ...at((i + 1) / nu, j / nv));
  };
  const { half, high } = GOAL;
  sheet(half * 2, high, (u, v) => [(u * 2 - 1) * half, high * (1 - v), -3 - (DEPTH - 3) * v]);
  sheet(half * 2, 3, (u, v) => [(u * 2 - 1) * half, high, -3 * v]);
  for (const side of [-1, 1]) sheet(DEPTH, high, (u, v) => [side * half, high * (1 - v), -u * (3 + (DEPTH - 3) * v)]);
  const net = new THREE.BufferGeometry();
  net.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const hit = { uHit: { value: new THREE.Vector3() }, uAge: { value: -1 } };
  const string = quarry.keep(new THREE.LineBasicMaterial({ color: '#fff6e4' }));
  string.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, hit);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform vec3 uHit; uniform float uAge;').replace(
      '#include <begin_vertex>',
      `vec3 transformed = position;
      float t = max(uAge, 0.0);
      float give = (1.0 - exp(-9.0 * t)) * (0.55 + 0.45 * cos(t * 9.0) * exp(-2.2 * t)) * step(0.0, uAge);
      float d = distance(position.xy, uHit.xy);
      transformed.z -= give * 6.0 * exp(-d * d / 34.0) * smoothstep(0.0, 3.0, -position.z);
      transformed.z += 0.12 * sin(position.x * 0.9 + t * 13.0 + position.y) * exp(-1.1 * t) * step(0.0, uAge);`,
    );
  };
  const mesh = new THREE.LineSegments(net, string);
  mesh.frustumCulled = false;
  group.add(mesh);

  return {
    group,
    /** `up` is how far it has risen, `age` seconds since the ball met the net at `x`, `y`. */
    show(up: number, x: number, y: number, age: number) {
      group.scale.set(1, Math.max(1e-3, pop(up)), 1);
      hit.uHit.value.set(x, y, 0);
      hit.uAge.value = age;
    },
  };
}

/** Eighty thousand flags, near enough: they shoot up out of the wheat in a ring that runs out from the goal. */
export function buildFlags(quarry: Quarry, count = FLAGS) {
  const pole = new THREE.CylinderGeometry(0.022, 0.03, 2.5, 5, 1).translate(0, 1.25, 0);
  const cloth = new THREE.PlaneGeometry(1.15, 0.74, 7, 1).translate(0.6, 2.1, 0);
  const geometry = new THREE.BufferGeometry();
  const parts = [pole.toNonIndexed(), cloth.toNonIndexed()];
  for (const name of ['position', 'normal', 'uv'] as const) {
    const size = name === 'uv' ? 2 : 3;
    geometry.setAttribute(
      name,
      new THREE.Float32BufferAttribute(
        parts.flatMap((part) => [...(part.getAttribute(name).array as Float32Array)]),
        size,
      ),
    );
  }
  geometry.setAttribute(
    'aCloth',
    new THREE.Float32BufferAttribute(
      parts.flatMap((part, i) => new Array<number>(part.getAttribute('position').count).fill(i)),
      1,
    ),
  );
  for (const part of [pole, cloth, ...parts]) part.dispose();

  const random = seeded(1986);
  const seat = new Float32Array(count * 4);
  const color = new Float32Array(count * 3);
  const paint = new THREE.Color();
  for (let i = 0; i < count; i++) {
    // Even over the ground, but thicker where the owner is likely to be looking.
    const angle = random() * Math.PI * 2;
    const reach = 14 + (FIELD - 14) * random() ** 0.72;
    seat.set([Math.cos(angle) * reach, Math.sin(angle) * reach, random(), 0.8 + random() * 0.6], i * 4);
    paint.set(COLORS[Math.floor(random() * COLORS.length)]).toArray(color, i * 3);
  }
  geometry.setAttribute('aSeat', new THREE.InstancedBufferAttribute(seat, 4));
  geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(color, 3));
  const uniforms = { uAge: { value: -1 }, uDown: { value: 0 }, uClock: { value: 0 }, uKeep: { value: new THREE.Vector3() }, uLane: { value: new THREE.Vector4(0, 1e4, 0, 1) } };
  const material = quarry.keep(new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide }));
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aCloth; attribute vec4 aSeat; attribute vec3 aColor; uniform float uAge, uDown, uClock; uniform vec3 uKeep; uniform vec4 uLane; varying vec3 vDye;')
      .replace(
        '#include <begin_vertex>',
        `float late = length(aSeat.xy) / 75.0 + aSeat.z * 0.25;
        float t = clamp((uAge - late) / 0.45, 0.0, 1.0);
        float rise = t <= 0.0 ? 0.0 : 1.0 + 2.4 * pow(t - 1.0, 3.0) + 1.4 * pow(t - 1.0, 2.0);
        rise *= 1.0 - smoothstep(0.0, 1.0, uDown * 1.4 - aSeat.z * 0.4);
        // Nobody plants a flag on the pitch the owner is standing on.
        rise *= smoothstep(uKeep.z, uKeep.z + 1.5, distance(aSeat.xy, uKeep.xy));
        // Nor in the way of the dominoes, which widen as they go.
        vec2 off = aSeat.xy - uLane.xy;
        float along = dot(off, uLane.zw);
        rise *= along < -3.0 ? 1.0 : smoothstep(1.6, 2.6, abs(off.x * uLane.w - off.y * uLane.z) - 0.02 * along);
        vec3 p = position;
        float fly = uClock * (6.0 + 3.0 * aSeat.z) + aSeat.z * 40.0;
        p.z += aCloth * sin(p.x * 5.0 - fly) * 0.17 * p.x;
        p.y += aCloth * sin(p.x * 3.0 - fly * 0.7) * 0.06 * p.x;
        float turn = 0.5 + 0.5 * sin(aSeat.z * 60.0);
        p.xz = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * p.xz;
        p.x += p.y * 0.14 * sin(uClock * 3.0 + aSeat.z * 30.0);
        vec3 transformed = p * aSeat.w * rise + vec3(aSeat.x, 0.0, aSeat.y);
        vDye = mix(vec3(0.78, 0.62, 0.40), aColor * (0.82 + 0.25 * cos(p.x * 5.0 - fly)), aCloth);`,
      );
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vDye;').replace('#include <color_fragment>', 'diffuseColor.rgb *= vDye;');
  };
  material.customProgramCacheKey = () => 'whitepill-flags';
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  const still = new THREE.Matrix4();
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, still);
  mesh.frustumCulled = false;
  return {
    mesh,
    /** `age` is seconds since the goal; `down` puts them away again. The keep and the lane are bare ground, in the goal's own metres. */
    show(time: number, age: number, down: number, keep: { x: number; z: number; r: number }, lane?: { x: number; z: number; ahead: THREE.Vector3 }) {
      uniforms.uAge.value = age;
      uniforms.uDown.value = down;
      uniforms.uClock.value = time;
      uniforms.uKeep.value.set(keep.x, keep.z, keep.r);
      if (lane) uniforms.uLane.value.set(lane.x, lane.z, lane.ahead.x, lane.ahead.z);
      else uniforms.uLane.value.set(0, 1e4, 0, 1);
      mesh.visible = age > 0 && down < 1;
    },
  };
}
