import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Owner } from '../../../concert/owner';
import { FINISHES, painted, type Model, type PaintBox } from '../../abundance/paint';
import { blackboard, WORLDS } from '../../abundance/school';
import { ease } from '../../monuments/motion';
import { timeOfBeat, type Cue } from '../../score';
import { clamp01, painted as canvas, pop, seeded } from '../../stage/kit';
import { SLIDE, slide } from '../bed/shape';
import { facing, TAU, type People, type Person } from '../people';
import { ROAD } from '../ride/shape';
import { ON } from '../times';

const { sin, cos, PI, max, min, abs, exp } = Math;
const FLOOR = ROAD.floor;
/** The pop-up book: its front, its back wall, and half its width. */
const BOOK = { front: -146, back: -166.4, half: 13.5 };
const DOOR = { half: 3.9, high: 6.6 };
/** Sill and size of the window the slide starts from, over the floor. */
const TOP_WINDOW = { half: 1.9, sill: 4.95, high: 3.6 };
const FACE = '"Helvetica Neue", Arial, sans-serif';
const INK = '#4a2f52';

type Draw = (c: CanvasRenderingContext2D, w: number, h: number) => void;
/** Printed card: metres wide and high, a hundred dots or so to the metre. */
const print = (w: number, h: number, dots: number, draw: Draw) =>
  canvas(Math.round(w * dots), Math.round(h * dots), (c) => {
    c.scale(dots, dots);
    // Up the page is up.
    draw(c, w, h);
  });

const star = (c: CanvasRenderingContext2D, x: number, y: number, r: number) => {
  c.beginPath();
  for (let i = 0; i < 10; i++) c.lineTo(x + sin((i / 10) * TAU) * r * (i % 2 ? 0.45 : 1), y - cos((i / 10) * TAU) * r * (i % 2 ? 0.45 : 1));
  c.fill();
};

const frontArt: Draw = (c, w, h) => {
  c.fillStyle = '#e4604a';
  c.fillRect(0, 0, w, h);
  const random = seeded(8);
  for (let y = 0; y < h; y += 0.5)
    for (let x = -0.5; x < w; x += 1.1) {
      c.fillStyle = `rgba(${random() < 0.5 ? '255,220,190' : '110,20,30'},${0.05 + 0.12 * random()})`;
      c.fillRect(x + (Math.round(y / 0.5) % 2) * 0.55 + 0.03, y + 0.03, 1.04, 0.44);
    }
  c.fillStyle = '#fff6e4';
  c.fillRect(0, h - 0.7, w, 0.7);
  // Round the door.
  c.lineWidth = 0.7;
  c.strokeStyle = '#fff6e4';
  c.beginPath();
  c.moveTo(w / 2 - DOOR.half - 0.3, h);
  c.lineTo(w / 2 - DOOR.half - 0.3, h - DOOR.high + DOOR.half);
  c.arc(w / 2, h - DOOR.high + DOOR.half, DOOR.half + 0.3, PI, 0);
  c.lineTo(w / 2 + DOOR.half + 0.3, h);
  c.stroke();
  for (const x of [2.1, 5.6, w - 5.6, w - 2.1])
    for (const y of [h - 3.6, h - 7.4]) {
      c.fillStyle = '#fff6e4';
      c.fillRect(x - 1.15, y - 1.35, 2.3, 2.7);
      c.fillStyle = '#8fd0ea';
      c.fillRect(x - 0.95, y - 1.15, 1.9, 2.3);
      c.fillStyle = '#fff6e4';
      c.fillRect(x - 0.07, y - 1.15, 0.14, 2.3);
      c.fillRect(x - 0.95, y - 0.07, 1.9, 0.14);
      c.fillStyle = '#59b596';
      c.fillRect(x - 1.3, y + 1.3, 2.6, 0.42);
      for (let i = 0; i < 6; i++) {
        c.fillStyle = ['#ffcf5c', '#ff8f7a', '#ffffff'][i % 3];
        c.beginPath();
        c.arc(x - 1.05 + i * 0.42, y + 1.24, 0.17, 0, 7);
        c.fill();
      }
    }
  c.fillStyle = '#12325f';
  c.beginPath();
  c.roundRect(w / 2 - 6.2, h - 10.5, 12.4, 2, 0.4);
  c.fill();
  c.fillStyle = '#ffe2a0';
  c.textAlign = 'center';
  c.font = `800 1.45px ${FACE}`;
  c.letterSpacing = '0.42px';
  c.fillText('SCHOOL', w / 2 + 0.2, h - 8.97);
  // The clock in the gable.
  c.fillStyle = '#fff6e4';
  c.beginPath();
  c.arc(w / 2, h - 12.6, 1.35, 0, 7);
  c.fill();
  c.strokeStyle = c.fillStyle = INK;
  c.lineWidth = 0.13;
  c.stroke();
  for (let i = 0; i < 12; i++) c.fillRect(w / 2 + sin((i / 12) * TAU) * 1.08 - 0.05, h - 12.6 + cos((i / 12) * TAU) * 1.08 - 0.05, 0.1, 0.1);
  c.lineWidth = 0.15;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(w / 2, h - 13.5);
  c.lineTo(w / 2, h - 12.6);
  c.lineTo(w / 2 - 0.6, h - 12.6);
  c.stroke();
};

const SPINES = ['#ef5a45', '#3f8fce', '#f4b53c', '#59b596', '#8a5fb0', '#fff0d2', '#e88b9c', '#12325f'];
const shelfArt: Draw = (c, w, h) => {
  c.fillStyle = '#d3a05c';
  c.fillRect(0, 0, w, h);
  const random = seeded(31);
  for (let row = 0; row < 4; row++) {
    const y = h - 0.35 - row * 2.1;
    c.fillStyle = '#8c5a2c';
    c.fillRect(0.3, y - 1.85, w - 0.6, 1.75);
    let x = 0.5;
    while (x < w - 0.8) {
      const [wide, high] = [0.18 + 0.28 * random(), 1.05 + 0.6 * random()];
      if (random() < 0.1) {
        // A gap with something in it.
        c.fillStyle = SPINES[Math.floor(random() * 8)];
        c.beginPath();
        c.arc(x + 0.5, y - 0.55, 0.42, 0, 7);
        c.fill();
        c.fillStyle = 'rgba(255,255,255,0.3)';
        c.beginPath();
        c.arc(x + 0.38, y - 0.7, 0.14, 0, 7);
        c.fill();
        x += 1.1;
        continue;
      }
      c.fillStyle = SPINES[Math.floor(random() * 8)];
      c.fillRect(x, y - 0.1 - high, wide, high);
      c.fillStyle = 'rgba(255,240,200,0.75)';
      c.fillRect(x, y - 0.1 - high * 0.82, wide, 0.07);
      c.fillRect(x, y - 0.1 - high * 0.25, wide, 0.07);
      x += wide + 0.03;
    }
  }
};
const backArt: Draw = (c, w, h) => {
  c.fillStyle = '#9fd6bd';
  c.fillRect(0, 0, w, h);
  c.fillStyle = 'rgba(255,255,255,0.25)';
  for (let x = 0; x < w; x += 1.4) c.fillRect(x, 0, 0.7, h);
  c.fillStyle = '#fff6e4';
  c.fillRect(0, h - 0.6, w, 0.6);
  // The alphabet, along the top of the wall.
  c.textAlign = 'center';
  c.font = `800 1px ${FACE}`;
  for (let i = 0; i < 26; i++) {
    const x = 1.2 + (i % 13) * ((w - 2.4) / 12);
    const y = 2.4 + Math.floor(i / 13) * 1.55;
    if (abs(x - w / 2) < TOP_WINDOW.half + 0.9) continue;
    c.fillStyle = SPINES[i % 5];
    c.beginPath();
    c.roundRect(x - 0.62, y - 1.02, 1.24, 1.3, 0.2);
    c.fill();
    c.fillStyle = '#fffaf0';
    c.fillText(String.fromCharCode(65 + i), x, y - 0.02);
  }
  c.strokeStyle = '#ef5a45';
  c.lineWidth = 0.35;
  c.strokeRect(w / 2 - TOP_WINDOW.half - 0.2, h - TOP_WINDOW.sill - TOP_WINDOW.high - 0.2, TOP_WINDOW.half * 2 + 0.4, TOP_WINDOW.high + 0.4);
};
/** The plain side of a card: pencil lines, a fold, and glue. */
const plainArt = (words: string): Draw => {
  return (c, w, h) => {
    c.fillStyle = '#fbf2de';
    c.fillRect(0, 0, w, h);
    c.strokeStyle = 'rgba(74,47,82,0.22)';
    c.lineWidth = 0.03;
    c.setLineDash([0.25, 0.16]);
    for (let x = 1; x < w; x += 2.4) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, h);
      c.stroke();
    }
    c.setLineDash([]);
    c.fillStyle = 'rgba(74,47,82,0.75)';
    c.textAlign = 'center';
    c.font = `700 ${min(1.5, w / (words.length * 0.62))}px "Marker Felt", "Chalkboard SE", ${FACE}`;
    c.fillText(words, w / 2, h * 0.74);
  };
};
const pageArt: Draw = (c, w, h) => {
  c.fillStyle = '#e9d9b8';
  c.fillRect(0, 0, w, h);
  c.fillStyle = 'rgba(74,47,82,0.4)';
  const random = seeded(3);
  for (let y = 1.6; y < h - 1.2; y += 0.62) for (const x of [1.2, w / 2 + 4.6]) c.fillRect(x, y, (w / 2 - 6) * (0.75 + 0.25 * random()), 0.16);
  // The gutter down the middle.
  const fold = c.createLinearGradient(w / 2 - 2.4, 0, w / 2 + 2.4, 0);
  fold.addColorStop(0, 'rgba(120,80,60,0)');
  fold.addColorStop(0.5, 'rgba(120,80,60,0.3)');
  fold.addColorStop(1, 'rgba(120,80,60,0)');
  c.fillStyle = fold;
  c.fillRect(0, 0, w, h);
  c.fillStyle = '#ef5a45';
  star(c, 2.2, h - 1.6, 0.8);
  c.fillStyle = '#3f8fce';
  star(c, w - 2.2, h - 1.6, 0.8);
};

/** A sheet of card cut to a shape, printed on both sides, standing on its bottom edge at z = 0. */
function card(box: PaintBox, shape: THREE.Shape, w: number, h: number, front: THREE.Texture, back: THREE.Texture) {
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: false, curveSegments: 28 });
  const [at, uv] = [geometry.attributes.position, geometry.attributes.uv];
  const { normal } = geometry.attributes;
  for (let i = 0; i < at.count; i++) {
    const u = (at.getX(i) + w / 2) / w;
    uv.setXY(i, normal.getZ(i) < -0.5 ? 1 - u : u, at.getY(i) / h);
  }
  // The caps come first: half of them face back.
  const index = geometry.toNonIndexed();
  geometry.dispose();
  const [sides, fronts, backs] = [[] as number[], [] as number[], [] as number[]];
  for (let i = 0; i < index.attributes.position.count; i++) {
    const z = index.attributes.normal.getZ(i);
    (z > 0.5 ? fronts : z < -0.5 ? backs : sides).push(i);
  }
  index.setIndex([...fronts, ...backs, ...sides]);
  index.clearGroups();
  index.addGroup(0, fronts.length, 0);
  index.addGroup(fronts.length, backs.length, 1);
  index.addGroup(fronts.length + backs.length, sides.length, 2);
  const paper = (map: THREE.Texture | null) => {
    const material = new THREE.MeshStandardMaterial({ map, color: map ? '#ffffff' : '#fffdf4', roughness: 0.85, envMap: box.room.texture, envMapIntensity: 0.5 });
    box.shared.add(material);
    return material;
  };
  const mesh = new THREE.Mesh(index, [paper(front), paper(back), paper(null)]);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** A trough of enamel, striped, that follows the slide. */
function trough(): THREE.BufferGeometry {
  const [rings, across] = [90, 14];
  const position: number[] = [];
  const index: number[] = [];
  const [at, way, side] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const from = slide.nearest(p.set(0, 10.2, -165.6));
  const wide = SLIDE.wide / 2 + 0.12;
  for (let r = 0; r <= rings; r++) {
    const along = from + (slide.length - from) * (r / rings);
    slide.at(along, at);
    slide.way(along, way);
    side.crossVectors(way, up).normalize();
    for (const [skin, order] of [
      [0, 1],
      [1, -1],
    ] as const)
      for (let i = 0; i <= across; i++) {
        const k = (i / across) * 2 - 1;
        const y = SLIDE.deep * abs(k) ** 3 + (skin ? -0.16 : -0.02);
        p.copy(at)
          .addScaledVector(side, k * order * (wide + (skin ? 0.14 : 0)))
          .setY(at.y + y);
        position.push(p.x, p.y, p.z);
      }
    if (r === rings) continue;
    const row = (across + 1) * 2;
    for (let i = 0; i < row; i++) {
      const [a, b] = [r * row + i, r * row + ((i + 1) % row)];
      index.push(a, b, a + row, b, b + row, a + row);
    }
  }
  const raw = new THREE.BufferGeometry();
  raw.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  raw.setIndex(index);
  raw.computeVertexNormals();
  const geometry = painted(raw, ['#f4b53c', 0.16, 0, 0, 0.02], 1);
  raw.dispose();
  const { aPaint } = geometry.attributes;
  const [red, white] = [new THREE.Color('#ef4b3c'), new THREE.Color('#fff4dd')];
  const row = (across + 1) * 2;
  for (let i = 0; i < aPaint.count; i++) {
    const place = i % row;
    const color = place > across ? red : place < 2 || place > across - 2 ? white : place < 5 || place > across - 5 ? red : null;
    if (color) aPaint.setXYZ(i, color.r, color.g, color.b);
  }
  return geometry;
}

export async function buildSchool(box: PaintBox, castle: Model, colors: readonly (readonly number[])[]) {
  const letters = await box.model('abundance-letters');
  const group = new THREE.Group();
  const random = seeded(17);
  const wide = BOOK.half * 2;
  const [frontHigh, sideHigh, backHigh] = [15.4, 9.2, 11.6];

  const facade = new THREE.Shape();
  facade.moveTo(-BOOK.half, 0);
  facade.lineTo(-DOOR.half, 0);
  facade.lineTo(-DOOR.half, DOOR.high - DOOR.half);
  facade.absarc(0, DOOR.high - DOOR.half, DOOR.half, PI, 0, true);
  facade.lineTo(DOOR.half, 0);
  facade.lineTo(BOOK.half, 0);
  facade.lineTo(BOOK.half, 9.4);
  facade.lineTo(4.6, 11);
  facade.lineTo(0, frontHigh);
  facade.lineTo(-4.6, 11);
  facade.lineTo(-BOOK.half, 9.4);
  const long = BOOK.front - BOOK.back;
  const shelf = new THREE.Shape();
  shelf.moveTo(-long / 2, 0);
  shelf.lineTo(long / 2, 0);
  shelf.lineTo(long / 2, sideHigh - 0.6);
  // Clouds along the top.
  for (let i = 0; i < 6; i++) shelf.absarc(long / 2 - (long / 6) * (i + 0.5), sideHigh - 0.9, long / 12, 0, PI, false);
  const wall = new THREE.Shape();
  wall.moveTo(-BOOK.half, 0);
  wall.lineTo(BOOK.half, 0);
  wall.lineTo(BOOK.half, backHigh - 1.6);
  wall.quadraticCurveTo(0, backHigh + 1.6, -BOOK.half, backHigh - 1.6);
  const hole = new THREE.Path();
  hole.moveTo(-TOP_WINDOW.half, TOP_WINDOW.sill);
  hole.lineTo(-TOP_WINDOW.half, TOP_WINDOW.sill + TOP_WINDOW.high);
  hole.lineTo(TOP_WINDOW.half, TOP_WINDOW.sill + TOP_WINDOW.high);
  hole.lineTo(TOP_WINDOW.half, TOP_WINDOW.sill);
  wall.holes.push(hole);

  const shelves = print(long, sideHigh, 56, shelfArt);
  const cards = [
    { mesh: card(box, facade, wide, frontHigh, print(wide, frontHigh, 64, frontArt), print(wide, frontHigh, 40, plainArt('PLAY TIME'))), x: 0, z: BOOK.front, yaw: 0, on: 227.5 },
    { mesh: card(box, shelf, long, sideHigh, shelves, print(long, sideHigh, 40, plainArt('ask us anything'))), x: -BOOK.half + 0.4, z: (BOOK.front + BOOK.back) / 2, yaw: PI / 2, on: 228.5 },
    { mesh: card(box, shelf, long, sideHigh, shelves, print(long, sideHigh, 40, plainArt('ask us anything'))), x: BOOK.half - 0.4, z: (BOOK.front + BOOK.back) / 2, yaw: -PI / 2, on: 229 },
    { mesh: card(box, wall, wide, backHigh, print(wide, backHigh, 56, backArt), print(wide, backHigh, 40, plainArt('NO HOMEWORK, EVER'))), x: 0, z: BOOK.back, yaw: 0, on: 229.5 },
  ].map((one) => {
    const hinge = new THREE.Group();
    hinge.position.set(one.x, FLOOR, one.z);
    hinge.rotation.order = 'YXZ';
    hinge.rotation.y = one.yaw;
    hinge.add(one.mesh);
    group.add(hinge);
    return { ...one, hinge, at: timeOfBeat(one.on) };
  });

  // The chalk writes by itself, line after line, with the stick going along the line it is on.
  const chalk = { value: 0 };
  const lesson = blackboard();
  const slate = new THREE.MeshStandardMaterial({ map: lesson, roughness: 0.92, emissive: '#ffffff', emissiveMap: lesson, emissiveIntensity: 0.35, envMap: box.room.texture, envMapIntensity: 0.3 });
  slate.onBeforeCompile = (shader) => {
    shader.uniforms.uChalk = chalk;
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uChalk;').replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      // Three lines of sums, a drawing under them, and the planets from the sun outwards.
      float down = 1.0 - vMapUv.y;
      float line = step(0.235, down) + step(0.415, down) + step(0.6, down);
      float drawn = vMapUv.x > 0.5 && down > 0.17 ? step(length((vec2(vMapUv.x, down) - vec2(0.703, 0.49)) * vec2(2.12, 1.0)), uChalk * 1.3) : step(line + vMapUv.x * 1.8, uChalk * 4.8);
      diffuseColor.rgb = mix(vec3(0.02, 0.072, 0.052), diffuseColor.rgb, drawn);`,
    );
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= drawn;');
  };
  slate.customProgramCacheKey = () => 'gift-slate';
  box.shared.add(slate);
  const board = { wide: 9.6, high: 4.2, y: 0.5 };
  const back = cards[3].hinge;
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(board.wide, board.high).translate(0, board.y + board.high / 2, 0.3), slate);
  const rim = new THREE.Mesh(painted(new RoundedBoxGeometry(board.wide + 0.5, board.high + 0.5, 0.22, 2, 0.06).translate(0, board.y + board.high / 2, 0.17), FINISHES.Oak, 1), box.paint());
  const stick = new THREE.Mesh(painted(new THREE.CylinderGeometry(0.1, 0.13, 1, 12).translate(0, 0.5, 0), ['#fffdf4', 0.9, 0, 0.35, 0.3], 1), box.paint());
  back.add(sheet, rim, stick);

  // What the book lies on: more books.
  const covers = [
    { color: '#c4303a', y: 0, high: 1.55, turn: 0.05 },
    { color: '#12447c', y: 1.55, high: 1.7, turn: -0.04 },
    { color: '#e0a232', y: 3.25, high: 1.68, turn: 0 },
  ];
  const deep = 27;
  for (const { color, y, high, turn } of covers) {
    const book = new THREE.Group();
    const pages = new THREE.Mesh(painted(new THREE.BoxGeometry(wide + 2, high - 0.36, deep), ['#f7ecd2', 0.9, 0, 0, 0.4], 1), box.paint());
    pages.position.y = high / 2;
    for (const at of [0.09, high - 0.09]) {
      const cover = new THREE.Mesh(painted(new RoundedBoxGeometry(wide + 3.2, 0.2, deep + 1, 2, 0.06), [color, 0.55, 0, 0, 0.2], 1), box.paint());
      cover.position.y = at;
      book.add(cover);
    }
    book.add(pages);
    book.position.set(0, y, (BOOK.front + BOOK.back) / 2 - 0.4);
    book.rotation.y = turn;
    group.add(book);
  }
  const page = new THREE.MeshStandardMaterial({ map: print(wide + 2, deep, 40, pageArt), roughness: 0.9, envMap: box.room.texture, envMapIntensity: 0.4 });
  box.shared.add(page);
  const leaf = new THREE.Mesh(new THREE.PlaneGeometry(wide + 2, deep).rotateX(-PI / 2), page);
  leaf.position.set(0, FLOOR - 0.045, (BOOK.front + BOOK.back) / 2 - 0.4);
  group.add(leaf);

  const seats: { x: number; z: number; coat: readonly number[]; late: number; size: number }[] = [];
  for (let row = 0; row < 6; row++)
    for (let c = 0; c < 4; c++)
      for (const side of [-1, 1]) seats.push({ x: side * (5 + 2 * c), z: BOOK.front - 2.6 - row * 2.75, coat: colors[(row * 3 + c * 5 + (side > 0 ? 2 : 0)) % colors.length], late: random(), size: 0.92 + 0.14 * random() });
  const desk = new THREE.InstancedMesh(painted(new RoundedBoxGeometry(1.5, 0.12, 0.85, 2, 0.04).translate(0, 0.74, 0), FINISHES.Oak, 1), box.paint(), seats.length);
  const legs = new THREE.InstancedMesh(painted(new THREE.BoxGeometry(1.2, 0.7, 0.08).translate(0, 0.35, -0.3), ['#ef5a45', 0.4, 0, 0, 0.1], 1), box.paint(), seats.length);
  const stool = new THREE.InstancedMesh(painted(new THREE.CylinderGeometry(0.3, 0.34, 0.42, 20).translate(0, 0.21, 0), ['#3f8fce', 0.4, 0, 0, 0.1], 1), box.paint(), seats.length);
  const chute = new THREE.Mesh(trough(), box.paint(undefined, true));
  const pencils = new THREE.InstancedMesh(castle.part('Pencil').geometry, box.paint(), 8);
  const m = new THREE.Matrix4();
  const [p, q, s, e] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Euler()];
  // Pencils hold the slide up, two and two.
  for (let i = 0; i < 4; i++) {
    const along = slide.length * (0.3 + 0.2 * i);
    slide.at(along, p);
    for (const side of [-1, 1]) {
      const high = p.y + 0.3;
      pencils.setMatrixAt(i * 2 + (side > 0 ? 1 : 0), m.compose(s.set(p.x + side * 2.3, high, p.z).clone(), q.setFromEuler(e.set(PI, 0, side * -0.13)), new THREE.Vector3(3.2, high / 5.1, 3.2)));
    }
  }
  const glyphs = Array.from({ length: 12 }, (_, i) => new THREE.InstancedMesh(letters.part(`Glyph${i}`).geometry, box.paint(), 2));
  const orb = new THREE.SphereGeometry(1, 36, 24);
  const worlds = WORLDS.map((color, i) => {
    const world = new THREE.Mesh(painted(orb, [color, 0.55, 0, i === 0 ? 0.9 : 0.04, 0.9]), box.paint());
    if (i === 5) {
      const band = new THREE.Mesh(painted(new THREE.TorusGeometry(1.75, 0.22, 8, 56).scale(1, 1, 0.12), ['#d8b26a', 0.6, 0, 0, 0.6]), box.paint());
      band.rotation.x = 1.2;
      band.castShadow = true;
      world.add(band);
    }
    return world;
  });
  const rings = WORLDS.slice(1).map((_, i) => new THREE.Mesh(painted(new THREE.TorusGeometry(4 + i * 0.95, 0.035, 6, 90).rotateX(PI / 2), FINISHES.Brass), box.paint()));
  const orrery = new THREE.Group();
  orrery.add(...worlds, ...rings);
  for (const thing of [desk, legs, stool, chute, pencils, ...glyphs, ...worlds, rim, stick]) thing.castShadow = thing.receiveShadow = true;
  for (const thing of [desk, legs, stool, pencils, ...glyphs]) thing.frustumCulled = false;
  group.add(desk, legs, stool, chute, pencils, ...glyphs, orrery);

  const who: Person = { x: 0, y: 0, z: 0, yaw: 0, coat: [1, 1, 1] };
  const RISES = timeOfBeat(229.2);
  return {
    group,
    /** The slide outlasts the lesson. */
    show(cue: Cue, owner: Owner, people: People) {
      const { time, beat } = cue;
      group.visible = time > ON.aboard && time < ON.being + 1;
      if (!group.visible) return;
      for (const { hinge, at } of cards) {
        const k = (time - at) / 0.75;
        // Up off the page, past upright, and back.
        const up = k <= 0 ? 0 : 1 - exp(-5 * k) * cos(k * 5.2);
        hinge.rotation.x = (-PI / 2) * (1 - up) + 0.006 * sin(time * 2 + hinge.position.x);
        hinge.visible = k > -1.5;
      }
      const written = clamp01((time - ON.teach + 0.35) / (ON.cool - ON.teach + 0.2));
      chalk.value = written;
      const line = min(3, Math.floor(written * 4));
      const along = clamp01(written * 4 - line);
      stick.position.set((along * 0.5 - 0.48) * board.wide, board.y + board.high * (1 - [0.16, 0.36, 0.54, 0.84][line]) + 0.1 * sin(time * 38), 0.42);
      stick.rotation.set(0.7, 0, -0.5 + 0.14 * sin(time * 38));
      stick.visible = written < 1;

      const inClass = time > RISES - 0.2 && time < ON.off + 0.6;
      desk.visible = legs.visible = stool.visible = orrery.visible = inClass;
      for (const mesh of glyphs) mesh.visible = inClass;
      if (!inClass) return;
      const called = ease(time, ON.parked - 0.55, 0.3);
      for (const [i, { x, z, coat, late, size }] of seats.entries()) {
        const k = pop(clamp01((time - RISES - 0.7 * ((BOOK.front - z) / 20) - 0.1 * late) / 0.35));
        const scale = max(1e-6, k);
        desk.setMatrixAt(i, m.compose(p.set(x, FLOOR, z - 0.75), q.identity(), s.set(1, scale, 1)));
        legs.setMatrixAt(i, m);
        stool.setMatrixAt(i, m.compose(p.set(x, FLOOR, z), q, s.set(1, scale, 1)));
        if (k <= 0) continue;
        const you = facing(x, z, owner.at);
        const front = PI;
        const swing = Math.atan2(sin(you - front), cos(you - front));
        // Every one of them knows the answer, and it is the owner.
        const keen = ease(time, ON.parked - 0.5 + 0.25 * late, 0.2);
        const jump = keen * abs(sin((beat + late * 0.3) * PI)) * 0.14;
        Object.assign(who, { x, y: FLOOR + 0.36 * (1 - 0.6 * keen) * 1 - 2 * (1 - min(1, k)) + jump, z, yaw: front + swing * called, size, coat, late: late * 0.5, sit: 1 - 0.85 * keen, hand: keen, arms: 0.1, crown: null });
        people.add(who);
      }
      for (const mesh of [desk, legs, stool]) mesh.instanceMatrix.needsUpdate = true;
      // The teacher, twice their size, with a pointer finger.
      const taught = pop(clamp01((time - timeOfBeat(230)) / 0.4));
      if (taught > 0) {
        Object.assign(who, {
          x: -6.7,
          y: FLOOR - 2.4 * (1 - min(1, taught)),
          z: BOOK.back + 2.2,
          yaw: 0.6 - 0.25 * sin(beat * PI * 0.5),
          size: 2.1,
          coat: colors[2],
          late: 0,
          sit: 0,
          hand: 0.75 + 0.1 * sin(beat * PI),
          arms: 0,
          crown: null,
        });
        people.add(who);
      }

      orrery.position.set(0, FLOOR + 9.4, (BOOK.front + BOOK.back) / 2 + 2);
      const spun = pop(clamp01((time - timeOfBeat(229.8)) / 0.8));
      orrery.scale.setScalar(max(1e-5, spun));
      for (const [i, world] of worlds.entries()) {
        const angle = time * (1.1 - i * 0.09) + i * 2.1;
        const r = i ? 4 + (i - 1) * 0.95 : 0;
        world.position.set(cos(angle) * r, 0, sin(angle) * r);
        world.scale.setScalar([1.5, 0.35, 0.55, 0.48, 0.95, 0.75, 0.55, 0.5][i] * (1 + 0.06 * exp(-4 * cue.phase)));
        world.rotation.y = time * 1.3;
      }
      // Letters pour out of the board and go up over the walls.
      for (const [g, mesh] of glyphs.entries()) {
        for (let n = 0; n < 2; n++) {
          const age = time - ON.teach - 0.09 * (g + n * 12);
          const out = clamp01(age / 1.6);
          const angle = g * 2.4 + n * 1.2 + age * 0.9;
          const r = 1.5 + 7 * out;
          p.set(cos(angle) * r, FLOOR + 2.6 + 7.5 * out * out + 0.4 * sin(age * 3 + g), BOOK.back + 1.5 + 9 * out + sin(angle) * r * 0.5);
          // Never through where they are thrown.
          if (abs(p.x) < 2.6 && p.y > FLOOR + 1) p.x += 2.6 * (p.x < 0 ? -1 : 1);
          q.setFromEuler(e.set(0.4 * sin(age * 1.7 + g), 0.8 * sin(age + g), 0.4 * sin(age * 1.3)));
          mesh.setMatrixAt(n, m.compose(p, q, s.setScalar(age > 0 ? 1.5 * pop(clamp01(age * 3)) : 1e-6)));
        }
        mesh.instanceMatrix.needsUpdate = true;
      }
    },
  };
}
