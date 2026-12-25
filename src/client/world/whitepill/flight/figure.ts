import * as THREE from 'three';

/** What moves a corner of the figure, in the order the shader knows it by. */
const JOINTS = ['body', 'armL', 'armR', 'legL', 'legR'] as const;
type Joint = (typeof JOINTS)[number];
/** What a corner is painted with. */
const PAINTS = ['coat', 'chest', 'visor', 'eye', 'lamp', 'bulb', 'boot'] as const;
type Paint = (typeof PAINTS)[number];

/** Where the limbs turn, on the right of the figure as it faces +z. */
const SHOULDER = new THREE.Vector3(0.235, 0.33, 0);
const HIP = new THREE.Vector3(0.11, 0.02, 0);

type Point = readonly [x: number, y: number, z: number];

/**
 * An office droid in seventy triangles, its middle at the origin, 1.6 tall, for whoever is never nearer than a few
 * houses away. All of it is solid, so the card draws each pixel of a dense flock once.
 */
export function buildFigure(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const parts: number[] = [];
  const index: number[] = [];
  const [a, b, c, middle, out] = [0, 1, 2, 3, 4].map(() => new THREE.Vector3());

  /** Rings of corners one after another, skinned over, with the ends closed if asked. */
  function loft(joint: Joint, rings: readonly { corners: readonly Point[]; paint: Paint }[], ends: { first?: boolean; last?: boolean } = {}) {
    const from = positions.length / 3;
    const around = rings[0].corners.length;
    middle.set(0, 0, 0);
    for (const { corners } of rings) for (const corner of corners) middle.add(a.set(...corner));
    middle.divideScalar(rings.length * around);
    for (const { corners, paint } of rings)
      for (const corner of corners) {
        out
          .set(...corner)
          .sub(middle)
          .normalize();
        positions.push(...corner);
        normals.push(...out.toArray());
        parts.push(JOINTS.indexOf(joint), PAINTS.indexOf(paint));
      }
    const face = (i: number, j: number, k: number) => {
      for (const [at, n] of [
        [a, i],
        [b, j],
        [c, k],
      ] as const)
        at.fromArray(positions, (from + n) * 3);
      out.copy(a).add(b).add(c).divideScalar(3).sub(middle);
      const inward = b.sub(a).cross(c.sub(a)).dot(out) < 0;
      index.push(from + i, from + (inward ? k : j), from + (inward ? j : k));
    };
    for (let ring = 0; ring + 1 < rings.length; ring++)
      for (let i = 0; i < around; i++) {
        const [p, q] = [ring * around + i, ring * around + ((i + 1) % around)];
        face(p, q, p + around);
        face(q, q + around, p + around);
      }
    for (const start of [ends.first ? 0 : -1, ends.last ? (rings.length - 1) * around : -1]) if (start >= 0) for (let i = 2; i < around; i++) face(start, start + i - 1, start + i);
  }
  const square = (y: number, x: number, z: number): Point[] => [
    [-x, y, -z],
    [x, y, -z],
    [x, y, z],
    [-x, y, z],
  ];
  /** Something flat on the front of it. */
  function patch(paint: Paint, x: number, y: number, z: number, halfX: number, halfY: number) {
    const from = positions.length / 3;
    for (const [dx, dy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      positions.push(x + dx * halfX, y + dy * halfY, z);
      normals.push(0, 0, 1);
      parts.push(0, PAINTS.indexOf(paint));
    }
    index.push(from, from + 1, from + 2, from, from + 2, from + 3);
  }

  loft(
    'body',
    [
      { corners: square(0.43, 0.23, 0.15), paint: 'coat' },
      { corners: square(0.74, 0.25, 0.17), paint: 'coat' },
    ],
    { first: true, last: true },
  );
  loft('body', [
    { corners: square(0.0, 0.16, 0.11), paint: 'chest' },
    { corners: square(0.42, 0.21, 0.14), paint: 'coat' },
  ]);
  loft('body', [
    { corners: square(0.74, 0.05, 0.05), paint: 'bulb' },
    { corners: square(0.86, 0.02, 0.02), paint: 'bulb' },
  ]);
  patch('visor', 0, 0.58, 0.172, 0.19, 0.105);
  patch('eye', -0.085, 0.585, 0.177, 0.042, 0.06);
  patch('eye', 0.085, 0.585, 0.177, 0.042, 0.06);
  patch('lamp', 0, 0.25, 0.146, 0.06, 0.06);
  for (const side of [-1, 1]) {
    const reach = (along: number, r: number): Point[] => [
      [side * (SHOULDER.x + along), SHOULDER.y + r, -r * 0.6],
      [side * (SHOULDER.x + along), SHOULDER.y - r, -r * 0.6],
      [side * (SHOULDER.x + along), SHOULDER.y, r],
    ];
    loft(
      side < 0 ? 'armL' : 'armR',
      [
        { corners: reach(-0.04, 0.075), paint: 'coat' },
        { corners: reach(0.5, 0.062), paint: 'boot' },
      ],
      { last: true },
    );
    const down = (y: number, r: number, toe: number): Point[] => [
      [side * HIP.x - r, y, -r * 0.8],
      [side * HIP.x + r, y, -r * 0.8],
      [side * HIP.x, y, r + toe],
    ];
    loft(
      side < 0 ? 'legL' : 'legR',
      [
        { corners: down(0.04, 0.085, 0), paint: 'chest' },
        { corners: down(-0.5, 0.075, 0), paint: 'coat' },
        { corners: down(-0.74, 0.1, 0.06), paint: 'boot' },
      ],
      { last: true },
    );
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('aPart', new THREE.Float32BufferAttribute(parts, 2));
  geometry.setIndex(index);
  return geometry;
}

const float3 = ({ x, y, z }: THREE.Vector3) => `vec3(${x.toFixed(3)}, ${y.toFixed(3)}, ${z.toFixed(3)})`;
/** Moves a corner as the arms (radians up from level) and legs (radians of a kick) say. */
export const FIGURE_GLSL = /* glsl */ `
attribute vec2 aPart;
vec3 posed(vec3 p, inout vec3 n, float arms, float kick) {
  int joint = int(aPart.x + 0.5);
  if (joint == 0) return p;
  float side = joint == 1 || joint == 3 ? -1.0 : 1.0;
  vec3 pivot = ${float3(SHOULDER)};
  float a = arms * side;
  mat3 turn = mat3(cos(a), sin(a), 0.0, -sin(a), cos(a), 0.0, 0.0, 0.0, 1.0);
  if (joint > 2) {
    pivot = ${float3(HIP)};
    a = kick * side;
    turn = mat3(1.0, 0.0, 0.0, 0.0, cos(a), sin(a), 0.0, -sin(a), cos(a));
  }
  pivot.x *= side;
  n = turn * n;
  return pivot + turn * (p - pivot);
}`;
export const paintOf = (paint: Paint) => PAINTS.indexOf(paint);
