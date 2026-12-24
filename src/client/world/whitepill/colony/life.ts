import * as THREE from 'three';
import { AIR_GLSL, type AirUniforms } from './air';
import { bend, ground, HALF_LENGTH, RIVERS, seeded, upright } from './survey';

const BOATS = 26;
/** Sails on every river, the ones overhead too, all going the same way as the water. */
export function buildBoats(hull: THREE.BufferGeometry, material: THREE.Material) {
  const random = seeded(63);
  const mesh = new THREE.InstancedMesh(hull, material, BOATS);
  mesh.frustumCulled = false;
  const fleet = Array.from({ length: BOATS }, (_, i) => ({ river: RIVERS[i % RIVERS.length], from: (i / BOATS - 0.5 + (random() - 0.5) * 0.02) * 2 * HALF_LENGTH, speed: 1.4 + random() * 1.4, off: random() - 0.5, tint: random() }));
  const pose = new THREE.Object3D();
  const [here, there, up] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const afloat = (boat: (typeof fleet)[number], z: number, out: THREE.Vector3) => {
    const s = boat.river.at(z) + boat.off * boat.river.half * 0.9;
    return { s, at: out.set(...bend(s, z, ground(s, z) + 0.25)) };
  };
  return {
    mesh,
    update(time: number) {
      for (const [i, boat] of fleet.entries()) {
        const span = 2 * HALF_LENGTH - 200;
        const z = ((((boat.from - boat.speed * time) % span) + 1.5 * span) % span) - span / 2;
        const { s } = afloat(boat, z, here);
        afloat(boat, z - 4, there);
        const tilt = upright(s);
        pose.up.copy(up.set(-Math.sin(tilt), Math.cos(tilt), 0));
        pose.position.copy(here);
        pose.lookAt(there);
        pose.rotateZ(0.07 * Math.sin(time * 0.9 + i * 2) + 0.05);
        pose.updateMatrix();
        pose.matrix.elements[3] = boat.tint;
        mesh.setMatrixAt(i, pose.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

/** Where each flock circles: round the hull, along it, and how high over the land. */
const FLOCKS = [
  [34, -90, 17],
  [-58, 60, 26],
  [10, -330, 34],
  [-40, -620, 24],
  [150, -160, 30],
  [-170, 220, 36],
  [560, -60, 44],
  [-540, -240, 40],
  [760, 180, 60],
] as const;
const EACH = 13;

/** A stork a metre or so across, nose to −z, for as many copies as you like. */
export function storkGeometry() {
  const wing = (side: number) => {
    const [root, elbow, tip] = [0.08 * side, 0.62 * side, 1.35 * side];
    const strip = [
      [root, -0.24, elbow, -0.3, elbow, 0.12],
      [root, -0.24, elbow, 0.12, root, 0.2],
      [elbow, -0.3, tip, 0.06, elbow, 0.12],
    ];
    return strip.flatMap(([ax, az, bx, bz, cx, cz]) => [ax, 0, az, bx, 0, bz, cx, 0, cz]);
  };
  const body = [
    [0, 0.05, -0.95, 0.09, 0, 0, -0.09, 0, 0],
    [0.09, 0, 0, 0, 0.02, 0.75, -0.09, 0, 0],
    [0.09, 0, -0.1, 0, -0.1, 0.1, 0, 0.02, 0.6],
    [-0.09, 0, -0.1, 0, 0.02, 0.6, 0, -0.1, 0.1],
  ].flat();
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([...wing(1), ...wing(-1), ...body], 3));
  return geometry;
}

/** Storks in loose arrowheads. By night they are asleep. */
export function buildBirds(u: AirUniforms): THREE.Mesh {
  const geometry = storkGeometry();
  const seeds = FLOCKS.flatMap(([s, z, h]) => Array.from({ length: EACH }, (_, i) => [s, z, h, i])).flat();
  geometry.setAttribute('flock', new THREE.InstancedBufferAttribute(new Float32Array(seeds), 4));
  geometry.instanceCount = FLOCKS.length * EACH;
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: u,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute vec4 flock;
        varying vec3 vWorld;
        varying float vTip;
        ${AIR_GLSL}
        void main() {
          float own = fract(sin(dot(flock.xy, vec2(12.98, 78.23))) * 43758.5);
          float n = flock.w;
          float around = clock * (0.05 + 0.03 * own) + own * 6.283;
          vec2 at = flock.xy + vec2(cos(around) * 52.0, sin(around) * 110.0);
          vec2 way = normalize(vec2(-sin(around) * 52.0, cos(around) * 110.0));
          float rank = floor((n + 1.0) * 0.5), side = mod(n, 2.0) * 2.0 - 1.0;
          vec2 across = vec2(way.y, -way.x);
          at += -way * rank * (1.9 + 0.3 * sin(clock * 0.4 + n)) + across * side * rank * 1.7;
          float high = flock.z + 5.0 * sin(around * 3.0) + 0.5 * sin(clock * 0.8 + n * 1.9);
          float t = at.x / HULL;
          vec3 right = vec3(cos(t), sin(t), 0.0), up = vec3(-sin(t), cos(t), 0.0);
          vec3 ahead = right * way.x + vec3(0.0, 0.0, way.y);
          vec3 out1 = cross(ahead, up);
          // A few slow beats, then a glide.
          float beat = sin(clock * 6.5 - rank * 0.7 + own * 9.0) * smoothstep(-0.2, 0.5, sin(clock * 0.7 - rank * 0.12 + own * 6.0));
          float reach = abs(position.x);
          vec3 p = position;
          p.y += (beat * 0.62 + 0.14) * reach * reach * 0.62;
          p.x *= 1.0 - 0.1 * abs(beat) * reach;
          p *= 1.25 * step(night, 0.5);
          vWorld = bendTo(at.x, at.y, landHeight(at.x, at.y) + high) + out1 * p.x + up * p.y - ahead * p.z;
          vTip = max(smoothstep(0.75, 0.95, reach), smoothstep(0.5, 0.7, position.z));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(vWorld, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vWorld;
        varying float vTip;
        ${AIR_GLSL}
        void main() {
          vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
          if (dot(n, landEye - vWorld) < 0.0) n = -n;
          vec3 c = mix(vec3(0.95, 0.92, 0.86), vec3(0.06, 0.05, 0.08), step(0.5, vTip));
          gl_FragColor = vec4(throughAir(c * lit(n, vWorld, 1.0), vWorld), 1.0);
        }`,
    }),
  );
  mesh.frustumCulled = false;
  return mesh;
}
