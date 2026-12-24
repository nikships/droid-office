import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DESK_LAPTOP, DESK_SIZE } from '../../../../shared/layout';
import { MONO } from '../../../fonts';
import { breathe } from '../../concert/turns';
import { glyphFlat } from '../../glyph3d';
import { terrazzo } from '../../office/finishes';
import { floorTexture } from '../../office/materials';
import { loadPropManifest, preloadProps, propScene } from '../../props';
import { textPlane, toonUnique } from '../../toon';
import { painted } from '../stage/kit';
import { paintDeck } from './deck';
import { seeded } from './survey';

const PROPS = ['workbench', 'task-chair', 'macbook-base', 'jukebox', 'exit-door', 'rooftop-planter', 'lounge-sofa', 'lounge-table', 'lounge-beanbag', 'merge-gong', 'pr-crate'] as const;
type PropName = (typeof PROPS)[number];
export type Spot3 = { x: number; y?: number; z: number; turn?: number; size?: number };

export const at = (spot: Spot3) =>
  new THREE.Matrix4().compose(new THREE.Vector3(spot.x, spot.y ?? 0, spot.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), spot.turn ?? 0), new THREE.Vector3().setScalar(spot.size ?? 1));

export function painting(geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const made = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  for (const name of Object.keys(made.attributes)) if (name !== 'position' && name !== 'normal') made.deleteAttribute(name);
  const { count } = made.attributes.position;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
  made.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return made;
}

const PALEST = 0.42;
/** The colours the office gives these parts where they differ from the model file. */
const TONES: Record<string, string> = { MacbookBody: '#3b3b3e', MacbookKeys: '#101012', MacbookGrille: '#1c1c1f' };

/** A whole office prop as one painted solid and, if it has lamps, one glowing part. */
export function bake(name: PropName): { solid: THREE.BufferGeometry; lamp: THREE.BufferGeometry | null } {
  const root = propScene(name)!.clone(true);
  root.updateMatrixWorld(true);
  const solid: THREE.BufferGeometry[] = [];
  const lamp: THREE.BufferGeometry[] = [];
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const material = node.material as THREE.MeshStandardMaterial;
    const lit = /Signal|Tube/.test(material.name);
    const color = new THREE.Color(TONES[material.name] ?? (lit ? '#ff7a30' : material.color));
    // Full sun would burn anything paler than this, and only the pill may be white.
    const most = Math.max(color.r, color.g, color.b);
    if (!lit && most > PALEST) color.multiplyScalar(PALEST / most);
    (lit ? lamp : solid).push(painting(node.geometry, color).applyMatrix4(node.matrixWorld));
  });
  return { solid: mergeVertices(mergeGeometries(solid)!), lamp: lamp.length ? mergeGeometries(lamp)! : null };
}

type Point = readonly [x: number, z: number];
/** The slab tore along these lines into something with a bow and a stern. Bow is −z. */
const PLAN: readonly Point[] = [
  [-4, -15],
  [4, -15],
  [10, -5],
  [10, 11],
  [-10, 11],
  [-10, -5],
];
const SIDES = PLAN.map(([ax, az], i) => {
  const [bx, bz] = PLAN[(i + 1) % PLAN.length];
  const length = Math.hypot(bx - ax, bz - az);
  return { ax, az, bx, bz, length, nx: (bz - az) / length, nz: (ax - bx) / length };
});
/** Metres outside the torn edge, negative on deck. */
export const overboard = (x: number, z: number) => Math.max(...SIDES.map((s) => (x - s.ax) * s.nx + (z - s.az) * s.nz));
const beam = (z: number) => (z > -5 ? 10 : 10 + 0.6 * (z + 5));

/** The desk pod the act opens on: two droids each side, facing each other over their laptops. */
export const HERO = { x: 4.6, z: 4.6 };
const PODS = [HERO, { x: -4.6, z: 4.6 }, { x: 4.6, z: -2.6 }];

/** The lounge sofa, turned so whoever is on it faces the stern. */
export const SOFA = { x: 4.9, z: -8.4, turn: -Math.PI / 2 };
/** Desks whose droid has left for something better. */
export const EMPTY = (desk: number) => desk > 3 && desk % 4 === 2;

/** Network cables torn off with the walls, long enough to swing below the ceiling. */
const CABLES = [
  { x: 2.4, z: 11.2, nx: 0, nz: 1, drop: 4.2 },
  { x: -5.6, z: 11.2, nx: 0, nz: 1, drop: 3.4 },
  { x: -10.3, z: 7.4, nx: -1, nz: 0, drop: 4.6 },
  { x: -10.3, z: 0.6, nx: -1, nz: 0, drop: 3.6 },
] as const;
const hang = (c: { x: number; z: number; nx: number; nz: number; drop: number }, k: number) => new THREE.Vector3(c.x + c.nx * 0.3 * Math.sin(k * 3), -0.3 - c.drop * k ** 1.5, c.z + c.nz * 0.3 * Math.sin(k * 3) + c.drop * 0.14 * k * k);
/** Where each torn cable ends, for its sparks. */
export const TIPS = CABLES.map((c) => hang(c, 1));

/** This office's floor with its walls gone: as much of it as held together, sailing as a boat. */
export async function buildRaft() {
  await loadPropManifest();
  await preloadProps(PROPS);
  const random = seeded(1111);
  const group = new THREE.Group();
  const mine = new Set<{ dispose(): void }>();
  const own = <T extends { dispose(): void }>(thing: T) => (mine.add(thing), thing);
  const paint = own(toonUnique('#ffffff', 'paint'));
  paint.vertexColors = true;
  const lampMaterial = own(new THREE.MeshBasicMaterial({ vertexColors: true }));
  lampMaterial.color.setScalar(1.7);

  const put = async (name: PropName, spots: readonly Spot3[]) => {
    await breathe();
    const { solid, lamp } = bake(name);
    for (const [geometry, material] of [
      [solid, paint],
      [lamp, lampMaterial],
    ] as const) {
      if (!geometry) continue;
      const mesh = own(new THREE.InstancedMesh(own(geometry), material, spots.length));
      for (const [i, spot] of spots.entries()) mesh.setMatrixAt(i, at(spot));
      mesh.receiveShadow = material === paint;
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
  };

  const desks = PODS.flatMap(({ x, z }) =>
    [
      [-0.55, Math.PI],
      [0.55, 0],
    ].flatMap(([dz, turn]) => [-1.1, 1.1].map((dx) => ({ x: x + dx, z: z + dz, turn }))),
  );
  const beside = (d: (typeof desks)[number], forward: number, y = 0, extra = 0) => ({ x: d.x + Math.sin(d.turn) * forward, z: d.z + Math.cos(d.turn) * forward, y, turn: d.turn + extra });
  await put('workbench', desks);
  // Nobody is sitting in some of these, so they have rolled where the deck took them.
  await put(
    'task-chair',
    desks.map((d, i) => beside(d, EMPTY(i) ? 1.15 : 0.92, 0, EMPTY(i) ? 1.1 : 0)),
  );
  await put(
    'macbook-base',
    desks.map((d) => ({ ...beside(d, DESK_LAPTOP.z, DESK_SIZE.height), size: DESK_LAPTOP.scale })),
  );
  await put('jukebox', [{ x: 4.9, z: -11, turn: Math.PI, size: 1.25 }]);
  await put('lounge-sofa', [{ ...SOFA }]);
  await put('lounge-table', [{ x: 4.9, z: -6.7, size: 0.8 }]);
  await put('lounge-beanbag', [
    { x: -8.4, z: 6.4, turn: 0.7 },
    { x: -1.4, z: -9.6, turn: 2.4 },
  ]);
  await put('merge-gong', [{ x: 7.2, z: 9.7 }]);
  await put('rooftop-planter', [
    { x: -6, z: 10 },
    { x: -5.4, z: -8.6, turn: 1.05 },
  ]);
  await put('pr-crate', [
    { x: -8.7, z: 9.4, size: 4.2, turn: 0.1 },
    { x: -8.6, y: 0.84, z: 9.3, size: 3.4, turn: 0.5 },
    { x: 0, z: 6.75, size: 3.1 },
    { x: 8.9, z: 2.2, size: 3.6, turn: 0.3 },
  ]);
  await put('exit-door', [{ x: 9.7, z: -1.4, turn: Math.PI / 2 }]);

  const [lidWidth, lidHeight] = [1.065 * DESK_LAPTOP.scale * 0.76, 0.635 * DESK_LAPTOP.scale * 0.76];
  const shell = own(painting(new THREE.BoxGeometry(lidWidth, lidHeight, 0.018).translate(0, lidHeight / 2, 0), new THREE.Color('#2c2c30')));
  const face = own(new THREE.PlaneGeometry(lidWidth * 0.965, lidHeight * 0.94).translate(0, lidHeight / 2, 0.0105));
  const mark = own(
    glyphFlat(0.2, 4)
      .rotateY(Math.PI)
      .translate(0, lidHeight / 2, -0.0105),
  );
  const screen = own(
    painted(1024, 640, (c) => {
      c.fillStyle = '#060607';
      c.fillRect(0, 0, 1024, 640);
      c.font = `500 40px ${MONO}`;
      const lines: [string, string][] = [
        ['#ee6018', '> remove the walls'],
        ['#8c8c8c', ''],
        ['#eeeeee', '● Edit  office.ts'],
        ['#e4586a', '  − 4 walls'],
        ['#e4586a', '  − 1 ceiling'],
        ['#5fd08a', '  + 1 sky'],
        ['#8c8c8c', ''],
        ['#eeeeee', '● All tests pass.'],
        ['#eeeeee', '● The floor is a boat now.'],
        ['#8c8c8c', ''],
        ['#ee6018', '> ship it█'],
      ];
      for (const [i, [color, text]] of lines.entries()) {
        c.fillStyle = color;
        c.fillText(text, 56, 84 + i * 51);
      }
    }),
  );
  const lids = [
    [shell, paint],
    [face, own(new THREE.MeshBasicMaterial({ map: screen, color: new THREE.Color(1.35, 1.35, 1.35) }))],
    [mark, own(new THREE.MeshBasicMaterial({ color: '#ff6a1c' }))],
  ] as const;
  for (const [geometry, material] of lids) {
    const mesh = own(new THREE.InstancedMesh(geometry, material, desks.length));
    const lean = new THREE.Matrix4().makeRotationX(-0.16);
    for (const [i, d] of desks.entries()) mesh.setMatrixAt(i, at(beside(d, -0.38, DESK_SIZE.height + 0.05)).multiply(lean));
    mesh.computeBoundingSphere();
    group.add(mesh);
  }

  await breathe();
  // The slab broke where the walls stood.
  const [w, d] = [20, 26];
  const edge: [number, number, number, number][] = [];
  for (const side of SIDES) {
    const count = Math.round(side.length / 0.8);
    for (let i = 0; i < count; i++) {
      const k = (i + (i ? (random() - 0.5) * 0.7 : 0)) / count;
      const out = i ? 0.12 + random() ** 2 * 0.95 : 0.2;
      edge.push([side.ax + (side.bx - side.ax) * k + side.nx * out, side.az + (side.bz - side.az) * k + side.nz * out, side.nx, side.nz]);
    }
  }
  const outline = (inset: number, rough: number) => {
    const shape = new THREE.Shape();
    for (const [i, [x, z, nx, nz]] of edge.entries()) {
      const k = inset + (i % 3) * rough;
      if (i) shape.lineTo(x - nx * k, z - nz * k);
      else shape.moveTo(x - nx * k, z - nz * k);
    }
    return shape;
  };
  const layer = (shape: THREE.Shape, top: number, depth: number, color: string) => painting(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, top, 0), new THREE.Color(color));
  const rubble = [layer(outline(0, 0), -0.012, 0.09, '#8f8a83'), layer(outline(0.08, 0.16), -0.1, 0.42, '#a99a86'), layer(outline(0.5, 0.05), -0.5, 0.1, '#55504e')];
  for (const x of [-8, -4, 0, 4, 8]) {
    const from = Math.abs(x) > 4 ? -5 - (Math.abs(x) - 4) / 0.6 : -14.4;
    rubble.push(painting(new THREE.BoxGeometry(0.2, 0.42, 10.4 - from).translate(x, -0.8, (10.4 + from) / 2), new THREE.Color('#6d4a3a')));
  }
  for (const z of [-9, 0, 9]) rubble.push(painting(new THREE.BoxGeometry(beam(z) * 2 - 1, 0.3, 0.16).translate(0, -0.74, z), new THREE.Color('#7a5244')));
  for (const [z, color] of [
    [-6.5, '#3f7f7c'],
    [6.4, '#b0523a'],
  ] as const)
    rubble.push(painting(new THREE.CylinderGeometry(0.4, 0.4, beam(z) * 2 - 2.6, 20).rotateZ(Math.PI / 2).translate(0, -1.2, z), new THREE.Color(color)));

  await breathe();
  // What is left of the ceiling below: tiles still in their grid, tiles hanging by a corner, lights still on.
  const [tile, bar] = [new THREE.Color('#a39a88'), new THREE.Color('#77706a')];
  const troffers: Spot3[] = [];
  for (let x = -9; x <= 9; x += 1.5)
    for (let z = -13; z <= 10; z += 1.5) {
      if (Math.abs(x) + 1 > Math.min(beam(z - 0.75), beam(z))) continue;
      const fate = random();
      if (fate > 0.7) continue;
      for (const s of [-0.75, 0.75]) rubble.push(painting(new THREE.BoxGeometry(1.5, 0.06, 0.05).translate(x, -1.78, z + s), bar), painting(new THREE.BoxGeometry(0.05, 0.06, 1.5).translate(x + s, -1.78, z), bar));
      const panel = new THREE.BoxGeometry(1.42, 0.05, 1.42);
      if (fate < 0.12) troffers.push({ x, y: -1.8, z });
      else if (fate < 0.24)
        rubble.push(
          painting(
            panel
              .translate(0, 0, 0.71)
              .rotateX(0.7 + random() * 0.8)
              .translate(x, -1.78, z - 0.71),
            tile,
          ),
        );
      else rubble.push(painting(panel.translate(x, -1.77, z), tile.clone().multiplyScalar(0.75 + random() * 0.3)));
    }
  const troffer = own(new THREE.InstancedMesh(own(new THREE.BoxGeometry(1.3, 0.05, 0.5)), own(new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffdca6').multiplyScalar(1.7) })), troffers.length));
  for (const [i, spot] of troffers.entries()) troffer.setMatrixAt(i, at(spot));
  group.add(troffer);
  await breathe();
  const steel = new THREE.Color('#7a4a34');
  const wire = ['#ee6018', '#26262a', '#3f6fae', '#d9d2c4'].map((c) => new THREE.Color(c));
  for (const [i, [x, z, nx, nz]] of edge.entries()) {
    if (random() < 0.55) {
      const length = 0.35 + random() * 0.6;
      const rod = new THREE.CylinderGeometry(0.013, 0.013, length, 5).translate(0, length / 2, 0);
      rod.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(nx + (random() - 0.5) * 0.5, (random() - 0.6) * 0.8, nz + (random() - 0.5) * 0.5).normalize()));
      rubble.push(painting(rod.translate(x - nx * 0.25, -0.28, z - nz * 0.25), steel));
    }
    if (random() > 0.17) continue;
    const root = { x: x - nx * 0.15, z: z - nz * 0.15, nx, nz, drop: 0.8 + random() * 2.2 };
    const points = [0, 0.35, 0.7, 1].map((k) => hang(root, k));
    rubble.push(painting(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 14, 0.03, 5), wire[i % wire.length]));
  }
  for (const [i, cable] of CABLES.entries()) {
    rubble.push(painting(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([0, 0.25, 0.5, 0.75, 1].map((k) => hang(cable, k))), 22, 0.055, 7), wire[i % 2 ? 2 : 0]));
    rubble.push(painting(new THREE.BoxGeometry(0.16, 0.26, 0.12).translate(...TIPS[i].toArray()), wire[3]));
  }
  // Skirting survives in lengths, still in the office's orange.
  const trim = new THREE.Color('#b8420d');
  for (const [side, from, to] of [
    [1, 0.1, 0.75],
    [2, 0.02, 0.18],
    [2, 0.36, 0.9],
    [3, 0.05, 0.3],
    [4, 0.5, 0.96],
    [5, 0.15, 0.9],
  ]) {
    const s = SIDES[side];
    const middle = (from + to) / 2;
    const strip = new THREE.BoxGeometry(s.length * (to - from), 0.2, 0.07).rotateY(Math.atan2(s.nx, s.nz)).translate(s.ax + (s.bx - s.ax) * middle, 0.1, s.az + (s.bz - s.az) * middle);
    rubble.push(painting(strip, trim));
  }
  // Only the fire exit is still standing.
  const frame = new THREE.Color('#d8d1c4');
  for (const z of [-2.1, -0.7]) rubble.push(painting(new THREE.BoxGeometry(0.16, 2.5, 0.1).translate(9.7, 1.25, z), frame));
  rubble.push(painting(new THREE.BoxGeometry(0.16, 0.12, 1.5).translate(9.7, 2.5, -1.4), frame));
  await breathe();
  const deck = new THREE.Mesh(own(mergeGeometries(rubble)!), paint);
  deck.castShadow = deck.receiveShadow = true;
  const top = own(new THREE.ShapeGeometry(outline(0.02, 0)).rotateX(Math.PI / 2));
  const uv = top.getAttribute('uv');
  const spot = top.getAttribute('position');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, spot.getX(i) / w + 0.5, spot.getZ(i) / d + 0.5);
  await breathe();
  const floorMap = own(floorTexture());
  const stone = own(terrazzo(floorMap));
  own(stone.normalMap!);
  own(stone.aoMap!);
  stone.side = THREE.DoubleSide;
  // A shape turned face down keeps its old winding, so point its normals up by hand.
  const normals = top.getAttribute('normal');
  for (let i = 0; i < normals.count; i++) normals.setXYZ(i, 0, 1, 0);
  top.setIndex([...top.index!.array].reverse());
  const floor = new THREE.Mesh(top, stone);
  floor.receiveShadow = true;
  const exit = textPlane('EXIT', { bg: '#0f6b3a', color: '#ffffff', size: 64, border: '#ffffff' });
  exit.position.set(9.59, 2.86, -1.4);
  exit.rotation.y = -Math.PI / 2;
  const exitBack = exit.clone();
  exitBack.position.x = 9.81;
  exitBack.rotation.y = Math.PI / 2;
  await breathe();
  const area = { x: -10, z: -15, width: w, depth: d };
  const coat = own(top.clone());
  const spread = coat.getAttribute('uv');
  for (let i = 0; i < spread.count; i++) spread.setXY(i, (spot.getX(i) - area.x) / area.width, 1 - (spot.getZ(i) - area.z) / area.depth);
  const planks = new THREE.Mesh(
    coat,
    own(new THREE.MeshStandardMaterial({ map: own(paintDeck(PLAN, area, beam)), roughness: 0.7, envMapIntensity: 0.35, transparent: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })),
  );
  planks.position.y = 0.006;
  planks.receiveShadow = true;
  group.add(deck, floor, planks, exit, exitBack);

  await breathe();
  // Plain blocks throw the furniture's shadows; the real models would double its cost.
  const block = own(new THREE.BoxGeometry(1, 1, 1));
  const unseen = own(new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  const boxes: [number, number, number, number, number, number][] = [
    ...desks.map((k): [number, number, number, number, number, number] => [k.x, 0.76, k.z, 2.1, 0.05, 1]),
    ...desks.map((k): [number, number, number, number, number, number] => [k.x + Math.sin(k.turn), 0.72, k.z + Math.cos(k.turn), 0.5, 0.55, 0.4]),
    [4.9, 1.1, -11, 1.6, 2.3, 0.9],
    [4.9, 0.5, -8.4, 4.2, 0.8, 1],
    [7.2, 1.3, 9.7, 1.9, 2.2, 0.15],
    [-8.7, 0.8, 9.4, 1, 1.5, 1],
    [9.7, 1.25, -1.4, 0.1, 2.5, 1.4],
  ];
  const casters = own(new THREE.InstancedMesh(block, unseen, boxes.length));
  for (const [i, [x, y, z, sx, sy, sz]] of boxes.entries()) casters.setMatrixAt(i, new THREE.Matrix4().makeScale(sx, sy, sz).setPosition(x, y, z));
  casters.castShadow = true;
  group.add(casters);

  // Four walls, falling open like a gift box, with the office's own windows and stripe.
  const walls = [
    [0, -1, 8, -15],
    [0, 1, 20, 11],
    [-1, 0, 16, 10],
    [1, 0, 16, 10],
  ].map(([nx, nz, length, out]) => {
    const height = 6.8;
    const bits = [
      painting(new THREE.BoxGeometry(length, 1.3, 0.25).translate(0, 0.65, 0), new THREE.Color('#98928a')),
      painting(new THREE.BoxGeometry(length, 1.9, 0.25).translate(0, height - 0.95, 0), new THREE.Color('#98928a')),
      painting(new THREE.BoxGeometry(length, 0.16, 0.3).translate(0, 0.08, 0), trim),
    ];
    const bays = Math.round(length / 4.5);
    for (let i = 0; i <= bays; i++) bits.push(painting(new THREE.BoxGeometry(i % bays ? 0.7 : 1.2, height, 0.25).translate((i / bays - 0.5) * (length - 1.2), height / 2, 0), new THREE.Color('#8d8780')));
    for (let i = 0; i < bays; i++) bits.push(painting(new THREE.BoxGeometry(length / bays, 0.07, 0.12).translate(((i + 0.5) / bays - 0.5) * (length - 1.2), 3.1, 0), new THREE.Color('#2a2a2e')));
    const mesh = new THREE.Mesh(own(mergeGeometries(bits)!), paint);
    mesh.castShadow = true;
    const hinge = new THREE.Group();
    hinge.position.set(nx * out, 0, nx ? 3 : out);
    hinge.rotation.y = Math.atan2(nx, nz);
    hinge.add(mesh);
    return { hinge, mesh, home: hinge.position.clone(), nx, nz };
  });
  const wreck = new THREE.Group();
  wreck.add(...walls.map((wall) => wall.hinge));

  const sheets = 170;
  const letter = own(new THREE.PlaneGeometry(0.21, 0.297, 1, 4));
  const curl = letter.getAttribute('position');
  for (let i = 0; i < curl.count; i++) curl.setZ(i, 0.05 * Math.cos(curl.getY(i) * 9));
  letter.computeVertexNormals();
  const paper = own(new THREE.InstancedMesh(letter, own(new THREE.MeshLambertMaterial({ color: '#fff6e4', side: THREE.DoubleSide })), sheets));
  paper.frustumCulled = false;
  const origins = Array.from({ length: sheets }, () => ({ desk: desks[Math.floor(random() * desks.length)], phase: random(), spread: random() - 0.5, lift: random(), spin: random() * 6.28, rate: 0.6 + random() }));
  group.add(paper);
  const pose = new THREE.Object3D();

  return {
    group,
    wreck,
    desks,
    /** `flow` is seconds of sailing; it slows when the raft does, and the paper hangs with it. */
    update(flow: number, since: number) {
      for (const [i, sheet] of origins.entries()) {
        const age = (flow * 0.13 * sheet.rate + sheet.phase) % 1;
        const away = age * age;
        pose.position.set(sheet.desk.x + sheet.spread * (1 + away * 26) + Math.sin(age * 9 + sheet.spin) * 0.7 * age, 0.95 + Math.sin(age * 5) * 1.6 * sheet.lift + age * 3.4 * sheet.lift, sheet.desk.z + away * 64);
        pose.rotation.set(sheet.spin + age * 13 * sheet.rate, age * 7 + sheet.spin, Math.sin(age * 11 + sheet.spin) * 1.1);
        pose.scale.setScalar(Math.min(1, age * 14) * Math.min(1, (1 - age) * 8));
        pose.updateMatrix();
        paper.setMatrixAt(i, pose.matrix);
      }
      paper.instanceMatrix.needsUpdate = true;
      wreck.visible = since < 7;
      for (const [i, wall] of walls.entries()) {
        // They fall from the hinge; once level the hinge goes, and the slab sails off with a slow tumble.
        const fall = Math.max(0, since + 0.4);
        const free = Math.max(0, since - 0.45 - 0.06 * i);
        wall.mesh.rotation.x = Math.min(1.62, 0.42 + 0.35 * fall + 1.15 * fall * fall) + 0.1 * free * free * (1 + 0.3 * i);
        wall.hinge.position.set(wall.home.x + wall.nx * free * 3.4, -1.7 * free * free, wall.home.z + wall.nz * free * 2.2 + free * free * 1.4);
        wall.hinge.rotation.z = 0.06 * free * free * (i % 2 ? 1 : -1);
      }
    },
    dispose() {
      exit.material.map?.dispose();
      exit.material.dispose();
      exit.geometry.dispose();
      for (const thing of mine) thing.dispose();
      group.removeFromParent();
    },
  };
}
export type Raft = Awaited<ReturnType<typeof buildRaft>>;
