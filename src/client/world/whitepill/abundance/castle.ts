import * as THREE from 'three';
import type { Cue } from '../score';
import { clamp01, mix, painted as canvas, pop, seeded, thud } from '../stage/kit';
import { Assembly, type Piece, place } from './assembly';
import { painted, type PaintBox } from './paint';
import { type Stance, Troupe } from './troupe';

/** Length of the build on the castle's own clock. One unit is one beat, and a course lands on each half. */
export const CASTLE_BEATS = 7;
const TOP = 17;
const COURSE = 0.47;
const HILL = 3;
const landsAt = (y: number) => 1 + Math.floor(clamp01(y / TOP) * 10.99) / 2;

const { PI, sin, cos, hypot, abs, max, round } = Math;
const smooth = THREE.MathUtils.smoothstep;

/** The motte: a squarish plateau, a moat round it and a slope down to the wheat. */
function hill(x: number, z: number) {
  const r = (x ** 4 + z ** 4) ** 0.25;
  const far = hypot(x, z);
  const moat = smooth(r, 9, 9.7) * (1 - smooth(r, 11.6, 12.3));
  return HILL * (1 - smooth(far, 15.5, 30)) - 1.7 * moat - 0.35 * smooth(far, 27, 31);
}

function motte(): THREE.BufferGeometry {
  const rings = 74;
  const spokes = 120;
  const position: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= rings; j++)
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * PI * 2;
      const r = 0.2 + 31 * (j / rings) ** 0.9;
      const x = r * cos(a);
      const z = r * sin(a);
      position.push(x, hill(x, z) + 0.05 * sin(x * 1.7) * cos(z * 1.3), z);
      if (j < rings) {
        const a0 = j * spokes + i;
        const b0 = j * spokes + ((i + 1) % spokes);
        index.push(a0, b0, a0 + spokes, b0, b0 + spokes, a0 + spokes);
      }
    }
  const raw = new THREE.BufferGeometry();
  raw.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  raw.setIndex(index);
  raw.computeVertexNormals();
  const geometry = painted(raw, ['#8fa84a', 0.95, 0, 0, 0.85]);
  raw.dispose();
  const paint = geometry.attributes.aPaint;
  const grass = new THREE.Color('#7f9c3c');
  const straw = new THREE.Color('#cfa84e');
  const earth = new THREE.Color('#b58a55');
  const c = new THREE.Color();
  for (let i = 0; i < paint.count; i++) {
    const x = position[i * 3];
    const z = position[i * 3 + 2];
    const far = hypot(x, z);
    c.copy(grass).lerp(straw, smooth(far, 17, 29));
    const path = (1 - smooth(abs(x + 0.5 * sin(z * 0.4)), 1.5, 2.3)) * smooth(z, 6, 7);
    c.lerp(earth, max(path, 0.7 * smooth((x ** 4 + z ** 4) ** 0.25, 8.9, 9.3) * (1 - smooth((x ** 4 + z ** 4) ** 0.25, 11.8, 12.4))));
    paint.setXYZ(i, c.r, c.g, c.b);
  }
  return geometry;
}

const BUILDERS: { at: readonly [number, number, number]; yaw: number; job: 'hoist' | 'conduct' | 'cheer' | 'ride' }[] = [
  { at: [-2.4, HILL, 13.6], yaw: PI * 0.86, job: 'conduct' },
  { at: [2.4, HILL, 13.6], yaw: -PI * 0.86, job: 'conduct' },
  { at: [-1.75, HILL, 8.3], yaw: 0.15, job: 'cheer' },
  { at: [1.75, HILL, 8.3], yaw: -0.15, job: 'cheer' },
  { at: [-5.0, HILL + 2.26, 7.95], yaw: 0.2, job: 'hoist' },
  { at: [-7.4, HILL + 2.26, 7.95], yaw: -0.1, job: 'hoist' },
  { at: [5.0, HILL + 2.26, 7.95], yaw: -0.2, job: 'hoist' },
  { at: [7.4, HILL + 2.26, 7.95], yaw: 0.1, job: 'hoist' },
  { at: [-5.7, HILL + 4.46, 7.95], yaw: 0.25, job: 'cheer' },
  { at: [-8.0, HILL + 4.46, 7.95], yaw: 0.35, job: 'hoist' },
  { at: [5.7, HILL + 4.46, 7.95], yaw: -0.25, job: 'cheer' },
  { at: [8.0, HILL + 4.46, 7.95], yaw: -0.35, job: 'hoist' },
  { at: [-1.1, HILL + 4.75, 5.75], yaw: 0, job: 'cheer' },
  { at: [1.1, HILL + 4.75, 5.75], yaw: 0, job: 'cheer' },
  { at: [-1.3, HILL + 11.3, 0.7], yaw: 0.1, job: 'cheer' },
  { at: [1.3, HILL + 11.3, 0.7], yaw: -0.1, job: 'cheer' },
  { at: [-6.4, HILL, 13.2], yaw: PI * 0.75, job: 'hoist' },
  { at: [6.4, HILL, 13.2], yaw: -PI * 0.75, job: 'hoist' },
  { at: [-11, HILL + 9, 8.5], yaw: 0.6, job: 'ride' },
  { at: [11, HILL + 11, 8], yaw: -0.6, job: 'ride' },
];

export type CastleShow = {
  /** Crowns falling onto every droid, 0 in the air to 1 on. */
  crowned?: number;
  /** Everyone bows to everyone, 0 to 1. */
  bow?: number;
};

export async function buildCastle(box: PaintBox, colors: readonly string[]) {
  const model = await box.model('abundance-castle');
  const group = new THREE.Group();
  group.name = 'Castle';
  const random = seeded(53);
  const blocks = new Assembly(box, 'CastleBlocks', 1.5);
  blocks.group.position.y = HILL;
  const beat = { value: 0 };
  const stones: Piece[][] = [[], [], []];
  const drawers: Piece[] = [];
  const open: Piece[] = [];
  const tabs: Piece[] = [];
  const racks: Piece[] = [];
  const pins: Piece[] = [];
  const flags: Piece[] = [];
  const windows: Piece[] = [];
  const cream = ['#ffffff', '#fbf3e4', '#fff8ea', '#f3e6cd', '#fff1da', '#efe3d2'];

  const away = (x: number, z: number) => {
    const a = Math.atan2(z, x) + (random() - 0.5) * 1.6;
    const r = 11 + random() * 14;
    return new THREE.Vector3(cos(a) * r, 4 + random() * 13, abs(sin(a)) * r * 0.7 + 2);
  };
  const stone = (x: number, y: number, z: number, ry: number, width: number, deep = 1) => {
    stones[Math.floor(random() * 3)].push({
      at: place(x, y + COURSE / 2, z, ry + (random() < 0.5 ? PI : 0), [width / 0.97, 1, deep]),
      lands: landsAt(y) - random() * 0.32,
      from: away(x, z),
      arc: 3 + random() * 4,
      tint: cream[Math.floor(random() * cream.length)],
    });
  };
  const wall = (x0: number, z0: number, x1: number, z1: number, base: number, courses: number, skip: (along: number, y: number) => boolean = () => false) => {
    const length = hypot(x1 - x0, z1 - z0);
    const ry = -Math.atan2(z1 - z0, x1 - x0);
    const n = round(length / 1.02);
    const w = length / n;
    for (let c = 0; c < courses; c++) {
      const y = base + c * COURSE;
      for (let i = 0; i < n + (c % 2); i++) {
        const half = c % 2 === 1 && (i === 0 || i === n);
        const middle = c % 2 ? (i === 0 ? w / 4 : i === n ? length - w / 4 : i * w) : (i + 0.5) * w;
        if (skip(middle - length / 2, y)) continue;
        const k = middle / length;
        stone(mix(x0, x1, k), y, mix(z0, z1, k), ry, half ? w / 2 : w);
      }
    }
  };
  const drum = (cx: number, cz: number, r: number, base: number, courses: number, flare = 0) => {
    for (let c = 0; c < courses; c++) {
      const rr = r + (c >= courses - 2 ? flare : 0);
      const n = round((2 * PI * rr) / 0.98);
      for (let i = 0; i < n; i++) {
        const a = ((i + (c % 2) / 2) / n) * PI * 2;
        stone(cx + sin(a) * (rr - 0.26), base + c * COURSE, cz + cos(a) * (rr - 0.26), a, (2 * PI * rr) / n);
      }
    }
  };
  const cone = (cx: number, cz: number, r: number, base: number, height: number, tints: readonly string[], land: number) => {
    const slope = hypot(r, height);
    const rows = round(slope / 0.38);
    for (let j = 0; j < rows; j++) {
      const f = j / rows;
      const rr = r * (1 - f) + 0.04;
      const n = max(5, round((2 * PI * rr) / 0.47));
      for (let i = 0; i < n; i++) {
        const a = ((i + (j % 2) / 2) / n) * PI * 2;
        const gold = random() < 0.035;
        tabs.push({
          at: place(cx + sin(a) * rr, base + height * f + 0.12, cz + cos(a) * rr, a, [(2 * PI * rr) / n / 0.55, 1, 1], -Math.atan2(r, height) + 0.07),
          lands: land + f * 0.45 - random() * 0.1,
          from: away(cx, cz).multiplyScalar(0.8),
          arc: 5,
          tint: gold ? '#ffc861' : tints[Math.floor(random() * tints.length)],
        });
      }
    }
    pins.push({ at: place(cx, base + height + 0.02, cz, 0, 0.9), lands: land + 0.7, from: new THREE.Vector3(0, 9, 0) });
  };
  const blue = ['#2360b4', '#2b70c8', '#1c4f98', '#3079cd'];
  const red = ['#c71d22', '#d9302c', '#ae151c', '#e2463a'];
  const merlon = (x: number, y: number, z: number, ry: number, scale = 1) => racks.push({ at: place(x, y + 0.5 * scale, z, ry, scale), lands: landsAt(y) + 0.5 - random() * 0.2, from: away(x, z), arc: 4 });

  // Curtain wall with a gap for the gate.
  wall(-6.3, 6, 6.3, 6, 0, 10, (x, y) => abs(x) < 1.95 && y < 4.2);
  wall(-7, 5, -7, -6, 0, 10);
  wall(7, -6, 7, 5, 0, 10);
  wall(6.3, -7, -6.3, -7, 0, 10);
  for (let i = -3; i <= 3; i++) if (abs(i) !== 2) merlon(i * 1.42, 4.7, 6.1, 0);
  for (const x of [-7, 7]) for (let i = 0; i < 6; i++) merlon(x, 4.7, 3.6 - i * 1.7, x > 0 ? PI / 2 : -PI / 2);
  for (let i = -3; i <= 3; i++) merlon(i * 1.7, 4.7, -7.1, PI);
  // Filing-cabinet towers.
  for (const [cx, cz] of [
    [-7.1, 6],
    [7.1, 6],
    [-7.1, -7],
    [7.1, -7],
  ] as const) {
    for (let c = 0; c < 13; c++)
      for (const [dx, dz] of [
        [-0.54, 0.54],
        [0.54, 0.54],
        [-0.54, -0.54],
        [0.54, -0.54],
      ] as const) {
        const front = dz > 0 && cz > 0;
        const ry = front ? 0 : dz < 0 && cz < 0 ? PI : dx > 0 ? PI / 2 : -PI / 2;
        const y = c * 0.7;
        const piece = { at: place(cx + dx, y + 0.35, cz + dz, ry), lands: landsAt(y) - random() * 0.25, from: away(cx, cz), arc: 4, tint: ['#ffffff', '#fbf3e2', '#eee0c2'][c % 3] };
        drawers.push(piece);
        if (front && c > 5 && random() < 0.2) open.push({ ...piece, lands: 6.4 + random() * 0.4, from: new THREE.Vector3(0, 0, -1.05), arc: 0, tint: undefined });
      }
    cone(cx, cz, 1.95, 9.05, 3.5, blue, 5);
  }
  // Gate towers and keep.
  for (const x of [-3.05, 3.05]) {
    drum(x, 6.5, 1.2, 0, 17, 0.2);
    cone(x, 6.5, 1.72, 8.05, 3.1, red, 5);
  }
  wall(-3, 1.4, 3, 1.4, 0, 23);
  wall(-3, -4.4, -3, 1.4, 0, 23);
  wall(3, 1.4, 3, -4.4, 0, 23);
  wall(3, -4.4, -3, -4.4, 0, 23);
  for (const i of [-1.05, 0, 1.05]) merlon(i, 10.81, 1.45, 0, 0.92);
  for (const z of [0, -1.5, -3]) for (const x of [-3, 3]) merlon(x, 10.81, z, x > 0 ? PI / 2 : -PI / 2, 0.92);
  const bottles: Piece[] = [];
  for (const x of [-3, 3]) {
    drum(x, 1.4, 0.86, 7.05, 11, 0.14);
    drum(x, -4.4, 0.86, 7.05, 11, 0.14);
    bottles.push({ at: place(x, 12.75, 1.4, 0, 1), lands: 5.5, from: new THREE.Vector3(x * 2, 12, 5), arc: 3 });
    cone(x, -4.4, 1.25, 12.1, 2.4, blue, 5.2);
  }
  drum(0, -1.5, 1.62, 10.6, 11, 0.24);
  cone(0, -1.5, 2.25, 15.75, 4.7, red, 5.5);

  for (const [x, y, z, s] of [
    [0, 7.3, 1.75, 1.7],
    [-3.05, 5.6, 7.62, 0.62],
    [3.05, 5.6, 7.62, 0.62],
    [0, 13, 0.16, 0.8],
    [-1.75, 9.4, 1.72, 0.62],
    [1.75, 9.4, 1.72, 0.62],
  ] as const)
    windows.push({ at: place(x, y, z, 0, s), lands: landsAt(y) + 0.5, from: new THREE.Vector3(x, 3, 14), arc: 2 });
  for (const [x, y, z, s] of [
    [0, 21, -1.5, 1.5],
    [-7.1, 13, 6, 1.05],
    [7.1, 13, 6, 1.05],
    [-3.05, 11.6, 6.5, 0.85],
    [3.05, 11.6, 6.5, 0.85],
    [-7.1, 13, -7, 1],
    [7.1, 13, -7, 1],
  ] as const)
    flags.push({ at: place(x, y, z, 0, s), lands: 6.5 - random() * 0.2, from: new THREE.Vector3(0, 0, 0) });

  stones.forEach((list, i) => blocks.add(model.part(`Stone${i}`).geometry, list, random, undefined, 'box'));
  blocks.add(model.part('Drawer').geometry, drawers, random, undefined, 'box');
  blocks.add(model.part('Open').geometry, open, random);
  blocks.add(model.part('Tab').geometry, tabs, random, undefined, 'box');
  blocks.add(model.part('Rack').geometry, racks, random, undefined, 'box');
  blocks.add(model.part('Pin').geometry, pins, random);
  blocks.add(model.part('Arch').geometry, [{ at: place(0, 0, 6.3), lands: 2.5, from: new THREE.Vector3(0, 9, 14), arc: 2 }], random);
  blocks.add(model.part('Window').geometry, windows, random);
  blocks.add(model.part('Pane').geometry, windows, random);
  blocks.add(model.part('CoolerTap').geometry, bottles, random);
  const bottle = blocks.dress(new THREE.MeshPhysicalMaterial({ color: '#46aef0', roughness: 0.06, envMap: box.room.texture, envMapIntensity: 1.5, transparent: true, opacity: 0.72, clearcoat: 1 }), undefined, 'bottle');
  blocks.add(model.part('Cooler', 'Water').geometry, bottles, random, bottle);

  const leds = blocks.dress(
    new THREE.MeshBasicMaterial({ color: '#fff' }),
    (shader) => {
      shader.uniforms.uBeat = beat;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uBeat; varying vec3 vLed;').replace(
        '#include <project_vertex>',
        `vec3 cell = floor(vec3(position.xy * 19.0, instanceMatrix[3].x * 7.0 + instanceMatrix[3].z * 3.0));
          float seed = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          float on = step(0.45, fract(seed * 7.0 + floor(uBeat * 2.0 + seed) * 0.37));
          vLed = mix(vec3(0.25, 2.2, 1.0), seed > 0.72 ? vec3(2.6, 0.9, 0.12) : vec3(0.3, 1.5, 2.4), step(0.4, seed)) * (0.12 + on);
          #include <project_vertex>`,
      );
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vLed;').replace('#include <color_fragment>', 'diffuseColor.rgb = vLed;');
    },
    'led',
  );
  blocks.add(model.part('RackLeds', 'Led').geometry, racks, random, leds, false);

  const heraldry = canvas(512, 320, (c) => {
    c.fillStyle = '#d3222a';
    c.fillRect(0, 0, 512, 320);
    c.strokeStyle = '#ffc861';
    c.lineWidth = 20;
    c.strokeRect(16, 16, 480, 288);
    c.translate(250, 160);
    c.rotate(-0.5);
    c.fillStyle = '#fff8ea';
    c.beginPath();
    c.roundRect(-108, -46, 216, 92, 46);
    c.fill();
    c.fillStyle = '#e6d3ae';
    c.fillRect(-4, -46, 7, 92);
  });
  const cloth = blocks.dress(
    new THREE.MeshStandardMaterial({ map: heraldry, roughness: 0.85, side: THREE.DoubleSide, envMap: box.room.texture, envMapIntensity: 0.5 }),
    (shader) => {
      shader.uniforms.uBeat = beat;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uBeat;')
        .replace(
          'objectNormal = turn',
          'float reach = position.x; float wave = 3.1 * reach - uBeat * 2.6 + instanceMatrix[3].x;\ntransformed.z += 0.16 * reach * sin(wave); transformed.y += 0.05 * reach * cos(wave * 0.7) - 0.05 * reach * reach;\nobjectNormal = normalize(vec3(-0.5 * reach * cos(wave), 0.0, 1.0));\nobjectNormal = turn',
        );
    },
    'cloth',
  );
  const flag = new THREE.PlaneGeometry(1.7, 1.05, 18, 4).translate(0.85, 0.55, 0);
  blocks.add(flag, flags, random, cloth);
  flag.dispose();
  const banner = new THREE.PlaneGeometry(2.9, 0.95, 24, 4).translate(1.45, 0, 0).rotateZ(-PI / 2);
  // Banners hang from the keep on the same cloth, turned a quarter.
  const hangings: Piece[] = [-1.95, 1.95].map((x) => ({ at: place(x, 8.9, 1.86, 0, 1), lands: 6.5, from: new THREE.Vector3(0, 6, 0) }));
  const still = blocks.dress(new THREE.MeshStandardMaterial({ map: heraldry, roughness: 0.85, side: THREE.DoubleSide, envMap: box.room.texture, envMapIntensity: 0.5 }), undefined, 'banner');
  blocks.add(banner, hangings, random, still);
  banner.dispose();

  // Scaffold: pencils for poles, rulers for planks.
  const pencils: Piece[] = [];
  const rulers: Piece[] = [];
  for (const side of [-1, 1]) {
    for (const x of [4.3, 6.55, 8.8]) for (const z of [7.62, 8.42]) pencils.push({ at: place(side * x, 0.4, z, random() * 3, [1, 1.1, 1]), lands: 0.5 + random() * 0.4, from: new THREE.Vector3(side * 5, 8, 9), arc: 2 });
    pencils.push({ at: place(side * 4.35, 0.35, 8.52, 0, [0.9, 0.96, 0.9], 0, -side * 0.98), lands: 1, from: new THREE.Vector3(side * 6, 6, 9) });
    for (const y of [2.2, 4.4]) rulers.push({ at: place(side * 6.55, y, 8.02, side > 0 ? 0 : 0, [1.62, 1, 1.75]), lands: y / 4 + 0.5, from: new THREE.Vector3(side * 9, 7, 8), arc: 2 });
  }
  blocks.add(model.part('Pencil').geometry, pencils, random);
  blocks.add(model.part('Ruler').geometry, rulers, random);
  blocks.add(model.part('RulerTicks').geometry, rulers, random, undefined, false);
  blocks.add(
    model.part('Mug').geometry,
    [
      [-2.1, 12.9],
      [2.1, 12.9],
      [-8.8, 12.7],
      [8.8, 12.7],
      [-4.4, 13.3],
      [4.4, 13.3],
    ].map(([x, z]) => ({ at: place(x, 0, z, random() * 6, 0.82), lands: 3 + random(), from: new THREE.Vector3(x, 6, 5) })),
    random,
    undefined,
    'box',
  );

  // The stapler is a hinged mechanism, so it stays as real nodes.
  const gate = new THREE.Group();
  gate.position.set(0, HILL, 7.0);
  gate.scale.setScalar(1.12);
  const jaw = model.node('StaplerBase');
  const arm = model.node('StaplerArm');
  const portcullis = model.node('Portcullis');
  portcullis.position.z -= 0.55;
  gate.add(jaw, arm, portcullis);
  const lacquer = box.paint(undefined, true);
  model.part('StaplerArm').material = model.part('StaplerBase').material = lacquer;

  const earth = new THREE.Mesh(motte(), box.paint());
  earth.receiveShadow = true;
  const moat = new THREE.Mesh(
    new THREE.RingGeometry(8.6, 13.4, 96, 1).rotateX(-PI / 2),
    new THREE.MeshPhysicalMaterial({ color: '#2f8fc0', roughness: 0.08, envMap: box.room.texture, envMapIntensity: 1.1, transparent: true, opacity: 0.88 }),
  );
  moat.position.y = HILL - 0.75;
  moat.receiveShadow = true;

  // A red carpet rolls out of the gate, over the bank and down to the wheat.
  const carpet = new THREE.PlaneGeometry(2.3, 1, 8, 90);
  const lay = carpet.attributes.position;
  for (let i = 0; i < lay.count; i++) {
    const x = lay.getX(i);
    const z = 13 + (0.5 - lay.getY(i)) * 16.5;
    lay.setXYZ(i, x, hill(x, z) + 0.1 + 0.012 * sin(z * 5), z);
  }
  carpet.computeVertexNormals();
  const runner = painted(carpet, ['#c9161f', 0.92, 0, 0, 0.3]);
  carpet.dispose();
  const trim = runner.attributes.aPaint;
  for (let i = 0; i < trim.count; i++) if (i % 9 === 0 || i % 9 === 8) trim.setXYZ(i, 1, 0.52, 0.09);
  const rug = new THREE.Mesh(runner, box.paint());
  rug.receiveShadow = true;
  // The light castle keeps the pair at the gate, two on the scaffold and the two riders, who must stay last.
  const cast = box.lite ? [2, 3, 8, 10, 18, 19].map((i) => BUILDERS[i]) : BUILDERS;
  const troupe = new Troupe(
    box,
    cast.map((_, i) => colors[i % colors.length]),
  );
  const crowns = new THREE.InstancedMesh(model.part('Crown').geometry, box.paint(), cast.length);
  crowns.frustumCulled = false;
  const steeds = new THREE.InstancedMesh(model.part('Stone1').geometry, box.paint(), 2);
  steeds.castShadow = true;
  steeds.frustumCulled = false;
  group.add(earth, moat, rug, blocks.group, gate, troupe.mesh, crowns, steeds);
  const m = new THREE.Matrix4();
  const lift = new THREE.Matrix4();

  return {
    group,
    /** Foot of the keep's hill. */
    hill: HILL,
    troupe,
    pose(k: number, cue: Cue, show: CastleShow = {}) {
      const build = k * CASTLE_BEATS;
      group.visible = k > 0;
      beat.value = cue.beat;
      blocks.build = build;
      const down = thud(clamp01((build - 3.6) / 0.9) * 1.8);
      jaw.rotation.x = -1.42 * (1 - down);
      jaw.scale.setScalar(pop(clamp01((build - 1.5) * 2)));
      arm.scale.setScalar(pop(clamp01((build - 2.5) * 2)));
      // The stapler bites once as it lands, then rests open.
      const bite = build > 4.4 ? Math.exp(-(((build - 4.75) / 0.16) ** 2)) : 0;
      arm.rotation.x = -0.52 + 0.6 * bite;
      portcullis.scale.setScalar(clamp01((build - 2.5) * 3));
      portcullis.position.y = 3.1 * thud(clamp01((build - 5) / 0.8) * 1.6);
      const crowned = show.crowned ?? 1;
      runner.setDrawRange(0, Math.floor(90 * smooth(crowned, 0.3, 1)) * 8 * 6);
      const bow = show.bow ?? 0;
      cast.forEach((who, i) => {
        const b = cue.beat + i * 0.07;
        const hit = Math.exp(-4 * (b - Math.floor(b)));
        const left = Math.floor(b) % 2 === 0;
        const swing = sin(b * PI);
        const busy = 1 - clamp01((build - 6) * 1.5);
        const riding = who.job === 'ride';
        const nod = 0.12 * hit;
        const thump = clamp01(1 - abs(crowned - 0.86) * 7) * 0.6;
        const work: Stance = { at: who.at, yaw: who.yaw };
        let armL: [number, number, number];
        let armR: [number, number, number];
        if (who.job === 'conduct') {
          armL = [-1.5 - (left ? 1.1 : 0.2) * hit, 0, -0.5 + 0.3 * swing];
          armR = [-1.5 - (left ? 0.2 : 1.1) * hit, 0, 0.5 + 0.3 * swing];
        } else if (who.job === 'hoist') {
          armL = [-2.5 + 0.5 * hit, 0, -0.25];
          armR = [-2.5 + 0.5 * hit, 0, 0.25];
        } else {
          armL = [-0.4 - 2.2 * (left ? hit : 0.15), 0, -0.3];
          armR = [-0.4 - 2.2 * (left ? 0.15 : hit), 0, 0.3];
        }
        const joy = 1 - busy;
        const settle = (v: number, rest: number) => mix(v, rest, joy);
        const present = pop(clamp01((build - 0.2 - (i % 5) * 0.12) * 2));
        const y = riding ? who.at[1] + 0.4 * sin(b * 0.9) - 3 * clamp01((build - 5) / 2) : who.at[1];
        const at: [number, number, number] = [who.at[0], y, who.at[2]];
        // Facing one another in pairs, everybody bows to everybody.
        const face = riding ? who.yaw : mix(who.yaw, (who.at[0] < 0 ? 1 : -1) * 0.95, bow);
        const facing = who.job === 'conduct' ? mix(who.yaw, who.at[0] < 0 ? 0.35 : -0.35, joy * (1 - bow)) : face;
        troupe.pose(i, {
          ...work,
          at,
          yaw: facing,
          scale: 1.16,
          present,
          hips: riding ? 0.34 : 0.585 - 0.05 * hit - 0.1 * thump - 0.05 * bow,
          lean: 0.05 + nod * 0.4 + 0.95 * bow * (riding ? 0.4 : 1),
          roll: 0.05 * swing,
          shift: [0.03 * swing, -0.14 * bow],
          armL: [settle(armL[0], -0.3 - 0.4 * hit) * (1 - bow) + 0.5 * bow, 0, mix(settle(armL[2], -0.35), -0.6, bow)],
          armR: [settle(armR[0], -0.3 - 0.4 * hit) * (1 - bow) - 0.75 * bow, 0, mix(settle(armR[2], 0.35), -0.3, bow)],
          elbowL: [-0.35, 0, 0],
          elbowR: [-0.35 - 1.2 * bow, 0, 0],
          footL: riding ? [-0.16, 0.2, 0.36] : undefined,
          footR: riding ? [0.16, 0.2, 0.36] : undefined,
          head: [mix(-0.12 * busy - 0.3 * clamp01(1 - crowned) * joy, 0.15, bow) + 0.25 * thump, 0.12 * swing, 0],
          eyes: bow > 0.5 ? 0.25 : 1 - 0.7 * thump,
          smile: 0.4 + joy * 0.6,
          rotor: b * 0.25,
          bulb: 1 + 0.3 * hit,
        });
        // A crown falls the height of a house but only hops a hand's breadth when it lands.
        const fall = thud(clamp01(crowned) * 1.55);
        const drop = crowned * 1.55 < 1 ? 5 + (i % 4) * 1.6 : 1.4;
        const shown = crowned > 0 ? present : 0;
        m.copy(troupe.head(i));
        lift.makeTranslation(0, 0.262 + (1 - fall) * drop, -0.005);
        m.multiply(lift)
          .multiply(lift.makeRotationY((1 - fall) * 6 + i))
          .scale(v.setScalar(shown * 1.3));
        crowns.setMatrixAt(i, m);
        if (riding) steeds.setMatrixAt(i - (cast.length - 2), place(at[0], at[1] - 0.02, at[2] + 0.1, who.yaw + 0.3, 1.5 * present));
      });
      crowns.instanceMatrix.needsUpdate = true;
      steeds.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      troupe.dispose();
    },
  };
}
const v = new THREE.Vector3();
export type Castle = Awaited<ReturnType<typeof buildCastle>>;
