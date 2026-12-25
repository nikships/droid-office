import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Owner } from '../../../concert/owner';
import { breathe } from '../../../concert/turns';
import { FINISHES, painted, type Model, type PaintBox } from '../../abundance/paint';
import type { Cue } from '../../score';
import { seeded } from '../../stage/kit';
import { TAU } from '../people';
import { BED } from './shape';

const { sin, cos, PI, hypot, max, exp } = Math;
type Finish = Parameters<typeof painted>[1];

const BACK = BED.z - BED.half - 9.5;
/** Where somebody stands in each of the arches, and waves. */
export const NICHES = [-24, -18, -12, -6, 6, 12, 18, 24].map((x) => ({ x: BED.x + x, y: 6.6, z: BACK + 1.9 }));
const RAIL = 13.4;

function star(size: number, deep: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const out = i % 2 ? 0.46 : 1;
    const [x, y] = [sin((i / 10) * TAU) * out * size, cos((i / 10) * TAU) * out * size];
    if (i) shape.lineTo(x, y);
    else shape.moveTo(x, y);
  }
  return new THREE.ExtrudeGeometry(shape, { depth: deep, bevelEnabled: true, bevelSize: size * 0.12, bevelThickness: size * 0.12, bevelSegments: 3 });
}
function zed(size: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const points = [
    [0, 1],
    [0.8, 1],
    [0.8, 0.8],
    [0.28, 0.2],
    [0.8, 0.2],
    [0.8, 0],
    [0, 0],
    [0, 0.2],
    [0.52, 0.8],
    [0, 0.8],
  ];
  points.forEach(([x, y], i) => (i ? shape.lineTo(x * size, y * size) : shape.moveTo(x * size, y * size)));
  return new THREE.ExtrudeGeometry(shape, { depth: 0.3, bevelEnabled: true, bevelSize: 0.09, bevelThickness: 0.09, bevelSegments: 3 });
}

/** Planks below and a carved night sky above, with a moon cut right through it and a light in every arch. */
async function headboard(): Promise<THREE.BufferGeometry> {
  const parts: THREE.BufferGeometry[] = [];
  const add = (geometry: THREE.BufferGeometry, finish: Finish) => {
    parts.push(painted(geometry, finish, 1));
    geometry.dispose();
  };
  const outline = new THREE.CurvePath<THREE.Vector3>();
  const at = (x: number, y: number) => new THREE.Vector3(x, y, 0.55);
  outline.add(new THREE.CubicBezierCurve3(at(-29, RAIL), at(-22, 13.4), at(-20, 19), at(-12, 19.5)));
  outline.add(new THREE.CubicBezierCurve3(at(-12, 19.5), at(-6, 20), at(-5, 25), at(0, 25)));
  outline.add(new THREE.CubicBezierCurve3(at(0, 25), at(5, 25), at(6, 20), at(12, 19.5)));
  outline.add(new THREE.CubicBezierCurve3(at(12, 19.5), at(20, 19), at(22, 13.4), at(29, RAIL)));
  const top = outline.getPoints(26);
  const shape = new THREE.Shape([new THREE.Vector2(-29, 0), ...top.map(({ x, y }) => new THREE.Vector2(x, y)), new THREE.Vector2(29, 0)]);
  const moon = new THREE.Path();
  moon.absarc(0, 18.4, 3.6, 0.5, TAU - 0.5, false);
  moon.absarc(1.75, 18.4, 2.25, TAU - 0.86, 0.86, true);
  shape.holes.push(moon);
  add(new THREE.ExtrudeGeometry(shape, { depth: 0.9, bevelEnabled: false, curveSegments: 40 }), ['#35507f', 0.7, 0, 0, 0.35]);

  // The frame follows the top of it, with a gold bead inside.
  const path = new THREE.CatmullRomCurve3(top.filter((p, i) => !i || p.distanceTo(top[i - 1]) > 1e-3));
  await breathe();
  add(new THREE.TubeGeometry(path, 150, 0.85, 12), FINISHES.Oak);
  for (let i = 1; i < 62; i++) {
    const p = path.getPointAt(i / 62);
    add(new THREE.SphereGeometry(0.3, 12, 8).translate(p.x * 0.985, p.y - 1.15, 1.1), FINISHES.Gold);
  }

  // Planks, each its own piece of wood, with the arches let into them.
  const random = seeded(31);
  const wood = new THREE.Color();
  for (let i = 0; i < 24; i++) {
    const x = -28.75 + (i + 0.5) * (57.5 / 24);
    const color = `#${wood
      .set('#b8743a')
      .offsetHSL(0.012 * (random() - 0.5), 0.1 * (random() - 0.5), 0.1 * (random() - 0.5))
      .getHexString()}`;
    add(new THREE.BoxGeometry(57.5 / 24 - 0.12, RAIL, 0.5).translate(x, RAIL / 2, 1.05), [color, 0.55, 0, 0, 0.5]);
  }
  for (const { x } of NICHES) {
    await breathe();
    add(new THREE.CapsuleGeometry(2.15, 4.2, 8, 32).scale(1, 1, 0.16).translate(x - BED.x, 8.6, 1.2), ['#ffc56a', 0.8, 0, 0.62, 0]);
    add(new THREE.TorusGeometry(2.3, 0.3, 10, 32, PI).translate(x - BED.x, 10.7, 1.45), FINISHES.Oak);
    for (const side of [-1, 1]) add(new THREE.CylinderGeometry(0.3, 0.34, 4.5, 14).translate(x - BED.x + side * 2.3, 8.45, 1.45), FINISHES.Oak);
    add(new THREE.BoxGeometry(5.6, 0.45, 1.7).translate(x - BED.x, 6.3, 1.9), FINISHES.Walnut);
    add(star(0.55, 0.16).translate(x - BED.x, 13.4, 1.9), FINISHES.Gold);
  }
  add(new THREE.CapsuleGeometry(0.62, 57, 8, 16).rotateZ(PI / 2).translate(0, RAIL, 1.2), FINISHES.Oak);

  // The sky: rays round the moon, stars that glow, clouds, and somebody asleep.
  await breathe();
  add(new THREE.TorusGeometry(4.25, 0.34, 14, 72).translate(0, 18.4, 1), FINISHES.Gold);
  for (let i = 0; i < 28; i++) {
    const angle = (i / 28) * TAU;
    const long = i % 2 ? 0.8 : 1.35;
    const ray = new THREE.ConeGeometry(0.22, long, 4).translate(0, 4.75 + long / 2, 0);
    ray.rotateZ(angle).translate(0, 18.4, 1);
    if (sin(angle + PI / 2) * (4.75 + long) + 18.4 < 24) add(ray, FINISHES.Gold);
    else ray.dispose();
  }
  const stars = [
    [-8.6, 17.2, 0.75],
    [-11.4, 15.2, 0.5],
    [-14.6, 17.3, 0.62],
    [-18.6, 15.3, 0.42],
    [9.4, 15.4, 0.5],
    [16.6, 16.7, 0.7],
    [19.6, 14.9, 0.42],
    [-6.7, 15.1, 0.36],
    [6.6, 16.1, 0.34],
    [13.4, 15.1, 0.36],
  ];
  for (const [x, y, size] of stars) add(star(size, 0.2).rotateZ(x).translate(x, y, 0.95), ['#ffe08a', 0.4, 0, 1.1, 0]);
  for (const [x, size] of [
    [7.4, 0.9],
    [9.1, 1.25],
    [11.2, 1.7],
  ])
    add(zed(size).translate(x, 16.6 + (x - 7) * 0.32, 0.95), ['#fff3da', 0.5, 0, 0.22, 0.1]);
  for (const [x, y, size] of [
    [-22, 14.6, 1],
    [-10.2, 14.4, 0.8],
    [21.6, 14.6, 1.05],
    [3.9, 14.5, 0.62],
  ])
    for (const [dx, dy, r] of [
      [-1.5, 0, 0.8],
      [-0.4, 0.45, 1.15],
      [0.9, 0.15, 0.95],
      [1.9, -0.1, 0.6],
    ])
      add(new THREE.SphereGeometry(r * size, 20, 14).scale(1, 0.85, 0.4).translate(x + dx * size, y + dy * size, 1.05), ['#fff8ec', 0.9, 0, 0.05, 0.1]);

  const profile = [
    [1.5, 0],
    [1.5, 5],
    [1.1, 5.6],
    [1.7, 6.4],
    [1.2, 7.4],
    [1.35, 10],
    [1.05, 15],
    [1.7, 16],
    [1.1, 16.8],
    [0.7, 17.4],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  for (const x of [-30.3, 30.3]) {
    add(new THREE.LatheGeometry(profile, 32).translate(x, 0, 0.6), FINISHES.Oak);
    for (const y of [5.6, 7.4, 16.8]) add(new THREE.TorusGeometry(y > 16 ? 1.12 : 1.3, 0.16, 10, 36).rotateX(PI / 2).translate(x, y, 0.6), FINISHES.Gold);
    add(new THREE.SphereGeometry(1.9, 32, 20).translate(x, 18.8, 0.6), FINISHES.Gold);
  }
  const all = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return all;
}

/** Height of the ring that everything hangs from. */
const RING = 45;
/** What turns over the bed: high enough to bounce up in among it. */
function toys(model: Model): THREE.BufferGeometry[] {
  const pill = (() => {
    const red = painted(new THREE.CapsuleGeometry(0.75, 1.5, 12, 28), ['#ef5a45', 0.2, 0, 0.05, 0]);
    const { aPaint, position } = red.attributes;
    const white = new THREE.Color('#fff6e6');
    for (let i = 0; i < position.count; i++) if (position.getY(i) > 0.01) aPaint.setXYZ(i, white.r, white.g, white.b);
    return red.rotateZ(0.7);
  })();
  const cloud = mergeGeometries(
    [
      [-1.1, 0, 0.7],
      [-0.2, 0.35, 0.95],
      [0.9, 0.05, 0.8],
      [0.2, -0.1, 0.8],
    ].map(([x, y, r]) => painted(new THREE.SphereGeometry(r, 22, 16).translate(x, y, 0), ['#fff8ee', 0.9, 0, 0.06, 0.2])),
  )!;
  const moon = new THREE.Shape();
  moon.absarc(0, 0, 1.25, 0.5, TAU - 0.5, false);
  moon.absarc(0.62, 0, 0.78, TAU - 0.86, 0.86, true);
  const crescent = painted(new THREE.ExtrudeGeometry(moon, { depth: 0.35, bevelEnabled: true, bevelSize: 0.12, bevelThickness: 0.12, bevelSegments: 4, curveSegments: 32 }).translate(0, 0, -0.17), ['#ffd873', 0.35, 0, 0.5, 0]);
  const crown = model.part('Crown').geometry.clone().scale(5, 5, 5);
  return [painted(star(1.1, 0.3).translate(0, 0, -0.15), ['#ffcf55', 0.35, 0, 0.45, 0]), pill, cloud, crescent, crown];
}

export async function buildHead(box: PaintBox, model: Model) {
  const group = new THREE.Group();
  const board = new THREE.Mesh(await headboard(), box.paint());
  await breathe();
  board.position.set(BED.x, 0, BACK);
  board.receiveShadow = true;

  const arm = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 20, -1.2), new THREE.Vector3(0, 40, -1.4), new THREE.Vector3(0, 52, 4), new THREE.Vector3(0, 55.5, 18), new THREE.Vector3(0, 53, 31), new THREE.Vector3(0, 49.5, 36.5)]);
  const pole = new THREE.Mesh(painted(new THREE.TubeGeometry(arm, 80, 0.42, 14), FINISHES.Oak, 1), box.paint());
  pole.position.copy(board.position);
  const wheel = new THREE.Group();
  wheel.position.set(BED.x, RING, BED.z);
  const frame = mergeGeometries([
    painted(new THREE.TorusGeometry(12.5, 0.24, 12, 96).rotateX(PI / 2), FINISHES.Gold),
    painted(new THREE.TorusGeometry(6.5, 0.18, 12, 72).rotateX(PI / 2), FINISHES.Gold),
    ...[0, 1, 2].map((i) => painted(new THREE.CylinderGeometry(0.13, 0.13, 25, 10).rotateZ(PI / 2).rotateY((i * PI) / 3), FINISHES.Oak)),
    painted(new THREE.SphereGeometry(0.95, 28, 18), FINISHES.Gold),
    painted(new THREE.CylinderGeometry(0.05, 0.05, 4.6, 8).translate(0, 2.3, 0), FINISHES.Gold),
  ])!;
  wheel.add(new THREE.Mesh(frame, box.paint()));
  const shapes = toys(model);
  const line = painted(new THREE.CylinderGeometry(0.025, 0.025, 1, 6).translate(0, -0.5, 0), FINISHES.White, 1);
  const paint = box.paint();
  const hung = Array.from({ length: 15 }, (_, i) => {
    const far = i % 3 === 2 ? 6.5 : 12.5;
    const toy = new THREE.Mesh(shapes[i % shapes.length], paint);
    const string = new THREE.Mesh(line, paint);
    toy.castShadow = true;
    group.add(toy, string);
    return { toy, string, far, angle: ((i + (i % 3 === 2 ? 0.5 : 0)) / 15) * TAU, drop: 9 + 7 * ((i * 0.618) % 1), late: (i * 0.37) % 1 };
  });
  group.add(board, pole, wheel);
  const [from, to] = [new THREE.Vector3(), new THREE.Vector3()];
  const DOWN = new THREE.Vector3(0, -1, 0);

  return {
    group,
    /** Round once in a dozen bars, with a nod on every beat, and out of the way of whoever comes up between them. */
    show({ time, beat, phase }: Cue, owner: Owner) {
      const turn = beat * 0.13;
      wheel.rotation.y = -turn;
      const nod = exp(-5 * phase);
      for (const { toy, string, far, angle, drop, late } of hung) {
        const a = angle + turn;
        from.set(BED.x + cos(a) * far, RING, BED.z + sin(a) * far);
        const swing = 0.05 * sin(time * 1.3 + late * 9);
        to.set(from.x - sin(a) * swing * drop, from.y - drop - 0.12 * nod, from.z + cos(a) * swing * drop);
        const [dx, dz] = [to.x - owner.at.x, to.z - owner.at.z];
        const d = hypot(dx, dz) || 1;
        const level = exp(-(((to.y - owner.eye.y) / 6) ** 2));
        const push = max(0, 5 - d) * level;
        to.x += (dx / d) * push;
        to.z += (dz / d) * push;
        toy.position.copy(to);
        toy.rotation.set(0, time * 0.7 + late * 7, 0.12 * sin(beat * PI * 0.5 + late * 6));
        toy.scale.setScalar(1.25 + 0.08 * nod);
        string.position.copy(from);
        to.sub(from);
        string.scale.y = to.length() - 0.9;
        string.quaternion.setFromUnitVectors(DOWN, to.normalize());
      }
    },
  };
}
